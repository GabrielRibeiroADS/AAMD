import fs from "node:fs";
import { checkUpdate } from "./updates.js";
import fsp from "node:fs/promises";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listAudioDevices } from "./audio-devices.js";
import { BotEngine } from "./bot-engine.js";
import { readEditableConfig, writeEditableConfig } from "./app-config-store.js";
import { WhisperModelManager } from "./whisper-models.js";
import { OAuthCoordinator } from "./oauth-coordinator.js";
import { checkReadiness, testAudio } from "./readiness.js";
import { readSetupState, writeSetupState } from "./setup-state.js";

const filename = fileURLToPath(import.meta.url);
const DEFAULT_STATIC_ROOT = path.resolve(path.dirname(filename), "..", "app-ui");
const HOST = "127.0.0.1";
const helpUrls = new Set([
  "https://github.com/GabrielRibeiroADS/AAMD/releases/latest",
  "https://platform.openai.com/api-keys",
  "https://platform.openai.com/settings/organization/billing/overview",
  "https://developers.openai.com/api/docs/pricing",
  "https://console.cloud.google.com/",
  "https://console.cloud.google.com/projectcreate",
  "https://console.cloud.google.com/apis/library/youtube.googleapis.com",
  "https://console.cloud.google.com/auth/branding",
  "https://console.cloud.google.com/auth/audience",
  "https://console.cloud.google.com/auth/scopes",
  "https://developers.google.com/identity/protocols/oauth2/scopes#youtube",
  "https://console.cloud.google.com/auth/clients",
  "https://support.google.com/cloud/answer/15549945?hl=pt-BR",
  "https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification",
  "https://developers.google.com/youtube/v3/guides/auth/installed-apps",
  "https://console.cloud.google.com/apis/credentials",
]);

async function openSystemBrowser(url) {
  const [command, ...args] = process.platform === "win32"
    ? ["rundll32.exe", "url.dll,FileProtocolHandler", url]
    : [process.platform === "darwin" ? "open" : "xdg-open", url];
  await promisify(execFile)(command, args, { windowsHide: true, timeout: 10000 });
}

function sendJson(response, status, payload) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(payload));
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new Error("Conteudo muito grande.");
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString("utf8");
  try { return body.trim() ? JSON.parse(body) : {}; }
  catch { throw new Error("JSON invalido enviado para a API."); }
}

function validKey(key) {
  return typeof key === "string" && /^sk-[a-zA-Z0-9_-]{10,1000}$/.test(key);
}

async function serveStatic(root, pathname, response) {
  const target = path.resolve(root, "." + (pathname === "/" ? "/index.html" : decodeURIComponent(pathname)));
  const relative = path.relative(root, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) { response.writeHead(403).end(); return; }
  const type = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".svg": "image/svg+xml", ".png": "image/png" }[path.extname(target)];
  if (!type || !fs.existsSync(target) || !fs.statSync(target).isFile()) { response.writeHead(404).end(); return; }
  response.writeHead(200, { "Content-Type": type + "; charset=utf-8", "Cache-Control": "no-store" });
  response.end(await fsp.readFile(target));
}

export async function createAppServer({
  port = 3030, argv = [], baseDir = process.cwd(), staticRoot = DEFAULT_STATIC_ROOT, allowPortFallback = true,
  onAuthUrl, engine = new BotEngine({ argv: argv.filter(arg => !arg.startsWith("--panel-port=")), baseDir, interactive: false }),
  oauthFactory = options => new OAuthCoordinator(options),
  openHelpLink = openSystemBrowser,
  modelFetch = fetch,
} = {}) {
  const lifetime = new AbortController();
  const clients = new Set();
  const logs = [];
  const transcripts = [];
  let lastAuthUrl = null;
  let closing = null;
  let audioTest = null;
  let configWrite = Promise.resolve();

  function broadcast(event, payload) {
    for (const client of clients) {
      if (!client.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`)) client.destroy();
    }
  }
  function pushLog(entry) {
    logs.push(entry);
    if (logs.length > 400) logs.shift();
    broadcast("log", entry);
  }
  const logger = Object.fromEntries(["info", "warn", "error"].map(level => [level, message =>
    pushLog({ timestamp: new Date().toISOString(), level, message })]));
  const oauth = oauthFactory({ baseDir, logger,
    onStatus: status => { lastAuthUrl = status.authUrl ?? null; broadcast("oauth-status", status); },
    onAuthUrl: url => { lastAuthUrl = url; onAuthUrl?.(url); broadcast("auth-url", { url }); },
  });
  const modelManager = new WhisperModelManager({ baseDir,
    onProgress: payload => broadcast("model-download", payload),
    logger: (level, message) => logger[level]?.(message),
  });

  engine.on("log", pushLog);
  engine.on("status", status => {
    if (["stopped", "error"].includes(status.status)) lastAuthUrl = null;
    broadcast("status", status);
  });
  engine.on("transcript", payload => {
    transcripts.unshift(payload);
    if (transcripts.length > 80) transcripts.pop();
    broadcast("transcript", payload);
  });
  for (const event of ["activity", "trigger"]) engine.on(event, payload => broadcast(event, payload));
  engine.on("auth-url", payload => {
    lastAuthUrl = payload.url;
    onAuthUrl?.(payload.url);
    broadcast("auth-url", payload);
  });
  engine.on("error", () => { /* BotEngine already records the actionable error. */ });

  let updateCheck;
  const busy = () => ["starting", "running", "stopping"].includes(engine.getStatus().status);
  const server = http.createServer(async (request, response) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const listeningPort = server.address()?.port;
      const host = request.headers.host;
      const origin = `http://${host}`;
      if (![`127.0.0.1:${listeningPort}`, `localhost:${listeningPort}`].includes(host)
          || (request.headers.origin && request.headers.origin !== origin)
          || request.headers["sec-fetch-site"] === "cross-site") {
        sendJson(response, 403, { error: "Acesso permitido apenas pelo painel local." }); return;
      }
      if (lifetime.signal.aborted) { sendJson(response, 503, { error: "Aplicativo encerrando." }); return; }
      const url = new URL(request.url ?? "/", origin);
      const route = `${request.method} ${url.pathname}`;
      if (["POST", "PUT", "DELETE"].includes(request.method) && !request.headers["content-type"]?.startsWith("application/json")) {
        sendJson(response, 415, { error: "Envie application/json." }); return;
      }
      switch (route) {
        case "GET /api/update": {
          updateCheck ??= checkUpdate();
          sendJson(response, 200, { version: await updateCheck });
          return;
        }
        case "POST /api/openai/test": {
          const { key, model } = await readJsonBody(request);
          if (!["gpt-4o-mini-transcribe", "gpt-4o-transcribe"].includes(model)) throw new Error("Selecione um modelo da lista.");
          if (!validKey(key)) throw new Error("Cole sua chave de API da OpenAI.");
          const result = await modelFetch("https://api.openai.com/v1/models/" + model, {
            headers: { Authorization: "Bearer " + key }, redirect: "error",
            signal: AbortSignal.timeout(12000),
          }).catch(() => null);
          if (!result?.ok) throw new Error(result?.status === 401 ? "Chave recusada pela OpenAI." :
            "Não foi possível consultar o modelo. Confira a conexão e as permissões da chave para leitura de modelos.");
          sendJson(response, 200, { ok: true });
          return;
        }
        case "POST /api/help/open": {
          const { href } = await readJsonBody(request);
          if (!helpUrls.has(href)) throw new Error("Link de ajuda inválido.");
          await openHelpLink(href);
          sendJson(response, 200, { ok: true });
          return;
        }
        case "GET /api/status": sendJson(response, 200, { status: engine.getStatus(), authUrl: lastAuthUrl }); return;
        case "GET /api/logs": sendJson(response, 200, { logs }); return;
        case "GET /api/transcripts": sendJson(response, 200, { transcripts }); return;
        case "GET /api/config": sendJson(response, 200, await readEditableConfig(baseDir)); return;
        case "GET /api/setup": sendJson(response, 200, await readSetupState(baseDir)); return;
        case "POST /api/setup": {
          if (busy() || oauth.run || audioTest) { sendJson(response, 409, { error: "Pare o bot e conclua os testes ou o login antes de finalizar o guia." }); return; }
          const { action } = await readJsonBody(request);
          const statuses = { begin: "in-progress", dismiss: "dismissed", complete: "complete" };
          if (!Object.hasOwn(statuses, action)) throw new Error("Acao do guia invalida.");
          // Serialize the final check with config saves; completion never starts the bot.
          const next = configWrite.then(async () => {
            if (action === "complete") {
              const config = await readEditableConfig(baseDir);
              if (!config.settings.dryRun) throw new Error("Conclua o guia em So simular. O envio real e ativado depois, por voce.");
              const readiness = await checkReadiness(baseDir, { signal: lifetime.signal });
              if (!readiness.ready) { sendJson(response, 409, { error: "Ainda ha itens para preparar.", readiness }); return; }
            }
            sendJson(response, 200, await writeSetupState(baseDir, statuses[action]));
          });
          configWrite = next.catch(() => {});
          await next; return;
        }
        case "GET /api/oauth/status": sendJson(response, 200, oauth.status()); return;
        case "POST /api/oauth/start":
        case "POST /api/oauth/verify": {
          if (busy()) { sendJson(response, 409, { error: "Pare o bot antes de alterar ou verificar a conta." }); return; }
          const payload = await readJsonBody(request);
          sendJson(response, 202, oauth.start({ reconnect: payload.reconnect === true, verify: route.endsWith("/verify") })); return;
        }
        case "POST /api/oauth/cancel": sendJson(response, 200, await oauth.cancel()); return;
        case "POST /api/oauth/reset":
          await engine.stop();
          sendJson(response, 200, { ok: true, ...(await oauth.reset()) }); return;
        case "GET /api/whisper-models": {
          const config = await readEditableConfig(baseDir);
          sendJson(response, 200, { models: modelManager.list(config.settings.whisperModelPath) }); return;
        }
        case "POST /api/whisper-models/download": {
          const payload = await readJsonBody(request);
          sendJson(response, 202, { download: modelManager.start(String(payload.modelId ?? "")) }); return;
        }
        case "POST /api/whisper-models/cancel": {
          const payload = await readJsonBody(request);
          await modelManager.cancel(String(payload.modelId ?? ""));
          sendJson(response, 200, { ok: true }); return;
        }
        case "PUT /api/config": {
          if (oauth.run) { sendJson(response, 409, { error: "Conclua ou cancele o login antes de salvar." }); return; }
          const payload = await readJsonBody(request);
          const next = configWrite.then(() => writeEditableConfig(payload, baseDir));
          configWrite = next.catch(() => {});
          sendJson(response, 200, { config: await next, restartRequired: busy() }); return;
        }
        case "GET /api/audio-devices":
          sendJson(response, 200, await listAudioDevices(process.platform, { baseDir, signal: lifetime.signal })); return;
        case "POST /api/readiness":
          await configWrite;
          sendJson(response, 200, await checkReadiness(baseDir, { signal: lifetime.signal, sessionKey: validKey((await readJsonBody(request)).openaiKey) })); return;
        case "POST /api/audio-test":
          if (busy() || audioTest) { sendJson(response, 409, { error: "Pare o bot e aguarde o teste atual antes de testar o audio." }); return; }
          audioTest = testAudio(baseDir, { signal: lifetime.signal }).finally(() => { audioTest = null; });
          sendJson(response, 200, await audioTest); return;
        case "POST /api/test-text": {
          const payload = await readJsonBody(request);
          sendJson(response, 200, { status: engine.submitText(payload.text) }); return;
        }
        case "POST /api/start":
          if (oauth.run || audioTest) { sendJson(response, 409, { error: "Conclua o login ou teste de audio antes de iniciar." }); return; }
          await configWrite;
          try {
            const { openaiKey } = await readJsonBody(request);
            if (openaiKey && !validKey(openaiKey)) throw new Error("Confira a chave em Configurações → Avançado → OpenAI.");
            sendJson(response, 200, { ok: true, status: await engine.start({ openaiKey }) });
          } catch (error) {
            const status = engine.getStatus();
            if (!status.lastError) throw error;
            sendJson(response, 400, { error: status.lastError, status });
          }
          return;
        case "POST /api/stop": sendJson(response, 200, { ok: true, status: await engine.stop() }); return;
        case "GET /api/export/config": {
          const config = await readEditableConfig(baseDir);
          const settings = { ...config.settings, dryRun: true };
          delete settings.youtubeTokenPath;
          delete settings.youtubeClientSecretPath;
          sendJson(response, 200, { format: "live-trigger-desk-config", version: 1, settings, rules: config.rules }); return;
        }
        case "GET /api/export/logs":
          sendJson(response, 200, { exportedAt: new Date().toISOString(), status: engine.getStatus(), logs: logs.map(entry => ({
            ...entry, message: String(entry.message).replace(/(access_token|refresh_token|id_token|client_secret|code)=([^&\s]+)/gi, "$1=[redigido]"),
          })) }); return;
        case "GET /api/events":
          response.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" });
          response.write(`event: status\ndata: ${JSON.stringify(engine.getStatus())}\n\n`);
          response.write(`event: snapshot\ndata: ${JSON.stringify({ logs, transcripts, authUrl: lastAuthUrl, oauth: oauth.status() })}\n\n`);
          clients.add(response);
          request.on("close", () => clients.delete(response));
          return;
        default:
          if (request.method !== "GET" || url.pathname.startsWith("/api/")) { sendJson(response, 404, { error: "Rota nao encontrada." }); return; }
          await serveStatic(staticRoot, url.pathname, response);
      }
    } catch (error) {
      if (!response.headersSent) sendJson(response, 400, { error: error.message });
      else response.end();
    }
  });
  server.requestTimeout = 20000;
  server.headersTimeout = 15000;
  const actualPort = await listenOnAvailablePort(server, port, allowPortFallback);
  logger.info(`[app] painel local iniciado em http://${HOST}:${actualPort}`);
  return { engine, server, oauth, getUrl: () => `http://${HOST}:${actualPort}`,
    close() {
      if (closing) return closing;
      lifetime.abort();
      closing = (async () => {
        await Promise.allSettled([engine.stop(), oauth.close(), modelManager.close(), audioTest, configWrite]);
        for (const client of clients) client.end();
        clients.clear();
        await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
      })();
      return closing;
    },
  };
}

async function listenOnAvailablePort(server, preferredPort, allowPortFallback) {
  for (let attempt = 0; attempt < (allowPortFallback ? 20 : 1); attempt++) {
    try {
      return await new Promise((resolve, reject) => {
        const error = reason => { server.off("listening", ready); reject(reason); };
        const ready = () => { server.off("error", error); resolve(server.address().port); };
        server.once("error", error);
        server.once("listening", ready);
        server.listen(preferredPort + attempt, HOST);
      });
    } catch (error) {
      if (error.code !== "EADDRINUSE") throw error;
      if (!allowPortFallback) throw new Error(`A porta local ${preferredPort} ja esta em uso. Reabra o aplicativo para escolher outra porta.`, { cause: error });
    }
  }
  throw new Error("Nao foi possivel encontrar uma porta local livre.");
}

async function main() {
  const startedAt = performance.now();
  console.log(`[boot] iniciando backend local (Node ${process.version}).`);
  const argv = process.argv.slice(2);
  const argument = argv.find(arg => arg.startsWith("--panel-port="))?.split("=")[1];
  const port = Number(argument ?? process.env.BOT_APP_PORT ?? 3030);
  // Tauri waits on the port it selected. Silently changing ports would leave it
  // waiting for a backend that is already running at a different address.
  const app = await createAppServer({ port, argv, allowPortFallback: process.env.BOT_DESKTOP_RUNTIME !== "tauri" });
  console.log(`[boot] painel pronto em ${app.getUrl()} (${Math.round(performance.now() - startedAt)} ms).`);
  let exiting = false;
  const shutdown = async () => {
    if (exiting) return;
    exiting = true;
    await app.close();
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  if (process.env.BOT_DESKTOP_RUNTIME === "tauri") {
    process.stdin.resume();
    process.stdin.on("data", chunk => { if (chunk.toString().includes("shutdown")) void shutdown(); });
    process.stdin.once("end", shutdown);
  }
  const parentPid = Number(process.env.BOT_DESKTOP_PARENT_PID);
  if (parentPid > 0) {
    const timer = setInterval(() => {
      try { process.kill(parentPid, 0); } catch { void shutdown(); }
    }, 1000);
    timer.unref();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(filename)) {
  main().catch(error => { console.error("[fatal]", error.stack ?? error.message); process.exit(1); });
}

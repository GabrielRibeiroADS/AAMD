import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { listAudioDevices } from "./audio-devices.js";
import { BotEngine } from "./bot-engine.js";
import { readEditableConfig, writeEditableConfig } from "./app-config-store.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_STATIC_ROOT = path.resolve(__dirname, "..", "app-ui");
const MAX_LOG_ENTRIES = 400;
const MAX_TRANSCRIPTS = 80;
const DEFAULT_HOST = "127.0.0.1";

function getPanelPort(argv) {
  const portArg = argv.find((arg) => arg.startsWith("--panel-port="));
  if (!portArg) {
    return Number.parseInt(process.env.BOT_APP_PORT ?? "3030", 10);
  }

  const value = Number.parseInt(portArg.split("=")[1], 10);
  return Number.isFinite(value) ? value : 3030;
}

function getBotArgv(argv) {
  return argv.filter((arg) => !arg.startsWith("--panel-port="));
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

function sendText(
  response,
  statusCode,
  text,
  contentType = "text/plain; charset=utf-8",
) {
  response.writeHead(statusCode, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
  });
  response.end(text);
}

function getMimeType(filePath) {
  if (filePath.endsWith(".html")) {
    return "text/html; charset=utf-8";
  }
  if (filePath.endsWith(".css")) {
    return "text/css; charset=utf-8";
  }
  if (filePath.endsWith(".js")) {
    return "application/javascript; charset=utf-8";
  }
  if (filePath.endsWith(".json")) {
    return "application/json; charset=utf-8";
  }
  return "application/octet-stream";
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let body = "";

    request.on("data", (chunk) => {
      body += chunk.toString();
      if (body.length > 1024 * 1024) {
        reject(new Error("Payload muito grande."));
      }
    });

    request.on("end", () => {
      if (!body.trim()) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("JSON invalido enviado para a API."));
      }
    });

    request.on("error", reject);
  });
}

function createEventBus() {
  const clients = new Set();

  return {
    add(response) {
      clients.add(response);
    },
    remove(response) {
      clients.delete(response);
    },
    closeAll() {
      for (const client of clients) {
        try {
          client.end();
        } catch {}
      }
      clients.clear();
    },
    broadcast(eventName, payload) {
      const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
      for (const client of clients) {
        client.write(data);
      }
    },
  };
}

async function serveStaticFile(staticRoot, requestPath, response) {
  const normalizedPath = requestPath === "/" ? "/index.html" : requestPath;
  const targetPath = path.normalize(
    path.join(staticRoot, normalizedPath.replace(/^\/+/, "")),
  );

  if (!targetPath.startsWith(staticRoot)) {
    sendText(response, 403, "Acesso negado.");
    return;
  }

  if (!fs.existsSync(targetPath)) {
    sendText(response, 404, "Arquivo nao encontrado.");
    return;
  }

  const content = await fsp.readFile(targetPath);
  sendText(response, 200, content, getMimeType(targetPath));
}

export async function createAppServer({
  port = 3030,
  argv = [],
  baseDir = process.cwd(),
  staticRoot = DEFAULT_STATIC_ROOT,
  onAuthUrl,
} = {}) {
  const engine = new BotEngine({
    argv: getBotArgv(argv),
  });
  const events = createEventBus();
  const logs = [];
  const transcripts = [];
  let lastAuthUrl = null;

  function pushLog(entry) {
    logs.push(entry);
    while (logs.length > MAX_LOG_ENTRIES) {
      logs.shift();
    }
    events.broadcast("log", entry);
  }

  function pushSystemLog(level, message) {
    pushLog({
      timestamp: new Date().toISOString(),
      level,
      message,
    });
  }

  engine.on("log", (entry) => {
    pushLog(entry);
  });

  engine.on("status", (status) => {
    events.broadcast("status", status);
  });

  engine.on("transcript", (payload) => {
    transcripts.unshift(payload);
    while (transcripts.length > MAX_TRANSCRIPTS) {
      transcripts.pop();
    }
    events.broadcast("transcript", payload);
  });

  engine.on("activity", (payload) => {
    events.broadcast("activity", payload);
  });

  engine.on("trigger", (payload) => {
    events.broadcast("trigger", payload);
  });

  engine.on("auth-url", (payload) => {
    lastAuthUrl = payload.url;
    onAuthUrl?.(payload.url);
    events.broadcast("auth-url", payload);
  });

  engine.on("error", (error) => {
    pushSystemLog("error", `[fatal] ${error.message}`);
  });

  const server = http.createServer(async (request, response) => {
    try {
      const requestUrl = new URL(
        request.url ?? "/",
        `http://${request.headers.host ?? `127.0.0.1:${port}`}`,
      );

      if (request.method === "GET" && requestUrl.pathname === "/api/status") {
        sendJson(response, 200, {
          status: engine.getStatus(),
          authUrl: lastAuthUrl,
        });
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/logs") {
        sendJson(response, 200, {
          logs,
        });
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/transcripts") {
        sendJson(response, 200, {
          transcripts,
        });
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/config") {
        const config = await readEditableConfig(baseDir);
        sendJson(response, 200, config);
        return;
      }

      if (request.method === "PUT" && requestUrl.pathname === "/api/config") {
        const payload = await readJsonBody(request);
        const savedConfig = await writeEditableConfig(payload, baseDir);
        sendJson(response, 200, {
          config: savedConfig,
          restartRequired: engine.getStatus().running,
        });
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/audio-devices") {
        const result = await listAudioDevices();
        sendJson(response, 200, result);
        return;
      }

      if (request.method === "POST" && requestUrl.pathname === "/api/start") {
        const status = await engine.start();
        sendJson(response, 200, {
          ok: true,
          status,
        });
        return;
      }

      if (request.method === "POST" && requestUrl.pathname === "/api/stop") {
        const status = await engine.stop();
        sendJson(response, 200, {
          ok: true,
          status,
        });
        return;
      }

      if (request.method === "POST" && requestUrl.pathname === "/api/oauth/reset") {
        const config = await readEditableConfig(baseDir);
        const tokenPath = path.resolve(baseDir, config.settings.youtubeTokenPath);

        if (fs.existsSync(tokenPath)) {
          await fsp.unlink(tokenPath);
        }

        lastAuthUrl = null;
        sendJson(response, 200, {
          ok: true,
          tokenPath,
        });
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/events") {
        response.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        });

        response.write(
          `event: status\ndata: ${JSON.stringify(engine.getStatus())}\n\n`,
        );
        response.write(
          `event: snapshot\ndata: ${JSON.stringify({ logs, authUrl: lastAuthUrl })}\n\n`,
        );

        events.add(response);

        request.on("close", () => {
          events.remove(response);
        });
        return;
      }

      await serveStaticFile(staticRoot, requestUrl.pathname, response);
    } catch (error) {
      sendJson(response, 500, {
        error: error.message,
      });
    }
  });

  const actualPort = await listenOnAvailablePort(server, port);
  if (actualPort !== port) {
    pushSystemLog(
      "warn",
      `[app] porta ${port} ocupada, usando http://${DEFAULT_HOST}:${actualPort}`,
    );
  }

  pushSystemLog("info", `[app] painel local iniciado em http://${DEFAULT_HOST}:${actualPort}`);

  return {
    engine,
    server,
    getUrl() {
      return `http://${DEFAULT_HOST}:${actualPort}`;
    },
    async close() {
      try {
        await engine.stop();
      } catch {}

      events.closeAll();

      await new Promise((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}

function listenOnce(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off("listening", onListening);
      reject(error);
    };

    const onListening = () => {
      server.off("error", onError);
      resolve(port);
    };

    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, DEFAULT_HOST);
  });
}

async function listenOnAvailablePort(server, preferredPort, maxAttempts = 20) {
  let candidatePort = preferredPort;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await listenOnce(server, candidatePort);
    } catch (error) {
      if (error.code !== "EADDRINUSE") {
        throw error;
      }

      candidatePort += 1;
    }
  }

  throw new Error(
    `Nao foi possivel encontrar uma porta livre a partir de ${preferredPort}.`,
  );
}

async function main() {
  const port = getPanelPort(process.argv.slice(2));
  await createAppServer({
    port,
    argv: process.argv.slice(2),
    baseDir: process.cwd(),
  });
}

main().catch((error) => {
  console.error("[fatal] falha ao iniciar o painel local.");
  console.error(error.stack ?? error.message);
  process.exit(1);
});

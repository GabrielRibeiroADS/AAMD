import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";

import { listAudioDevices } from "./audio-devices.js";
import { BotEngine } from "./bot-engine.js";
import { readEditableConfig, writeEditableConfig } from "./app-config-store.js";

const STATIC_ROOT = path.join(process.cwd(), "app-ui");
const MAX_LOG_ENTRIES = 400;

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

function sendText(response, statusCode, text, contentType = "text/plain; charset=utf-8") {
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
      } catch (error) {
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
    broadcast(eventName, payload) {
      const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
      for (const client of clients) {
        client.write(data);
      }
    },
  };
}

async function serveStaticFile(requestPath, response) {
  const normalizedPath = requestPath === "/" ? "/index.html" : requestPath;
  const targetPath = path.normalize(
    path.join(STATIC_ROOT, normalizedPath.replace(/^\/+/, "")),
  );

  if (!targetPath.startsWith(STATIC_ROOT)) {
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

async function main() {
  const port = getPanelPort(process.argv.slice(2));
  const engine = new BotEngine({
    argv: getBotArgv(process.argv.slice(2)),
  });
  const events = createEventBus();
  const logs = [];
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

      if (request.method === "GET" && requestUrl.pathname === "/api/config") {
        const config = await readEditableConfig();
        sendJson(response, 200, config);
        return;
      }

      if (request.method === "PUT" && requestUrl.pathname === "/api/config") {
        const payload = await readJsonBody(request);
        const savedConfig = await writeEditableConfig(payload);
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
        const config = await readEditableConfig();
        const tokenPath = path.resolve(process.cwd(), config.settings.youtubeTokenPath);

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

        response.write(`event: status\ndata: ${JSON.stringify(engine.getStatus())}\n\n`);
        response.write(
          `event: snapshot\ndata: ${JSON.stringify({ logs, authUrl: lastAuthUrl })}\n\n`,
        );

        events.add(response);

        request.on("close", () => {
          events.remove(response);
        });
        return;
      }

      await serveStaticFile(requestUrl.pathname, response);
    } catch (error) {
      sendJson(response, 500, {
        error: error.message,
      });
    }
  });

  server.listen(port, "127.0.0.1", () => {
    pushSystemLog(
      "info",
      `[app] painel local iniciado em http://127.0.0.1:${port}`,
    );
  });
}

main().catch((error) => {
  console.error("[fatal] falha ao iniciar o painel local.");
  console.error(error.stack ?? error.message);
  process.exit(1);
});

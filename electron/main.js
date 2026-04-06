import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";

import { app, BrowserWindow, dialog, shell } from "electron";

import { createAppServer } from "../src/app-server.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow = null;
let appServer = null;
let shutdownPromise = null;

function getDesktopPort() {
  const parsed = Number.parseInt(process.env.BOT_APP_PORT ?? "3030", 10);
  return Number.isFinite(parsed) ? parsed : 3030;
}

async function createWindow() {
  const port = getDesktopPort();
  const existingUrl = await findRunningPanelUrl(port);

  if (!existingUrl) {
    appServer = await createAppServer({
      port,
      argv: process.argv.slice(1),
      baseDir: path.resolve(__dirname, ".."),
      staticRoot: path.resolve(__dirname, "..", "app-ui"),
      onAuthUrl(authUrl) {
        void shell.openExternal(authUrl);
        },
      });
  }

  const appUrl = existingUrl ?? appServer.getUrl();

  mainWindow = new BrowserWindow({
    width: 1460,
    height: 980,
    minWidth: 1100,
    minHeight: 760,
    backgroundColor: "#08111f",
    show: false,
    autoHideMenuBar: true,
    title: "Live Trigger Desk",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.js"),
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(appUrl);
}

async function shutdownAppServer() {
  if (!appServer) {
    return;
  }

  if (shutdownPromise) {
    return shutdownPromise;
  }

  shutdownPromise = appServer
    .close()
    .catch(() => {})
    .finally(() => {
      appServer = null;
      shutdownPromise = null;
    });

  return shutdownPromise;
}

app.whenReady().then(async () => {
  try {
    await createWindow();
  } catch (error) {
    await dialog.showMessageBox({
      type: "error",
      title: "Falha ao abrir o Live Trigger Desk",
      message: error.message,
    });
    app.quit();
    return;
  }

  app.on("activate", async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      try {
        await createWindow();
      } catch (error) {
        await dialog.showMessageBox({
          type: "error",
          title: "Falha ao abrir o Live Trigger Desk",
          message: error.message,
        });
      }
    }
  });
});

app.on("window-all-closed", async () => {
  if (process.platform !== "darwin") {
    await shutdownAppServer();
    app.quit();
  }
});

app.on("before-quit", async () => {
  await shutdownAppServer();
});

function pingStatus(url) {
  return new Promise((resolve) => {
    const request = http.get(`${url}/api/status`, (response) => {
      response.resume();
      resolve(response.statusCode === 200);
    });

    request.on("error", () => resolve(false));
    request.setTimeout(700, () => {
      request.destroy();
      resolve(false);
    });
  });
}

async function findRunningPanelUrl(port) {
  const url = `http://127.0.0.1:${port}`;
  const reachable = await pingStatus(url);
  return reachable ? url : null;
}

process.on("unhandledRejection", async (error) => {
  await dialog.showMessageBox({
    type: "error",
    title: "Erro inesperado",
    message: error?.message ?? String(error),
  });
});

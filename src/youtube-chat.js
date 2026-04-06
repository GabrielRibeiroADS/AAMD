import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";

import { google } from "googleapis";

const YOUTUBE_SCOPES = ["https://www.googleapis.com/auth/youtube.force-ssl"];

export class YouTubeChatClient {
  constructor({ credentialsPath, tokenPath, oauthPort, logger, onAuthUrl }) {
    this.credentialsPath = credentialsPath;
    this.tokenPath = tokenPath;
    this.oauthPort = oauthPort;
    this.logger = logger ?? {
      info(message) {
        console.log(message);
      },
    };
    this.onAuthUrl = onAuthUrl ?? null;
    this.oauth2Client = null;
    this.youtube = null;
    this.liveChatId = null;
  }

  async initialize() {
    const credentialsRaw = await fsp.readFile(this.credentialsPath, "utf8");
    const credentials = JSON.parse(credentialsRaw);
    const clientConfig = credentials.installed ?? credentials.web;

    if (!clientConfig) {
      throw new Error(
        "Credenciais OAuth invalidas. Use um JSON do tipo Desktop app do Google Cloud.",
      );
    }

    const redirectUri = `http://127.0.0.1:${this.oauthPort}/oauth2callback`;
    this.oauth2Client = new google.auth.OAuth2(
      clientConfig.client_id,
      clientConfig.client_secret,
      redirectUri,
    );

    await this.loadOrCreateToken();

    this.youtube = google.youtube({
      version: "v3",
      auth: this.oauth2Client,
    });

    this.liveChatId = await this.resolveLiveChatId();
  }

  async loadOrCreateToken() {
    if (fs.existsSync(this.tokenPath)) {
      const token = JSON.parse(await fsp.readFile(this.tokenPath, "utf8"));
      this.oauth2Client.setCredentials(token);
      return;
    }

    this.logger.info("[oauth] token nao encontrado, iniciando autenticacao...");
    const code = await this.waitForOAuthCode();
    const { tokens } = await this.oauth2Client.getToken(code);

    this.oauth2Client.setCredentials(tokens);
    await fsp.mkdir(path.dirname(this.tokenPath), { recursive: true });
    await fsp.writeFile(this.tokenPath, JSON.stringify(tokens, null, 2));
    this.logger.info(`[oauth] token salvo em ${this.tokenPath}`);
  }

  waitForOAuthCode() {
    return new Promise((resolve, reject) => {
      let settled = false;

      const server = http.createServer((request, response) => {
        const url = new URL(
          request.url ?? "/",
          `http://127.0.0.1:${this.oauthPort}`,
        );

        if (url.pathname !== "/oauth2callback") {
          response.statusCode = 404;
          response.end("Rota invalida.");
          return;
        }

        const code = url.searchParams.get("code");
        if (!code) {
          response.statusCode = 400;
          response.end("Codigo OAuth ausente.");
          return;
        }

        response.end(
          "Autorizacao concluida. Pode fechar esta aba e voltar ao terminal.",
        );

        settled = true;
        resolve(code);
        setImmediate(() => server.close());
      });

      server.on("error", reject);

      server.listen(this.oauthPort, "127.0.0.1", () => {
        const authUrl = this.oauth2Client.generateAuthUrl({
          access_type: "offline",
          prompt: "consent",
          scope: YOUTUBE_SCOPES,
        });

        this.logger.info("[oauth] abra esta URL no navegador e autorize a conta:");
        this.logger.info(authUrl);
        this.onAuthUrl?.(authUrl);
      });

      const timeout = setTimeout(() => {
        if (!settled) {
          server.close();
          reject(
            new Error(
              "Timeout aguardando o callback OAuth. Tente novamente.",
            ),
          );
        }
      }, 5 * 60 * 1000);

      server.on("close", () => {
        clearTimeout(timeout);
      });
    });
  }

  async resolveLiveChatId() {
    const response = await this.youtube.liveBroadcasts.list({
      part: ["snippet", "status"],
      broadcastType: "all",
      mine: true,
      maxResults: 50,
    });

    const broadcasts = response.data.items ?? [];
    const activeBroadcast =
      broadcasts.find(
        (item) =>
          item.status?.lifeCycleStatus === "live" && item.snippet?.liveChatId,
      ) ??
      broadcasts.find(
        (item) =>
          item.status?.lifeCycleStatus === "liveStarting" &&
          item.snippet?.liveChatId,
      ) ??
      broadcasts.find(
        (item) =>
          item.status?.lifeCycleStatus === "testing" && item.snippet?.liveChatId,
      );

    if (!activeBroadcast?.snippet?.liveChatId) {
      const summary = broadcasts
        .map(
          (item) =>
            `${item.id}:${item.status?.lifeCycleStatus ?? "sem-status"}:${
              item.snippet?.title ?? "sem-titulo"
            }`,
        )
        .join(" | ");

      throw new Error(
        `Nenhuma live ativa com chat encontrada na conta autenticada. Lives vistas: ${summary || "nenhuma"}`,
      );
    }

    this.logger.info(
      `[youtube] live encontrada: ${activeBroadcast.id} status=${activeBroadcast.status?.lifeCycleStatus ?? "desconhecido"}`,
    );
    return activeBroadcast.snippet.liveChatId;
  }

  async sendMessage(messageText) {
    if (!this.liveChatId) {
      this.liveChatId = await this.resolveLiveChatId();
    }

    try {
      await this.insertMessage(this.liveChatId, messageText);
    } catch (error) {
      if (this.isRecoverableChatError(error)) {
        this.logger.info("[youtube] renovando liveChatId e tentando novamente...");
        this.liveChatId = await this.resolveLiveChatId();
        await this.insertMessage(this.liveChatId, messageText);
        return;
      }

      throw error;
    }
  }

  async insertMessage(liveChatId, messageText) {
    await this.youtube.liveChatMessages.insert({
      part: ["snippet"],
      requestBody: {
        snippet: {
          liveChatId,
          type: "textMessageEvent",
          textMessageDetails: {
            messageText,
          },
        },
      },
    });
  }

  isRecoverableChatError(error) {
    const status = error?.code ?? error?.response?.status;
    return status === 400 || status === 404;
  }
}

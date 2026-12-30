import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import { randomBytes } from "node:crypto";

import { abortError } from "./process-utils.js";
import { readToken, writeToken } from "./token-store.js";
import { youtubeErrorInfo } from "./youtube-errors.js";

const YOUTUBE_SCOPES = ["https://www.googleapis.com/auth/youtube.force-ssl"];

export class YouTubeChatClient {
  constructor({ credentialsPath, tokenPath, oauthPort = 0, logger, onAuthUrl, signal, clientId, clientSecret }) {
    this.credentialsPath = credentialsPath;
    this.tokenPath = tokenPath;
    this.oauthPort = oauthPort;
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.controller = new AbortController();
    this.signal = AbortSignal.any([this.controller.signal, ...(signal ? [signal] : [])]);
    this.logger = logger ?? {
      info(message) {
        console.log(message);
      },
    };
    this.onAuthUrl = onAuthUrl ?? null;
    this.oauth2Client = null;
    this.youtube = null;
    this.liveChatId = null;
    this.tokenWritePromise = Promise.resolve();
  }

  async initialize() {
    await this.authorize();
    this.liveChatId = await this.resolveLiveChatId();
  }

  async authorize({ interactive = true } = {}) {
    this.signal.throwIfAborted();
    let clientConfig = null;
    if (fs.existsSync(this.credentialsPath)) {
      const credentialsRaw = await fsp.readFile(this.credentialsPath, "utf8");
      const credentials = JSON.parse(credentialsRaw);
      clientConfig = credentials.installed ?? credentials.web;
    } else if (this.clientId ?? process.env.GOOGLE_OAUTH_CLIENT_ID) {
      clientConfig = {
        client_id: this.clientId ?? process.env.GOOGLE_OAUTH_CLIENT_ID,
        client_secret: this.clientSecret ?? process.env.GOOGLE_OAUTH_CLIENT_SECRET ?? "",
      };
    }

    if (!clientConfig?.client_id) {
      throw new Error(
        "A integracao Google nao foi configurada nesta distribuicao. O responsavel pelo app deve fornecer o OAuth Client Desktop.",
      );
    }

    // Loading the top-level Google SDK eagerly loads every API before the panel
    // can listen. Only load YouTube, and only when a connection is requested.
    const { auth, youtube } = await import("googleapis/build/src/apis/youtube/index.js");
    this.signal.throwIfAborted();
    const redirectUri = `http://127.0.0.1:${this.oauthPort}/oauth2callback`;
    this.oauth2Client = new auth.OAuth2(
      clientConfig.client_id,
      clientConfig.client_secret,
      redirectUri,
    );
    this.oauth2Client.transporter.defaults = {
      ...this.oauth2Client.transporter.defaults, timeout: 15000, signal: this.signal, retry: false,
    };
    this.oauth2Client.on("tokens", (tokens) => {
      this.tokenWritePromise = this.tokenWritePromise
        .then(() => this.persistTokens(tokens))
        .catch((error) => {
          this.logger.error?.(`[oauth] nao foi possivel atualizar o token salvo: ${error.message}`);
        });
    });

    await this.loadOrCreateToken({ interactive });
    this.signal.throwIfAborted();

    this.youtube = youtube({
      version: "v3",
      auth: this.oauth2Client,
    });
  }

  async loadOrCreateToken({ interactive = true } = {}) {
    const token = await readToken(this.tokenPath);
    if (token) {
      this.oauth2Client.setCredentials(token);
      // Also migrate legacy plain-text credentials to the current protected store.
      if (["win32", "linux"].includes(process.platform)) await this.persistTokens(token);
      return;
    }

    if (!interactive) throw new Error("Conecte sua conta Google primeiro.");

    this.logger.info("[oauth] token nao encontrado, iniciando autenticacao...");
    const { code, codeVerifier } = await this.waitForOAuthCode();
    const { tokens } = await this.oauth2Client.getToken({ code, codeVerifier });
    this.signal.throwIfAborted();
    this.oauth2Client.setCredentials(tokens);
    await this.tokenWritePromise;
    await this.persistTokens(tokens);
    this.logger.info(`[oauth] token salvo em ${this.tokenPath}`);
  }

  async persistTokens(tokens) {
    this.signal.throwIfAborted();
    const existing = await readToken(this.tokenPath) ?? {};
    this.signal.throwIfAborted();
    await writeToken(this.tokenPath, { ...existing, ...tokens });
  }

  async waitForOAuthCode() {
    const { codeVerifier, codeChallenge } =
      await this.oauth2Client.generateCodeVerifierAsync();
    const expectedState = randomBytes(32).toString("base64url");

    return new Promise((resolve, reject) => {
      let settled = false;
      this.signal.throwIfAborted();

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

        if (settled || this.signal.aborted || request.method !== "GET") {
          response.writeHead(400).end("Esta tentativa de login foi encerrada.");
          return;
        }
        if (url.searchParams.get("state") !== expectedState) {
          response.writeHead(400).end("Estado OAuth invalido.");
          return;
        }
        const oauthError = url.searchParams.get("error");
        if (oauthError) {
          response.statusCode = 400;
          response.end("A autorizacao foi cancelada. Pode fechar esta aba.");
          settled = true;
          reject(new Error(`O Google recusou a autorizacao: ${oauthError}`));
          setImmediate(() => server.close());
          return;
        }

        const code = url.searchParams.get("code");
        if (!code) {
          response.statusCode = 400;
          response.end("Codigo OAuth ausente.");
          return;
        }

        response.setHeader("Content-Type", "text/html; charset=utf-8");
        response.end("<!doctype html><meta charset=utf-8><title>Autorizacao recebida</title><h1>Autorizacao recebida</h1><p>Volte ao aplicativo para acompanhar a verificacao da conta. Pode fechar esta aba.</p>");

        settled = true;
        resolve({ code, codeVerifier });
        setImmediate(() => server.close());
      });

      const cancel = () => {
        settled = true;
        reject(abortError());
        server.close();
        server.closeAllConnections();
      };
      this.signal.addEventListener("abort", cancel, { once: true });
      server.on("error", (error) => {
        settled = true;
        clearTimeout(timeout);
        this.signal.removeEventListener("abort", cancel);
        reject(error.code === "EADDRINUSE" ? new Error("A porta de login esta ocupada. Use Porta OAuth = 0 no modo Avancado.") : error);
      });

      server.listen(this.oauthPort, "127.0.0.1", () => {
        if (this.signal.aborted) { cancel(); return; }
        this.oauth2Client.redirectUri = `http://127.0.0.1:${server.address().port}/oauth2callback`;
        const authUrl = this.oauth2Client.generateAuthUrl({
          access_type: "offline",
          prompt: "consent",
          scope: YOUTUBE_SCOPES,
          state: expectedState,
          code_challenge: codeChallenge,
          code_challenge_method: "S256",
        });

        this.logger.info("[oauth] abra esta URL no navegador e autorize a conta:");
        this.onAuthUrl?.(authUrl);
      });

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          server.close();
          server.closeAllConnections();
          reject(
            new Error(
              "Timeout aguardando o callback OAuth. Tente novamente.",
            ),
          );
        }
      }, 5 * 60 * 1000);

      server.on("close", () => {
        clearTimeout(timeout);
        this.signal.removeEventListener("abort", cancel);
      });
    });
  }

  async getAccountSummary() {
    if (!this.youtube) {
      throw new Error("Cliente do YouTube ainda nao foi autorizado.");
    }

    const response = await this.youtube.channels.list({
      part: ["snippet"],
      mine: true,
      maxResults: 1,
    }, { signal: this.signal, timeout: 15000, retry: false });
    const channel = response.data.items?.[0];
    return {
      channelId: channel?.id ?? null,
      channelTitle: channel?.snippet?.title ?? "Conta Google conectada",
    };
  }

  async resolveLiveChatId() {
    const response = await this.youtube.liveBroadcasts.list({
      part: ["snippet", "status"],
      broadcastType: "all",
      mine: true,
      maxResults: 50,
    }, { signal: this.signal, timeout: 15000, retry: false });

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
      const hasLive = broadcasts.some(item =>
        ["live", "liveStarting", "testing"].includes(item.status?.lifeCycleStatus));
      throw new Error(hasLive
        ? "A live foi encontrada, mas o chat ainda não está disponível. Confira se o chat está ativado e tente novamente."
        : "Não encontramos uma live ativa no canal conectado. Confira a conta e inicie a transmissão ou escolha “Só simular” em Configurações.");
    }

    this.logger.info(
      `[youtube] live encontrada: ${activeBroadcast.id} status=${activeBroadcast.status?.lifeCycleStatus ?? "desconhecido"}`,
    );
    return activeBroadcast.snippet.liveChatId;
  }

  async sendMessage(messageText, { signal = this.signal } = {}) {
    signal.throwIfAborted();
    if (!this.liveChatId) {
      this.liveChatId = await this.resolveLiveChatId();
    }

    try {
      await this.insertMessage(this.liveChatId, messageText, signal);
    } catch (error) {
      if (this.isRecoverableChatError(error)) {
        this.logger.info("[youtube] renovando liveChatId e tentando novamente...");
        this.liveChatId = await this.resolveLiveChatId();
        signal.throwIfAborted();
        await this.insertMessage(this.liveChatId, messageText, signal);
        return;
      }

      throw error;
    }
  }

  async insertMessage(liveChatId, messageText, signal = this.signal) {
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
    }, { signal, timeout: 15000, retry: false });
  }

  isRecoverableChatError(error) {
    return youtubeErrorInfo(error).reason === "liveChatNotFound";
  }

  async close() {
    this.controller.abort();
    await this.tokenWritePromise;
  }
}

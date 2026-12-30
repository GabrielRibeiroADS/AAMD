import fs from "node:fs";
import path from "node:path";
import { loadEnvironment } from "./config.js";
import { YouTubeChatClient } from "./youtube-chat.js";
import { youtubeErrorInfo } from "./youtube-errors.js";
import { deleteToken } from "./token-store.js";

export function youtubeOptions(baseDir) {
  const env = loadEnvironment(baseDir);
  return {
    credentialsPath: path.resolve(baseDir, env.YOUTUBE_CLIENT_SECRET_PATH || "credentials/google-oauth-client.json"),
    tokenPath: path.resolve(baseDir, env.YOUTUBE_TOKEN_PATH || "credentials/google-token.json"),
    clientId: env.GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
    oauthPort: Number(env.YOUTUBE_OAUTH_PORT || 0),
  };
}

export class OAuthCoordinator {
  constructor({ baseDir, onStatus = () => {}, onAuthUrl = () => {}, logger = console,
    configProvider = () => youtubeOptions(baseDir),
    createClient = options => new YouTubeChatClient(options) }) {
    Object.assign(this, { baseDir, onStatus, onAuthUrl, logger, configProvider, createClient });
    this.state = { status: "disconnected", message: "Conecte sua conta Google.", channelTitle: null };
    this.run = null;
    this.lastAuthUrl = null;
  }

  update(partial) {
    this.state = { ...this.state, ...partial };
    this.onStatus(this.status());
  }

  status() {
    const options = this.configProvider();
    const credentialsConfigured = fs.existsSync(options.credentialsPath) || Boolean(options.clientId);
    const tokenExists = fs.existsSync(options.tokenPath);
    if (!this.run && this.state.status !== "error") {
      if (!tokenExists) this.state = { status: "disconnected", channelTitle: null,
        message: credentialsConfigured ? "Pronto para conectar sua conta Google." : "Abra Como usar para criar seu projeto e configurar o OAuth JSON em Configurações → Avançado." };
      else if (this.state.status !== "connected") this.state = { status: "saved", channelTitle: null,
        message: "Ha uma autorizacao salva. Clique em Verificar conta para validar o acesso." };
    }
    return { ...this.state, credentialsConfigured, tokenExists, authUrl: this.lastAuthUrl };
  }

  start({ reconnect = false, verify = false } = {}) {
    if (this.run) return this.status();
    const run = { controller: new AbortController(), client: null, promise: null };
    this.run = run;
    this.lastAuthUrl = null;
    this.update({ status: "starting", message: verify ? "Verificando acesso ao YouTube..." : "Preparando o login do Google...", channelTitle: null });
    run.promise = (async () => {
      const options = this.configProvider();
      if (reconnect) await deleteToken(options.tokenPath);
      run.controller.signal.throwIfAborted();
      run.client = this.createClient({ ...options, logger: this.logger, signal: run.controller.signal,
        onAuthUrl: url => {
          if (this.run !== run || run.controller.signal.aborted) return;
          this.lastAuthUrl = url;
          this.onAuthUrl(url);
          this.update({ status: "waiting", message: "Abra o Google, escolha a conta e confirme a autorizacao." });
        } });
      await run.client.authorize({ interactive: !verify });
      run.controller.signal.throwIfAborted();
      const account = await run.client.getAccountSummary();
      run.controller.signal.throwIfAborted();
      if (!account.channelId) throw new Error("A conta autorizada nao tem um canal do YouTube. Crie um canal ou conecte a conta correta.");
      this.lastAuthUrl = null;
      this.update({ status: "connected", message: `Conectado ao canal ${account.channelTitle}.`, channelTitle: account.channelTitle });
    })().catch(error => {
      if (this.run !== run || run.controller.signal.aborted) return;
      this.lastAuthUrl = null;
      const message = youtubeErrorInfo(error).message;
      this.update({ status: "error", message, channelTitle: null });
      this.logger.error?.(`[oauth] ${message}`);
    }).finally(async () => {
      await run.client?.close?.();
      if (this.run === run) { this.run = null; this.onStatus(this.status()); }
    });
    return this.status();
  }

  async cancel() {
    const run = this.run;
    if (run) {
      run.controller.abort();
      await run.client?.close?.();
      await run.promise;
    }
    this.lastAuthUrl = null;
    this.update({ status: "disconnected", channelTitle: null, message: "Login cancelado." });
    return this.status();
  }

  async reset() {
    await this.cancel();
    const { tokenPath } = this.configProvider();
    await deleteToken(tokenPath);
    this.update({ status: "disconnected", channelTitle: null, message: "Autorizacao removida deste dispositivo." });
    return this.status();
  }

  async close() { await this.cancel(); }
}

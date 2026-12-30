import { EventEmitter } from "node:events";
import { ChatDispatcher } from "./chat-dispatcher.js";
import { loadAppConfig } from "./config.js";
import { RuleEngine } from "./rules.js";
import { createFfmpegOpenAiSource } from "./transcript-sources/ffmpeg-openai-source.js";
import { createFfmpegWhisperCppLiveSource } from "./transcript-sources/ffmpeg-whispercpp-live-source.js";
import { createFfmpegWhisperCppSource } from "./transcript-sources/ffmpeg-whispercpp-source.js";
import { createStdinSource } from "./transcript-sources/stdin-source.js";
import { YouTubeChatClient } from "./youtube-chat.js";
import { youtubeErrorInfo } from "./youtube-errors.js";

function createTranscriptSource(config, { interactive = true } = {}) {
  if (config.source === "stdin") return createStdinSource({ interactive });
  if (config.source === "ffmpeg-openai") return createFfmpegOpenAiSource(config.audio);
  const options = { audio: config.audio, whisper: config.whisper };
  if (config.source === "ffmpeg-whispercpp") return createFfmpegWhisperCppSource(options);
  if (config.source === "ffmpeg-whispercpp-live") return createFfmpegWhisperCppLiveSource(options);
  throw new Error(`Fonte de transcricao desconhecida: ${config.source}.`);
}

export class BotEngine extends EventEmitter {
  constructor({ argv = [], baseDir = process.cwd(), interactive = true,
    configLoader = loadAppConfig, sourceFactory = createTranscriptSource,
    youtubeFactory = (options) => new YouTubeChatClient(options) } = {}) {
    super();
    Object.assign(this, { argv, baseDir, interactive, configLoader, sourceFactory, youtubeFactory });
    this.config = null;
    this.source = null;
    this.dispatcher = null;
    this.youtubeClient = null;
    this.session = null;
    this.startPromise = null;
    this.stopPromise = null;
    this.stopGeneration = 0;
    this.state = { status: "stopped", running: false, startedAt: null,
      lastError: null, dryRun: null, source: null, liveChatConnected: false,
      metrics: { transcripts: 0, triggers: 0, skippedSilentChunks: 0, messages: 0 } };
  }

  getStatus() {
    return { ...this.state, configSummary: this.config ? {
      source: this.config.source, dryRun: this.config.dryRun,
      audioInputFormat: this.config.audio.inputFormat,
      audioDeviceName: this.config.audio.deviceName,
      whisperModelPath: this.config.whisper.modelPath,
      whisperEngine: this.config.whisper.engine,
      rulesCount: this.config.rules.length,
    } : null };
  }

  createLogger() {
    return Object.fromEntries(["info", "warn", "error", "debug"].map((level) => [
      level, (message) => this.emit("log", { timestamp: new Date().toISOString(), level, message }),
    ]));
  }

  updateState(partial) {
    this.state = { ...this.state, ...partial };
    this.emit("status", this.getStatus());
  }

  bumpMetric(name, amount = 1) {
    this.updateState({ metrics: { ...this.state.metrics, [name]: (this.state.metrics[name] ?? 0) + amount } });
  }

  async start({ openaiKey } = {}) {
    const generation = this.stopGeneration;
    if (this.stopPromise) await this.stopPromise;
    if (generation !== this.stopGeneration) return this.getStatus();
    if (this.startPromise) return this.startPromise;
    if (this.state.running) return this.getStatus();
    if (this.session) await this.cleanup(this.session);
    if (generation !== this.stopGeneration) return this.getStatus();
    if (this.startPromise) return this.startPromise;
    const session = { controller: new AbortController(), history: [] };
    this.session = session;
    this.updateState({ status: "starting", running: false, startedAt: null,
      lastError: null, liveChatConnected: false, performance: null,
      metrics: { transcripts: 0, triggers: 0, skippedSilentChunks: 0, messages: 0 } });
    this.startPromise = this.doStart(session, openaiKey).catch(async (error) => {
      if (!session.controller.signal.aborted) this.failSession(session, error);
      await this.cleanup(session);
      if (session.failure) throw session.failure;
      return this.getStatus();
    }).finally(() => { this.startPromise = null; });
    return this.startPromise;
  }

  async doStart(session, openaiKey) {
    const logger = this.createLogger();
    const { signal } = session.controller;
    const config = await this.configLoader(this.argv, { baseDir: this.baseDir });
    if (config.source === "ffmpeg-openai") {
      if (openaiKey) config.audio.apiKey = openaiKey;
      if (!config.audio.apiKey) throw new Error("Cole sua chave em Configurações → Avançado → OpenAI ou selecione Whisper local.");
    }
    signal.throwIfAborted();
    this.config = config;
    session.rules = new RuleEngine(config.rules, config.commands);
    logger.info(`[boot] source=${config.source} dryRun=${config.dryRun}`);
    if (!config.dryRun) {
      session.client = this.youtubeFactory({
        ...config.youtube, logger, signal,
        onAuthUrl: (url) => {
          if (!signal.aborted) this.emit("auth-url", { url, timestamp: new Date().toISOString() });
        },
      });
      this.youtubeClient = session.client;
      await session.client.initialize();
      signal.throwIfAborted();
    }
    session.dispatcher = new ChatDispatcher({
      client: session.client, dryRun: config.dryRun,
      globalCooldownMs: config.globalCooldownMs, messageDedupeMs: config.messageDedupeMs,
      logger,
      onError: (error) => this.failSession(session, error),
      onDelivered: () => { if (this.isActive(session)) this.bumpMetric("messages"); },
    });
    this.dispatcher = session.dispatcher;
    session.source = this.sourceFactory(config, { interactive: this.interactive });
    this.source = session.source;
    this.attachSourceListeners(session, logger);
    await session.source.start({ signal });
    signal.throwIfAborted();
    this.updateState({ status: "running", running: true, startedAt: new Date().toISOString(),
      dryRun: config.dryRun, source: config.source, liveChatConnected: !config.dryRun });
    return this.getStatus();
  }

  isActive(session) {
    return this.session === session && !session.controller.signal.aborted;
  }

  failSession(session, error) {
    if (!this.isActive(session)) return;
    session.failure = error;
    session.controller.abort();
    session.dispatcher?.stop();
    const message = youtubeErrorInfo(error).message;
    this.createLogger().error(`[erro] ${message}`);
    this.updateState({ status: "error", running: false, startedAt: null,
      liveChatConnected: false, lastError: message });
    if (this.listenerCount("error")) this.emit("error", error);
    // Schedule outside source callbacks so a source can finish its current operation.
    void Promise.resolve().then(() => this.cleanup(session));
  }

  attachSourceListeners(session, logger) {
    const source = session.source;
    source.on("ready", (info) => {
      if (this.isActive(session)) logger.info(`[audio] fonte pronta: ${info.mode}`);
    });
    source.on("debug", (message) => {
      if (this.isActive(session) && this.config.verbose) logger.debug(`[audio] ${message}`);
    });
    source.on("warning", (message) => {
      if (this.isActive(session)) logger.warn(`[audio] ${message}`);
    });
    source.on("error", (error) => this.failSession(session, error));
    source.on("end", () => { if (this.isActive(session)) void this.stop(); });
    source.on("performance", (performance) => {
      if (this.isActive(session)) this.updateState({ performance });
    });
    source.on("activity", (activity) => {
      if (!this.isActive(session)) return;
      this.emit("activity", { ...activity, timestamp: new Date().toISOString() });
      if (activity.skipped) this.bumpMetric("skippedSilentChunks");
    });
    source.on("transcript", (payload) => this.handleTranscript(session, payload));
  }

  handleTranscript(session, { text, source }) {
    if (!this.isActive(session) || !this.state.running) return;
    const cleaned = String(text ?? "").trim();
    if (!cleaned) return;
    session.history.push(cleaned);
    while (session.history.length > this.config.transcriptHistorySize) session.history.shift();
    this.createLogger().info(`[transcript:${source}] ${cleaned}`);
    this.bumpMetric("transcripts");
    this.emit("transcript", { text: cleaned, source, timestamp: new Date().toISOString() });
    const direct = session.rules.findEligibleMatches(cleaned);
    const matches = [...direct, ...session.rules.findEligibleMatches(session.history.join(" "))
      .filter(match => !direct.some(item => item.rule.id === match.rule.id))];
    let consumed = false;
    for (const match of matches) {
      if (!this.isActive(session)) break;
      const payload = { ruleId: match.rule.id, matchedTrigger: match.matchedTrigger, message: match.rule.message };
      if (!session.dispatcher.enqueue(payload)) continue;
      session.rules.markFired(match.rule.id);
      consumed = true;
      this.bumpMetric("triggers");
      this.emit("trigger", { ...payload, timestamp: new Date().toISOString() });
      this.createLogger().info(`[trigger] regra=${match.rule.id}`);
      if (!this.config.allowMultipleMatchesPerChunk) break;
    }
    if (consumed) session.history.length = 0;
  }

  submitText(text) {
    if (!this.state.running || this.config?.source !== "stdin" || !this.config.dryRun) {
      throw new Error("Inicie Teste por texto com So simular para testar frases no aplicativo.");
    }
    if (typeof text !== "string" || !text.trim() || text.length > 4000) {
      throw new Error("Informe uma frase entre 1 e 4000 caracteres.");
    }
    this.session.source.submit(text);
    return this.getStatus();
  }

  stop() {
    if (this.stopPromise) return this.stopPromise;
    this.stopGeneration++;
    const session = this.session;
    if (!session) return Promise.resolve(this.getStatus());
    session.controller.abort();
    session.dispatcher?.stop();
    this.updateState({ status: "stopping", running: false, liveChatConnected: false });
    this.stopPromise = (async () => {
      await this.cleanup(session);
      await this.startPromise?.catch(() => {});
      this.updateState({ status: "stopped", running: false, startedAt: null, liveChatConnected: false });
      return this.getStatus();
    })().finally(() => { this.stopPromise = null; });
    return this.stopPromise;
  }

  cleanup(session = this.session) {
    if (!session) return Promise.resolve();
    if (session.cleanupPromise) return session.cleanupPromise;
    session.controller.abort();
    session.cleanupPromise = (async () => {
      await Promise.allSettled([
        session.dispatcher?.stop(),
        Promise.resolve().then(() => session.source?.stop?.()),
        Promise.resolve().then(() => session.client?.close?.()),
      ]);
      if (this.session === session) {
        this.source = null;
        this.dispatcher = null;
        this.youtubeClient = null;
      }
    })();
    return session.cleanupPromise;
  }
}

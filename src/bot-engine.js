import { EventEmitter } from "node:events";

import { ChatDispatcher } from "./chat-dispatcher.js";
import { loadAppConfig } from "./config.js";
import { RuleEngine } from "./rules.js";
import { createFfmpegOpenAiSource } from "./transcript-sources/ffmpeg-openai-source.js";
import { createFfmpegWhisperCppLiveSource } from "./transcript-sources/ffmpeg-whispercpp-live-source.js";
import { createFfmpegWhisperCppSource } from "./transcript-sources/ffmpeg-whispercpp-source.js";
import { createStdinSource } from "./transcript-sources/stdin-source.js";
import { YouTubeChatClient } from "./youtube-chat.js";

function createTranscriptSource(config) {
  if (config.source === "stdin") {
    return createStdinSource();
  }

  if (config.source === "ffmpeg-openai") {
    return createFfmpegOpenAiSource(config.audio);
  }

  if (config.source === "ffmpeg-whispercpp") {
    return createFfmpegWhisperCppSource({
      audio: config.audio,
      whisper: config.whisper,
    });
  }

  if (config.source === "ffmpeg-whispercpp-live") {
    return createFfmpegWhisperCppLiveSource({
      audio: config.audio,
      whisper: config.whisper,
    });
  }

  throw new Error(
    `Fonte de transcricao desconhecida: ${config.source}. Use stdin, ffmpeg-whispercpp, ffmpeg-whispercpp-live ou ffmpeg-openai.`,
  );
}

export class BotEngine extends EventEmitter {
  constructor({ argv = [] } = {}) {
    super();
    this.argv = argv;
    this.config = null;
    this.ruleEngine = null;
    this.dispatcher = null;
    this.youtubeClient = null;
    this.source = null;
    this.transcriptHistory = [];
    this.state = {
      status: "stopped",
      running: false,
      startedAt: null,
      lastError: null,
      dryRun: null,
      source: null,
      liveChatConnected: false,
      metrics: {
        transcripts: 0,
        triggers: 0,
        skippedSilentChunks: 0,
      },
    };
    this.startPromise = null;
  }

  getStatus() {
    return {
      ...this.state,
      configSummary: this.config
        ? {
            source: this.config.source,
            dryRun: this.config.dryRun,
            audioInputFormat: this.config.audio.inputFormat,
            audioDeviceName: this.config.audio.deviceName,
            whisperModelPath: this.config.whisper.modelPath,
            rulesCount: this.config.rules.length,
          }
        : null,
    };
  }

  createLogger() {
    const emit = (level, message) => {
      const entry = {
        timestamp: new Date().toISOString(),
        level,
        message,
      };

      this.emit("log", entry);
    };

    return {
      info(message) {
        emit("info", message);
      },
      warn(message) {
        emit("warn", message);
      },
      error(message) {
        emit("error", message);
      },
      debug(message) {
        emit("debug", message);
      },
    };
  }

  updateState(partialState) {
    this.state = {
      ...this.state,
      ...partialState,
    };

    this.emit("status", this.getStatus());
  }

  bumpMetric(metricName, amount = 1) {
    const metrics = {
      ...(this.state.metrics ?? {}),
      [metricName]: (this.state.metrics?.[metricName] ?? 0) + amount,
    };

    this.updateState({
      metrics,
    });
  }

  async start() {
    if (this.state.running) {
      return this.getStatus();
    }

    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = this.doStart()
      .catch(async (error) => {
        await this.cleanup();
        this.updateState({
          status: "error",
          running: false,
          lastError: error.message,
          liveChatConnected: false,
        });
        this.emit("error", error);
        throw error;
      })
      .finally(() => {
        this.startPromise = null;
      });

    return this.startPromise;
  }

  async doStart() {
    const logger = this.createLogger();

    this.updateState({
      status: "starting",
      running: false,
      startedAt: null,
      lastError: null,
      liveChatConnected: false,
      metrics: {
        transcripts: 0,
        triggers: 0,
        skippedSilentChunks: 0,
      },
    });

    this.config = await loadAppConfig(this.argv);
    this.ruleEngine = new RuleEngine(this.config.rules, this.config.commands);
    this.transcriptHistory = [];

    logger.info(`[boot] source=${this.config.source} dryRun=${this.config.dryRun}`);
    logger.info(`[boot] regras carregadas: ${this.config.rules.length}`);

    if (!this.config.dryRun) {
      this.youtubeClient = new YouTubeChatClient({
        ...this.config.youtube,
        logger,
        onAuthUrl: (authUrl) => {
          this.emit("auth-url", {
            url: authUrl,
            timestamp: new Date().toISOString(),
          });
        },
      });
      await this.youtubeClient.initialize();
    } else {
      logger.info("[boot] modo dry-run ativo, nada sera enviado ao YouTube.");
    }

    this.dispatcher = new ChatDispatcher({
      client: this.youtubeClient,
      dryRun: this.config.dryRun,
      globalCooldownMs: this.config.globalCooldownMs,
      messageDedupeMs: this.config.messageDedupeMs,
      logger,
    });

    this.source = createTranscriptSource(this.config);
    this.attachSourceListeners(logger);

    await this.source.start();

    this.updateState({
      status: "running",
      running: true,
      startedAt: new Date().toISOString(),
      dryRun: this.config.dryRun,
      source: this.config.source,
      liveChatConnected: !this.config.dryRun,
    });

    return this.getStatus();
  }

  attachSourceListeners(logger) {
    this.source.on("ready", (info) => {
      const details = [];
      if (info.deviceName) {
        details.push(`device=${info.deviceName}`);
      }
      if (info.modelPath) {
        details.push(`model=${info.modelPath}`);
      }

      const extra = details.length > 0 ? ` ${details.join(" ")}` : "";
      logger.info(`[audio] fonte pronta: ${info.mode}${extra}`);
    });

    this.source.on("debug", (message) => {
      if (this.config.verbose) {
        logger.debug(`[audio:debug] ${message}`);
      }
    });

    this.source.on("error", (error) => {
      logger.error(`[erro] ${error.message}`);
      this.emit("source-error", error);
    });

    this.source.on("activity", (activity) => {
      this.emit("activity", {
        ...activity,
        timestamp: new Date().toISOString(),
      });

      if (activity.skipped) {
        this.bumpMetric("skippedSilentChunks", 1);
      }
    });

    this.source.on("transcript", ({ text, source: sourceName }) => {
      const cleanedText = String(text ?? "").trim();
      if (!cleanedText) {
        return;
      }

      this.transcriptHistory.push(cleanedText);
      while (this.transcriptHistory.length > this.config.transcriptHistorySize) {
        this.transcriptHistory.shift();
      }

      const combinedTranscript = this.transcriptHistory.join(" ");
      logger.info(`[transcript:${sourceName}] ${cleanedText}`);
      this.bumpMetric("transcripts", 1);
      this.emit("transcript", {
        text: cleanedText,
        source: sourceName,
        timestamp: new Date().toISOString(),
      });

      const matches = this.ruleEngine.findEligibleMatches(combinedTranscript);
      if (matches.length === 0) {
        return;
      }

      for (const match of matches) {
        this.ruleEngine.markFired(match.rule.id);
        logger.info(
          `[trigger] regra=${match.rule.id} trigger="${match.matchedTrigger}"`,
        );
        this.bumpMetric("triggers", 1);
        this.emit("trigger", {
          timestamp: new Date().toISOString(),
          ruleId: match.rule.id,
          matchedTrigger: match.matchedTrigger,
          message: match.rule.message,
        });

        this.dispatcher.enqueue({
          message: match.rule.message,
          ruleId: match.rule.id,
          matchedTrigger: match.matchedTrigger,
        });

        if (!this.config.allowMultipleMatchesPerChunk) {
          break;
        }
      }
    });
  }

  async stop() {
    if (this.startPromise) {
      try {
        await this.startPromise;
      } catch {
        return this.getStatus();
      }
    }

    if (!this.state.running) {
      return this.getStatus();
    }

    this.createLogger().info("[shutdown] encerrando bot...");
    await this.cleanup();
    this.updateState({
      status: "stopped",
      running: false,
      startedAt: null,
      liveChatConnected: false,
    });
    return this.getStatus();
  }

  async cleanup() {
    try {
      this.source?.stop?.();
    } catch {}

    try {
      await this.dispatcher?.flush?.();
    } catch {}

    this.dispatcher = null;
    this.youtubeClient = null;
    this.source = null;
  }
}

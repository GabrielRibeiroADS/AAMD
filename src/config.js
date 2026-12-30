import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

import { getDefaultAudioInputFormat } from "./audio-input.js";
import { normalizeText } from "./text.js";
import { resolveToolPath, resolveWhisperServer } from "./tool-paths.js";
import { validateSettings } from "./config-validation.js";

export function loadEnvironment(baseDir = process.cwd(), environment = process.env) {
  const envPath = path.join(baseDir, ".env");
  const values = {};
  if (!fs.existsSync(envPath)) {
    return { ...environment };
  }

  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    let value = trimmed.slice(separatorIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    values[key] = value;
  }
  return { ...values, ...environment };
}

function parseArgs(argv) {
  const args = {
    source: undefined,
    dryRun: undefined,
    verbose: undefined,
  };

  for (const arg of argv) {
    if (arg.startsWith("--source=")) {
      args.source = arg.split("=")[1];
      continue;
    }

    if (arg === "--dry-run") {
      args.dryRun = true;
      continue;
    }

    if (arg === "--live") {
      args.dryRun = false;
      continue;
    }

    if (arg === "--verbose") {
      args.verbose = true;
    }
  }

  return args;
}

function toBoolean(value, fallback = false) {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["1", "true", "yes", "y", "on"].includes(normalized)) {
      return true;
    }
    if (["0", "false", "no", "n", "off"].includes(normalized)) {
      return false;
    }
  }

  return fallback;
}

function toInteger(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeRule(rule, index, defaultRuleCooldownMs) {
  if (!Array.isArray(rule.triggers) || rule.triggers.length === 0) {
    throw new Error(`A regra na posicao ${index} precisa ter ao menos um trigger.`);
  }

  if (!rule.message || typeof rule.message !== "string") {
    throw new Error(`A regra na posicao ${index} precisa ter uma mensagem.`);
  }

  const id = String(rule.id ?? `rule-${index + 1}`);
  const normalizedTriggers = rule.triggers
    .map((trigger) => normalizeText(trigger))
    .filter(Boolean);

  if (normalizedTriggers.length === 0) {
    throw new Error(`A regra "${id}" nao gerou nenhum trigger valido.`);
  }

  return {
    id,
    enabled: rule.enabled !== false,
    message: rule.message.trim(),
    triggers: [...rule.triggers],
    normalizedTriggers,
    matchMode: ["contains", "startsWith", "exact", "command"].includes(
      rule.matchMode,
    )
      ? rule.matchMode
      : "contains",
    cooldownMs: toInteger(rule.cooldownMs, defaultRuleCooldownMs),
  };
}

export async function loadAppConfig(argv = [], { baseDir = process.cwd(), environment = process.env } = {}) {
  const env = loadEnvironment(baseDir, environment);

  const args = parseArgs(argv);
  const rulesPath = path.resolve(
    baseDir,
    env.BOT_RULES_PATH ?? "config/rules.json",
  );

  if (!fs.existsSync(rulesPath)) {
    throw new Error(
      `Arquivo de regras nao encontrado em ${rulesPath}. Use config/rules.example.json como base.`,
    );
  }

  const rawConfig = JSON.parse(await fsp.readFile(rulesPath, "utf8"));
  const defaultRuleCooldownMs = toInteger(
    env.DEFAULT_RULE_COOLDOWN_MS ?? rawConfig.defaultRuleCooldownMs,
    90000,
  );

  const rules = Array.isArray(rawConfig.rules)
    ? rawConfig.rules.map((rule, index) =>
        normalizeRule(rule, index, defaultRuleCooldownMs),
      )
    : [];

  if (rules.length === 0) {
    throw new Error("Nenhuma regra valida encontrada em config/rules.json.");
  }

  const config = {
    source:
      args.source ??
      env.TRANSCRIPT_SOURCE ??
      rawConfig.source ??
      "ffmpeg-whispercpp",
    dryRun: args.dryRun ?? toBoolean(env.DRY_RUN, rawConfig.dryRun ?? true),
    verbose: args.verbose ?? toBoolean(env.VERBOSE, false),
    globalCooldownMs: toInteger(
      env.GLOBAL_COOLDOWN_MS ?? rawConfig.globalCooldownMs,
      20000,
    ),
    messageDedupeMs: toInteger(
      env.MESSAGE_DEDUPE_MS ?? rawConfig.messageDedupeMs,
      120000,
    ),
    allowMultipleMatchesPerChunk: toBoolean(
      env.ALLOW_MULTIPLE_MATCHES,
      rawConfig.allowMultipleMatchesPerChunk ?? false,
    ),
    transcriptHistorySize: toInteger(
      env.TRANSCRIPT_HISTORY_SIZE ?? rawConfig.transcriptHistorySize,
      3,
    ),
    rules,
    commands: {
      prefixes: String(env.COMMAND_PREFIXES ?? "")
        .split(/[\n,]+/)
        .map((item) => normalizeText(item))
        .filter(Boolean),
    },
    youtube: {
      clientId: env.GOOGLE_OAUTH_CLIENT_ID,
      clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
      credentialsPath: path.resolve(
        baseDir,
        env.YOUTUBE_CLIENT_SECRET_PATH ??
          "credentials/google-oauth-client.json",
      ),
      tokenPath: path.resolve(
        baseDir,
        env.YOUTUBE_TOKEN_PATH ?? "credentials/google-token.json",
      ),
      oauthPort: toInteger(env.YOUTUBE_OAUTH_PORT, 0),
    },
    audio: {
      ffmpegPath: resolveToolPath("ffmpeg", env.FFMPEG_PATH, baseDir),
      apiKey: env.OPENAI_API_KEY,
      inputFormat:
        env.AUDIO_INPUT_FORMAT ??
        getDefaultAudioInputFormat(process.platform),
      deviceName: env.AUDIO_DEVICE_NAME ?? "",
      segmentSeconds: toInteger(env.AUDIO_SEGMENT_SECONDS, 6),
      pollIntervalMs: toInteger(env.AUDIO_POLL_INTERVAL_MS, 1200),
      minChunkAgeMs: toInteger(env.AUDIO_MIN_CHUNK_AGE_MS, 1500),
      skipSilence: toBoolean(env.AUDIO_SKIP_SILENCE, true),
      silenceRmsThreshold: Number.parseFloat(
        env.AUDIO_SILENCE_RMS_THRESHOLD ?? "0.0035",
      ),
      silencePeakThreshold: Number.parseFloat(
        env.AUDIO_SILENCE_PEAK_THRESHOLD ?? "0.02",
      ),
      liveWindowMs: toInteger(env.AUDIO_LIVE_WINDOW_MS, 1800),
      liveStepMs: toInteger(env.AUDIO_LIVE_STEP_MS, 700),
      liveMinAudioMs: toInteger(env.AUDIO_LIVE_MIN_AUDIO_MS, 900),
      liveMaxBufferMs: toInteger(env.AUDIO_LIVE_MAX_BUFFER_MS, 5000),
      liveDuplicateWindowMs: toInteger(
        env.AUDIO_LIVE_DUPLICATE_WINDOW_MS,
        2500,
      ),
      segmentDir: path.resolve(
        baseDir,
        env.AUDIO_SEGMENT_DIR ?? "runtime/audio-chunks",
      ),
      transcriptionModel:
        env.OPENAI_TRANSCRIPTION_MODEL ?? "gpt-4o-mini-transcribe",
      transcriptionLanguage:
        env.OPENAI_TRANSCRIPTION_LANGUAGE ?? "pt",
      transcriptionPrompt: env.OPENAI_TRANSCRIPTION_PROMPT ?? "",
    },
    whisper: {
      engine: env.WHISPER_ENGINE ?? "server",
      cliPath: resolveToolPath("whisper-cli", env.WHISPER_CLI_PATH, baseDir),
      serverPath: resolveWhisperServer(env.WHISPER_SERVER_PATH, env.WHISPER_CLI_PATH, baseDir),
      modelPath: path.resolve(
        baseDir,
        env.WHISPER_MODEL_PATH ??
          "models/ggml-large-v3-turbo-q5_0.bin",
      ),
      threads: toInteger(env.WHISPER_THREADS, 8),
      language: env.WHISPER_LANGUAGE ?? "pt",
      useGpu: toBoolean(env.WHISPER_USE_GPU, false),
      prompt: env.WHISPER_PROMPT ?? "",
      outputDir: path.resolve(
        baseDir,
        env.WHISPER_OUTPUT_DIR ?? "runtime/whisper-output",
      ),
    },
  };
  validateSettings({ transcriptSource: config.source, whisperEngine: config.whisper.engine,
    youtubeOauthPort: config.youtube.oauthPort, globalCooldownMs: config.globalCooldownMs,
    messageDedupeMs: config.messageDedupeMs, transcriptHistorySize: config.transcriptHistorySize,
    whisperThreads: config.whisper.threads, audioInputFormat: config.audio.inputFormat,
    audioSegmentSeconds: config.audio.segmentSeconds, audioPollIntervalMs: config.audio.pollIntervalMs,
    audioMinChunkAgeMs: config.audio.minChunkAgeMs, audioLiveWindowMs: config.audio.liveWindowMs,
    audioLiveStepMs: config.audio.liveStepMs, audioLiveMinAudioMs: config.audio.liveMinAudioMs,
    audioLiveMaxBufferMs: config.audio.liveMaxBufferMs, audioLiveDuplicateWindowMs: config.audio.liveDuplicateWindowMs,
    audioSilenceRmsThreshold: config.audio.silenceRmsThreshold, audioSilencePeakThreshold: config.audio.silencePeakThreshold,
  }, config.rules);
  return config;
}

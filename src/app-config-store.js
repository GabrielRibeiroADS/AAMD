import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

import { getDefaultAudioInputFormat } from "./audio-input.js";
import { atomicWrite } from "./atomic-file.js";
import { validateSettings } from "./config-validation.js";

const DEFAULT_RULES_CONFIG = {
  dryRun: true,
  globalCooldownMs: 20000,
  messageDedupeMs: 120000,
  allowMultipleMatchesPerChunk: false,
  transcriptHistorySize: 3,
  defaultRuleCooldownMs: 90000,
  rules: [],
};

const EDITABLE_ENV_KEYS = {
  TRANSCRIPT_SOURCE: "transcriptSource",
  OPENAI_TRANSCRIPTION_MODEL: "openaiModel",
  DRY_RUN: "dryRun",
  VERBOSE: "verbose",
  YOUTUBE_CLIENT_SECRET_PATH: "youtubeClientSecretPath",
  YOUTUBE_TOKEN_PATH: "youtubeTokenPath",
  YOUTUBE_OAUTH_PORT: "youtubeOauthPort",
  GLOBAL_COOLDOWN_MS: "globalCooldownMs",
  MESSAGE_DEDUPE_MS: "messageDedupeMs",
  ALLOW_MULTIPLE_MATCHES: "allowMultipleMatches",
  TRANSCRIPT_HISTORY_SIZE: "transcriptHistorySize",
  AUDIO_INPUT_FORMAT: "audioInputFormat",
  AUDIO_DEVICE_NAME: "audioDeviceName",
  AUDIO_SEGMENT_SECONDS: "audioSegmentSeconds",
  AUDIO_POLL_INTERVAL_MS: "audioPollIntervalMs",
  AUDIO_MIN_CHUNK_AGE_MS: "audioMinChunkAgeMs",
  AUDIO_SKIP_SILENCE: "audioSkipSilence",
  AUDIO_SILENCE_RMS_THRESHOLD: "audioSilenceRmsThreshold",
  AUDIO_SILENCE_PEAK_THRESHOLD: "audioSilencePeakThreshold",
  AUDIO_LIVE_WINDOW_MS: "audioLiveWindowMs",
  AUDIO_LIVE_STEP_MS: "audioLiveStepMs",
  AUDIO_LIVE_MIN_AUDIO_MS: "audioLiveMinAudioMs",
  AUDIO_LIVE_MAX_BUFFER_MS: "audioLiveMaxBufferMs",
  AUDIO_LIVE_DUPLICATE_WINDOW_MS: "audioLiveDuplicateWindowMs",
  WHISPER_CLI_PATH: "whisperCliPath",
  WHISPER_SERVER_PATH: "whisperServerPath",
  WHISPER_ENGINE: "whisperEngine",
  FFMPEG_PATH: "ffmpegPath",
  WHISPER_MODEL_PATH: "whisperModelPath",
  WHISPER_THREADS: "whisperThreads",
  WHISPER_LANGUAGE: "whisperLanguage",
  WHISPER_USE_GPU: "whisperUseGpu",
  WHISPER_PROMPT: "whisperPrompt",
  COMMAND_PREFIXES: "commandPrefixes",
};

function parseEnvFile(content) {
  const map = {};
  const lines = content.split(/\r?\n/);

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
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    map[key] = value;
  }

  return map;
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

function stringifyEnvValue(value) {
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }

  if (value === null || value === undefined) {
    return "";
  }

  return String(value);
}

function buildEditableSettings(envMap, rawConfig) {
  return {
    transcriptSource: envMap.TRANSCRIPT_SOURCE ?? rawConfig.source ?? "ffmpeg-whispercpp",
    openaiModel: envMap.OPENAI_TRANSCRIPTION_MODEL || "gpt-4o-mini-transcribe",
    dryRun: toBoolean(envMap.DRY_RUN, rawConfig.dryRun ?? true),
    verbose: toBoolean(envMap.VERBOSE, false),
    youtubeClientSecretPath:
      envMap.YOUTUBE_CLIENT_SECRET_PATH ?? "credentials/google-oauth-client.json",
    youtubeTokenPath:
      envMap.YOUTUBE_TOKEN_PATH ?? "credentials/google-token.json",
    youtubeOauthPort: toInteger(envMap.YOUTUBE_OAUTH_PORT, 0),
    globalCooldownMs: toInteger(
      envMap.GLOBAL_COOLDOWN_MS,
      rawConfig.globalCooldownMs ?? 20000,
    ),
    messageDedupeMs: toInteger(
      envMap.MESSAGE_DEDUPE_MS,
      rawConfig.messageDedupeMs ?? 120000,
    ),
    allowMultipleMatches: toBoolean(
      envMap.ALLOW_MULTIPLE_MATCHES,
      rawConfig.allowMultipleMatchesPerChunk ?? false,
    ),
    transcriptHistorySize: toInteger(
      envMap.TRANSCRIPT_HISTORY_SIZE,
      rawConfig.transcriptHistorySize ?? 3,
    ),
    audioInputFormat:
      envMap.AUDIO_INPUT_FORMAT ?? getDefaultAudioInputFormat(process.platform),
    audioDeviceName: envMap.AUDIO_DEVICE_NAME ?? "",
    audioSegmentSeconds: toInteger(envMap.AUDIO_SEGMENT_SECONDS, 6),
    audioPollIntervalMs: toInteger(envMap.AUDIO_POLL_INTERVAL_MS, 1200),
    audioMinChunkAgeMs: toInteger(envMap.AUDIO_MIN_CHUNK_AGE_MS, 1500),
    audioSkipSilence: toBoolean(envMap.AUDIO_SKIP_SILENCE, true),
    audioSilenceRmsThreshold: Number.parseFloat(
      envMap.AUDIO_SILENCE_RMS_THRESHOLD ?? "0.0035",
    ),
    audioSilencePeakThreshold: Number.parseFloat(
      envMap.AUDIO_SILENCE_PEAK_THRESHOLD ?? "0.02",
    ),
    audioLiveWindowMs: toInteger(envMap.AUDIO_LIVE_WINDOW_MS, 1800),
    audioLiveStepMs: toInteger(envMap.AUDIO_LIVE_STEP_MS, 700),
    audioLiveMinAudioMs: toInteger(envMap.AUDIO_LIVE_MIN_AUDIO_MS, 900),
    audioLiveMaxBufferMs: toInteger(envMap.AUDIO_LIVE_MAX_BUFFER_MS, 5000),
    audioLiveDuplicateWindowMs: toInteger(
      envMap.AUDIO_LIVE_DUPLICATE_WINDOW_MS,
      2500,
    ),
    whisperCliPath: envMap.WHISPER_CLI_PATH ?? "whisper-cli",
    whisperServerPath: envMap.WHISPER_SERVER_PATH ?? "",
    whisperEngine: envMap.WHISPER_ENGINE ?? "server",
    ffmpegPath: envMap.FFMPEG_PATH ?? "ffmpeg",
    whisperModelPath:
      envMap.WHISPER_MODEL_PATH ?? "models/ggml-large-v3-turbo-q5_0.bin",
    whisperThreads: toInteger(envMap.WHISPER_THREADS, 8),
    whisperLanguage: envMap.WHISPER_LANGUAGE ?? "pt",
    whisperUseGpu: toBoolean(envMap.WHISPER_USE_GPU, false),
    whisperPrompt: envMap.WHISPER_PROMPT ?? "",
    commandPrefixes: envMap.COMMAND_PREFIXES ?? "bot",
  };
}

function buildEnvValues(settings) {
  return {
    TRANSCRIPT_SOURCE: settings.transcriptSource,
    OPENAI_TRANSCRIPTION_MODEL: settings.openaiModel,
    DRY_RUN: settings.dryRun,
    VERBOSE: settings.verbose,
    YOUTUBE_CLIENT_SECRET_PATH: settings.youtubeClientSecretPath,
    YOUTUBE_TOKEN_PATH: settings.youtubeTokenPath,
    YOUTUBE_OAUTH_PORT: settings.youtubeOauthPort,
    GLOBAL_COOLDOWN_MS: settings.globalCooldownMs,
    MESSAGE_DEDUPE_MS: settings.messageDedupeMs,
    ALLOW_MULTIPLE_MATCHES: settings.allowMultipleMatches,
    TRANSCRIPT_HISTORY_SIZE: settings.transcriptHistorySize,
    AUDIO_INPUT_FORMAT: settings.audioInputFormat,
    AUDIO_DEVICE_NAME: settings.audioDeviceName,
    AUDIO_SEGMENT_SECONDS: settings.audioSegmentSeconds,
    AUDIO_POLL_INTERVAL_MS: settings.audioPollIntervalMs,
    AUDIO_MIN_CHUNK_AGE_MS: settings.audioMinChunkAgeMs,
    AUDIO_SKIP_SILENCE: settings.audioSkipSilence,
    AUDIO_SILENCE_RMS_THRESHOLD: settings.audioSilenceRmsThreshold,
    AUDIO_SILENCE_PEAK_THRESHOLD: settings.audioSilencePeakThreshold,
    AUDIO_LIVE_WINDOW_MS: settings.audioLiveWindowMs,
    AUDIO_LIVE_STEP_MS: settings.audioLiveStepMs,
    AUDIO_LIVE_MIN_AUDIO_MS: settings.audioLiveMinAudioMs,
    AUDIO_LIVE_MAX_BUFFER_MS: settings.audioLiveMaxBufferMs,
    AUDIO_LIVE_DUPLICATE_WINDOW_MS: settings.audioLiveDuplicateWindowMs,
    WHISPER_CLI_PATH: settings.whisperCliPath,
    WHISPER_SERVER_PATH: settings.whisperServerPath,
    WHISPER_ENGINE: settings.whisperEngine,
    FFMPEG_PATH: settings.ffmpegPath,
    WHISPER_MODEL_PATH: settings.whisperModelPath,
    WHISPER_THREADS: settings.whisperThreads,
    WHISPER_LANGUAGE: settings.whisperLanguage,
    WHISPER_USE_GPU: settings.whisperUseGpu,
    WHISPER_PROMPT: settings.whisperPrompt,
    COMMAND_PREFIXES: settings.commandPrefixes,
  };
}

async function readEnvMap(envPath) {
  if (!fs.existsSync(envPath)) {
    return {};
  }

  const content = await fsp.readFile(envPath, "utf8");
  return parseEnvFile(content);
}

async function writeEnvMap(envPath, updates) {
  const content = fs.existsSync(envPath)
    ? await fsp.readFile(envPath, "utf8")
    : "";

  const lines = content ? content.split(/\r?\n/) : [];
  const touchedKeys = new Set();

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index];
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separatorIndex = rawLine.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }

    const key = rawLine.slice(0, separatorIndex).trim();
    if (!(key in updates)) {
      continue;
    }

    lines[index] = `${key}=${stringifyEnvValue(updates[key])}`;
    touchedKeys.add(key);
  }

  for (const [key, value] of Object.entries(updates)) {
    if (!touchedKeys.has(key)) {
      lines.push(`${key}=${stringifyEnvValue(value)}`);
    }
  }

  const normalized = lines.filter((line, index) => {
    if (index === lines.length - 1) {
      return true;
    }

    return !(line === "" && lines[index + 1] === "");
  });

  await atomicWrite(envPath, `${normalized.join("\n").trimEnd()}\n`);
}

function normalizeRule(rule, index) {
  const triggers = Array.isArray(rule.triggers)
    ? rule.triggers
    : String(rule.triggers ?? "")
        .split(/[\n,]+/)
        .map((item) => item.trim())
        .filter(Boolean);

  return {
    id: String(rule.id ?? `rule-${index + 1}`).trim(),
    enabled: rule.enabled !== false,
    matchMode: ["contains", "startsWith", "exact", "command"].includes(
      rule.matchMode,
    )
      ? rule.matchMode
      : "contains",
    triggers,
    message: String(rule.message ?? "").trim(),
    cooldownMs:
      rule.cooldownMs === "" || rule.cooldownMs === undefined
        ? undefined
        : toInteger(rule.cooldownMs, undefined),
  };
}

export async function readEditableConfig(baseDir = process.cwd()) {
  const envPath = path.join(baseDir, ".env");
  const rulesPath = path.join(baseDir, "config", "rules.json");
  const envMap = await readEnvMap(envPath);

  const rawConfig = fs.existsSync(rulesPath)
    ? JSON.parse(await fsp.readFile(rulesPath, "utf8"))
    : DEFAULT_RULES_CONFIG;

  return {
    envPath,
    rulesPath,
    settings: buildEditableSettings(envMap, rawConfig),
    rules: Array.isArray(rawConfig.rules) ? rawConfig.rules : [],
  };
}

export async function writeEditableConfig(
  payload,
  baseDir = process.cwd(),
) {
  const envPath = path.join(baseDir, ".env");
  const rulesPath = path.join(baseDir, "config", "rules.json");

  const current = await readEditableConfig(baseDir);
  const settings = {
    ...current.settings,
    ...(payload.settings ?? {}),
  };
  const rules = Array.isArray(payload.rules)
    ? payload.rules.map(normalizeRule)
    : current.rules;

  validateSettings(settings, rules);

  const existingRaw = fs.existsSync(rulesPath)
    ? JSON.parse(await fsp.readFile(rulesPath, "utf8"))
    : { ...DEFAULT_RULES_CONFIG };

  existingRaw.source = settings.transcriptSource;
  existingRaw.dryRun = settings.dryRun;
  existingRaw.globalCooldownMs = settings.globalCooldownMs;
  existingRaw.messageDedupeMs = settings.messageDedupeMs;
  existingRaw.allowMultipleMatchesPerChunk = settings.allowMultipleMatches;
  existingRaw.transcriptHistorySize = settings.transcriptHistorySize;
  existingRaw.rules = rules;

  // Keep the last version of the rules recoverable. Secrets are not exported here.
  if (fs.existsSync(rulesPath)) await fsp.copyFile(rulesPath, `${rulesPath}.bak`);
  await atomicWrite(rulesPath, `${JSON.stringify(existingRaw, null, 2)}\n`);
  await writeEnvMap(envPath, buildEnvValues(settings));
  return readEditableConfig(baseDir);
}

export function getEditableEnvKeys() {
  return Object.keys(EDITABLE_ENV_KEYS);
}

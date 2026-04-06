import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

import { getDefaultAudioInputFormat } from "./audio-input.js";
import { normalizeText } from "./text.js";

function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) {
    return;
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

    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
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

function resolveCommandOrPath(value, fallback) {
  const candidate = String(value ?? fallback ?? "").trim();
  if (!candidate) {
    return candidate;
  }

  if (path.isAbsolute(candidate)) {
    return candidate;
  }

  if (candidate.includes("/") || candidate.includes("\\")) {
    return path.resolve(process.cwd(), candidate);
  }

  return candidate;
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

export async function loadAppConfig(argv) {
  loadEnvFile(path.join(process.cwd(), ".env"));

  const args = parseArgs(argv);
  const rulesPath = path.resolve(
    process.cwd(),
    process.env.BOT_RULES_PATH ?? "config/rules.json",
  );

  if (!fs.existsSync(rulesPath)) {
    throw new Error(
      `Arquivo de regras nao encontrado em ${rulesPath}. Use config/rules.example.json como base.`,
    );
  }

  const rawConfig = JSON.parse(await fsp.readFile(rulesPath, "utf8"));
  const defaultRuleCooldownMs = toInteger(
    process.env.DEFAULT_RULE_COOLDOWN_MS ?? rawConfig.defaultRuleCooldownMs,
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

  return {
    source:
      args.source ??
      process.env.TRANSCRIPT_SOURCE ??
      rawConfig.source ??
      "stdin",
    dryRun: args.dryRun ?? toBoolean(process.env.DRY_RUN, rawConfig.dryRun ?? true),
    verbose: args.verbose ?? toBoolean(process.env.VERBOSE, false),
    globalCooldownMs: toInteger(
      process.env.GLOBAL_COOLDOWN_MS ?? rawConfig.globalCooldownMs,
      20000,
    ),
    messageDedupeMs: toInteger(
      process.env.MESSAGE_DEDUPE_MS ?? rawConfig.messageDedupeMs,
      120000,
    ),
    allowMultipleMatchesPerChunk: toBoolean(
      process.env.ALLOW_MULTIPLE_MATCHES,
      rawConfig.allowMultipleMatchesPerChunk ?? false,
    ),
    transcriptHistorySize: toInteger(
      process.env.TRANSCRIPT_HISTORY_SIZE ?? rawConfig.transcriptHistorySize,
      3,
    ),
    rules,
    commands: {
      prefixes: String(process.env.COMMAND_PREFIXES ?? "")
        .split(/[\n,]+/)
        .map((item) => normalizeText(item))
        .filter(Boolean),
    },
    youtube: {
      credentialsPath: path.resolve(
        process.cwd(),
        process.env.YOUTUBE_CLIENT_SECRET_PATH ??
          "credentials/google-oauth-client.json",
      ),
      tokenPath: path.resolve(
        process.cwd(),
        process.env.YOUTUBE_TOKEN_PATH ?? "credentials/google-token.json",
      ),
      oauthPort: toInteger(process.env.YOUTUBE_OAUTH_PORT, 8787),
    },
    audio: {
      inputFormat:
        process.env.AUDIO_INPUT_FORMAT ??
        getDefaultAudioInputFormat(process.platform),
      deviceName: process.env.AUDIO_DEVICE_NAME ?? "",
      segmentSeconds: toInteger(process.env.AUDIO_SEGMENT_SECONDS, 6),
      pollIntervalMs: toInteger(process.env.AUDIO_POLL_INTERVAL_MS, 1200),
      minChunkAgeMs: toInteger(process.env.AUDIO_MIN_CHUNK_AGE_MS, 1500),
      skipSilence: toBoolean(process.env.AUDIO_SKIP_SILENCE, true),
      silenceRmsThreshold: Number.parseFloat(
        process.env.AUDIO_SILENCE_RMS_THRESHOLD ?? "0.0035",
      ),
      silencePeakThreshold: Number.parseFloat(
        process.env.AUDIO_SILENCE_PEAK_THRESHOLD ?? "0.02",
      ),
      liveWindowMs: toInteger(process.env.AUDIO_LIVE_WINDOW_MS, 1800),
      liveStepMs: toInteger(process.env.AUDIO_LIVE_STEP_MS, 700),
      liveMinAudioMs: toInteger(process.env.AUDIO_LIVE_MIN_AUDIO_MS, 900),
      liveMaxBufferMs: toInteger(process.env.AUDIO_LIVE_MAX_BUFFER_MS, 5000),
      liveDuplicateWindowMs: toInteger(
        process.env.AUDIO_LIVE_DUPLICATE_WINDOW_MS,
        2500,
      ),
      segmentDir: path.resolve(
        process.cwd(),
        process.env.AUDIO_SEGMENT_DIR ?? "runtime/audio-chunks",
      ),
      transcriptionModel:
        process.env.OPENAI_TRANSCRIPTION_MODEL ?? "gpt-4o-mini-transcribe",
      transcriptionLanguage:
        process.env.OPENAI_TRANSCRIPTION_LANGUAGE ?? "pt",
      transcriptionPrompt: process.env.OPENAI_TRANSCRIPTION_PROMPT ?? "",
    },
    whisper: {
      cliPath: resolveCommandOrPath(
        process.env.WHISPER_CLI_PATH,
        "whisper-cli",
      ),
      modelPath: path.resolve(
        process.cwd(),
        process.env.WHISPER_MODEL_PATH ?? "models/ggml-base.bin",
      ),
      threads: toInteger(process.env.WHISPER_THREADS, 8),
      language: process.env.WHISPER_LANGUAGE ?? "pt",
      useGpu: toBoolean(process.env.WHISPER_USE_GPU, false),
      prompt: process.env.WHISPER_PROMPT ?? "",
      outputDir: path.resolve(
        process.cwd(),
        process.env.WHISPER_OUTPUT_DIR ?? "runtime/whisper-output",
      ),
    },
  };
}

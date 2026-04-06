import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

import { detectVoiceActivityFromPcm } from "../audio-activity.js";
import { buildFfmpegAudioInputArgs } from "../audio-input.js";
import { normalizeText } from "../text.js";
import { createWavBufferFromPcm16 } from "../wav.js";

const BYTES_PER_SECOND_PCM16_MONO = 16000 * 2;

function runProcess(command, args, emitter) {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
    });

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      stderr += text;
      emitter.emit("debug", text.trim());
    });

    child.on("error", (error) => {
      reject(new Error(`Falha ao iniciar ${command}. ${error.message}`));
    });

    child.on("close", (code) => {
      if (code === 0) {
        resolve(stdout);
        return;
      }

      reject(
        new Error(
          `${command} encerrou com code=${code}. ${stderr.trim()}`.trim(),
        ),
      );
    });
  });
}

function msToBytes(ms) {
  return Math.max(
    0,
    Math.round((Number(ms) / 1000) * BYTES_PER_SECOND_PCM16_MONO),
  );
}

function trimBufferToMaxSize(buffer, maxBytes) {
  if (buffer.length <= maxBytes) {
    return buffer;
  }

  return buffer.subarray(buffer.length - maxBytes);
}

export function createFfmpegWhisperCppLiveSource({
  audio,
  whisper,
}) {
  const emitter = new EventEmitter();
  let ffmpegProcess = null;
  let stopped = false;
  let processTimer = null;
  let pcmBuffer = Buffer.alloc(0);
  let receivedBytes = 0;
  let lastProcessedBytes = 0;
  let processing = false;
  let sequence = 0;
  let lastTranscriptText = "";
  let lastTranscriptAt = 0;

  const liveWindowMs = Number(audio.liveWindowMs ?? 1800);
  const liveStepMs = Number(audio.liveStepMs ?? 700);
  const liveMinBytes = msToBytes(audio.liveMinAudioMs ?? 900);
  const liveMaxBufferBytes = msToBytes(audio.liveMaxBufferMs ?? 5000);
  const liveDuplicateWindowMs = Number(
    audio.liveDuplicateWindowMs ?? 2500,
  );

  async function transcribePcmWindow(windowPcmBuffer) {
    const fileName = `live-window-${String(sequence++).padStart(6, "0")}.wav`;
    const filePath = path.join(audio.segmentDir, fileName);
    const wavBuffer = createWavBufferFromPcm16({
      pcmBuffer: windowPcmBuffer,
    });

    await fsp.writeFile(filePath, wavBuffer);

    try {
      const args = [
        "-m",
        whisper.modelPath,
        "-f",
        filePath,
        "-l",
        whisper.language,
        "-t",
        String(whisper.threads),
        "-nt",
        "-np",
      ];

      if (!whisper.useGpu) {
        args.push("-ng");
      }

      if (whisper.prompt) {
        args.push("--prompt", whisper.prompt);
      }

      const stdout = await runProcess(whisper.cliPath, args, emitter);
      return stdout.replace(/\s+/g, " ").trim();
    } finally {
      await fsp.unlink(filePath).catch(() => {});
    }
  }

  async function processLiveWindow() {
    if (processing) {
      return;
    }

    const newBytes = receivedBytes - lastProcessedBytes;
    if (newBytes < msToBytes(liveStepMs)) {
      return;
    }

    lastProcessedBytes = receivedBytes;

    const windowBytes = msToBytes(liveWindowMs);
    const windowPcmBuffer =
      pcmBuffer.length > windowBytes
        ? pcmBuffer.subarray(pcmBuffer.length - windowBytes)
        : pcmBuffer;

    if (windowPcmBuffer.length < liveMinBytes) {
      return;
    }

    processing = true;

    try {
      const activity = detectVoiceActivityFromPcm(windowPcmBuffer, {
        rmsThreshold: audio.silenceRmsThreshold,
        peakThreshold: audio.silencePeakThreshold,
      });

      emitter.emit("activity", {
        source: "ffmpeg-whispercpp-live",
        ...activity,
      });

      if (audio.skipSilence && activity.skipped) {
        emitter.emit(
          "debug",
          `janela silenciosa ignorada rms=${activity.rms.toFixed(4)} peak=${activity.peak.toFixed(4)}`,
        );
        return;
      }

      const transcript = await transcribePcmWindow(windowPcmBuffer);
      const cleanedText = String(transcript ?? "").trim();
      if (!cleanedText) {
        return;
      }

      const normalized = normalizeText(cleanedText);
      const now = Date.now();
      if (
        normalized &&
        normalized === lastTranscriptText &&
        now - lastTranscriptAt < liveDuplicateWindowMs
      ) {
        emitter.emit(
          "debug",
          `transcricao duplicada ignorada: ${cleanedText}`,
        );
        return;
      }

      lastTranscriptText = normalized;
      lastTranscriptAt = now;

      emitter.emit("transcript", {
        text: cleanedText,
        source: "ffmpeg-whispercpp-live",
      });
    } catch (error) {
      emitter.emit("error", error);
    } finally {
      processing = false;
    }
  }

  return {
    on(eventName, handler) {
      emitter.on(eventName, handler);
    },

    async start() {
      if (!fs.existsSync(whisper.modelPath)) {
        throw new Error(`Modelo Whisper nao encontrado em ${whisper.modelPath}.`);
      }

      await fsp.mkdir(audio.segmentDir, { recursive: true });
      await fsp.mkdir(whisper.outputDir, { recursive: true });

      ffmpegProcess = spawn(
        "ffmpeg",
        [
          "-hide_banner",
          "-loglevel",
          "warning",
          ...buildFfmpegAudioInputArgs(audio),
          "-ac",
          "1",
          "-ar",
          "16000",
          "-c:a",
          "pcm_s16le",
          "-f",
          "s16le",
          "pipe:1",
        ],
        {
          stdio: ["ignore", "pipe", "pipe"],
        },
      );

      ffmpegProcess.stdout.on("data", (chunk) => {
        pcmBuffer = trimBufferToMaxSize(
          Buffer.concat([pcmBuffer, chunk]),
          liveMaxBufferBytes,
        );
        receivedBytes += chunk.length;
      });

      ffmpegProcess.stderr.on("data", (chunk) => {
        const text = chunk.toString().trim();
        if (text) {
          emitter.emit("debug", text);
        }
      });

      ffmpegProcess.on("error", (error) => {
        emitter.emit(
          "error",
          new Error(
            `Nao foi possivel iniciar ffmpeg em modo live. (${error.message})`,
          ),
        );
      });

      ffmpegProcess.on("close", (code, signal) => {
        if (!stopped) {
          emitter.emit(
            "error",
            new Error(
              `ffmpeg live encerrou inesperadamente (code=${code}, signal=${signal})`,
            ),
          );
        }
      });

      processTimer = setInterval(() => {
        void processLiveWindow();
      }, liveStepMs);

      emitter.emit("ready", {
        mode: "ffmpeg-whispercpp-live",
        deviceName: audio.deviceName,
        modelPath: whisper.modelPath,
      });
    },

    stop() {
      stopped = true;

      if (processTimer) {
        clearInterval(processTimer);
      }

      if (ffmpegProcess && !ffmpegProcess.killed) {
        ffmpegProcess.kill("SIGTERM");
      }
    },
  };
}

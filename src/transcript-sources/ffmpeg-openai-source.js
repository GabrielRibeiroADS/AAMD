import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

import { detectVoiceActivity } from "../audio-activity.js";
import { buildFfmpegAudioInputArgs } from "../audio-input.js";

async function safeUnlink(filePath) {
  try {
    await fsp.unlink(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
}

export function createFfmpegOpenAiSource({
  inputFormat,
  deviceName,
  segmentSeconds,
  segmentDir,
  pollIntervalMs,
  minChunkAgeMs,
  skipSilence,
  silenceRmsThreshold,
  silencePeakThreshold,
  transcriptionModel,
  transcriptionLanguage,
  transcriptionPrompt,
}) {
  const emitter = new EventEmitter();
  const inFlight = new Set();
  let ffmpegProcess = null;
  let stopped = false;
  let pollTimer = null;

  async function transcribeChunk(filePath) {
    const audioBuffer = await fsp.readFile(filePath);
    const form = new FormData();
    const blob = new Blob([audioBuffer], { type: "audio/wav" });

    form.set("file", blob, path.basename(filePath));
    form.set("model", transcriptionModel);
    form.set("language", transcriptionLanguage);

    if (transcriptionPrompt) {
      form.set("prompt", transcriptionPrompt);
    }

    const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: form,
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(
        `Falha ao transcrever audio com OpenAI (${response.status}): ${body}`,
      );
    }

    const data = await response.json();
    return String(data.text ?? "").trim();
  }

  async function processNextChunk() {
    const files = (await fsp.readdir(segmentDir))
      .filter((fileName) => fileName.endsWith(".wav"))
      .sort();

    const now = Date.now();

    for (const fileName of files) {
      const filePath = path.join(segmentDir, fileName);
      if (inFlight.has(filePath)) {
        continue;
      }

      const stats = await fsp.stat(filePath);
      if (now - stats.mtimeMs < minChunkAgeMs) {
        continue;
      }

      inFlight.add(filePath);

      try {
        if (skipSilence) {
          const activity = await detectVoiceActivity(filePath, {
            rmsThreshold: silenceRmsThreshold,
            peakThreshold: silencePeakThreshold,
          });

          emitter.emit("activity", {
            filePath,
            source: "ffmpeg-openai",
            ...activity,
          });

          if (activity.skipped) {
            emitter.emit(
              "debug",
              `chunk silencioso ignorado rms=${activity.rms.toFixed(4)} peak=${activity.peak.toFixed(4)}`,
            );
            await safeUnlink(filePath);
            break;
          }
        }

        const transcript = await transcribeChunk(filePath);
        if (transcript) {
          emitter.emit("transcript", {
            text: transcript,
            source: "ffmpeg-openai",
            filePath,
          });
        }
      } catch (error) {
        emitter.emit("error", error);
      } finally {
        inFlight.delete(filePath);
        await safeUnlink(filePath);
      }

      break;
    }
  }

  return {
    on(eventName, handler) {
      emitter.on(eventName, handler);
    },

    async start() {
      if (!process.env.OPENAI_API_KEY) {
        throw new Error(
          "OPENAI_API_KEY nao configurada. Preencha no .env para usar ffmpeg-openai.",
        );
      }

      await fsp.mkdir(segmentDir, { recursive: true });

      const oldFiles = await fsp.readdir(segmentDir);
      await Promise.all(
        oldFiles
          .filter((fileName) => fileName.endsWith(".wav"))
          .map((fileName) => safeUnlink(path.join(segmentDir, fileName))),
      );

      const outputPattern = path.join(segmentDir, "chunk-%06d.wav");
      ffmpegProcess = spawn(
        "ffmpeg",
        [
          "-hide_banner",
          "-loglevel",
          "warning",
          ...buildFfmpegAudioInputArgs({
            inputFormat,
            deviceName,
          }),
          "-ac",
          "1",
          "-ar",
          "16000",
          "-f",
          "segment",
          "-segment_time",
          String(segmentSeconds),
          "-reset_timestamps",
          "1",
          outputPattern,
        ],
        {
          stdio: ["ignore", "ignore", "pipe"],
        },
      );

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
            `Nao foi possivel iniciar ffmpeg. Verifique a instalacao e o nome do dispositivo. (${error.message})`,
          ),
        );
      });

      ffmpegProcess.on("close", (code, signal) => {
        if (!stopped) {
          emitter.emit(
            "error",
            new Error(
              `ffmpeg encerrou inesperadamente (code=${code}, signal=${signal})`,
            ),
          );
        }
      });

      pollTimer = setInterval(() => {
        void processNextChunk();
      }, pollIntervalMs);

      emitter.emit("ready", {
        mode: "ffmpeg-openai",
        deviceName,
      });
    },

    stop() {
      stopped = true;

      if (pollTimer) {
        clearInterval(pollTimer);
      }

      if (ffmpegProcess && !ffmpegProcess.killed) {
        ffmpegProcess.kill("SIGTERM");
      }

      if (fs.existsSync(segmentDir)) {
        void fsp
          .readdir(segmentDir)
          .then((fileNames) =>
            Promise.all(
              fileNames
                .filter((fileName) => fileName.endsWith(".wav"))
                .map((fileName) => safeUnlink(path.join(segmentDir, fileName))),
            ),
          )
          .catch(() => {});
      }
    },
  };
}

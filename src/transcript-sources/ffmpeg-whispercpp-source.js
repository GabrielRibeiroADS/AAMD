import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

import { detectVoiceActivity } from "../audio-activity.js";
import { buildFfmpegAudioInputArgs } from "../audio-input.js";

async function safeUnlink(filePath, emitter) {
  try {
    await fsp.unlink(filePath);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") {
      return true;
    }

    if (error.code === "EBUSY" || error.code === "EPERM") {
      emitter?.emit("debug", `arquivo ainda ocupado, mantendo por enquanto: ${filePath}`);
      return false;
    }

    throw error;
  }
}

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
      reject(
        new Error(`Falha ao iniciar ${command}. ${error.message}`),
      );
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

export function createFfmpegWhisperCppSource({
  audio,
  whisper,
}) {
  const emitter = new EventEmitter();
  const inFlight = new Set();
  const completedFiles = new Set();
  let ffmpegProcess = null;
  let stopped = false;
  let pollTimer = null;

  async function transcribeChunk(filePath) {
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
  }

  async function cleanupCompletedFiles() {
    for (const filePath of [...completedFiles]) {
      const removed = await safeUnlink(filePath, emitter);
      if (removed) {
        completedFiles.delete(filePath);
      }
    }
  }

  async function processNextChunk() {
    await cleanupCompletedFiles();

    const files = (await fsp.readdir(audio.segmentDir))
      .filter((fileName) => fileName.endsWith(".wav"))
      .sort();

    const processableFiles =
      ffmpegProcess && ffmpegProcess.exitCode === null ? files.slice(0, -1) : files;

    for (const fileName of processableFiles) {
      const filePath = path.join(audio.segmentDir, fileName);
      if (inFlight.has(filePath) || completedFiles.has(filePath)) {
        continue;
      }

      inFlight.add(filePath);

      try {
        if (audio.skipSilence) {
          const activity = await detectVoiceActivity(filePath, {
            rmsThreshold: audio.silenceRmsThreshold,
            peakThreshold: audio.silencePeakThreshold,
          });

          emitter.emit("activity", {
            filePath,
            source: "ffmpeg-whispercpp",
            ...activity,
          });

          if (activity.skipped) {
            completedFiles.add(filePath);
            emitter.emit(
              "debug",
              `chunk silencioso ignorado rms=${activity.rms.toFixed(4)} peak=${activity.peak.toFixed(4)}`,
            );
            break;
          }
        }

        const transcript = await transcribeChunk(filePath);
        completedFiles.add(filePath);
        if (transcript) {
          emitter.emit("transcript", {
            text: transcript,
            source: "ffmpeg-whispercpp",
            filePath,
          });
        }
      } catch (error) {
        completedFiles.add(filePath);
        emitter.emit("error", error);
      } finally {
        inFlight.delete(filePath);
      }

      break;
    }
  }

  return {
    on(eventName, handler) {
      emitter.on(eventName, handler);
    },

    async start() {
      if (!fs.existsSync(whisper.modelPath)) {
        throw new Error(
          `Modelo Whisper nao encontrado em ${whisper.modelPath}.`,
        );
      }

      await fsp.mkdir(audio.segmentDir, { recursive: true });
      await fsp.mkdir(whisper.outputDir, { recursive: true });

      const oldAudioFiles = await fsp.readdir(audio.segmentDir);
      await Promise.all(
        oldAudioFiles
          .filter((fileName) => fileName.endsWith(".wav"))
          .map((fileName) =>
            safeUnlink(path.join(audio.segmentDir, fileName), emitter),
          ),
      );

      const outputPattern = path.join(audio.segmentDir, "chunk-%06d.wav");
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
          "segment",
          "-segment_time",
          String(audio.segmentSeconds),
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
      }, audio.pollIntervalMs);

      emitter.emit("ready", {
        mode: "ffmpeg-whispercpp",
        deviceName: audio.deviceName,
        modelPath: whisper.modelPath,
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

      if (fs.existsSync(audio.segmentDir)) {
        void fsp
          .readdir(audio.segmentDir)
          .then((fileNames) =>
            Promise.all(
              fileNames
                .filter((fileName) => fileName.endsWith(".wav"))
                .map((fileName) =>
                  safeUnlink(path.join(audio.segmentDir, fileName), emitter),
                ),
            ),
          )
          .catch(() => {});
      }
    },
  };
}

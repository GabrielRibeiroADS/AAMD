import { EventEmitter } from "node:events";
import { managedProcess } from "../process-utils.js";
import { detectVoiceActivityFromPcm } from "../audio-activity.js";
import { buildFfmpegAudioInputArgs } from "../audio-input.js";
import { normalizeText } from "../text.js";
import { createWavBufferFromPcm16 } from "../wav.js";
import { WhisperRuntime } from "../whisper-runtime.js";
import { PcmWindowQueue } from "../pcm-window-queue.js";

export function createFfmpegWhisperCppLiveSource({ audio, whisper }) {
  const emitter = new EventEmitter();
  const controller = new AbortController();
  const queue = new PcmWindowQueue({
    maxMs: audio.liveMaxBufferMs, windowMs: audio.liveWindowMs, minMs: audio.liveMinAudioMs,
  });
  let runtime, capture, timer, current, signal, active = false;
  let lastTranscript = "", lastTranscriptAt = 0;

  async function processWindow() {
    const window = queue.take();
    if (!window) return;
    if (window.droppedMs > 0) {
      emitter.emit("warning", `O reconhecimento ficou atrasado: ${Math.round(window.droppedMs)} ms de audio descartados. Use um modelo mais leve ou reduza a carga da maquina.`);
    }
    const activity = detectVoiceActivityFromPcm(window.buffer, {
      rmsThreshold: audio.silenceRmsThreshold, peakThreshold: audio.silencePeakThreshold,
    });
    emitter.emit("activity", { ...activity, source: "ffmpeg-whispercpp-live" });
    if (audio.skipSilence && activity.skipped) return;
    const text = await runtime.transcribe(createWavBufferFromPcm16({ pcmBuffer: window.buffer }));
    if (!active || signal.aborted) return;
    emitter.emit("performance", { ...runtime.stats, audioMs: window.audioMs,
      backlogMs: queue.pendingMs, fasterThanRealtime: runtime.stats.inferenceMs <= window.audioMs });
    const normalized = normalizeText(text);
    if (!normalized || (normalized === lastTranscript && Date.now() - lastTranscriptAt < audio.liveDuplicateWindowMs)) return;
    lastTranscript = normalized;
    lastTranscriptAt = Date.now();
    emitter.emit("transcript", { text, source: "ffmpeg-whispercpp-live" });
  }

  return {
    on: (event, handler) => emitter.on(event, handler),
    async start({ signal: parent } = {}) {
      signal = AbortSignal.any([controller.signal, ...(parent ? [parent] : [])]);
      signal.throwIfAborted();
      const input = buildFfmpegAudioInputArgs(audio);
      runtime = new WhisperRuntime(whisper, { emit: (event, payload) => emitter.emit(event, payload) });
      await runtime.start({ signal });
      signal.throwIfAborted();
      active = true;
      capture = managedProcess(audio.ffmpegPath || "ffmpeg", [
        "-hide_banner", "-loglevel", "warning", ...input, "-ac", "1", "-ar", "16000",
        "-c:a", "pcm_s16le", "-f", "s16le", "pipe:1",
      ], {
        signal,
        onStdout: (chunk) => { if (active) queue.append(chunk); },
        onStderr: (chunk) => emitter.emit("debug", chunk.toString().trim()),
      });
      capture.done.then((result) => {
        if (!signal.aborted) emitter.emit("error", new Error(`A captura de audio parou. ${result.error?.message ?? result.stderr}`));
      });
      timer = setInterval(() => {
        if (!active || current) return;
        current = processWindow().catch((error) => {
          if (active && !signal.aborted) emitter.emit("error", error);
        }).finally(() => { current = null; });
      }, audio.liveStepMs);
      emitter.emit("ready", { mode: "ffmpeg-whispercpp-live", modelPath: whisper.modelPath });
    },
    async stop() {
      active = false;
      clearInterval(timer);
      controller.abort();
      capture?.stop();
      await Promise.allSettled([capture?.done, runtime?.stop(), current]);
    },
  };
}

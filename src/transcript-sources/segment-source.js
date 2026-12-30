import { EventEmitter } from "node:events";
import fsp from "node:fs/promises";
import path from "node:path";
import { managedProcess } from "../process-utils.js";
import { detectVoiceActivity } from "../audio-activity.js";
import { buildFfmpegAudioInputArgs } from "../audio-input.js";

export function createSegmentSource({ audio, mode, prepare, transcribe, shutdown }) {
  const emitter = new EventEmitter();
  const controller = new AbortController();
  let capture, timer, current, sessionDir, signal;
  let active = false;

  async function processNext() {
    const files = (await fsp.readdir(sessionDir)).filter((name) => name.endsWith(".wav")).sort();
    // FFmpeg keeps its last segment open. It must never be read/deleted mid-write.
    const completed = files.slice(0, -1);
    const maxPending = Math.max(2, Math.ceil(120 / audio.segmentSeconds));
    const discarded = completed.splice(0, Math.max(0, completed.length - maxPending));
    if (discarded.length && active) {
      await Promise.all(discarded.map(name => fsp.unlink(path.join(sessionDir, name))));
      emitter.emit("warning", `A transcricao ficou atrasada; ${discarded.length} trecho(s) antigos descartados para limitar o uso de disco.`);
    }
    const name = completed[0];
    if (!name || !active) return;
    const file = path.join(sessionDir, name);
    if (Date.now() - (await fsp.stat(file)).mtimeMs < audio.minChunkAgeMs) return;
    try {
      const activity = await detectVoiceActivity(file, { rmsThreshold: audio.silenceRmsThreshold, peakThreshold: audio.silencePeakThreshold });
      if (!active) return;
      emitter.emit("activity", { ...activity, source: mode });
      if (audio.skipSilence && activity.skipped) return;
      const text = await transcribe(await fsp.readFile(file), signal);
      if (active && text) emitter.emit("transcript", { text, source: mode });
    } finally { await fsp.unlink(file).catch(() => {}); }
  }

  return {
    on: (event, handler) => emitter.on(event, handler),
    async start({ signal: parent } = {}) {
      try {
      signal = AbortSignal.any([controller.signal, ...(parent ? [parent] : [])]);
      signal.throwIfAborted();
      const input = buildFfmpegAudioInputArgs(audio);
      await fsp.mkdir(audio.segmentDir, { recursive: true });
      signal.throwIfAborted();
      sessionDir = await fsp.mkdtemp(path.join(audio.segmentDir, "session-"));
      signal.throwIfAborted();
      await prepare?.({ signal, emit: (event, payload) => emitter.emit(event, payload) });
      signal.throwIfAborted();
      active = true;
      capture = managedProcess(audio.ffmpegPath || "ffmpeg", ["-hide_banner", "-loglevel", "warning",
        ...input, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-f", "segment",
        "-segment_time", String(audio.segmentSeconds), "-reset_timestamps", "1", path.join(sessionDir, "chunk-%06d.wav")],
      { signal, onStderr: (chunk) => emitter.emit("debug", chunk.toString().trim()) });
      capture.done.then((result) => {
        if (!signal.aborted) emitter.emit("error", new Error(`A captura de audio parou. ${result.error?.message ?? result.stderr}`));
      });
      timer = setInterval(() => {
        if (!active || current) return;
        current = processNext().catch((error) => {
          if (active && !signal.aborted) emitter.emit("error", error);
        }).finally(() => { current = null; });
      }, audio.pollIntervalMs);
      emitter.emit("ready", { mode, deviceName: audio.deviceName });
      } catch (error) { await this.stop(); throw error; }
    },
    async stop() {
      active = false;
      clearInterval(timer);
      controller.abort();
      capture?.stop();
      await Promise.allSettled([capture?.done, current, shutdown?.()]);
      // Only this session's generated audio is removed.
      if (sessionDir) await fsp.rm(sessionDir, { recursive: true, force: true });
    },
  };
}

import { WhisperRuntime } from "../whisper-runtime.js";
import { createSegmentSource } from "./segment-source.js";

export function createFfmpegWhisperCppSource({ audio, whisper }) {
  let runtime;
  return createSegmentSource({
    audio, mode: "ffmpeg-whispercpp",
    async prepare({ signal, emit }) {
      runtime = new WhisperRuntime(whisper, { emit });
      await runtime.start({ signal });
    },
    transcribe: (buffer) => runtime.transcribe(buffer),
    shutdown: () => runtime?.stop(),
  });
}

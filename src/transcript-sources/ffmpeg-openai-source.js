import { createSegmentSource } from "./segment-source.js";

export function createFfmpegOpenAiSource(audio) {
  return createSegmentSource({
    audio, mode: "ffmpeg-openai",
    prepare() {
      if (!audio.apiKey) throw new Error("Configure OPENAI_API_KEY para utilizar a transcricao paga.");
    },
    async transcribe(buffer, signal) {
      const form = new FormData();
      form.set("file", new Blob([buffer], { type: "audio/wav" }), "audio.wav");
      form.set("model", audio.transcriptionModel);
      form.set("language", audio.transcriptionLanguage);
      if (audio.transcriptionPrompt) form.set("prompt", audio.transcriptionPrompt);
      const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
        method: "POST", headers: { Authorization: `Bearer ${audio.apiKey}` }, body: form,
        signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
      });
      if (!response.ok) throw new Error(`A API de transcricao respondeu HTTP ${response.status}.`);
      return String((await response.json()).text ?? "").trim();
    },
  });
}

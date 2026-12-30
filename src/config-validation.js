const ranges = {
  youtubeOauthPort: [0, 65535], globalCooldownMs: [0, 3600000], messageDedupeMs: [0, 86400000],
  transcriptHistorySize: [1, 50], audioSegmentSeconds: [1, 60], audioPollIntervalMs: [100, 10000],
  audioMinChunkAgeMs: [0, 30000], audioLiveWindowMs: [500, 30000], audioLiveStepMs: [100, 10000],
  audioLiveMinAudioMs: [100, 30000], audioLiveMaxBufferMs: [500, 120000],
  audioLiveDuplicateWindowMs: [0, 60000], whisperThreads: [1, 128],
  audioSilenceRmsThreshold: [0, 1, true], audioSilencePeakThreshold: [0, 1, true],
};

export function validateSettings(settings, rules = []) {
  for (const [key, [min, max, fractional]] of Object.entries(ranges)) {
    const value = settings[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max || (!fractional && !Number.isInteger(value))) {
      throw new Error(`${key}: informe um numero ${fractional ? "" : "inteiro "}entre ${min} e ${max}.`);
    }
  }
  const enums = { transcriptSource: ["stdin", "ffmpeg-whispercpp", "ffmpeg-whispercpp-live", "ffmpeg-openai"],
    whisperEngine: ["server", "cli"], audioInputFormat: ["dshow", "pulse", "alsa", "avfoundation"] };
  for (const [key, values] of Object.entries(enums)) {
    if (settings[key] !== undefined && !values.includes(settings[key])) throw new Error(`Opcao invalida: ${key}.`);
  }
  for (const [key, value] of Object.entries(settings)) {
    if (typeof value === "string" && (/[\r\n\0]/.test(value) || value.length > 4000)) {
      throw new Error(`${key}: use uma unica linha com ate 4000 caracteres.`);
    }
  }
  if (settings.audioLiveMinAudioMs > settings.audioLiveWindowMs) throw new Error("O audio minimo nao pode ser maior que a janela de transcricao.");
  if (settings.audioLiveMaxBufferMs < settings.audioLiveWindowMs) throw new Error("O buffer maximo nao pode ser menor que a janela de transcricao.");
  if (rules.length > 200) throw new Error("Use no maximo 200 regras.");
  const ids = new Set();
  for (const [index, rule] of rules.entries()) {
    const label = `Regra ${index + 1}`;
    if (!rule.id || ids.has(rule.id)) throw new Error(`${label}: cada regra precisa ter um identificador unico.`);
    ids.add(rule.id);
    if (!Array.isArray(rule.triggers) || !rule.triggers.length || rule.triggers.some(t => typeof t !== "string" || !t.trim() || t.length > 500)) throw new Error(`${label}: informe ao menos um gatilho valido.`);
    if (typeof rule.message !== "string" || !rule.message.trim() || rule.message.length > 200) throw new Error(`${label}: a mensagem deve ter entre 1 e 200 caracteres.`);
    if (rule.cooldownMs !== undefined && (!Number.isInteger(rule.cooldownMs) || rule.cooldownMs < 0 || rule.cooldownMs > 86400000)) throw new Error(`${label}: cooldown invalido.`);
  }
}

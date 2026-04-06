export function getDefaultAudioInputFormat(platform = process.platform) {
  if (platform === "win32") {
    return "dshow";
  }

  if (platform === "linux") {
    return "pulse";
  }

  if (platform === "darwin") {
    return "avfoundation";
  }

  return "default";
}

export function buildFfmpegAudioInputArgs(audio) {
  const inputFormat = audio.inputFormat ?? getDefaultAudioInputFormat();

  if (inputFormat === "dshow") {
    if (!audio.deviceName) {
      throw new Error(
        "AUDIO_DEVICE_NAME nao configurado. Rode a listagem de dispositivos e copie o nome exato do dispositivo.",
      );
    }

    return ["-f", "dshow", "-i", `audio=${audio.deviceName}`];
  }

  if (inputFormat === "pulse") {
    return ["-f", "pulse", "-i", audio.deviceName || "default"];
  }

  if (inputFormat === "alsa") {
    return ["-f", "alsa", "-i", audio.deviceName || "default"];
  }

  if (inputFormat === "avfoundation") {
    return ["-f", "avfoundation", "-i", audio.deviceName || ":0"];
  }

  throw new Error(
    `Formato de captura de audio nao suportado: ${inputFormat}.`,
  );
}

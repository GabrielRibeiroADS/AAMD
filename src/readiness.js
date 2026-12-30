import fs from "node:fs";
import path from "node:path";
import { loadAppConfig, loadEnvironment } from "./config.js";
import { readEditableConfig } from "./app-config-store.js";
import { listAudioDevices } from "./audio-devices.js";
import { buildFfmpegAudioInputArgs } from "./audio-input.js";
import { analyzePcm16Activity } from "./audio-activity.js";
import { managedProcess, runCommand } from "./process-utils.js";
import { resolveToolPath, resolveWhisperServer } from "./tool-paths.js";

export async function checkReadiness(baseDir, { signal, sessionKey = false } = {}) {
  const { settings } = await readEditableConfig(baseDir);
  const env = loadEnvironment(baseDir);
  const checks = [];
  const add = (id, label, ok, message, warning = false) => checks.push({ id, label, ok, warning, message });
  try {
    const config = await loadAppConfig([], { baseDir });
    add("rules", "Regras e parametros", config.rules.some(rule => rule.enabled), config.rules.some(rule => rule.enabled) ? `${config.rules.length} regra(s) valida(s).` : "Ative pelo menos uma regra.");
  } catch (error) { add("rules", "Regras e parametros", false, error.message); }
  if (settings.transcriptSource !== "stdin") {
    const ffmpegPath = resolveToolPath("ffmpeg", env.FFMPEG_PATH, baseDir);
    try {
      const result = await runCommand(ffmpegPath, ["-version"], { signal });
      if (result.code !== 0 || !result.stdout.includes("ffmpeg version")) throw new Error("Executavel nao respondeu corretamente.");
      add("ffmpeg", "Captura de audio", true, "FFmpeg disponivel.");
      if (process.platform === "win32" && settings.audioInputFormat === "dshow") {
        const { devices } = await listAudioDevices(process.platform, { ffmpegPath, signal });
        const found = devices.some(device => device.id === settings.audioDeviceName);
        add("device", "Dispositivo selecionado", found, found ? settings.audioDeviceName : "Selecione um dispositivo disponivel e salve a configuracao.");
      } else if (process.platform === "linux" && settings.audioInputFormat === "pulse") {
        const { devices, warning } = await listAudioDevices(process.platform, { baseDir, signal });
        const selected = settings.audioDeviceName || "default";
        const found = devices.some(device => device.id === selected);
        add("device", "Dispositivo selecionado", warning ? true : found,
          warning || (found ? `Entrada: ${selected}. Use Testar audio para confirmar a captura.` : "Esta entrada não está disponível. Atualize a lista de dispositivos."), true);
      } else add("device", "Dispositivo selecionado", true, "Use Testar audio para confirmar a captura neste sistema.", true);
    } catch (error) { add("ffmpeg", "Captura de audio", false, `FFmpeg indisponivel. Confira o caminho no modo Avancado. ${error.message}`); }
    if (settings.transcriptSource === "ffmpeg-openai") {
      const ready = sessionKey || Boolean(env.OPENAI_API_KEY);
      add("cloud", "OpenAI", ready, ready ? "Chave presente. A transcrição na nuvem tem cobrança separada." : "Cole a chave em Configurações → Avançado → OpenAI ou escolha Whisper local.", true);
    }
    else {
      const executable = settings.whisperEngine === "cli" ? resolveToolPath("whisper-cli", env.WHISPER_CLI_PATH, baseDir) : resolveWhisperServer(env.WHISPER_SERVER_PATH, env.WHISPER_CLI_PATH, baseDir);
      try {
        const result = await runCommand(executable, ["--help"], { signal });
        if (!`${result.stdout}${result.stderr}`.includes("--model")) throw new Error("Executavel ou bibliotecas invalidos.");
        add("whisper", "Motor de transcricao", true, settings.whisperEngine === "cli" ? "CLI disponivel; recarrega o modelo a cada trecho." : "Motor persistente disponivel.");
      } catch (error) { add("whisper", "Motor de transcricao", false, `Confira o executavel Whisper e suas bibliotecas no modo Avancado. ${error.message}`); }
      const modelPath = path.resolve(baseDir, settings.whisperModelPath);
      const installed = fs.existsSync(modelPath) && fs.statSync(modelPath).isFile() && fs.statSync(modelPath).size > 1024 * 1024;
      add("model", "Modelo de voz", installed, installed ? "Modelo encontrado. A compatibilidade sera confirmada ao iniciar." : "Baixe um modelo na aba Simples ou selecione um arquivo valido no modo Avancado.");
    }
  } else add("text", "Teste por texto", true, "Nao precisa de microfone, modelo ou Google. Mantenha So simular ligado.");
  if (!settings.dryRun) {
    const credentials = fs.existsSync(path.resolve(baseDir, settings.youtubeClientSecretPath)) || Boolean(env.GOOGLE_OAUTH_CLIENT_ID);
    const token = fs.existsSync(path.resolve(baseDir, settings.youtubeTokenPath));
    add("google", "Acesso ao Google", credentials && token, credentials && token ? "Autorizacao salva. Verifique a conta e mantenha uma live ativa com chat antes de iniciar." : "Conecte sua conta Google antes de usar o envio real.", true);
  }
  return { ready: checks.every(check => check.ok), checkedAt: new Date().toISOString(), checks,
    message: "Verificacao local; nao envia mensagens nem valida uma live real." };
}

export async function testAudio(baseDir, { signal } = {}) {
  const { settings } = await readEditableConfig(baseDir);
  const audio = { inputFormat: settings.audioInputFormat, deviceName: settings.audioDeviceName };
  const combined = AbortSignal.any([AbortSignal.timeout(10000), ...(signal ? [signal] : [])]);
  const chunks = [];
  let size = 0;
  const task = managedProcess(resolveToolPath("ffmpeg", loadEnvironment(baseDir).FFMPEG_PATH, baseDir),
    ["-hide_banner", "-loglevel", "error", ...buildFfmpegAudioInputArgs(audio), "-t", "3", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"],
    { signal: combined, onStdout: chunk => { if ((size += chunk.length) <= 1024 * 1024) chunks.push(chunk); } });
  const result = await task.done;
  combined.throwIfAborted();
  if (result.error || result.code !== 0) throw new Error(`Nao foi possivel capturar audio. Confira o dispositivo, a permissao de microfone e o serviço de áudio do sistema. ${result.error?.message ?? result.stderr}`);
  const activity = analyzePcm16Activity(Buffer.concat(chunks));
  if (!activity.sampleCount) throw new Error("O dispositivo nao retornou amostras de audio.");
  const audible = activity.rms >= settings.audioSilenceRmsThreshold || activity.peak >= settings.audioSilencePeakThreshold;
  return { ...activity, audible, message: audible ? "Audio detectado. O dispositivo esta capturando som." : "Captura funcionou, mas ficou silenciosa. Fale ou reproduza audio na entrada selecionada e teste novamente." };
}

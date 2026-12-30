import { runCommand } from "./process-utils.js";
import { loadEnvironment } from "./config.js";
import { resolveToolPath } from "./tool-paths.js";

function parseWindowsDevices(stderr) {
  const devices = [];
  const lines = stderr.split(/\r?\n/);

  for (const line of lines) {
    const match = line.match(/"(.+?)"\s+\(audio\)/);
    if (!match) {
      continue;
    }

    devices.push({
      id: match[1],
      label: match[1],
      raw: line.trim(),
    });
  }

  return devices;
}

export function parsePulseDevices(stdout) {
  const devices = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/\s+/);
      return {
        id: parts[1] ?? line,
        label: `${parts[1] ?? line}${parts[1]?.endsWith(".monitor") ? " — som da saída (monitor)" : ""}`,
        raw: line,
      };
    });

  return [{ id: "default", label: "Entrada padrão do sistema", raw: "default" }, ...devices.filter(device => device.id !== "default")];
}

async function listWindowsDevices(ffmpegPath, signal) {
  const result = await runCommand(ffmpegPath, [
    "-hide_banner",
    "-list_devices",
    "true",
    "-f",
    "dshow",
    "-i",
    "dummy",
  ], { signal });

  return {
    devices: parseWindowsDevices(result.stderr),
    rawOutput: result.stderr,
  };
}

async function listLinuxDevices(signal, commandRunner, pactlPath) {
  try {
    const result = await commandRunner(pactlPath, ["list", "sources", "short"], { signal });
    if (result.code !== 0) throw new Error("O serviço de áudio não respondeu à listagem.");
    return {
      devices: parsePulseDevices(result.stdout),
      rawOutput: result.stdout,
    };
  } catch (error) {
    signal?.throwIfAborted();
    return {
      devices: [
        {
          id: "default",
          label: "Entrada padrão do sistema",
        },
      ],
      rawOutput: error.message,
      warning: "Não foi possível listar as entradas PulseAudio/PipeWire. A entrada padrão ainda pode funcionar; use Testar áudio para confirmar. ALSA pode ser configurado no modo Avançado.",
    };
  }
}

export async function listAudioDevices(platform = process.platform, { baseDir = process.cwd(), ffmpegPath, signal, commandRunner = runCommand } = {}) {
  if (platform === "win32") {
    return listWindowsDevices(ffmpegPath || resolveToolPath("ffmpeg", loadEnvironment(baseDir).FFMPEG_PATH, baseDir), signal);
  }

  if (platform === "linux") {
    return listLinuxDevices(signal, commandRunner, resolveToolPath("pactl", "", baseDir));
  }
  if (platform === "darwin") {
    const binary = ffmpegPath || resolveToolPath("ffmpeg", loadEnvironment(baseDir).FFMPEG_PATH, baseDir);
    const { stderr = "" } = await commandRunner(binary, ["-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""], { signal });
    const audio = stderr.split("AVFoundation audio devices:")[1] || "";
    const devices = Array.from(audio.matchAll(/^.*?\[(\d+)\]\s+(.+)$/gm),
      ([raw, index, label]) => ({ id: ":" + index, label: label.trim(), raw }));
    return { devices, warning: devices.length ? "" : "Confira o acesso ao microfone em Privacidade e Segurança do macOS." };
  }

  return {
    devices: [],
    rawOutput: `Plataforma nao suportada para listagem automatica: ${platform}`,
  };
}

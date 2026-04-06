import { spawn } from "node:child_process";

function runCommand(command, args) {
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
      stderr += chunk.toString();
    });

    child.on("error", (error) => {
      reject(error);
    });

    child.on("close", (code) => {
      resolve({
        code: code ?? 0,
        stdout,
        stderr,
      });
    });
  });
}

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

function parsePulseDevices(stdout) {
  const devices = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/\t+/);
      return {
        id: parts[1] ?? line,
        label: parts[1] ?? line,
        raw: line,
      };
    });

  if (devices.length === 0) {
    return [
      {
        id: "default",
        label: "default",
        raw: "default",
      },
    ];
  }

  return devices;
}

async function listWindowsDevices() {
  const result = await runCommand("ffmpeg", [
    "-hide_banner",
    "-list_devices",
    "true",
    "-f",
    "dshow",
    "-i",
    "dummy",
  ]);

  return {
    devices: parseWindowsDevices(result.stderr),
    rawOutput: result.stderr,
  };
}

async function listLinuxDevices() {
  try {
    const result = await runCommand("pactl", ["list", "sources", "short"]);
    return {
      devices: parsePulseDevices(result.stdout),
      rawOutput: result.stdout,
    };
  } catch (error) {
    return {
      devices: [
        {
          id: "default",
          label: "default",
          raw: error.message,
        },
      ],
      rawOutput: error.message,
    };
  }
}

export async function listAudioDevices(platform = process.platform) {
  if (platform === "win32") {
    return listWindowsDevices();
  }

  if (platform === "linux") {
    return listLinuxDevices();
  }

  return {
    devices: [],
    rawOutput: `Plataforma nao suportada para listagem automatica: ${platform}`,
  };
}

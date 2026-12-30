import fs from "node:fs/promises";
import { WhisperRuntime } from "../src/whisper-runtime.js";
import { loadAppConfig } from "../src/config.js";

const args = Object.fromEntries(process.argv.slice(2).map(arg => {
  const separator = arg.indexOf("=");
  return [arg.slice(0, separator), arg.slice(separator + 1)];
}));
if (!args["--audio"]) throw new Error("Informe --audio=caminho.wav (PCM 16 kHz mono). Opcional: --model=caminho.bin");
const config = await loadAppConfig();
const runtime = new WhisperRuntime({ ...config.whisper, engine: "server",
  serverPath: args["--server"] || config.whisper.serverPath,
  language: args["--language"] || config.whisper.language,
  modelPath: args["--model"] || config.whisper.modelPath },
  { emit: (event, value) => { if (event === "warning") console.log(value); } });
try {
  const audio = await fs.readFile(args["--audio"]);
  await runtime.start();
  const pid = runtime.task?.child.pid;
  for (let index = 0; index < 2; index++) {
    const text = await runtime.transcribe(audio);
    if (!text) throw new Error("Transcricao vazia.");
    console.log(JSON.stringify({ pass: index + 1, pid, text, ...runtime.stats }));
  }
} finally { await runtime.stop(); }

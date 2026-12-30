import fsp from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import { pathToFileURL } from "node:url";
import { managedProcess, delay, runCommand } from "../src/process-utils.js";
import { writeEditableConfig } from "../src/app-config-store.js";

const root = path.resolve(import.meta.dirname, "..");
const resources = path.join(root, "src-tauri/resources");
const backend = path.join(resources, "backend");
const packagedNode = path.join(resources, process.platform === "win32" ? "node.exe" : "node");
if (!fs.existsSync(packagedNode)) throw new Error("Gere os recursos com npm run tauri:build primeiro.");
const baseDir = await fsp.mkdtemp(path.join(os.tmpdir(), "bot-package-test-"));
let task;
try {
  for (const unexpected of [".env", "config/rules.json", "credentials", "models", "runtime"]) {
    if (fs.existsSync(path.join(backend, unexpected))) throw new Error(`Arquivo privado no pacote: ${unexpected}`);
  }
  if (fs.existsSync(path.join(backend, "node_modules/electron"))) throw new Error("Electron nao deve acompanhar o pacote.");
  for (const name of process.platform === "win32" ? ["msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll", "vcomp140.dll"] : []) {
    if (!fs.existsSync(path.join(backend, "tools/whisper", name))) throw new Error(`Runtime C++ ausente: ${name}`);
  }
  await writeEditableConfig({ settings: { transcriptSource: "stdin", dryRun: true, globalCooldownMs: 0 },
    rules: [{ id: "test", triggers: ["teste"], message: "Pacote funcionando" }] }, baseDir);
  const { loadAppConfig } = await import(pathToFileURL(path.join(backend, "src/config.js")));
  const config = await loadAppConfig([], { baseDir, environment: {} });
  for (const binary of [config.audio.ffmpegPath, config.whisper.cliPath, config.whisper.serverPath]) {
    if (!path.relative(backend, binary).startsWith(`tools${path.sep}`)) throw new Error(`Ferramenta externa encontrada: ${binary}`);
    const label = path.relative(backend, binary);
    console.log(`[package] Verificando ${label}...`);
    const result = await runCommand(binary, [binary.includes("ffmpeg") ? "-version" : "--help"])
      .catch(error => { throw new Error(`Falha ao verificar ${label}: ${error.message}`, { cause: error }); });
    const output = result.stdout + result.stderr;
    if (result.error || !(binary.includes("ffmpeg") ? result.code === 0 && output.includes("ffmpeg version") : output.includes("--model"))) throw new Error(`Executavel nao respondeu corretamente: ${binary}`);
  }
  const listener = net.createServer();
  await new Promise(resolve => listener.listen(0, "127.0.0.1", resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  console.log("[package] Iniciando backend isolado para testar simulacao e encerramento...");
  task = managedProcess(packagedNode, [path.join(backend, "src/app-server.js"), `--panel-port=${port}`, "--source=stdin", "--dry-run"], {
    cwd: baseDir, stdin: true,
    env: { ...process.env, PATH: process.platform === "win32" ? path.join(process.env.SystemRoot || "C:\\Windows", "System32") : "/usr/bin:/bin", BOT_DESKTOP_RUNTIME: "tauri" },
  });
  const url = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    try { ready = (await fetch(url + "/api/status", { signal: AbortSignal.timeout(500) })).ok; } catch {}
    if (ready) break;
    if (task.closed) throw new Error(task.stderr || "Backend encerrou antes de iniciar.");
    await delay(250);
  }
  if (!ready) throw new Error("Backend empacotado nao respondeu.");
  const post = async (route, payload = {}) => {
    const response = await fetch(url + route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error);
    return body;
  };
  await post("/api/start");
  const result = await post("/api/test-text", { text: "teste" });
  if (result.status.metrics.triggers !== 1) throw new Error("Gatilho nao funcionou no pacote.");
  await post("/api/stop");
  task.child.stdin.end("shutdown\n");
  const resultExit = await Promise.race([task.done, delay(7000, undefined, { ref: false }).then(() => { throw new Error("Encerramento demorou demais."); })]);
  if (resultExit.code !== 0) throw new Error(`Backend encerrou com codigo ${resultExit.code}.`);
  console.log("Pacote OK: ferramentas incluidas, sem Electron/dados privados, simulacao e encerramento via stdin funcionando.");
} finally {
  task?.stop();
  await task?.done;
  await fsp.rm(baseDir, { recursive: true, force: true });
}

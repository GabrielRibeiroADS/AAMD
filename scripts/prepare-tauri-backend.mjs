import { copyFile, cp, mkdir, readFile, rm, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { prepareAudioTools } from "./prepare-audio-tools.mjs";

const projectRoot = path.resolve(import.meta.dirname, "..");
const resourcesRoot = path.join(projectRoot, "src-tauri", "resources");
const backendRoot = path.join(resourcesRoot, "backend");
if (!["win32", "linux", "darwin"].includes(process.platform)) throw new Error("Sistema não suportado.");
if (process.env.TAURI_ENV_PLATFORM && !({ win32: "windows", linux: "linux", darwin: "macos" }[process.platform] === process.env.TAURI_ENV_PLATFORM)) {
  throw new Error("O backend inclui executaveis nativos: use o mesmo sistema para compilar e executar o pacote.");
}
async function exists(file) { try { await stat(file); return true; } catch { return false; } }

await mkdir(backendRoot, { recursive: true });
// Only build-owned, explicitly named subdirectories are refreshed.
for (const name of ["src", "app-ui", "config", "credentials", "tools"]) {
  const target = path.resolve(backendRoot, name);
  if (path.dirname(target) !== backendRoot) throw new Error("Destino de build invalido.");
  await rm(target, { recursive: true, force: true });
}
await Promise.all(["src", "app-ui"].map(name => cp(path.join(projectRoot, name), path.join(backendRoot, name), { recursive: true })));
await mkdir(path.join(backendRoot, "config"), { recursive: true });
await copyFile(path.join(projectRoot, "config/rules.example.json"), path.join(backendRoot, "config/rules.example.json"));

const manifest = JSON.parse(await readFile(path.join(projectRoot, "package.json"), "utf8"));
await writeFile(path.join(backendRoot, "package.json"), JSON.stringify({
  name: manifest.name, version: manifest.version, private: true, type: "module",
  dependencies: manifest.dependencies, devDependencies: manifest.devDependencies,
}, null, 2));
const lock = await readFile(path.join(projectRoot, "package-lock.json"), "utf8");
await writeFile(path.join(backendRoot, "package-lock.json"), lock);
const digest = createHash("sha256").update(lock).digest("hex");
const marker = path.join(backendRoot, ".dependency-lock-sha256");
if (await readFile(marker, "utf8").catch(() => "") !== digest || !(await exists(path.join(backendRoot, "node_modules/googleapis/package.json")))) {
  const npmCli = process.env.npm_execpath || (process.platform === "win32"
    ? path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js")
    : path.resolve(path.dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js"));
  const install = spawnSync(process.execPath, [npmCli, "ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"],
    { cwd: backendRoot, stdio: "inherit", windowsHide: true });
  if (install.status !== 0) throw install.error || new Error("Falha ao preparar dependencias de producao.");
  await writeFile(marker, digest);
}

for (const name of [".env", "credentials", "runtime", "models", "config/rules.json"]) {
  if (await exists(path.join(backendRoot, name))) throw new Error("Dados privados nos recursos: " + name);
}

await prepareAudioTools(path.join(backendRoot, "tools"));
await copyFile(process.execPath, path.join(resourcesRoot, process.platform === "win32" ? "node.exe" : "node"));
console.log(`[tauri] Backend preparado sem .env, regras privadas, tokens ou modelos: ${backendRoot}`);

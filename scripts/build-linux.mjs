import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
function docker(args, capture = false) {
  const result = spawnSync("docker", args, { windowsHide: true, encoding: "utf8", timeout: capture ? 30000 : undefined, stdio: capture ? "pipe" : "inherit" });
  if (result.error?.code === "ETIMEDOUT") throw new Error("Docker nao respondeu em 30 segundos. Abra o Docker Desktop, aguarde o motor Linux e tente novamente.");
  if (result.error) throw new Error("Docker nao encontrado. Instale/use Docker com containers Linux ou compile nativamente conforme LINUX.md.");
  if (result.status !== 0) throw new Error(capture ? "Docker indisponivel. Abra o Docker Desktop em modo Linux e tente novamente. Nenhum pacote do sistema foi instalado por este script." : `Falha em docker ${args[0]}. Veja o diagnostico acima.`);
  return result.stdout?.trim();
}

// Do not silently send the private build context to a remote Docker host.
if (process.env.DOCKER_HOST && !/^(npipe|unix):/.test(process.env.DOCKER_HOST)) throw new Error("Use um Docker local para este build privado; DOCKER_HOST aponta para rede.");
const context = JSON.parse(docker(["context", "inspect"], true))[0];
if (!/^(npipe|unix):/.test(context?.Endpoints?.docker?.Host ?? "")) throw new Error("O contexto Docker nao e local. Selecione um contexto local antes de gerar o pacote.");
if (docker(["info", "--format", "{{.OSType}}"], true) !== "linux") throw new Error("Mude o Docker para containers Linux.");

const staging = await fsp.mkdtemp(path.join(os.tmpdir(), "bot-linux-build-"));
const output = path.join(root, "release", "linux");
try {
  // Deliberate allowlist: no .env, token, personal rules, .git, Qt or Windows binaries.
  for (const name of ["package.json", "package-lock.json", "src", "app-ui", "scripts", "tests"]) {
    await fsp.cp(path.join(root, name), path.join(staging, name), { recursive: true });
  }
  await fsp.mkdir(path.join(staging, "config"), { recursive: true });
  await fsp.copyFile(path.join(root, "config/rules.example.json"), path.join(staging, "config/rules.example.json"));
  await fsp.mkdir(path.join(staging, "src-tauri"), { recursive: true });
  for (const name of ["Cargo.toml", "Cargo.lock", "build.rs", "tauri.conf.json", "tauri.linux.conf.json", "src", "icons", "capabilities"]) {
    try { await fsp.cp(path.join(root, "src-tauri", name), path.join(staging, "src-tauri", name), { recursive: true }); }
    catch (error) { if (error.code !== "ENOENT" || !["icons", "capabilities"].includes(name)) throw error; }
  }
  console.log("[linux] Compilando em container local Ubuntu 22.04. Primeira execução pode baixar vários GB de ferramentas e caches.");
  docker(["build", "--platform", "linux/amd64", "-t", "live-trigger-desk-linux-build:local", "-f", path.join(staging, "scripts/linux/Dockerfile"), staging]);
  await fsp.mkdir(output, { recursive: true });
  docker(["run", "--rm", "--network=none", "--mount", `type=bind,source=${output},target=/out`, "live-trigger-desk-linux-build:local"]);
  console.log(`[linux] Pacotes e metadados em ${output}. Valide a abertura, microfone e Google na distribuição de destino antes de entregar.`);
} finally {
  // mkdtemp belongs to this invocation only; never delete the workspace/cache.
  await fsp.rm(staging, { recursive: true, force: true });
}

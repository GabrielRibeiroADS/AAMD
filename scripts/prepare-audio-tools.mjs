import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadEnvironment } from "../src/config.js";
import { resolveToolPath, resolveWhisperServer } from "../src/tool-paths.js";
import { bundleLinuxTool, copyLinuxPackageNotice } from "./linux-tool-bundle.mjs";

const root = path.resolve(import.meta.dirname, "..");

function executable(command) {
  if (fs.existsSync(command) && fs.statSync(command).isFile()) return path.resolve(command);
  const found = spawnSync(process.platform === "win32" ? "where.exe" : "which", [command], { encoding: "utf8", windowsHide: true });
  const file = found.stdout?.split(/\r?\n/).find(line => line.trim() && fs.existsSync(line.trim()));
  if (!file) throw new Error(`Ferramenta nao encontrada: ${command}. Configure o caminho na aba Avancado ou no .env antes de empacotar.`);
  return file.trim();
}

async function copyIfDifferent(source, target) {
  const normalize = file => process.platform === "win32" ? path.resolve(file).toLowerCase() : path.resolve(file);
  if (normalize(source) !== normalize(target)) await fsp.copyFile(source, target);
}

async function copyNotices(binary, destination) {
  const copied = new Set();
  let dir = path.dirname(binary);
  for (let depth = 0; depth < 5; depth++) {
    for (const name of ["LICENSE", "LICENSE.txt", "LICENSE.md", "COPYING", "COPYING.GPLv3", "COPYING.LGPLv2.1", "README.txt"]) {
      const candidate = path.join(dir, name);
      if (!copied.has(name) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        await copyIfDifferent(candidate, path.join(destination, name));
        copied.add(name);
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (![...copied].some(name => /LICENSE|COPYING/.test(name))) {
    if (process.platform === "linux" && await copyLinuxPackageNotice(binary, destination)) return;
    throw new Error(`Licenca nao encontrada junto de ${binary}. Inclua a licenca original antes de distribuir.`);
  }
}

async function copyMsvcRuntime(destination, env) {
  let redist = env.BUILD_MSVC_REDIST_X64;
  if (!redist) {
    const vswhere = path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Microsoft Visual Studio/Installer/vswhere.exe");
    const result = spawnSync(vswhere, ["-products", "*", "-property", "installationPath"], { encoding: "utf8", windowsHide: true });
    for (const installation of (result.stdout || "").split(/\r?\n/).filter(Boolean)) {
      const parent = path.join(installation.trim(), "VC/Redist/MSVC");
      const versions = (await fsp.readdir(parent).catch(() => [])).filter(name => /^\d/.test(name))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      redist = versions.map(version => path.join(parent, version, "x64")).find(dir => fs.existsSync(dir));
      if (redist) break;
    }
  }
  if (!redist || !fs.existsSync(redist)) throw new Error("Runtime MSVC redistribuivel x64 nao encontrado. Configure BUILD_MSVC_REDIST_X64 com a pasta Redist/MSVC/<versao>/x64 do Visual Studio.");
  for (const group of await fsp.readdir(redist)) {
    if (!/^Microsoft\.VC\d+\.(CRT|OpenMP)$/.test(group)) continue;
    for (const name of await fsp.readdir(path.join(redist, group))) {
      if (name.toLowerCase().endsWith(".dll")) await copyIfDifferent(path.join(redist, group, name), path.join(destination, name));
    }
  }
  for (const name of ["msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll", "vcomp140.dll"]) {
    if (!fs.existsSync(path.join(destination, name))) throw new Error(`DLL MSVC ausente no pacote: ${name}`);
  }
  await fsp.writeFile(path.join(destination, "MICROSOFT-RUNTIME-NOTICE.txt"), [
    "Microsoft Visual C++ Runtime (x64) e OpenMP — copyright Microsoft Corporation.",
    "Copias app-local dos binarios redistribuiveis do Visual Studio. Nao pertencem a licenca MIT do Whisper.",
    "A redistribuicao depende dos termos de licenca do Visual Studio do responsavel pelo build.",
    "https://learn.microsoft.com/en-us/cpp/windows/redistributing-visual-cpp-files",
    "https://learn.microsoft.com/en-us/cpp/windows/deployment-in-visual-cpp",
    "Estas copias locais precisam ser atualizadas junto com o aplicativo, a partir de um runtime suportado.",
    "",
  ].join("\n"));
}

export async function prepareAudioTools(target = path.join(root, "tools")) {
  if (!["win32", "linux", "darwin"].includes(process.platform)) throw new Error("Plataforma não suportada.");
  if (process.platform === "win32" && process.arch !== "x64") throw new Error("Os redistribuiveis Windows deste build sao x64.");
  const env = loadEnvironment(root);
  const ffmpeg = executable(env.BUILD_FFMPEG_PATH || resolveToolPath("ffmpeg", env.FFMPEG_PATH, root));
  const whisper = executable(env.BUILD_WHISPER_CLI_PATH || resolveToolPath("whisper-cli", env.WHISPER_CLI_PATH, root));
  const server = executable(env.BUILD_WHISPER_SERVER_PATH || resolveWhisperServer(env.WHISPER_SERVER_PATH, whisper, root));
  const directory = file => process.platform === "win32" ? path.dirname(file).toLowerCase() : path.dirname(file);
  if (directory(whisper) !== directory(server)) throw new Error("Para empacotar, use Whisper CLI e Server da mesma pasta/compilacao para evitar bibliotecas incompativeis.");
  const groups = [{ name: "ffmpeg", binaries: [ffmpeg], source: ffmpeg },
    { name: "whisper", binaries: [whisper, server], source: server }];
  if (process.platform === "linux") {
    const pactl = executable(env.BUILD_PACTL_PATH || "pactl");
    groups.push({ name: "pulse", binaries: [pactl], source: pactl });
    const secret = executable(env.BUILD_SECRET_TOOL_PATH || "secret-tool");
    groups.push({ name: "secret", binaries: [secret], source: secret });
  }
  for (const group of groups) {
    const destination = path.join(target, group.name);
    await fsp.mkdir(destination, { recursive: true });
    for (const binary of group.binaries) {
      const name = group.name === "ffmpeg" ? "ffmpeg" : group.name === "pulse" ? "pactl" : group.name === "secret" ? "secret-tool" : binary === server ? "whisper-server" : "whisper-cli";
      if (process.platform === "linux") await bundleLinuxTool(binary, destination, name);
      else if (process.platform === "darwin") {
        const deps = spawnSync("otool", ["-L", binary], { encoding: "utf8" });
        if (deps.status !== 0 || deps.stdout.trim().split("\n").slice(1).some(line => !/^\s+\/(usr\/lib|System\/Library)\//.test(line))) {
          throw new Error("Use uma compilação macOS sem dependências externas: " + name);
        }
        await copyIfDifferent(binary, path.join(destination, name));
        await fsp.chmod(path.join(destination, name), 0o755);
      }
      else await copyIfDifferent(binary, path.join(destination, `${name}.exe`));
    }
    for (const dir of new Set(group.binaries.map(file => path.dirname(file)))) {
      for (const name of await fsp.readdir(dir)) {
        if (process.platform === "win32" && name.toLowerCase().endsWith(".dll")) await copyIfDifferent(path.join(dir, name), path.join(destination, name));
      }
    }
    await copyNotices(group.source, destination);
    if (group.name === "whisper" && process.platform === "win32") await copyMsvcRuntime(destination, env);
  }
  await fsp.writeFile(path.join(target, "THIRD-PARTY-NOTICES.txt"), [
    "Ferramentas de audio de terceiros — AAMD",
    "Whisper.cpp: https://github.com/ggml-org/whisper.cpp (licenca MIT; veja whisper/LICENSE).",
    "FFmpeg: https://ffmpeg.org — a licenca depende da compilacao copiada; veja ffmpeg/LICENSE e README.txt.",
    "A compilacao local pode conter componentes GPL. Antes de distribuir, disponibilize o codigo-fonte correspondente e cumpra as licencas dos componentes, inclusive em distribuicao privada.",
    "Os executaveis sao processos separados, copiados da instalacao local do responsavel pelo build.",
    "Modelos de voz, tokens, gravacoes e configuracoes pessoais NAO acompanham o instalador.",
    "",
  ].join("\n"));
  console.log(`[audio] FFmpeg, Whisper Server/CLI, bibliotecas e licencas preparados para ${process.platform}/${process.arch}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await prepareAudioTools();

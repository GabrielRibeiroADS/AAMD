import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";

// glibc and its loader must come from one coherent host installation. Never mix
// a bundled libc with the host loader. Build on the oldest supported distro.
const HOST_LIBRARIES = /^(?:ld-linux[^/]*|ld64[^/]*|lib(?:c|m|mvec|pthread|dl|rt|resolv|util|anl|nss_[^.]+))\.so(?:\.|$)/;

export function parseLinuxDependencies(output) {
  if (/=>\s+not found/.test(output)) throw new Error(`Biblioteca Linux ausente:\n${output}`);
  return output.split(/\r?\n/).flatMap(line => {
    const match = line.match(/^\s*(\S+)\s+=>\s+(\/.*?)\s+\(0x[0-9a-f]+\)/i);
    return match && !HOST_LIBRARIES.test(match[1]) ? [{ name: match[1], source: match[2] }] : [];
  });
}

export async function assertLinuxExecutable(binary, architecture = process.arch) {
  const handle = await fsp.open(binary, "r");
  const header = Buffer.alloc(20);
  try { await handle.read(header, 0, header.length, 0); } finally { await handle.close(); }
  if (!header.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) || header[4] !== 2 || header[5] !== 1) {
    throw new Error(`Esperado executavel Linux ELF 64-bit (nao um .exe ou script): ${binary}`);
  }
  const machine = { x64: 62, arm64: 183 }[architecture];
  if (!machine || header.readUInt16LE(18) !== machine) throw new Error(`Arquitetura incompativel com ${architecture}: ${binary}`);
}

function dependencies(binary) {
  const result = spawnSync("ldd", [binary], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });
  if (result.error) throw result.error;
  if (result.status !== 0 && !/not a dynamic executable|statically linked/.test(result.stdout + result.stderr)) {
    throw new Error(`Nao foi possivel verificar as bibliotecas de ${binary}: ${result.stderr}`);
  }
  return parseLinuxDependencies(result.stdout);
}

export async function copyLinuxPackageNotice(binary, target) {
  for (const source of new Set([binary, await fsp.realpath(binary)])) {
    const owner = spawnSync("dpkg-query", ["-S", source], { encoding: "utf8" });
    const pkg = owner.stdout?.split(/\r?\n/).map(line => line.match(/^([a-z0-9][a-z0-9+.-]*(?::[a-z0-9]+)?):\s/)).find(Boolean)?.[1];
    if (!pkg) continue;
    const copyright = path.join("/usr/share/doc", pkg.split(":")[0], "copyright");
    if (!fs.existsSync(copyright)) continue;
    const directory = path.join(target, "licenses");
    await fsp.mkdir(directory, { recursive: true });
    await fsp.copyFile(copyright, path.join(directory, `${pkg.replaceAll(":", "-")}.copyright`));
    const version = spawnSync("dpkg-query", ["-W", "-f=${Version}", pkg], { encoding: "utf8" }).stdout?.trim();
    return { package: pkg, version, file: path.basename(binary) };
  }
  return null;
}

export async function bundleLinuxTool(binary, destination, name) {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error("Nome de ferramenta invalido.");
  await assertLinuxExecutable(binary);
  await fsp.mkdir(path.join(destination, "lib"), { recursive: true });
  const packages = [];
  for (const library of dependencies(binary)) {
    const target = path.join(destination, "lib", library.name);
    await fsp.copyFile(library.source, target);
    await fsp.chmod(target, 0o755);
    const notice = await copyLinuxPackageNotice(library.source, destination);
    if (notice) packages.push(notice);
    else if (path.dirname(library.source) !== path.dirname(binary)) {
      throw new Error(`Licenca da biblioteca ${library.source} nao localizada via dpkg. Use o ambiente de build documentado.`);
    }
  }
  const realBinary = path.join(destination, `${name}.bin`);
  await fsp.copyFile(binary, realBinary);
  await fsp.chmod(realBinary, 0o755);
  // Only this child gets these libraries, never Tauri or the user's session.
  await fsp.writeFile(path.join(destination, name), [
    "#!/bin/sh", "set -eu",
    'bot_tool_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)',
    'export LD_LIBRARY_PATH="$bot_tool_dir/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"',
    `exec "$bot_tool_dir/${name}.bin" "$@"`, "",
  ].join("\n"), { mode: 0o755 });
  await fsp.chmod(path.join(destination, name), 0o755);
  await fsp.writeFile(path.join(destination, `${name}-dependencies.json`), JSON.stringify(packages, null, 2) + "\n");
}

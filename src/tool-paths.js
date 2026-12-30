import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const codeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function resolveToolPath(name, configured, baseDir = process.cwd()) {
  const value = String(configured ?? "").trim();
  if (value && (path.isAbsolute(value) || /[\\/]/.test(value))) return path.resolve(baseDir, value);
  const fileName = `${name}${process.platform === "win32" ? ".exe" : ""}`;
  for (const root of [process.env.BOT_BUNDLED_TOOLS_DIR, path.join(codeRoot, "tools"), path.join(baseDir, "tools")].filter(Boolean)) {
    const candidate = path.join(root, name.startsWith("whisper") ? "whisper" : name === "pactl" ? "pulse" : name === "secret-tool" ? "secret" : "ffmpeg", fileName);
    if (fs.existsSync(candidate)) return candidate;
  }
  return value || name;
}

export function resolveWhisperServer(configured, cliPath, baseDir) {
  if (configured) return resolveToolPath("whisper-server", configured, baseDir);
  if (cliPath && /[\\/]/.test(cliPath)) {
    const sibling = path.join(path.dirname(path.resolve(baseDir, cliPath)), process.platform === "win32" ? "whisper-server.exe" : "whisper-server");
    if (fs.existsSync(sibling)) return sibling;
  }
  return resolveToolPath("whisper-server", "", baseDir);
}

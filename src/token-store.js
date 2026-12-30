import fsp from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { atomicWrite } from "./atomic-file.js";
import { managedProcess } from "./process-utils.js";
import { resolveToolPath } from "./tool-paths.js";

export function secretToolOutput(operation, result, output) {
  // libsecret uses exit 1 both for an absent entry (no stderr) and a service
  // failure (stderr). Missing entries must not make reconnect impossible.
  if (!result.error && ["lookup", "clear"].includes(operation) && result.code === 1 && !result.stderr?.trim() && !output.trim()) return null;
  if (result.error || result.code !== 0) {
    throw new Error("Nao foi possivel acessar o cofre de senhas do Linux. Abra/desbloqueie o cofre da sua sessão (GNOME Keyring ou serviço Secret Service compatível) e tente novamente. O token nao sera salvo em texto simples.");
  }
  return output.trim();
}

async function secretService(operation, id, input) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("Referencia do cofre Linux invalida. Reconecte sua conta.");
  const args = [operation, ...(operation === "store" ? ["--label=AAMD — YouTube"] : []),
    "application", "com.livetriggerdesk.desktop", "entry", id];
  const signal = AbortSignal.timeout(30000);
  let output = "";
  const task = managedProcess(resolveToolPath("secret-tool", ""), args, {
    signal, stdin: operation === "store", onStdout: chunk => { output = (output + chunk.toString()).slice(-1024 * 1024); },
  });
  if (input !== undefined) {
    task.child.stdin.on("error", () => {});
    task.child.stdin.end(input);
  }
  const result = await task.done;
  // Keep provider errors and tokens out of logs and command arguments.
  return secretToolOutput(operation, { ...result, error: result.error || (signal.aborted ? signal.reason : null) }, output);
}

function protect(operation, input) {
  return new Promise((resolve, reject) => {
    const script = fileURLToPath(new URL("./windows-token-protection.ps1", import.meta.url));
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-Operation", operation],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error("A protecao de credenciais do Windows nao respondeu.")); }, 15000);
    child.stdout.on("data", (chunk) => { output += chunk.toString(); });
    child.stderr.resume();
    child.stdin.on("error", () => {});
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(output);
      else reject(new Error("Nao foi possivel acessar o token protegido. Reconecte a conta neste usuario do Windows."));
    });
    // Tokens never appear in command arguments or logs.
    child.stdin.end(input);
  });
}

export async function readToken(file, { platform = process.platform, linuxStore = secretService } = {}) {
  try {
    const stored = JSON.parse(await fsp.readFile(file, "utf8"));
    if (stored.protection === "windows-dpapi") {
      if (platform !== "win32") throw new Error("Este token pertence a um usuario do Windows. Reconecte a conta.");
      return JSON.parse(await protect("unprotect", stored.data));
    }
    if (stored.protection === "linux-secret-service") {
      if (platform !== "linux") throw new Error("Este token pertence a um cofre Linux. Reconecte a conta neste sistema.");
      const token = await linuxStore("lookup", stored.id);
      return token === null ? null : JSON.parse(token);
    }
    if (stored.protection) throw new Error("Protecao de token desconhecida. Reconecte sua conta.");
    return stored;
  } catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

export async function writeToken(file, token, { platform = process.platform, linuxStore = secretService } = {}) {
  if (platform === "linux") {
    let previous;
    try { previous = JSON.parse(await fsp.readFile(file, "utf8")); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    const id = previous?.protection === "linux-secret-service" ? previous.id : randomUUID();
    await linuxStore("store", id, JSON.stringify(token));
    try { await atomicWrite(file, JSON.stringify({ version: 1, protection: "linux-secret-service", id }) + "\n"); }
    catch (error) {
      if (id !== previous?.id) await linuxStore("clear", id).catch(() => {});
      throw error;
    }
    return;
  }
  const stored = platform === "win32"
    ? { version: 1, protection: "windows-dpapi", data: await protect("protect", JSON.stringify(token)) }
    : token;
  await atomicWrite(file, `${JSON.stringify(stored)}\n`);
}

export async function deleteToken(file, { platform = process.platform, linuxStore = secretService } = {}) {
  let stored;
  try { stored = JSON.parse(await fsp.readFile(file, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return; if (!(error instanceof SyntaxError)) throw error; }
  if (stored?.protection === "linux-secret-service" && platform === "linux") await linuxStore("clear", stored.id);
  await fsp.unlink(file).catch(error => { if (error.code !== "ENOENT") throw error; });
}

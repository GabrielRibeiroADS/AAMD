import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

export function abortError(message = "Operacao cancelada.") {
  return Object.assign(new Error(message), { name: "AbortError" });
}

export function isAbortError(error) {
  return error?.name === "AbortError" || error?.code === "ABORT_ERR";
}

export { delay };

// Own the child until it exits, including when startup or an inference is cancelled.
export function managedProcess(command, args, { signal, onStdout, onStderr, cwd, env, stdin = false } = {}) {
  signal?.throwIfAborted();
  const child = spawn(command, args, {
    cwd, env, windowsHide: true, stdio: [stdin ? "pipe" : "ignore", "pipe", "pipe"],
  });
  let stderr = "";
  let closed = false;
  let forceTimer;
  const stop = () => {
    if (!closed) {
      child.kill("SIGTERM");
      forceTimer ??= setTimeout(() => { if (!closed) child.kill("SIGKILL"); }, 1500);
      forceTimer.unref();
    }
  };
  const done = new Promise((resolve) => {
    child.once("error", (error) => resolve({ code: null, error }));
    child.once("close", (code, exitSignal) => resolve({ code, signal: exitSignal }));
  }).then((result) => {
    closed = true;
    clearTimeout(forceTimer);
    signal?.removeEventListener("abort", stop);
    return { ...result, stderr };
  });
  child.stdout.on("data", (chunk) => onStdout?.(chunk));
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk.toString()).slice(-12000);
    onStderr?.(chunk);
  });
  signal?.addEventListener("abort", stop, { once: true });
  if (signal?.aborted) stop();
  return { child, done, stop, get closed() { return closed; }, get stderr() { return stderr; } };
}

export async function runCommand(command, args, { timeoutMs = 15000, signal, ...options } = {}) {
  const combined = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
  let stdout = "";
  const task = managedProcess(command, args, {
    ...options, signal: combined,
    onStdout(chunk) { stdout = (stdout + chunk.toString()).slice(-1024 * 1024); },
  });
  const result = await task.done;
  combined.throwIfAborted();
  if (result.error) throw result.error;
  return { ...result, stdout };
}

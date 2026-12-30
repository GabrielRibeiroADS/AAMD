import test from "node:test";
import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { managedProcess, runCommand, delay } from "../src/process-utils.js";

const root = path.resolve(import.meta.dirname, "..");
const entry = path.join(root, "src/app-server.js");

async function workspace() {
  return fsp.mkdtemp(path.join(os.tmpdir(), "bot-startup-test-"));
}

const deadline = (ms, message) => delay(ms, undefined, { ref: false }).then(() => { throw new Error(message); });

test("Abrir o painel nao carrega antecipadamente o SDK Google", async () => {
  const script = `
    import { createRequire } from 'node:module';
    await import(${JSON.stringify(pathToFileURL(entry).href)});
    const require = createRequire(${JSON.stringify(pathToFileURL(entry).href)});
    const loaded = Object.keys(require.cache).filter(file => file.replaceAll('\\\\', '/').includes('/node_modules/googleapis/'));
    console.log(JSON.stringify(loaded));
  `;
  const result = await runCommand(process.execPath, ["--input-type=module", "-e", script], { cwd: root });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), []);
});

test("Entrada desktop registra a URL, responde e encerra por stdin", async t => {
  const dir = await workspace();
  let stdout = "";
  let resolveReady;
  const ready = new Promise(resolve => { resolveReady = resolve; });
  const task = managedProcess(process.execPath, [entry, "--panel-port=0"], {
    cwd: dir, stdin: true,
    env: { ...process.env, BOT_DESKTOP_RUNTIME: "tauri", BOT_DESKTOP_PARENT_PID: String(process.pid) },
    onStdout(chunk) {
      stdout += chunk.toString();
      const match = stdout.match(/\[boot\] painel pronto em (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) resolveReady(match[1]);
    },
  });
  // Windows can lock the child's working directory. Always stop the child
  // before removing that directory, including when a startup assertion fails.
  t.after(async () => {
    task.stop();
    await task.done;
    await fsp.rm(dir, { recursive: true, force: true });
  });
  const url = await Promise.race([
    ready,
    task.done.then(result => { throw new Error(`Backend encerrou antes de iniciar: ${result.stderr}`); }),
    deadline(30000, "Backend nao anunciou que estava pronto."),
  ]);
  assert(stdout.includes("[boot] iniciando backend local"));
  const response = await fetch(url + "/api/status", { signal: AbortSignal.timeout(2000) });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status.status, "stopped");
  assert.match(await (await fetch(url, { signal: AbortSignal.timeout(5000) })).text(), /<title>AAMD/);
  task.child.stdin.end("shutdown\n");
  const result = await Promise.race([task.done, deadline(5000, "Backend nao encerrou.")]);
  assert.equal(result.code, 0, result.stderr);
});

test("Desktop falha com diagnostico se a porta escolhida for ocupada", async t => {
  const dir = await workspace();
  const occupied = net.createServer();
  const sockets = new Set();
  occupied.on("connection", socket => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  await new Promise(resolve => occupied.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => occupied.close(resolve));
    await fsp.rm(dir, { recursive: true, force: true });
  });
  const port = occupied.address().port;
  const result = await runCommand(process.execPath, [entry, `--panel-port=${port}`], {
    cwd: dir, stdin: true,
    env: { ...process.env, BOT_DESKTOP_RUNTIME: "tauri", BOT_DESKTOP_PARENT_PID: String(process.pid) },
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, new RegExp(`A porta local ${port} ja esta em uso`));
  assert(!result.stdout.includes("painel pronto"));
});

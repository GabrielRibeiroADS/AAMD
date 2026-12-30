import test from "node:test";
import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { loadAppConfig, loadEnvironment } from "../src/config.js";
import { PcmWindowQueue } from "../src/pcm-window-queue.js";

test("Reiniciar le a configuracao salva sem contaminar process.env", async t => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "bot-config-test-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  await fsp.mkdir(path.join(dir, "config"));
  await fsp.writeFile(path.join(dir, "config/rules.json"), JSON.stringify({ rules: [{ triggers: ["oi"], message: "ola" }] }));
  const environment = {};
  await fsp.writeFile(path.join(dir, ".env"), "WHISPER_THREADS=2\nTRANSCRIPT_SOURCE=stdin\n");
  assert.equal((await loadAppConfig([], { baseDir: dir, environment })).whisper.threads, 2);
  await fsp.writeFile(path.join(dir, ".env"), "WHISPER_THREADS=4\nTRANSCRIPT_SOURCE=ffmpeg-whispercpp-live\n");
  const next = await loadAppConfig([], { baseDir: dir, environment });
  assert.equal(next.whisper.threads, 4);
  assert.equal(next.source, "ffmpeg-whispercpp-live");
  assert.deepEqual(environment, {});
  assert.equal(loadEnvironment(dir, { WHISPER_THREADS: "6" }).WHISPER_THREADS, "6");
});

test("Buffer de audio consome janelas em ordem e limita atraso", () => {
  const queue = new PcmWindowQueue({ windowMs: 1000, minMs: 500, maxMs: 3000, overlapMs: 0 });
  queue.append(Buffer.alloc(32000, 1));
  queue.append(Buffer.alloc(32000, 2));
  const first = queue.take();
  const second = queue.take();
  assert.equal(first.buffer[0], 1);
  assert.equal(second.buffer[0], 2);
  assert.equal(queue.take(), null);
  queue.append(Buffer.alloc(32000 * 10, 3));
  assert(queue.pendingMs <= 3000);
  assert(queue.take().droppedMs > 0);
});

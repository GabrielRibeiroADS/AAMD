import test from "node:test";
import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { WhisperModelManager } from "../src/whisper-models.js";

const data = Buffer.from("fake-model-only-for-test");
const model = { id: "test", name: "Test", fileName: "test.bin", sha256: createHash("sha256").update(data).digest("hex") };
async function setup(t, fetchImpl, overrides = {}) {
  const baseDir = await fsp.mkdtemp(path.join(os.tmpdir(), "bot-download-test-"));
  const manager = new WhisperModelManager({ baseDir, catalog: [{ ...model, ...overrides }], fetchImpl });
  t.after(async () => { await manager.close(); await fsp.rm(baseDir, { recursive: true, force: true }); });
  return { baseDir, manager };
}

test("Download iniciado uma vez, verifica SHA e publica somente arquivo completo", async t => {
  let requests = 0;
  const { baseDir, manager } = await setup(t, async () => { requests++; return new Response(data); });
  manager.start("test");
  manager.start("test");
  await manager.tasks.get("test").promise;
  assert.equal(requests, 1);
  assert.equal(manager.downloads.get("test").state, "complete");
  assert.deepEqual(await fsp.readFile(path.join(baseDir, "models/test.bin")), data);
});

test("Arquivo corrompido nao e instalado", async t => {
  const { baseDir, manager } = await setup(t, async () => new Response("corrupted"));
  manager.start("test");
  await manager.tasks.get("test").promise;
  assert.equal(manager.downloads.get("test").state, "error");
  assert.deepEqual(await fsp.readdir(path.join(baseDir, "models")), []);
});

test("Cancelar um download aborta requisicao e remove so seu arquivo parcial", async t => {
  let notify;
  const ready = new Promise(resolve => { notify = resolve; });
  const { baseDir, manager } = await setup(t, async (_url, { signal }) => {
    notify();
    return await new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  });
  manager.start("test");
  await ready;
  await fsp.writeFile(path.join(baseDir, "models/keep-me.bin"), "user-file");
  await manager.cancel("test");
  assert.equal(manager.downloads.get("test").state, "cancelled");
  assert.deepEqual(await fsp.readdir(path.join(baseDir, "models")), ["keep-me.bin"]);
});

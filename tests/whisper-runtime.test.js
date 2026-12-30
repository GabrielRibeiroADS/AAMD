import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { WhisperRuntime } from "../src/whisper-runtime.js";

function runtime(fetchImpl = async () => Response.json({ text: "Uma frase." })) {
  let spawns = 0;
  let exits = 0;
  const config = { engine: "server", serverPath: "fake-whisper", modelPath: fileURLToPath(import.meta.url), language: "pt", threads: 2 };
  const instance = new WhisperRuntime(config, {
    spawnProcess: (_command, args, { signal }) => {
      spawns++;
      assert(args.includes("127.0.0.1"));
      assert(args.includes("--request-path"));
      let finish;
      const done = new Promise(resolve => { finish = resolve; });
      const stop = () => { if (!exits) { exits++; finish({ code: 0 }); } };
      signal.addEventListener("abort", stop, { once: true });
      return { done, stop };
    },
    fetchImpl: (url, options) => url.endsWith("/health") ? Promise.resolve(Response.json({ status: "ok" })) : fetchImpl(url, options),
  });
  return { instance, spawns: () => spawns, exits: () => exits };
}

test("Duas inferencias reutilizam um unico processo e carregamento", async () => {
  const { instance, spawns, exits } = runtime();
  await instance.start();
  assert.equal(await instance.transcribe(Buffer.alloc(44)), "Uma frase.");
  assert.equal(await instance.transcribe(Buffer.alloc(44)), "Uma frase.");
  assert.equal(instance.stats.calls, 2);
  assert.equal(spawns(), 1);
  await instance.stop();
  assert.equal(exits(), 1);
});

test("Whisper impede inferencias paralelas e aborta a atual ao parar", async () => {
  const { instance } = runtime((_url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }));
  await instance.start();
  const inflight = instance.transcribe(Buffer.alloc(44));
  const cancellation = assert.rejects(inflight);
  await assert.rejects(instance.transcribe(Buffer.alloc(44)), /em andamento/);
  await instance.stop();
  await cancellation;
  assert.equal(instance.stats.calls, 0);
});

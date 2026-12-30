import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setImmediate as tick } from "node:timers/promises";
import { ChatDispatcher } from "../src/chat-dispatcher.js";
import { BotEngine } from "../src/bot-engine.js";
import { createStdinSource } from "../src/transcript-sources/stdin-source.js";

const logger = { info() {}, warn() {}, error() {} };
test("fila aguarda o restante dos 3 segundos entre regras distintas", async (t) => {
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  const sent = [];
  const dispatcher = new ChatDispatcher({
    logger, dryRun: true,
    wait: async ms => { now += ms; },
    onDelivered: item => sent.push([item.message, now]),
  });
  dispatcher.enqueue({ message: "like" });
  await dispatcher.flush();
  now = 3000;
  dispatcher.enqueue({ message: "inscreva-se" });
  await dispatcher.flush();
  assert.deepEqual(sent, [["like", 1000], ["inscreva-se", 4000]]);
});
const config = () => ({ source: "stdin", dryRun: true, verbose: false,
  audio: {}, whisper: {}, youtube: {}, globalCooldownMs: 0, messageDedupeMs: 100,
  transcriptHistorySize: 1, commands: {}, rules: [{ id: "one", enabled: true,
    triggers: ["teste"], normalizedTriggers: ["teste"], message: "Funcionou", cooldownMs: 0 }] });

test("Parar cancela mensagem aguardando cooldown e rejeita novos itens", async () => {
  let sends = 0;
  let waiting;
  const startedWaiting = new Promise(resolve => { waiting = resolve; });
  const dispatcher = new ChatDispatcher({ logger, dryRun: false,
    client: { async sendMessage() { sends++; } },
    wait: (_ms, signal) => new Promise((resolve, reject) => {
      waiting();
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }) });
  dispatcher.nextSendAt = Date.now() + 60000;
  dispatcher.enqueue({ message: "nao enviar" });
  await startedWaiting;
  await dispatcher.stop();
  assert.equal(sends, 0);
  assert.equal(dispatcher.queue.length, 0);
  assert.equal(dispatcher.enqueue({ message: "tarde" }), false);
});

test("Cota esgotada interrompe a fila; timeout ambiguo nao repete um POST", async () => {
  for (const failure of [Object.assign(new Error("quota"), {
    response: { status: 403, data: { error: { errors: [{ reason: "quotaExceeded" }] } } },
  }), new Error("network timeout")]) {
    let sends = 0;
    let observed;
    const dispatcher = new ChatDispatcher({ logger, dryRun: false, globalCooldownMs: 0,
      client: { async sendMessage() { sends++; throw failure; } }, onError: error => { observed = error; } });
    dispatcher.enqueue({ message: "um" });
    dispatcher.enqueue({ message: "dois" });
    await dispatcher.flush();
    assert.equal(sends, 1);
    assert.equal(observed, failure);
    assert.equal(dispatcher.queue.length, 0);
  }
});

test("Rate limit explicito tem repeticao limitada", async () => {
  let sends = 0;
  const dispatcher = new ChatDispatcher({ logger, dryRun: false, wait: async () => {},
    client: { async sendMessage() { sends++; throw Object.assign(new Error("limit"), {
      response: { status: 429 },
    }); } } });
  dispatcher.enqueue({ message: "um" });
  await dispatcher.flush();
  assert.equal(sends, 3);
});

test("Falha de captura muda para erro, limpa recursos e ignora transcricoes tardias", async () => {
  const sources = [];
  const engine = new BotEngine({ configLoader: async () => config(), sourceFactory: () => {
    const source = new EventEmitter();
    source.start = async () => {};
    source.stop = async () => { source.stopped = true; };
    sources.push(source);
    return source;
  } });
  await engine.start();
  sources[0].emit("error", new Error("Microfone desconectado"));
  assert.equal(engine.getStatus().status, "error");
  assert.equal(engine.getStatus().running, false);
  assert.match(engine.getStatus().lastError, /Microfone/);
  await tick();
  assert.equal(sources[0].stopped, true);
  await engine.start();
  sources[0].emit("transcript", { text: "teste", source: "old" });
  assert.equal(engine.getStatus().metrics.transcripts, 0);
  sources[1].emit("transcript", { text: "teste", source: "current" });
  assert.equal(engine.getStatus().metrics.triggers, 1);
  await engine.stop();
});

test("Parar durante inicializacao aborta a fonte e permite reinicio", async () => {
  let initialized;
  const starting = new Promise(resolve => { initialized = resolve; });
  let starts = 0;
  let stops = 0;
  const engine = new BotEngine({ configLoader: async () => config(), sourceFactory: () => {
    const source = new EventEmitter();
    source.start = async ({ signal }) => {
      if (++starts > 1) return;
      initialized();
      await new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    };
    source.stop = async () => { stops++; };
    return source;
  } });
  const run = engine.start();
  await starting;
  await engine.stop();
  await run;
  assert.equal(engine.getStatus().status, "stopped");
  assert.equal(stops, 1);
  await engine.start();
  assert.equal(engine.getStatus().running, true);
  await engine.stop();
  assert.equal(stops, 2);
});

test("Simulador funciona sem terminal e nunca cria cliente Google", async () => {
  const engine = new BotEngine({ interactive: false, configLoader: async () => config(),
    sourceFactory: (_config, options) => createStdinSource(options),
    youtubeFactory: () => { throw new Error("Nao deve autorizar"); } });
  const entries = [];
  engine.on("log", entry => entries.push(entry.message));
  await engine.start();
  engine.submitText("teste");
  await engine.dispatcher.flush();
  assert.equal(engine.getStatus().metrics.triggers, 1);
  assert(entries.some(message => message.includes("enviaria ao chat: Funcionou")));
  await engine.stop();
  assert.throws(() => engine.submitText("teste"), /Inicie/);
});

test("Inicios concorrentes compartilham sessao e Parar vence um reinicio pendente", async () => {
  let sources = 0;
  const engine = new BotEngine({ interactive: false, configLoader: async () => config(),
    sourceFactory: (_config, options) => { sources++; return createStdinSource(options); } });
  await engine.start();
  await engine.stop();
  await Promise.all([engine.start(), engine.start(), engine.start()]);
  assert.equal(sources, 2);
  await engine.stop();
  const pending = engine.start();
  await engine.stop();
  await pending;
  assert.equal(sources, 2);
  assert.equal(engine.getStatus().running, false);
});

test("Historico consumido nao dispara a mesma frase numa transcricao posterior", async () => {
  const engine = new BotEngine({ interactive: false,
    configLoader: async () => ({ ...config(), transcriptHistorySize: 3 }) });
  await engine.start();
  engine.submitText("teste");
  engine.submitText("agora outro assunto");
  assert.equal(engine.getStatus().metrics.triggers, 1);
  await engine.stop();
});

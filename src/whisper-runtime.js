import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import net from "node:net";
import { randomBytes } from "node:crypto";
import { managedProcess, runCommand, delay } from "./process-utils.js";

async function availablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export class WhisperRuntime {
  constructor(whisper, { emit = () => {}, spawnProcess = managedProcess, fetchImpl = fetch } = {}) {
    this.config = whisper;
    this.emit = emit;
    this.spawnProcess = spawnProcess;
    this.fetch = fetchImpl;
    this.controller = new AbortController();
    this.task = null;
    this.started = false;
    this.startPromise = null;
    this.inFlight = null;
    this.stats = { engine: whisper.engine ?? "server", loadMs: 0, inferenceMs: 0, calls: 0 };
  }

  start({ signal } = {}) {
    if (this.startPromise) return this.startPromise;
    this.signal = AbortSignal.any([this.controller.signal, ...(signal ? [signal] : [])]);
    this.startPromise = this.doStart().catch(async (error) => {
      this.controller.abort();
      this.task?.stop();
      await this.task?.done;
      throw error;
    });
    return this.startPromise;
  }

  async doStart() {
    this.signal.throwIfAborted();
    if (!fs.existsSync(this.config.modelPath)) throw new Error("Baixe ou selecione um modelo Whisper antes de iniciar.");
    if (this.config.engine === "cli") {
      this.started = true;
      this.emit("warning", "Modo de compatibilidade: o modelo sera recarregado a cada trecho.");
      return;
    }
    const startedAt = Date.now();
    const port = await availablePort();
    this.signal.throwIfAborted();
    const prefix = `/${randomBytes(24).toString("hex")}`;
    this.url = `http://127.0.0.1:${port}${prefix}`;
    // Only generated WAV data is accepted; conversion and public assets are disabled.
    const args = ["-m", this.config.modelPath, "-t", String(this.config.threads),
      "-l", this.config.language, "--host", "127.0.0.1", "--port", String(port),
      "--request-path", prefix, "--public", "", "-nt"];
    if (!this.config.useGpu) args.push("-ng");
    if (this.config.prompt) args.push("--prompt", this.config.prompt);
    this.emit("warning", "Carregando o modelo na memoria. Voce pode cancelar pelo botao Parar.");
    this.task = this.spawnProcess(this.config.serverPath, args, {
      signal: this.signal,
      onStderr: (chunk) => this.emit("debug", chunk.toString().trim()),
    });
    this.task.done.then((result) => {
      this.exitResult = result;
      if (this.started && !this.signal.aborted) this.emit("error", new Error("O motor Whisper encerrou inesperadamente. Reinicie o bot."));
    });
    const deadline = Date.now() + (this.config.startupTimeoutMs ?? 180000);
    while (Date.now() < deadline) {
      this.signal.throwIfAborted();
      if (this.exitResult) throw new Error(`Nao foi possivel iniciar whisper-server. Confira o executavel e suas DLLs. ${this.exitResult.error?.message ?? this.exitResult.stderr}`);
      try {
        const response = await this.fetch(`${this.url}/health`, {
          signal: AbortSignal.any([this.signal, AbortSignal.timeout(1000)]),
        });
        const health = await response.json();
        if (response.ok && health.status === "ok") {
          this.started = true;
          this.stats.loadMs = Date.now() - startedAt;
          this.emit("performance", { ...this.stats });
          return;
        }
      } catch { this.signal.throwIfAborted(); }
      await delay(150, undefined, { signal: this.signal });
    }
    throw new Error("O Whisper demorou demais para carregar. Confira o modelo, a memoria disponivel e a opcao de GPU.");
  }

  transcribe(wavBuffer) {
    if (!this.started || this.signal.aborted) return Promise.reject(new Error("Motor Whisper indisponivel."));
    if (this.inFlight) return Promise.reject(new Error("Ja existe uma transcricao em andamento."));
    this.inFlight = this.infer(wavBuffer).finally(() => { this.inFlight = null; });
    return this.inFlight;
  }

  async infer(wavBuffer) {
    const startedAt = Date.now();
    const signal = AbortSignal.any([this.signal, AbortSignal.timeout(this.config.inferenceTimeoutMs ?? 120000)]);
    let text;
    if (this.config.engine === "cli") {
      await fsp.mkdir(this.config.outputDir, { recursive: true });
      const file = path.join(this.config.outputDir, `inference-${randomBytes(10).toString("hex")}.wav`);
      try {
        await fsp.writeFile(file, wavBuffer);
        const args = ["-m", this.config.modelPath, "-f", file, "-l", this.config.language,
          "-t", String(this.config.threads), "-nt", "-np"];
        if (!this.config.useGpu) args.push("-ng");
        if (this.config.prompt) args.push("--prompt", this.config.prompt);
        const result = await runCommand(this.config.cliPath, args, { signal, timeoutMs: 120000 });
        if (result.code !== 0) throw new Error(`Whisper falhou: ${result.stderr}`);
        text = result.stdout;
      } finally { await fsp.unlink(file).catch(() => {}); }
    } else {
      const form = new FormData();
      form.set("file", new Blob([wavBuffer], { type: "audio/wav" }), "audio.wav");
      form.set("response_format", "json");
      form.set("language", this.config.language);
      form.set("temperature", "0");
      if (this.config.prompt) form.set("prompt", this.config.prompt);
      const response = await this.fetch(`${this.url}/inference`, { method: "POST", body: form, signal });
      if (!response.ok) throw new Error(`O Whisper respondeu HTTP ${response.status}.`);
      const data = await response.json();
      if (data.error || typeof data.text !== "string") throw new Error("Resposta invalida do motor Whisper.");
      text = data.text;
    }
    signal.throwIfAborted();
    this.stats = { ...this.stats, inferenceMs: Date.now() - startedAt, calls: this.stats.calls + 1 };
    this.emit("performance", { ...this.stats });
    return text.replace(/\s+/g, " ").trim();
  }

  async stop() {
    this.controller.abort();
    this.task?.stop();
    await Promise.allSettled([this.task?.done, this.inFlight]);
    this.started = false;
  }
}

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const MODEL_BASE_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main";

const MODEL_CATALOG = Object.freeze([
  {
    id: "large-v3-turbo-q5_0",
    name: "Large v3 Turbo (recomendado)",
    description: "Melhor equilibrio para lives: alta precisao, menor uso de memoria e resposta mais rapida.",
    fileName: "ggml-large-v3-turbo-q5_0.bin",
    sizeLabel: "574 MB",
    memoryLabel: "aprox. 1,3 GB",
    speed: "Mais rapido",
    recommended: true,
    sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
  },
  {
    id: "large-v3-q5_0",
    name: "Large v3 quantizado",
    description: "Prioriza fidelidade ao Large v3 usando bem menos disco e memoria que o modelo completo.",
    fileName: "ggml-large-v3-q5_0.bin",
    sizeLabel: "1,08 GB",
    memoryLabel: "aprox. 2,4 GB",
    speed: "Equilibrado",
    recommended: false,
    sha256: "d75795ecff3f83b5faa89d1900604ad8c780abd5739fae406de19f23ecd98ad1",
  },
  {
    id: "large-v3",
    name: "Large v3 completo",
    description: "Modelo integral, com maior consumo de memoria e maior latencia. Indicado para hardware mais forte.",
    fileName: "ggml-large-v3.bin",
    sizeLabel: "3,1 GB",
    memoryLabel: "aprox. 4,7 GB",
    speed: "Mais lento",
    recommended: false,
    sha256: "64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2",
  },
]);

function publicModel(model, baseDir, currentModelPath, download) {
  const absolutePath = path.join(baseDir, "models", model.fileName);
  let installedBytes = 0;
  try {
    installedBytes = fs.statSync(absolutePath).size;
  } catch {}

  return {
    id: model.id,
    name: model.name,
    description: model.description,
    fileName: model.fileName,
    path: `models/${model.fileName}`,
    sizeLabel: model.sizeLabel,
    memoryLabel: model.memoryLabel,
    speed: model.speed,
    recommended: model.recommended,
    installed: installedBytes > 1024 * 1024,
    installedBytes,
    selected: path.resolve(baseDir, currentModelPath || "") === path.resolve(absolutePath),
    download: download ?? null,
  };
}

export class WhisperModelManager {
  constructor({ baseDir, onProgress, logger, fetchImpl = fetch, catalog = MODEL_CATALOG } = {}) {
    this.baseDir = path.resolve(baseDir ?? process.cwd());
    this.onProgress = onProgress ?? (() => {});
    this.logger = logger ?? (() => {});
    this.downloads = new Map();
    this.tasks = new Map();
    this.fetch = fetchImpl;
    this.catalog = catalog;
    this.closed = false;
  }

  list(currentModelPath = "") {
    return this.catalog.map((model) =>
      publicModel(model, this.baseDir, currentModelPath, this.downloads.get(model.id)),
    );
  }

  start(modelId) {
    if (this.closed) throw new Error("Gerenciador de modelos encerrado.");
    const model = this.catalog.find((item) => item.id === modelId);
    if (!model) {
      throw new Error("Modelo Whisper desconhecido.");
    }

    const current = this.downloads.get(modelId);
    if (this.tasks.has(modelId)) {
      return current;
    }

    const status = {
      id: model.id,
      state: "starting",
      receivedBytes: 0,
      totalBytes: 0,
      percent: 0,
      message: "Preparando download...",
    };
    this.downloads.set(model.id, status);
    this.emit(status);

    const controller = new AbortController();
    const temporaryPath = path.join(this.baseDir, "models", `${model.fileName}.${randomBytes(8).toString("hex")}.part`);
    const task = { controller, promise: null };
    this.tasks.set(model.id, task);
    task.promise = this.download(model, status, { signal: controller.signal, temporaryPath }).catch(async (error) => {
      await fsp.unlink(temporaryPath).catch(() => {});
      const failed = {
        ...status,
        state: controller.signal.aborted ? "cancelled" : "error",
        message: controller.signal.aborted ? "Download cancelado. Arquivo parcial descartado." : error.message,
      };
      this.downloads.set(model.id, failed);
      this.emit(failed);
      if (!controller.signal.aborted) this.logger("error", `[whisper] falha ao baixar ${model.name}: ${error.message}`);
    }).finally(() => { this.tasks.delete(model.id); });

    return status;
  }

  emit(status) {
    this.onProgress({ ...status });
  }

  async download(model, status, { signal, temporaryPath }) {
    const modelsDir = path.join(this.baseDir, "models");
    const targetPath = path.join(modelsDir, model.fileName);
    await fsp.mkdir(modelsDir, { recursive: true });
    signal.throwIfAborted();

    if (fs.existsSync(targetPath) && fs.statSync(targetPath).size > 1024 * 1024) {
      const complete = {
        ...status,
        state: "complete",
        percent: 100,
        message: "Modelo ja esta instalado.",
        path: `models/${model.fileName}`,
      };
      this.downloads.set(model.id, complete);
      this.emit(complete);
      return;
    }

    const response = await this.fetch(`${MODEL_BASE_URL}/${model.fileName}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(60 * 60 * 1000)]),
      redirect: "follow",
      headers: { "User-Agent": "Live-Trigger-Desk/0.2" },
    });
    if (!response.ok || !response.body) {
      throw new Error(`Servidor do modelo respondeu HTTP ${response.status}.`);
    }

    const totalBytes = Number.parseInt(response.headers.get("content-length") ?? "0", 10) || 0;
    let receivedBytes = 0;
    let lastEmission = 0;
    const hash = createHash("sha256");

    const tracker = new Transform({
      transform: (chunk, _encoding, callback) => {
        receivedBytes += chunk.length;
        hash.update(chunk);
        const now = Date.now();
        if (now - lastEmission >= 250) {
          lastEmission = now;
          const progress = {
            ...status,
            state: "downloading",
            receivedBytes,
            totalBytes,
            percent: totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0,
            message: "Baixando modelo...",
          };
          this.downloads.set(model.id, progress);
          this.emit(progress);
        }
        callback(null, chunk);
      },
    });

    await pipeline(
      Readable.fromWeb(response.body),
      tracker,
      fs.createWriteStream(temporaryPath, { flags: "wx" }),
      { signal },
    );

    const verifying = {
      ...status,
      state: "verifying",
      receivedBytes,
      totalBytes: totalBytes || receivedBytes,
      percent: 99,
      message: "Verificando integridade...",
    };
    this.downloads.set(model.id, verifying);
    this.emit(verifying);

    const digest = hash.digest("hex");
    if (digest !== model.sha256) {
      throw new Error("A verificacao SHA-256 falhou; o arquivo incompleto foi descartado.");
    }

    signal.throwIfAborted();
    await fsp.rename(temporaryPath, targetPath);
    const complete = {
      ...verifying,
      state: "complete",
      percent: 100,
      message: "Modelo instalado e pronto para uso.",
      path: `models/${model.fileName}`,
    };
    this.downloads.set(model.id, complete);
    this.emit(complete);
    this.logger("info", `[whisper] modelo ${model.name} instalado em ${targetPath}`);
  }

  async cancel(modelId) {
    const task = this.tasks.get(modelId);
    if (!task) return;
    task.controller.abort();
    await task.promise;
  }

  async close() {
    this.closed = true;
    await Promise.all([...this.tasks.keys()].map(id => this.cancel(id)));
  }
}

export function getWhisperModelCatalog() {
  return MODEL_CATALOG.map((model) => ({ ...model }));
}

import { delay } from "./process-utils.js";
import { youtubeErrorInfo } from "./youtube-errors.js";

export class ChatDispatcher {
  constructor({ client, dryRun, globalCooldownMs = 20000, messageDedupeMs = 120000,
    maxQueueSize = 100, maxQueueAgeMs = 120000, logger = console, onError, onDelivered,
    wait = (ms, signal) => delay(ms, undefined, { signal }) }) {
    Object.assign(this, { client, dryRun, globalCooldownMs, messageDedupeMs,
      maxQueueSize, maxQueueAgeMs, logger, onError, onDelivered, wait });
    this.queue = [];
    this.nextSendAt = 0;
    this.lastSentAtByMessage = new Map();
    this.currentRun = null;
    this.controller = new AbortController();
  }

  enqueue(payload) {
    if (this.controller.signal.aborted) return false;
    if (this.queue.length >= this.maxQueueSize) {
      this.logger.warn?.("[queue] fila cheia; gatilho descartado para evitar mensagens atrasadas.");
      return false;
    }
    this.queue.push({ ...payload, queuedAt: Date.now() });
    this.ensureProcessing();
    return true;
  }

  async flush() {
    while (this.currentRun) await this.currentRun;
  }

  stop() {
    this.queue.length = 0;
    this.controller.abort();
    return this.currentRun ?? Promise.resolve();
  }

  ensureProcessing() {
    if (this.currentRun || this.controller.signal.aborted) return;
    this.currentRun = this.processQueue().catch((error) => {
      if (this.controller.signal.aborted) return;
      this.queue.length = 0;
      this.controller.abort();
      this.logger.error?.(`[youtube] ${youtubeErrorInfo(error).message}`);
      this.onError?.(error);
    }).finally(() => {
      this.currentRun = null;
      if (this.queue.length > 0) this.ensureProcessing();
    });
  }

  async processQueue() {
    const { signal } = this.controller;
    while (this.queue.length > 0) {
      signal.throwIfAborted();
      const item = this.queue.shift();
      const waitMs = Math.max(0, this.nextSendAt - Date.now());
      if (waitMs) await this.wait(waitMs, signal);
      signal.throwIfAborted();
      const now = Date.now();
      if (now - item.queuedAt > this.maxQueueAgeMs) {
        this.logger.info("[queue] mensagem antiga descartada.");
        continue;
      }
      for (const [message, at] of this.lastSentAtByMessage) {
        if (now - at >= this.messageDedupeMs) this.lastSentAtByMessage.delete(message);
      }
      if (this.lastSentAtByMessage.has(item.message)) continue;
      await this.deliver(item, signal);
      signal.throwIfAborted();
      const deliveredAt = Date.now();
      this.lastSentAtByMessage.set(item.message, deliveredAt);
      this.nextSendAt = deliveredAt + this.globalCooldownMs;
      this.onDelivered?.({ ...item, dryRun: this.dryRun });
    }
  }

  async deliver(item, signal) {
    if (this.dryRun) {
      this.logger.info(`[dry-run] enviaria ao chat: ${item.message}`);
      return;
    }
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        await this.client.sendMessage(item.message, { signal });
        this.logger.info(`[youtube] mensagem enviada: ${item.message}`);
        return;
      } catch (error) {
        signal.throwIfAborted();
        const info = youtubeErrorInfo(error);
        // Retry only an explicit rejection. A network timeout may already have posted.
        if (info.kind !== "rate-limit" || attempt >= 2) throw error;
        this.logger.info(`[youtube] ${info.message} Tentativa ${attempt + 2}/3.`);
        await this.wait(Math.max(info.retryAfterMs, 2000 * 2 ** attempt), signal);
        if (Date.now() - item.queuedAt > this.maxQueueAgeMs) throw error;
      }
    }
  }
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export class ChatDispatcher {
  constructor({ client, dryRun, globalCooldownMs, messageDedupeMs, logger }) {
    this.client = client;
    this.dryRun = dryRun;
    this.globalCooldownMs = globalCooldownMs;
    this.messageDedupeMs = messageDedupeMs;
    this.logger = logger ?? {
      info(message) {
        console.log(message);
      },
    };
    this.queue = [];
    this.nextSendAt = 0;
    this.lastSentAtByMessage = new Map();
    this.currentRun = null;
  }

  enqueue(payload) {
    this.queue.push(payload);
    this.ensureProcessing();
  }

  async flush() {
    if (this.currentRun) {
      await this.currentRun;
    }
  }

  ensureProcessing() {
    if (this.currentRun) {
      return;
    }

    this.currentRun = this.processQueue().finally(() => {
      this.currentRun = null;
      if (this.queue.length > 0) {
        this.ensureProcessing();
      }
    });
  }

  async processQueue() {
    while (this.queue.length > 0) {
      const item = this.queue.shift();
      const now = Date.now();
      const lastSentAt = this.lastSentAtByMessage.get(item.message) ?? 0;

      if (now - lastSentAt < this.messageDedupeMs) {
        this.logger.info(
          `[queue] mensagem duplicada ignorada (${item.ruleId}): ${item.message}`,
        );
        continue;
      }

      const waitMs = Math.max(0, this.nextSendAt - now);
      if (waitMs > 0) {
        this.logger.info(
          `[queue] aguardando ${waitMs}ms antes do proximo envio...`,
        );
        await sleep(waitMs);
      }

      await this.deliver(item);
      const deliveredAt = Date.now();
      this.lastSentAtByMessage.set(item.message, deliveredAt);
      this.nextSendAt = deliveredAt + this.globalCooldownMs;
    }
  }

  async deliver(item) {
    if (this.dryRun) {
      this.logger.info(`[dry-run] enviaria ao chat: ${item.message}`);
      return;
    }

    await this.client.sendMessage(item.message);
    this.logger.info(`[youtube] mensagem enviada: ${item.message}`);
  }
}

const bytes = (ms) => Math.max(2, Math.round(ms * 16) * 2);

// Retain unprocessed audio instead of repeatedly taking only the newest window.
export class PcmWindowQueue {
  constructor({ maxMs = 5000, windowMs = 1800, minMs = 900, overlapMs = 200 } = {}) {
    this.maxBytes = bytes(Math.max(maxMs, windowMs));
    this.windowBytes = bytes(windowMs);
    this.minBytes = bytes(minMs);
    this.overlapBytes = Math.min(Math.max(0, Math.round(overlapMs * 16) * 2), Math.floor(this.minBytes / 4) * 2);
    this.buffer = Buffer.alloc(0);
    this.start = 0;
    this.end = 0;
    this.cursor = 0;
  }
  append(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    this.end += chunk.length;
    if (this.buffer.length > this.maxBytes) {
      const excess = Math.ceil((this.buffer.length - this.maxBytes) / 2) * 2;
      this.buffer = this.buffer.subarray(excess);
      this.start += excess;
    }
  }
  get pendingMs() { return Math.max(0, this.end - Math.max(this.cursor, this.start)) / 32; }
  take() {
    const droppedMs = Math.max(0, this.start - this.cursor) / 32;
    const cursor = Math.max(this.cursor, this.start);
    if (this.end - cursor < this.minBytes) return null;
    const from = Math.max(this.start, cursor - this.overlapBytes);
    const to = Math.min(from + this.windowBytes, this.end - (this.end % 2));
    this.cursor = to;
    return { buffer: this.buffer.subarray(from - this.start, to - this.start),
      droppedMs, audioMs: (to - from) / 32 };
  }
}

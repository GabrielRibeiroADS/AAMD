import { EventEmitter } from "node:events";
import readline from "node:readline";

export function createStdinSource({ interactive = true } = {}) {
  const emitter = new EventEmitter();
  let rl = null;
  let stopped = true;

  return {
    on(eventName, handler) {
      emitter.on(eventName, handler);
    },

    async start({ signal } = {}) {
      signal?.throwIfAborted();
      stopped = false;
      if (!interactive) {
        emitter.emit("ready", { mode: "stdin" });
        return;
      }
      rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
        terminal: true,
      });

      console.log(
        "[stdin] digite frases como se fossem a transcricao da live e pressione Enter.",
      );
      emitter.emit("ready", { mode: "stdin" });

      rl.on("line", (line) => {
        if (!stopped) emitter.emit("transcript", {
          text: line,
          source: "stdin",
        });
      });

      rl.on("close", () => {
        if (!stopped) emitter.emit("end");
      });
    },

    submit(text) {
      if (!stopped) emitter.emit("transcript", { text, source: "stdin" });
    },

    stop() {
      stopped = true;
      rl?.close();
    },
  };
}

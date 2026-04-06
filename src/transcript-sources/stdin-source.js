import { EventEmitter } from "node:events";
import readline from "node:readline";

export function createStdinSource() {
  const emitter = new EventEmitter();
  let rl = null;

  return {
    on(eventName, handler) {
      emitter.on(eventName, handler);
    },

    async start() {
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
        emitter.emit("transcript", {
          text: line,
          source: "stdin",
        });
      });

      rl.on("close", () => {
        emitter.emit("end");
      });
    },

    stop() {
      rl?.close();
    },
  };
}

import { BotEngine } from "./bot-engine.js";

async function main() {
  const engine = new BotEngine({
    argv: process.argv.slice(2),
  });

  engine.on("log", ({ level, message }) => {
    if (level === "error") {
      console.error(message);
      return;
    }

    console.log(message);
  });

  let shuttingDown = false;

  async function shutdown() {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;
    await engine.stop();
    process.exit(0);
  }

  process.on("SIGINT", () => {
    void shutdown();
  });

  process.on("SIGTERM", () => {
    void shutdown();
  });

  await engine.start();
}

main().catch((error) => {
  console.error("[fatal] falha ao iniciar o bot.");
  console.error(error.stack ?? error.message);
  process.exit(1);
});

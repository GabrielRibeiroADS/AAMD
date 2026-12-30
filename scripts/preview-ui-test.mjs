import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createAppServer } from "../src/app-server.js";
import { writeEditableConfig } from "../src/app-config-store.js";

// Isolated fixture: browser QA never changes the user's settings or credentials.
const baseDir = await fsp.mkdtemp(path.join(os.tmpdir(), "live-trigger-ui-test-"));
await writeEditableConfig({ settings: { transcriptSource: "stdin", dryRun: true, globalCooldownMs: 0, transcriptHistorySize: 1 },
  rules: [{ id: "smoke", triggers: ["teste"], message: "Teste funcionando!", cooldownMs: 0 }] }, baseDir);
if (process.argv.includes("--first-run")) await fsp.unlink(path.join(baseDir, ".env"));
const app = await createAppServer({ port: 0, baseDir });
console.log(app.getUrl());
let closing = false;
const close = async () => {
  if (closing) return;
  closing = true;
  await app.close();
  await fsp.rm(baseDir, { recursive: true, force: true });
  process.exit(0);
};
process.on("SIGINT", close);
process.on("SIGTERM", close);
process.stdin.resume();
process.stdin.on("data", close);
process.stdin.once("end", close);

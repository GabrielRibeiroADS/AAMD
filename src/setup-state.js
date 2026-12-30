import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { atomicWrite } from "./atomic-file.js";

const markerPath = baseDir => path.join(baseDir, "runtime", "setup.json");

export async function readSetupState(baseDir) {
  let marker;
  try { marker = JSON.parse(await fsp.readFile(markerPath(baseDir), "utf8")); }
  catch (error) { if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error; }
  const status = ["in-progress", "dismissed", "complete"].includes(marker?.status)
    ? marker.status : fs.existsSync(path.join(baseDir, ".env")) ? "existing" : "new";
  return { status, shouldOpen: ["new", "in-progress"].includes(status), platform: process.platform, arch: process.arch };
}

export async function writeSetupState(baseDir, status) {
  if (!["in-progress", "dismissed", "complete"].includes(status)) throw new Error("Estado do guia invalido.");
  await atomicWrite(markerPath(baseDir), JSON.stringify({ version: 1, status, updatedAt: new Date().toISOString() }) + "\n");
  return readSetupState(baseDir);
}

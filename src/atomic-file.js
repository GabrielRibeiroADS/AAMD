import fsp from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";

export async function atomicWrite(file, content) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    await fsp.writeFile(temporary, content, { flag: "wx", mode: 0o600 });
    await fsp.rename(temporary, file);
  } finally { await fsp.unlink(temporary).catch(() => {}); }
}

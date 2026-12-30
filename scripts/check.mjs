import fsp from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";

let checked = 0;
async function check(dir) {
  for (const item of await fsp.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, item.name);
    if (item.isDirectory()) await check(file);
    else if (/\.(js|mjs)$/.test(item.name)) {
      const result = spawnSync(process.execPath, ["--check", file], { stdio: "inherit", windowsHide: true });
      if (result.status !== 0) process.exit(result.status || 1);
      checked++;
    }
  }
}
for (const dir of ["src", "app-ui", "scripts", "tests"]) await check(dir);
console.log(`${checked} arquivos JavaScript verificados.`);

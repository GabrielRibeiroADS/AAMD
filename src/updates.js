import { readFileSync } from "node:fs";

const current = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

export async function checkUpdate(request = fetch, installed = current) {
  try {
    const response = await request("https://api.github.com/repos/GabrielRibeiroADS/AAMD/releases/latest", {
      headers: { "User-Agent": "AAMD" }, redirect: "error", signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const release = await response.json();
    const match = /^v?(\d{1,6}\.\d{1,6}\.\d{1,6})$/.exec(release.tag_name);
    if (!match || release.draft || release.prerelease) return null;
    const parts = installed.split(".").map(Number);
    const diff = match[1].split(".").map((part, i) => Number(part) - parts[i]).find(n => n !== 0);
    return diff > 0 ? match[1] : null;
  } catch {
    return null; // A consulta é opcional, inclusive sem internet.
  }
}

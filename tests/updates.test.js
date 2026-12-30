import test from "node:test";
import assert from "node:assert/strict";
import { checkUpdate } from "../src/updates.js";

test("avisa somente sobre versões estáveis mais novas", async () => {
  const check = (tag_name, extra = {}) => checkUpdate(async () => ({
    ok: true, json: async () => ({ tag_name, ...extra }),
  }), "0.5.1");
  assert.equal(await check("v0.10.0"), "0.10.0");
  assert.equal(await check("v0.5.2"), "0.5.2");
  for (const tag of ["v0.5.1", "v0.4.9", "v0.6.0-beta", "inválida"]) assert.equal(await check(tag), null);
  assert.equal(await check("v1.0.0", { prerelease: true }), null);
  assert.equal(await check("v1.0.0", { draft: true }), null);
  assert.equal(await checkUpdate(async () => { throw new Error("offline"); }), null);
});

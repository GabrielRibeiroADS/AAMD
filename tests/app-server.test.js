import test from "node:test";
import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createAppServer } from "../src/app-server.js";
import { writeEditableConfig } from "../src/app-config-store.js";

test("Ajuda abre os links oficiais e rejeita destinos fora da lista", async t => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "bot-help-"));
  const opened = [];
  const app = await createAppServer({ port: 0, baseDir: dir, openHelpLink: href => opened.push(href) });
  t.after(async () => { await app.close(); await fsp.rm(dir, { recursive: true, force: true }); });
  const html = await (await fetch(app.getUrl())).text();
  const links = html.split('<dialog id="helpDialog"')[1].split("</dialog>")[0];
  const open = href => fetch(app.getUrl() + "/api/help/open", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ href }),
  });
  for (const [, href] of links.matchAll(/href="([^"]+)"/g)) assert.equal((await open(href)).status, 200);
  assert.equal((await open("https://example.org/")).status, 400);
  assert.equal((await open("https://console.cloud.google.com/auth/clients?redirect=other")).status, 400);
  assert.deepEqual(opened, [
    "https://console.cloud.google.com/",
    "https://console.cloud.google.com/projectcreate",
    "https://console.cloud.google.com/apis/library/youtube.googleapis.com",
    "https://console.cloud.google.com/auth/branding",
    "https://console.cloud.google.com/auth/audience",
    "https://console.cloud.google.com/auth/scopes",
    "https://developers.google.com/identity/protocols/oauth2/scopes#youtube",
    "https://console.cloud.google.com/auth/clients",
    "https://support.google.com/cloud/answer/15549945?hl=pt-BR",
    "https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification",
    "https://developers.google.com/youtube/v3/guides/auth/installed-apps",
    "https://console.cloud.google.com/apis/credentials",
  ]);
});

test("Teste da OpenAI consulta só o modelo e nunca retorna a chave", async t => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "aamd-cloud-"));
  const key = "sk-test-not-real-12345";
  let calls = 0;
  const app = await createAppServer({ port: 0, baseDir: dir, modelFetch: async (url, options) => {
    calls++;
    assert.equal(url, "https://api.openai.com/v1/models/gpt-4o-transcribe");
    assert.equal(options.headers.Authorization, "Bearer " + key);
    assert.equal(options.body, undefined);
    return { ok: true };
  } });
  t.after(async () => { await app.close(); await fsp.rm(dir, {recursive:true,force:true}); });
  for (const model of ["unknown", "gpt-4o-transcribe"]) {
    const response = await fetch(app.getUrl()+"/api/openai/test", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key,model})});
    assert.equal(response.status, model === "unknown" ? 400 : 200);
    assert(!(await response.text()).includes(key));
  }
  assert.equal(calls, 1);
  for (const route of ["config","logs","export/config"]) assert(!(await (await fetch(app.getUrl()+"/api/"+route)).text()).includes(key));
});

test("Painel completa fluxo de texto, exporta sem segredos e rejeita acesso cross-origin", async t => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "bot-panel-test-"));
  await fsp.writeFile(path.join(dir, ".env"), "OPENAI_API_KEY=fake-secret-do-not-export\n");
  await writeEditableConfig({ settings: { transcriptSource: "stdin", dryRun: true, globalCooldownMs: 0 },
    rules: [{ id: "one", triggers: ["teste"], message: "Funcionou" }] }, dir);
  const app = await createAppServer({ port: 0, baseDir: dir });
  t.after(async () => { await app.close(); await fsp.rm(dir, { recursive: true, force: true }); });
  const request = (route, method = "GET", body) => fetch(app.getUrl() + route, { method,
    headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const html = await request("/");
  assert.equal(html.status, 200);
  assert(html.headers.get("content-security-policy").includes("frame-ancestors 'none'"));
  assert.equal((await (await request("/api/readiness", "POST")).json()).ready, true);
  assert.equal((await (await request("/api/start", "POST")).json()).status.running, true);
  const result = await (await request("/api/test-text", "POST", { text: "teste <img src=x onerror=alert(1)>" })).json();
  assert.equal(result.status.metrics.triggers, 1);
  assert.equal((await (await request("/api/logs")).json()).logs.some(entry => entry.message.includes("enviaria ao chat")), true);
  await request("/api/stop", "POST");
  assert.equal((await request("/api/test-text", "POST", { text: "teste" })).status, 400);
  const exported = await (await request("/api/export/config")).text();
  assert(!exported.includes("fake-secret-do-not-export"));
  assert(!exported.includes("youtubeTokenPath"));
  const csrf = await fetch(app.getUrl() + "/api/start", { method: "POST", headers: { Origin: "https://evil.example", "Content-Type": "application/json" } });
  assert.equal(csrf.status, 403);
  assert.equal((await fetch(app.getUrl() + "/api/start", { method: "POST" })).status, 415);
  const invalid = await request("/api/config", "PUT", { settings: { transcriptHistorySize: -1 } });
  assert.equal(invalid.status, 400);
  assert.equal((await (await request("/api/config")).json()).settings.transcriptHistorySize, 3);
});

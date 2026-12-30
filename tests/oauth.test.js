import test from "node:test";
import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { auth as googleAuth } from "googleapis/build/src/apis/youtube/index.js";
import { OAuthCoordinator } from "../src/oauth-coordinator.js";
import { YouTubeChatClient } from "../src/youtube-chat.js";
import { youtubeErrorInfo } from "../src/youtube-errors.js";
import { readToken, writeToken } from "../src/token-store.js";

const logger = { info() {}, error() {} };

test("Busca de live não expõe o histórico e distingue chat ausente", async () => {
  const client = new YouTubeChatClient({ logger });
  const items = Array.from({ length: 50 }, (_, i) => ({
    id: "video-" + i, status: { lifeCycleStatus: "complete" },
    snippet: { title: "Título privado", liveChatId: "chat-antigo" },
  }));
  client.youtube = { liveBroadcasts: { list: async () => ({ data: { items } }) } };
  await assert.rejects(client.resolveLiveChatId(), error => {
    assert.match(error.message, /Só simular/);
    assert.doesNotMatch(error.message, /video-|privado|complete/);
    return true;
  });
  items[0] = { status: { lifeCycleStatus: "live" }, snippet: {} };
  await assert.rejects(client.resolveLiveChatId(), /chat ainda não está disponível/);
  items[0].snippet.liveChatId = "atual";
  assert.equal(await client.resolveLiveChatId(), "atual");
});

test("Falhas de projeto têm orientações diferentes de login expirado", () => {
  const failure = (status, error) => youtubeErrorInfo({ response: { status, data: { error } } }).message;
  assert.match(failure(401, "deleted_client"), /OAuth JSON/);
  assert.match(failure(403, { errors: [{ reason: "accessNotConfigured" }] }), /YouTube Data API v3/);
});
async function workspace(t) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "bot-oauth-test-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  return dir;
}

test("Autorizacao salva nao equivale a conta verificada; erro pode ser recuperado", async t => {
  const dir = await workspace(t);
  const tokenPath = path.join(dir, "token.json");
  await fsp.writeFile(tokenPath, "{}");
  let calls = 0;
  let failing = true;
  const oauth = new OAuthCoordinator({ baseDir: dir, logger,
    configProvider: () => ({ tokenPath, credentialsPath: path.join(dir, "client.json"), clientId: "fake" }),
    createClient: () => ({ async authorize() { calls++; if (failing) throw new Error("invalid_grant"); },
      async getAccountSummary() { return { channelId: "test", channelTitle: "Canal de teste" }; }, async close() {} }) });
  assert.equal(oauth.status().status, "saved");
  assert.equal(calls, 0);
  oauth.start({ verify: true });
  await oauth.run.promise;
  assert.equal(oauth.status().status, "error");
  assert.equal(oauth.status().tokenExists, true);
  failing = false;
  oauth.start({ verify: true });
  await oauth.run.promise;
  assert.equal(oauth.status().status, "connected");
  await oauth.reset();
  assert.equal(fs.existsSync(tokenPath), false);
  assert.equal(oauth.status().status, "disconnected");
});

test("Cancelar login impede conclusao tardia e nova gravacao de token", async t => {
  const dir = await workspace(t);
  const oauth = new OAuthCoordinator({ baseDir: dir, logger,
    createClient: ({ signal, onAuthUrl }) => ({
      async authorize() {
        onAuthUrl("https://accounts.google.com/o/oauth2/v2/auth?state=test");
        await new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
      }, async close() {}, async getAccountSummary() { throw new Error("Nao pode concluir"); },
    }) });
  oauth.start();
  assert.equal(oauth.status().status, "waiting");
  await oauth.cancel();
  assert.equal(oauth.run, null);
  assert.equal(oauth.lastAuthUrl, null);
  assert.equal(oauth.status().status, "disconnected");
});

test("Callback OAuth usa PKCE e state, rejeita state falso e libera porta", async t => {
  const dir = await workspace(t);
  let notify;
  const urlReady = new Promise(resolve => { notify = resolve; });
  const client = new YouTubeChatClient({ credentialsPath: path.join(dir, "none"), tokenPath: path.join(dir, "token"), oauthPort: 0, logger, onAuthUrl: notify });
  client.oauth2Client = new googleAuth.OAuth2("fake.apps.googleusercontent.com", "fake", "http://127.0.0.1:0/oauth2callback");
  const code = client.waitForOAuthCode();
  t.after(() => client.close());
  const auth = new URL(await urlReady);
  assert.equal(auth.searchParams.get("code_challenge_method"), "S256");
  assert(auth.searchParams.get("code_challenge").length >= 43);
  const callback = new URL(auth.searchParams.get("redirect_uri"));
  assert.notEqual(callback.port, "0");
  callback.search = "?code=test-code&state=wrong";
  assert.equal((await fetch(callback)).status, 400);
  callback.searchParams.set("state", auth.searchParams.get("state"));
  assert.equal((await fetch(callback)).status, 200);
  assert.equal((await code).code, "test-code");
});

test("Cancelamento fecha callback local sem deixar login pendente", async t => {
  const dir = await workspace(t);
  let notify;
  const ready = new Promise(resolve => { notify = resolve; });
  const client = new YouTubeChatClient({ credentialsPath: path.join(dir, "none"), tokenPath: path.join(dir, "token"), oauthPort: 0, logger, onAuthUrl: notify });
  client.oauth2Client = new googleAuth.OAuth2("fake", "fake", "http://127.0.0.1:0/oauth2callback");
  const result = assert.rejects(client.waitForOAuthCode(), { name: "AbortError" });
  await ready;
  await client.close();
  await result;
});

test("Modulo isolado do YouTube mantem OAuth e recursos de chat", async t => {
  const dir = await workspace(t);
  const client = new YouTubeChatClient({ credentialsPath: path.join(dir, "none"),
    tokenPath: path.join(dir, "token"), clientId: "fake.apps.googleusercontent.com", clientSecret: "fake", logger });
  t.after(() => client.close());
  // Exercise SDK initialization without reading a real token or calling Google.
  client.loadOrCreateToken = async () => { client.oauth2Client.setCredentials({ access_token: "fake" }); };
  await client.authorize({ interactive: false });
  assert(client.oauth2Client instanceof googleAuth.OAuth2);
  assert.equal(typeof client.youtube.liveChatMessages.insert, "function");
  assert.equal(typeof client.youtube.liveBroadcasts.list, "function");
  assert.equal(typeof client.youtube.channels.list, "function");
});

test("Armazenamento de token preserva campos e protege conteudo no Windows", async t => {
  const dir = await workspace(t);
  const file = path.join(dir, "token.json");
  const fake = { access_token: "fake-access-token-for-test", refresh_token: "fake-refresh-token-for-test" };
  let secret;
  const options = process.platform === "linux" ? { linuxStore: async (operation, _id, input) => {
    if (operation === "store") secret = input;
    if (operation === "lookup") return secret;
  } } : undefined;
  await writeToken(file, fake, options);
  assert.deepEqual(await readToken(file, options), fake);
  if (process.platform === "win32") {
    const stored = await fsp.readFile(file, "utf8");
    assert(stored.includes("windows-dpapi"));
    assert(!stored.includes(fake.refresh_token));
  }
  await fsp.writeFile(file, JSON.stringify(fake));
  assert.deepEqual(await readToken(file), fake);
});

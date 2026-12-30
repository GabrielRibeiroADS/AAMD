import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createAppServer } from "../src/app-server.js";
import { readSetupState, writeSetupState } from "../src/setup-state.js";
import { listAudioDevices, parsePulseDevices } from "../src/audio-devices.js";
import { buildFfmpegAudioInputArgs, getDefaultAudioInputFormat } from "../src/audio-input.js";
import { parseLinuxDependencies, assertLinuxExecutable } from "../scripts/linux-tool-bundle.mjs";
import { readToken, writeToken, deleteToken, secretToolOutput } from "../src/token-store.js";

async function workspace(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bot-setup-linux-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test("Guia abre na primeira vez, retoma etapas e respeita configuracoes existentes", async t => {
  const dir = await workspace(t);
  assert.equal((await readSetupState(dir)).shouldOpen, true);
  await fs.writeFile(path.join(dir, ".env"), "DRY_RUN=true\n");
  assert.equal((await readSetupState(dir)).status, "existing");
  assert.equal((await readSetupState(dir)).shouldOpen, false);
  await writeSetupState(dir, "in-progress");
  assert.equal((await readSetupState(dir)).shouldOpen, true);
  await writeSetupState(dir, "dismissed");
  assert.equal((await readSetupState(dir)).shouldOpen, false);
  await assert.rejects(writeSetupState(dir, "unknown"));
});

test("Concluir guia exige preparacao e simulacao, sem iniciar bot nem autenticar", async t => {
  const dir = await workspace(t);
  const app = await createAppServer({ port: 0, baseDir: dir });
  t.after(() => app.close());
  const request = async (route, method = "GET", body) => {
    const response = await fetch(app.getUrl() + route, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    return { code: response.status, body: await response.json() };
  };
  assert.equal((await request("/api/setup")).body.shouldOpen, true);
  await request("/api/setup", "POST", { action: "begin" });
  await request("/api/config", "PUT", { settings: { transcriptSource: "stdin", dryRun: true }, rules: [] });
  assert.equal((await request("/api/setup", "POST", { action: "complete" })).code, 409);
  assert.equal((await request("/api/setup")).body.status, "in-progress");
  await request("/api/config", "PUT", { settings: { dryRun: false }, rules: [{ id: "like", triggers: ["like"], message: "Deixe o like!" }] });
  assert.equal((await request("/api/setup", "POST", { action: "complete" })).code, 400);
  await request("/api/config", "PUT", { settings: { dryRun: true } });
  const done = await request("/api/setup", "POST", { action: "complete" });
  assert.equal(done.code, 200);
  assert.equal(done.body.status, "complete");
  assert.equal(done.body.shouldOpen, false);
  assert.equal((await request("/api/status")).body.status.running, false);
  assert.equal((await request("/api/oauth/status")).body.tokenExists, false);
  assert.equal((await request("/api/setup", "POST", { action: "constructor" })).code, 400);
});

test("Linux lista entrada padrao e monitores PulseAudio/PipeWire", async () => {
  const output = "42\talsa_input.usb-mic\tPipeWire\ts16le 2ch 48000Hz\tRUNNING\n43 alsa_output.pci.monitor PipeWire float32le 2ch 48000Hz SUSPENDED";
  const devices = parsePulseDevices(output);
  assert.deepEqual(devices.map(device => device.id), ["default", "alsa_input.usb-mic", "alsa_output.pci.monitor"]);
  assert.match(devices[2].label, /monitor/);
  assert.equal(getDefaultAudioInputFormat("linux"), "pulse");
  assert.deepEqual(buildFfmpegAudioInputArgs({ inputFormat: "pulse" }), ["-f", "pulse", "-i", "default"]);
  let receivedSignal;
  const controller = new AbortController();
  const result = await listAudioDevices("linux", { signal: controller.signal, commandRunner: async (_cmd, args, options) => {
    assert.deepEqual(args, ["list", "sources", "short"]); receivedSignal = options.signal; return { code: 0, stdout: output };
  } });
  assert.equal(receivedSignal, controller.signal);
  assert.equal(result.devices.length, 3);
});

test("Falha Pulse mostra alternativa, mas cancelamento nunca vira sucesso", async () => {
  const result = await listAudioDevices("linux", { commandRunner: async () => ({ code: 1, stdout: "" }) });
  assert.match(result.warning, /Testar áudio/);
  assert.equal(result.devices[0].id, "default");
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(listAudioDevices("linux", { signal: controller.signal, commandRunner: async () => { throw new Error("cancelado"); } }), { name: "AbortError" });
});

test("AppImage declara icones PNG quadrados RGBA existentes", async () => {
  const tauriRoot = path.resolve(import.meta.dirname, "../src-tauri");
  const config = JSON.parse(await fs.readFile(path.join(tauriRoot, "tauri.linux.conf.json"), "utf8"));
  assert(config.bundle.targets.includes("appimage"));
  const icons = (config.bundle.icon || []).filter(file => file.endsWith(".png"));
  assert(icons.length > 0, "AppImage exige pelo menos um icone PNG declarado no bundle");
  for (const file of icons) {
    const png = await fs.readFile(path.join(tauriRoot, file));
    assert.deepEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    assert(png.readUInt32BE(16) > 0);
    assert.equal(png.readUInt32BE(16), png.readUInt32BE(20), file);
    assert.equal(png[24], 8, "8 bits por canal");
    assert.equal(png[25], 6, "RGBA");
  }
});

test("Pacote Linux rejeita DLLs, arquitetura errada e dependencias ausentes", async t => {
  const dir = await workspace(t);
  const binary = path.join(dir, "binary");
  await fs.writeFile(binary, "MZ Windows executable");
  await assert.rejects(assertLinuxExecutable(binary), /ELF/);
  const elf = Buffer.alloc(20);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]).copy(elf);
  elf.writeUInt16LE(62, 18);
  await fs.writeFile(binary, elf);
  await assertLinuxExecutable(binary, "x64");
  await assert.rejects(assertLinuxExecutable(binary, "arm64"), /Arquitetura/);
  assert.deepEqual(parseLinuxDependencies("libc.so.6 => /lib/libc.so.6 (0x123)\nlibm.so.6 => /lib/libm.so.6 (0x234)\nlibpulse.so.0 => /usr/lib/libpulse.so.0 (0xabcd)"),
    [{ name: "libpulse.so.0", source: "/usr/lib/libpulse.so.0" }]);
  assert.throws(() => parseLinuxDependencies("libwhisper.so.1 => not found"), /ausente/);
});

test("Linux guarda token no cofre, atualiza a mesma entrada e a remove ao desconectar", async t => {
  const file = path.join(await workspace(t), "token.json");
  const secrets = new Map();
  const options = { platform: "linux", linuxStore: async (operation, id, input) => {
    if (operation === "store") secrets.set(id, input);
    if (operation === "lookup") return secrets.get(id);
    if (operation === "clear") secrets.delete(id);
  } };
  const token = { refresh_token: "fake-refresh", access_token: "fake-access" };
  await writeToken(file, token, options);
  const marker = JSON.parse(await fs.readFile(file, "utf8"));
  assert.equal(marker.protection, "linux-secret-service");
  assert(!(await fs.readFile(file, "utf8")).includes("fake-refresh"));
  assert.deepEqual(await readToken(file, options), token);
  await writeToken(file, { ...token, access_token: "fake-new" }, options);
  assert.equal(secrets.size, 1);
  assert.equal((await readToken(file, options)).access_token, "fake-new");
  await assert.rejects(readToken(file, { platform: "win32" }), /cofre Linux/);
  await deleteToken(file, options);
  assert.equal(secrets.size, 0);
  assert.equal(await readToken(file, options), null);
});

test("Cofre indisponivel nao grava token Linux em texto simples nem apaga o anterior", async t => {
  const file = path.join(await workspace(t), "token.json");
  const options = { platform: "linux", linuxStore: async () => { throw new Error("cofre bloqueado"); } };
  await assert.rejects(writeToken(file, { refresh_token: "fake-new" }, options), /bloqueado/);
  await assert.rejects(fs.access(file), { code: "ENOENT" });
  await fs.writeFile(file, JSON.stringify({ refresh_token: "fake-legacy" }));
  await assert.rejects(writeToken(file, { refresh_token: "fake-new" }, options));
  assert.equal((await readToken(file, options)).refresh_token, "fake-legacy");
});

test("Entrada ausente no cofre permite reconectar; erro do servico continua visivel", async t => {
  const missing = { code: 1, stderr: "" };
  assert.equal(secretToolOutput("lookup", missing, ""), null);
  assert.equal(secretToolOutput("clear", missing, ""), null);
  assert.throws(() => secretToolOutput("store", missing, ""), /cofre/);
  assert.throws(() => secretToolOutput("clear", { code: 1, stderr: "fake D-Bus error" }, ""), /cofre/);
  assert.throws(() => secretToolOutput("lookup", { ...missing, error: new Error("timeout") }, ""), /cofre/);
  const file = path.join(await workspace(t), "token.json");
  await fs.writeFile(file, JSON.stringify({ protection: "linux-secret-service", id: "fake-missing-entry" }));
  const options = { platform: "linux", linuxStore: async operation => secretToolOutput(operation, missing, "") };
  assert.equal(await readToken(file, options), null);
  await deleteToken(file, options);
  await assert.rejects(fs.access(file), { code: "ENOENT" });
});
test("macOS lista somente microfones com os índices AVFoundation", async () => {
  const result = await listAudioDevices("darwin", { ffmpegPath: "ffmpeg", commandRunner: async () => ({
    stderr: "[AVFoundation] [0] Camera\n[AVFoundation] AVFoundation audio devices:\n[AVFoundation] [2] Microfone USB\n",
  }) });
  assert.deepEqual(result.devices.map(d => [d.id,d.label]), [[":2","Microfone USB"]]);
});

import { createSetupGuide } from "./setup-guide.js";

let setupGuide;
const state = {
  configMode: "simple",
  logs: [],
  rules: [],
  authUrl: null,
  transcripts: [],
  whisperModels: [],
  status: null,
  oauth: null,
  online: true,
  busyActions: new Set(),
};

let feedbackTimer;
function showFeedback(message, level = "info") {
  clearTimeout(feedbackTimer);
  if (level === "info") feedbackTimer = setTimeout(() => elements.appFeedback.classList.add("hidden"), 6000);
  elements.appFeedback.textContent = message;
  elements.appFeedback.className = `feedback ${level}`;
}

function updateControls() {
  const bot = state.status;
  const busy = ["starting", "running", "stopping"].includes(bot?.status);
  const loginBusy = ["starting", "waiting"].includes(state.oauth?.status);
  elements.startButton.disabled = !state.online || !bot || busy || loginBusy || state.busyActions.has("startButton") || state.busyActions.has("testAudioButton");
  elements.liveSendMode.disabled = elements.startButton.disabled || state.busyActions.has("saveConfigButton");
  elements.stopButton.disabled = !state.online || !["starting", "running"].includes(bot?.status) || state.busyActions.has("stopButton");
  elements.testTextButton.disabled = !state.online || !bot?.running || bot.configSummary?.source !== "stdin" || !bot.configSummary?.dryRun;
  elements.testAudioButton.disabled = !state.online || busy || state.busyActions.has("testAudioButton");
  elements.connectGoogleButton.disabled = !state.online || busy || loginBusy || !state.oauth?.credentialsConfigured;
  elements.saveConfigButton.disabled = !state.online || loginBusy || state.busyActions.has("saveConfigButton");
  setupGuide?.refresh();
}

const elements = {
  settingsForm: document.querySelector("#settingsForm"),
  rulesList: document.querySelector("#rulesList"),
  ruleTemplate: document.querySelector("#ruleTemplate"),
  logsView: document.querySelector("#logsView"),
  transcriptsList: document.querySelector("#transcriptsList"),
  statusBadge: document.querySelector("#statusBadge"),
  liveSendMode: document.querySelector("#liveSendMode"),
  statusSource: document.querySelector("#statusSource"),
  statusMode: document.querySelector("#statusMode"),
  statusDevice: document.querySelector("#statusDevice"),
  statusModel: document.querySelector("#statusModel"),
  statusTranscripts: document.querySelector("#statusTranscripts"),
  statusTriggers: document.querySelector("#statusTriggers"),
  statusSilence: document.querySelector("#statusSilence"),
  authCard: document.querySelector("#authCard"),
  authLink: document.querySelector("#authLink"),
  connectGoogleButton: document.querySelector("#connectGoogleButton"),
  googleStatusBadge: document.querySelector("#googleStatusBadge"),
  googleStatusCopy: document.querySelector("#googleStatusCopy"),
  audioDevicePicker: document.querySelector("#audioDevicePicker"),
  startButton: document.querySelector("#startButton"),
  stopButton: document.querySelector("#stopButton"),
  saveConfigButton: document.querySelector("#saveConfigButton"),
  addRuleButton: document.querySelector("#addRuleButton"),
  loadDevicesButton: document.querySelector("#loadDevicesButton"),
  whisperModelPicker: document.querySelector("#whisperModelPicker"),
  whisperModelName: document.querySelector("#whisperModelName"),
  whisperModelBadge: document.querySelector("#whisperModelBadge"),
  whisperModelDescription: document.querySelector("#whisperModelDescription"),
  whisperModelSize: document.querySelector("#whisperModelSize"),
  whisperModelMemory: document.querySelector("#whisperModelMemory"),
  whisperModelSpeed: document.querySelector("#whisperModelSpeed"),
  whisperModelAction: document.querySelector("#whisperModelAction"),
  whisperDownloadArea: document.querySelector("#whisperDownloadArea"),
  whisperDownloadMessage: document.querySelector("#whisperDownloadMessage"),
  whisperDownloadPercent: document.querySelector("#whisperDownloadPercent"),
  whisperDownloadProgress: document.querySelector("#whisperDownloadProgress"),
  whisperModelHint: document.querySelector("#whisperModelHint"),
  resetOauthButton: document.querySelector("#resetOauthButton"),
  helpButton: document.querySelector("#helpButton"),
  helpDialog: document.querySelector("#helpDialog"),
  closeHelpButton: document.querySelector("#closeHelpButton"),
  configModeDescription: document.querySelector("#configModeDescription"),
  rulesModeDescription: document.querySelector("#rulesModeDescription"),
  configTabs: [...document.querySelectorAll("[data-config-tab]")],
  configPanels: [...document.querySelectorAll("[data-config-panel]")],
};

for (const id of ["appFeedback", "checkReadinessButton", "readinessSummary", "readinessChecks", "testAudioButton",
  "audioLevel", "audioTestResult", "statusError", "performanceSummary", "cancelOauthButton", "cancelModelDownloadButton",
  "textTestForm", "testText", "testTextButton", "testTextResult", "exportConfigButton", "exportLogsButton"]) {
  elements[id] = document.getElementById(id);
}

const configModeCopy = {
  simple: {
    config: "Escolha como o bot escuta a live e responde no chat.",
    rules: "Defina o que o bot deve ouvir e qual mensagem será enviada.",
  },
  advanced: {
    config: "Calibre comportamento, áudio, desempenho e integração.",
    rules: "Defina o que o bot deve ouvir e qual mensagem será enviada.",
  },
};

function setConfigMode(mode, { focusTab = false } = {}) {
  if (!configModeCopy[mode]) {
    return;
  }

  state.configMode = mode;
  document.body.dataset.configMode = mode;

  for (const tab of elements.configTabs) {
    const isActive = tab.dataset.configTab === mode;
    tab.classList.toggle("is-active", isActive);
    tab.setAttribute("aria-selected", String(isActive));
    tab.tabIndex = isActive ? 0 : -1;
    if (isActive && focusTab) {
      tab.focus();
    }
  }

  for (const panel of elements.configPanels) {
    panel.hidden = panel.dataset.configPanel !== mode;
  }

  elements.configModeDescription.textContent = configModeCopy[mode].config;
  elements.rulesModeDescription.textContent = configModeCopy[mode].rules;
}

const cloudToggle = document.querySelector("#useCloud");
const cloudKey = document.querySelector("#cloudKey");
const cloudModel = elements.settingsForm.elements.openaiModel;
const cloudResult = document.querySelector("#cloudResult");
function cloudBody() {
  return JSON.stringify(cloudToggle.checked ? { openaiKey: cloudKey.value.trim() } : {});
}
function updateCost() {
  const price = cloudModel.value === "gpt-4o-transcribe" ? "0,36" : "0,18";
  document.querySelector("#cloudCost").textContent = "Estimativa de US$ " + price + " por hora de áudio enviado. O valor real varia com o uso.";
  cloudResult.textContent = "";
}
cloudModel.addEventListener("change", updateCost);
cloudKey.addEventListener("input", () => { cloudResult.textContent = ""; });
cloudToggle.addEventListener("change", () => {
  const picker = elements.settingsForm.elements.transcriptSource;
  picker.value = cloudToggle.checked ? "ffmpeg-openai" : "ffmpeg-whispercpp";
  picker.dispatchEvent(new Event("change", { bubbles: true }));
});
document.querySelector("#checkCloud").addEventListener("click", async event => {
  const button = event.currentTarget;
  button.disabled = true;
  cloudResult.textContent = "Consultando modelo…";
  const key = cloudKey.value.trim();
  const model = cloudModel.value;
  try {
    await api("/api/openai/test", { method: "POST", body: JSON.stringify({ key, model }) });
    cloudResult.textContent = "Modelo acessível. Nenhum áudio enviado.";
  } catch (error) { cloudResult.textContent = error.message; }
  finally {
    button.disabled = false;
    if (cloudModel.value !== model || cloudKey.value.trim() !== key) cloudResult.textContent = "";
  }
});
function updateSourceVisibility() {
  const source = elements.settingsForm.elements.namedItem("transcriptSource")?.value;
  cloudToggle.checked = source === "ffmpeg-openai";
  const isChunked = source === "ffmpeg-whispercpp" || source === "ffmpeg-openai";
  const isLiveWhisper = source === "ffmpeg-whispercpp-live";
  const isAudio = isChunked || isLiveWhisper;
  const isLocalWhisper = source === "ffmpeg-whispercpp" || isLiveWhisper;

  const visibility = {
    audio: isAudio,
    "local-whisper": isLocalWhisper,
    "live-whisper": isLiveWhisper,
    text: ["starting", "running", "stopping"].includes(state.status?.status)
      ? state.status.configSummary?.source === "stdin" : source === "stdin",
    cloud: source === "ffmpeg-openai",
  };

  for (const section of document.querySelectorAll("[data-source-section]")) {
    const isVisible = visibility[section.dataset.sourceSection] ?? true;
    section.classList.toggle("source-hidden", !isVisible);
    section.setAttribute("aria-hidden", String(!isVisible));
  }

  for (const field of document.querySelectorAll("[data-source-field='chunked']")) {
    field.classList.toggle("source-hidden", !isChunked);
    field.setAttribute("aria-hidden", String(!isChunked));
  }
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
    ...options,
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (path === "/api/start" && payload.status?.lastError) return payload;
    throw new Error(payload.error ?? "Falha ao chamar a API do painel.");
  }

  return payload;
}

function renderLogs() {
  elements.logsView.textContent = state.logs
    .map((item) => `${item.timestamp} [${item.level}] ${item.message}`)
    .join("\n");
  elements.logsView.scrollTop = elements.logsView.scrollHeight;
}

function appendLog(entry) {
  state.logs.push(entry);
  if (state.logs.length > 300) {
    state.logs.shift();
  }

  renderLogs();
}

function appendTranscript(item) {
  state.transcripts.unshift(item);
  if (state.transcripts.length > 12) {
    state.transcripts.pop();
  }

  elements.transcriptsList.innerHTML = "";
  for (const transcript of state.transcripts) {
    const article = document.createElement("article");
    article.className = "transcript-item";
    const label = document.createElement("strong");
    label.textContent = transcript.source;
    const text = document.createElement("div");
    text.textContent = transcript.text;
    article.append(label, text);
    elements.transcriptsList.appendChild(article);
  }
}

function setAuthUrl(url) {
  if (url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" || parsed.hostname !== "accounts.google.com") url = null;
    } catch { url = null; }
  }
  state.authUrl = url || null;
  if (!state.authUrl) {
    elements.authLink.classList.add("hidden");
    elements.authLink.removeAttribute("href");
    return;
  }

  elements.authLink.classList.remove("hidden");
  elements.authLink.href = state.authUrl;
  if (state.openGoogle && window.__LIVE_TRIGGER_DESK_RUNTIME__ === "tauri") {
    state.openGoogle = false;
    window.open(state.authUrl, "_blank", "noopener,noreferrer");
  }
}

function setOauthStatus(status) {
  state.oauth = status;
  const labels = {
    connected: "Conectado",
    saved: "Salvo; verificar",
    starting: "Preparando",
    waiting: "Aguardando",
    error: "Erro",
    disconnected: "Desconectado",
  };
  const busy = status.status === "starting" || status.status === "waiting";
  elements.googleStatusBadge.textContent = labels[status.status] ?? "Desconectado";
  elements.googleStatusBadge.className = `status-pill ${
    status.status === "connected"
      ? "running"
      : busy
        ? "starting"
        : status.status === "error"
          ? "error"
          : "idle"
  }`;
  elements.googleStatusCopy.textContent = status.message;
  elements.resetOauthButton.classList.toggle("hidden", !status.tokenExists || busy);
  elements.cancelOauthButton.classList.toggle("hidden", !busy);
  elements.connectGoogleButton.textContent = ["connected", "saved"].includes(status.status)
    ? "Verificar conta"
    : busy
      ? "Aguardando Google..."
      : status.status === "error" && status.tokenExists ? "Reconectar Google" : "Entrar com Google";
  setAuthUrl(status.authUrl);
  updateControls();
}

const pageTitles = { live: "Painel da live", rules: "Regras", settings: "Configurações", logs: "Registros" };
function openPage(page) {
  for (const view of document.querySelectorAll("[data-view]")) view.hidden = view.dataset.view !== page;
  for (const item of document.querySelectorAll("nav [data-page]")) {
    if (item.dataset.page === page) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  elements.saveConfigButton.hidden = !["rules", "settings"].includes(page);
  elements.exportConfigButton.hidden = page !== "settings";
  const heading = document.querySelector("h1");
  heading.textContent = pageTitles[page];
  heading.focus({ preventScroll: true });
  window.scrollTo(0, 0);
  if (page === "logs") renderLogs();
  if (page === "live" && state.status) renderSummary(state.status);
}

for (const item of document.querySelectorAll("[data-page]")) {
  item.addEventListener("click", () => openPage(item.dataset.page));
}
document.querySelector("#ruleOptions").addEventListener("click", event => {
  const expanded = event.currentTarget.getAttribute("aria-pressed") !== "true";
  event.currentTarget.setAttribute("aria-pressed", String(expanded));
  elements.rulesList.classList.toggle("expanded", expanded);
});

const wave = document.querySelector(".wave");
for (let i = 0; i < 100; i++) {
  const bar = document.createElementNS(wave.namespaceURI, "path");
  const height = 3 + (Math.sin(i / 7) ** 2 * 42 + 22) * (0.27 + 0.73 * Math.cos(i * 2.3) ** 2);
  bar.setAttribute("d", `M${5*i} ${70-height}v${height*2}`);
  wave.append(bar);
}

function renderSummary(status) {
  const active = ["running", "starting", "stopping"].includes(status.status);
  elements.startButton.hidden = active;
  elements.stopButton.hidden = !active;
  const settings = collectSettings();
  const config = active && status.configSummary ? status.configSummary : { ...settings, source: settings.transcriptSource };
  for (const option of elements.liveSendMode.elements) {
    option.setAttribute("aria-pressed", String(option.value === String(config.dryRun)));
  }
  const mode = config.dryRun ? "simulation" : "live";
  const modeText = config.dryRun ? "Nenhuma mensagem será enviada ao chat." :
    active ? "O bot envia as mensagens dos gatilhos no chat do YouTube." :
      "Confirme ao iniciar o bot para publicar no chat do YouTube.";
  if (elements.statusMode.dataset.mode !== mode) {
    elements.statusMode.dataset.mode = mode;
    elements.statusMode.firstElementChild.textContent = config.dryRun ? "Simulação" : "Envio ao chat";
  }
  if (elements.statusMode.lastElementChild.textContent !== modeText) {
    elements.statusMode.lastElementChild.textContent = modeText;
  }
  elements.statusSource.textContent = { stdin: "Teste por texto", "ffmpeg-whispercpp": "Whisper local", "ffmpeg-whispercpp-live": "Whisper de baixa latência", "ffmpeg-openai": "OpenAI (nuvem)" }[config.source] ?? "—";
  elements.statusDevice.textContent = config.source === "stdin" ? "Não utilizado" : config.audioDeviceName || "Padrão";
  const modelPath = config.source?.startsWith("ffmpeg-whispercpp") ? config.whisperModelPath : "";
  const filename = modelPath?.split(/[\\/]/).pop();
  elements.statusModel.textContent = state.whisperModels.find(m => m.fileName === filename)?.name.replace(" (recomendado)", "") || filename || "—";
  elements.statusModel.title = modelPath || "";
}
elements.settingsForm.addEventListener("change", () => {
  if (state.status) renderSummary(state.status);
});
elements.liveSendMode.addEventListener("click", (event) => {
  const option = event.target.closest("button");
  if (!option || elements.liveSendMode.disabled) return;
  elements.settingsForm.elements.namedItem("dryRun").value = option.value;
  renderSummary(state.status);
});
document.querySelector("#setupDialog").addEventListener("close", () => openPage("live"));

function setStatus(status) {
  state.status = status;
  updateSourceVisibility();
  if (["stopped", "error"].includes(status.status) && !["starting", "waiting"].includes(state.oauth?.status)) setAuthUrl(null);
  const labelByStatus = {
    running: "Rodando",
    starting: "Iniciando",
    stopping: "Parando",
    error: "Erro",
    stopped: "Parado",
  };

  elements.statusBadge.textContent = labelByStatus[status.status] ?? "Parado";
  elements.statusBadge.className = `status-pill ${status.status === "running" ? "running" : status.status === "starting" ? "starting" : status.status === "error" ? "error" : "idle"}`;

  renderSummary(status);
  elements.statusTranscripts.textContent = String(status.metrics?.transcripts ?? 0);
  elements.statusTriggers.textContent = String(status.metrics?.triggers ?? 0);
  elements.statusSilence.textContent = String(
    status.metrics?.skippedSilentChunks ?? 0,
  );

  elements.statusError.textContent = status.lastError ?? "";
  elements.statusError.classList.toggle("hidden", !status.lastError);
  elements.stopButton.textContent = status.status === "starting" ? "Cancelar início" : status.status === "stopping" ? "Parando..." : "Parar Bot";
  const performance = status.performance;
  elements.performanceSummary.classList.toggle("hidden", !performance);
  if (performance) {
    elements.performanceSummary.textContent = `Modelo carregado em ${(performance.loadMs / 1000).toFixed(1)} s · ${performance.calls} trecho(s) · última transcrição: ${(performance.inferenceMs / 1000).toFixed(1)} s${performance.backlogMs ? ` · áudio pendente: ${(performance.backlogMs / 1000).toFixed(1)} s` : ""}`;
    if (performance.fasterThanRealtime === false) elements.performanceSummary.textContent += " · O processamento está mais lento que o áudio. Considere um modelo menor.";
  }
  updateControls();
}

function renderRule(rule = {}, container = elements.rulesList) {
  const fragment = elements.ruleTemplate.content.cloneNode(true);
  const card = fragment.querySelector(".rule-card");
  const fields = {
    id: card.querySelector('[data-field="id"]'),
    enabled: card.querySelector('[data-field="enabled"]'),
    triggers: card.querySelector('[data-field="triggers"]'),
    matchMode: card.querySelector('[data-field="matchMode"]'),
    message: card.querySelector('[data-field="message"]'),
    cooldownMs: card.querySelector('[data-field="cooldownMs"]'),
  };

  fields.id.value = rule.id ?? "";
  fields.enabled.checked = rule.enabled !== false;
  fields.triggers.value = Array.isArray(rule.triggers)
    ? rule.triggers.join(", ")
    : "";
  fields.matchMode.value = rule.matchMode ?? "contains";
  fields.message.value = rule.message ?? "";
  fields.cooldownMs.value = rule.cooldownMs ?? "";

  card.querySelector('[data-action="remove"]').addEventListener("click", () => {
    card.remove();
    updateRuleTitles(container);
  });

  container.appendChild(fragment);
  updateRuleTitles(container);
}

function updateRuleTitles(container = elements.rulesList) {
  const cards = container.querySelectorAll(".rule-card");
  cards.forEach((card, index) => {
    card.querySelector("[data-rule-title]").textContent = `Regra ${index + 1}`;
  });
}

function collectRules(container = elements.rulesList) {
  return [...container.querySelectorAll(".rule-card")].map((card, index) => ({
    id: card.querySelector('[data-field="id"]').value.trim() || `rule-${index + 1}`,
    enabled: card.querySelector('[data-field="enabled"]').checked,
    triggers: card
      .querySelector('[data-field="triggers"]')
      .value.split(/[\n,]+/)
      .map((item) => item.trim())
      .filter(Boolean),
    matchMode: card.querySelector('[data-field="matchMode"]').value,
    message: card.querySelector('[data-field="message"]').value.trim(),
    cooldownMs: card.querySelector('[data-field="cooldownMs"]').value.trim(),
  }));
}

function fillSettings(settings) {
  for (const [key, value] of Object.entries(settings)) {
    const field = elements.settingsForm.elements.namedItem(key);
    if (!field) {
      continue;
    }

    field.value = String(value ?? "");
  }

  updateSourceVisibility();
}

function collectSettings() {
  const data = new FormData(elements.settingsForm);
  return {
    transcriptSource: elements.settingsForm.elements.transcriptSource.value,
    openaiModel: cloudModel.value,
    dryRun: data.get("dryRun") === "true",
    verbose: data.get("verbose") === "true",
    youtubeClientSecretPath: data.get("youtubeClientSecretPath"),
    youtubeTokenPath: data.get("youtubeTokenPath"),
    youtubeOauthPort: Number(data.get("youtubeOauthPort") || 0),
    globalCooldownMs: Number(data.get("globalCooldownMs") || 3000),
    messageDedupeMs: Number(data.get("messageDedupeMs") || 120000),
    allowMultipleMatches: data.get("allowMultipleMatches") === "true",
    transcriptHistorySize: Number(data.get("transcriptHistorySize") || 3),
    audioInputFormat: data.get("audioInputFormat"),
    audioDeviceName: data.get("audioDeviceName"),
    audioSegmentSeconds: Number(data.get("audioSegmentSeconds") || 6),
    audioPollIntervalMs: Number(data.get("audioPollIntervalMs") || 1200),
    audioMinChunkAgeMs: Number(data.get("audioMinChunkAgeMs") || 1500),
    audioSkipSilence: data.get("audioSkipSilence") === "true",
    audioSilenceRmsThreshold: Number(
      data.get("audioSilenceRmsThreshold") || 0.0035,
    ),
    audioSilencePeakThreshold: Number(
      data.get("audioSilencePeakThreshold") || 0.02,
    ),
    audioLiveWindowMs: Number(data.get("audioLiveWindowMs") || 1800),
    audioLiveStepMs: Number(data.get("audioLiveStepMs") || 700),
    audioLiveMinAudioMs: Number(data.get("audioLiveMinAudioMs") || 900),
    audioLiveMaxBufferMs: Number(data.get("audioLiveMaxBufferMs") || 5000),
    audioLiveDuplicateWindowMs: Number(
      data.get("audioLiveDuplicateWindowMs") || 2500,
    ),
    whisperCliPath: data.get("whisperCliPath"),
    whisperServerPath: data.get("whisperServerPath"),
    whisperEngine: data.get("whisperEngine"),
    ffmpegPath: data.get("ffmpegPath"),
    whisperModelPath: data.get("whisperModelPath"),
    whisperThreads: Number(data.get("whisperThreads") || 8),
    whisperLanguage: data.get("whisperLanguage"),
    whisperUseGpu: data.get("whisperUseGpu") === "true",
    whisperPrompt: String(data.get("whisperPrompt") ?? "").replace(/[\r\n]+/g, " "),
    commandPrefixes: data.get("commandPrefixes"),
  };
}

async function loadConfig() {
  const payload = await api("/api/config");
  elements.rulesList.innerHTML = "";
  fillSettings(payload.settings);
  if (!cloudModel.value) cloudModel.add(new Option(payload.settings.openaiModel, payload.settings.openaiModel, true, true));
  updateCost();
  for (const rule of payload.rules) {
    renderRule(rule);
  }
}

async function loadStatus() {
  const payload = await api("/api/status");
  setStatus(payload.status);
  setAuthUrl(payload.authUrl);
}

async function loadOauthStatus() {
  setOauthStatus(await api("/api/oauth/status"));
}

async function loadLogs() {
  const payload = await api("/api/logs");
  state.logs = payload.logs ?? [];
  renderLogs();
}

async function loadDevices() {
  const payload = await api("/api/audio-devices");
  elements.audioDevicePicker.innerHTML = `<option value="">Escolha um dispositivo</option>`;

  for (const device of payload.devices ?? []) {
    const option = document.createElement("option");
    option.value = device.id;
    option.textContent = device.label;
    elements.audioDevicePicker.appendChild(option);
  }
  return payload;
}

function formatBytes(bytes) {
  if (!bytes) {
    return "0 MB";
  }
  const units = ["B", "KB", "MB", "GB"];
  const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** unitIndex).toFixed(unitIndex >= 3 ? 2 : 0)} ${units[unitIndex]}`;
}

function getSelectedWhisperModel() {
  return state.whisperModels.find((model) => model.id === elements.whisperModelPicker.value);
}

function renderWhisperModelDetails() {
  const model = getSelectedWhisperModel();
  if (!model) {
    elements.cancelModelDownloadButton.classList.add("hidden");
    elements.whisperModelAction.disabled = true;
    elements.whisperModelName.textContent = "Modelo personalizado";
    elements.whisperModelBadge.textContent = "Caminho manual";
    elements.whisperModelDescription.textContent =
      "O caminho configurado não faz parte do catálogo, mas será preservado.";
    elements.whisperModelSize.textContent = "Disco: -";
    elements.whisperModelMemory.textContent = "Memória: -";
    elements.whisperModelSpeed.textContent = "Velocidade: -";
    elements.whisperDownloadArea.classList.add("hidden");
    return;
  }

  const download = model.download;
  const busy = download && ["starting", "downloading", "verifying"].includes(download.state);
  elements.cancelModelDownloadButton.classList.toggle("hidden", !busy);
  elements.whisperModelName.textContent = model.name;
  elements.whisperModelDescription.textContent = model.description;
  elements.whisperModelSize.textContent = `Disco: ${model.sizeLabel}`;
  elements.whisperModelMemory.textContent = `Memória: ${model.memoryLabel}`;
  elements.whisperModelSpeed.textContent = `Velocidade: ${model.speed}`;
  elements.whisperModelBadge.textContent = model.installed
    ? "Instalado"
    : model.recommended
      ? "Recomendado"
      : "Opcional";
  elements.whisperModelBadge.classList.toggle("installed", model.installed);
  elements.whisperModelAction.disabled = Boolean(busy);
  elements.whisperModelAction.textContent = busy
    ? "Baixando..."
    : model.installed
      ? "Usar este modelo"
      : "Baixar modelo";

  elements.whisperModelHint.textContent = model.installed
    ? `Instalado em ${model.path}. Selecione e clique em Salvar para aplicar.`
    : "O download vem do repositório oficial do whisper.cpp e é validado por SHA-256.";

  elements.whisperDownloadArea.classList.toggle("hidden", !download);
  if (download) {
    elements.whisperDownloadMessage.textContent = download.message;
    elements.whisperDownloadPercent.textContent = download.totalBytes
      ? `${download.percent}% · ${formatBytes(download.receivedBytes)} / ${formatBytes(download.totalBytes)}`
      : `${download.percent}%`;
    elements.whisperDownloadProgress.value = download.percent;
  }
}

function renderWhisperModels() {
  const configuredPath = elements.settingsForm.elements.namedItem("whisperModelPath").value;
  elements.whisperModelPicker.innerHTML = "";

  for (const model of state.whisperModels) {
    const option = document.createElement("option");
    option.value = model.id;
    option.textContent = `${model.name} · ${model.sizeLabel}${model.installed ? " · instalado" : ""}`;
    option.selected = model.selected || model.path === configuredPath.replaceAll("\\", "/");
    elements.whisperModelPicker.appendChild(option);
  }

  if (!state.whisperModels.some((model) => model.selected || model.path === configuredPath.replaceAll("\\", "/"))) {
    const customOption = document.createElement("option");
    customOption.value = "custom";
    customOption.textContent = `Modelo personalizado · ${configuredPath || "não definido"}`;
    customOption.selected = true;
    elements.whisperModelPicker.prepend(customOption);
  }

  renderWhisperModelDetails();
}

async function loadWhisperModels() {
  const payload = await api("/api/whisper-models");
  state.whisperModels = payload.models ?? [];
  renderWhisperModels();
}

async function useOrDownloadWhisperModel() {
  const model = getSelectedWhisperModel();
  if (!model) {
    return;
  }

  if (model.installed) {
    elements.settingsForm.elements.namedItem("whisperModelPath").value = model.path;
    elements.whisperModelHint.textContent = `${model.name} selecionado. Clique em Salvar para aplicar.`;
    return;
  }

  const payload = await api("/api/whisper-models/download", {
    method: "POST",
    body: JSON.stringify({ modelId: model.id }),
  });
  model.download = payload.download;
  renderWhisperModelDetails();
}

function connectEvents() {
  const stream = new EventSource("/api/events");

  stream.addEventListener("snapshot", (event) => {
    const payload = JSON.parse(event.data);
    state.logs = payload.logs ?? [];
    renderLogs();
    setAuthUrl(payload.authUrl);
    state.transcripts = [];
    for (const transcript of (payload.transcripts ?? []).slice(0, 12).reverse()) appendTranscript(transcript);
    if (payload.oauth) setOauthStatus(payload.oauth);
  });

  stream.addEventListener("status", (event) => {
    setStatus(JSON.parse(event.data));
  });

  stream.addEventListener("log", (event) => {
    appendLog(JSON.parse(event.data));
  });

  stream.addEventListener("transcript", (event) => {
    appendTranscript(JSON.parse(event.data));
  });

  stream.addEventListener("auth-url", (event) => {
    setAuthUrl(JSON.parse(event.data).url);
  });

  stream.addEventListener("oauth-status", (event) => {
    const status = JSON.parse(event.data);
    setOauthStatus(status);
    if (status.status === "connected") {
      setAuthUrl(null);
    }
  });

  stream.addEventListener("model-download", (event) => {
    const download = JSON.parse(event.data);
    const model = state.whisperModels.find((item) => item.id === download.id);
    if (!model) {
      return;
    }
    model.download = download;
    if (download.state === "complete") {
      model.installed = true;
      if (getSelectedWhisperModel()?.id === download.id) {
        elements.settingsForm.elements.namedItem("whisperModelPath").value = download.path;
        showFeedback("Modelo baixado e selecionado. Salve ou inicie o bot para aplicar.");
      }
    }
    renderWhisperModelDetails();
    setupGuide?.refresh();
  });

  stream.addEventListener("activity", (event) => {
    const payload = JSON.parse(event.data);
    if (!payload.skipped) {
      return;
    }

    appendLog({
      timestamp: payload.timestamp,
      level: "debug",
      message: `[audio] silencio ignorado rms=${payload.rms.toFixed(4)} peak=${payload.peak.toFixed(4)}`,
    });
  });
  stream.addEventListener("error", () => {
    state.online = false;
    showFeedback("Conexão com o painel perdida. Aguardando reconexão...", "warn");
    updateControls();
  });
  stream.addEventListener("open", () => {
    if (!state.online) showFeedback("Conexão com o painel restabelecida.");
    state.online = true;
    updateControls();
  });
}

async function startBot() {
  updateControls();
  if (cloudToggle.checked && !window.confirm("Enviar áudio à OpenAI com cobrança da API, mesmo em simulação?")) return;
  if (collectSettings().transcriptSource === "stdin" && !collectSettings().dryRun) throw new Error("Para testar frases na interface, selecione Só simular.");
  if (!collectSettings().dryRun && !window.confirm("Iniciar envios reais no chat da sua live?")) return;
  elements.appFeedback.classList.add("hidden");
  await saveConfig({ silent: true });
  const payload = await api("/api/start", {
    method: "POST",
    body: cloudBody(),
  });
  setStatus(payload.status);
  openPage("live");
}

async function stopBot() {
  const payload = await api("/api/stop", {
    method: "POST",
  });
  setStatus(payload.status);
}

async function saveConfig({ silent = false } = {}) {
  const payload = await api("/api/config", {
    method: "PUT",
    body: JSON.stringify({
      settings: collectSettings(),
      rules: collectRules(),
    }),
  });
  if (!silent) showFeedback(payload.restartRequired ? "Salvo. Pare e inicie o bot para aplicar as alterações." : "Configuração salva.");
  await loadOauthStatus();

  appendLog({
    timestamp: new Date().toISOString(),
    level: payload.restartRequired ? "warn" : "info",
    message: payload.restartRequired
      ? "[app] configuracao salva. Reinicie o bot para aplicar tudo."
      : "[app] configuracao salva.",
  });
}

async function resetOauth() {
  if (!window.confirm("Desconectar a conta neste dispositivo? Isso para o bot e remove a autorização salva, sem apagar suas regras.")) return;
  await api("/api/oauth/reset", {
    method: "POST",
  });
  setAuthUrl(null);
  await loadOauthStatus();
  appendLog({
    timestamp: new Date().toISOString(),
    level: "info",
    message: "[app] token OAuth removido. Na proxima inicializacao o login sera pedido novamente.",
  });
}

async function startOauth() {
  const verify = ["connected", "saved"].includes(state.oauth?.status);
  const reconnect = state.oauth?.status === "error" && state.oauth?.tokenExists;
  state.openGoogle = !verify;
  const status = await api(verify ? "/api/oauth/verify" : "/api/oauth/start", { method: "POST", body: JSON.stringify({ reconnect }) });
  setOauthStatus(status);
}

async function verifyPreparation() {
  await saveConfig({ silent: true });
  elements.readinessSummary.textContent = "Verificando a configuração salva...";
  const result = await api("/api/readiness", { method: "POST", body: cloudBody() });
  elements.readinessChecks.replaceChildren();
  for (const check of result.checks) {
    const row = document.createElement("li");
    row.className = !check.ok ? "failed" : check.warning ? "warning" : "";
    const title = document.createElement("strong");
    title.textContent = `${check.ok ? "✓" : "!"} ${check.label}`;
    const message = document.createElement("span");
    message.textContent = check.message;
    row.append(title, message);
    elements.readinessChecks.append(row);
  }
  elements.readinessChecks.classList.remove("hidden");
  elements.readinessSummary.textContent = result.ready ? "Verificação local concluída. Faça uma simulação antes de enviar no chat." : "Resolva os itens indicados antes de iniciar.";
}

async function verifyAudio() {
  await saveConfig({ silent: true });
  elements.audioTestResult.textContent = "Ouvindo por 3 segundos... fale ou reproduza som na entrada selecionada.";
  elements.audioLevel.value = 0;
  try {
    const result = await api("/api/audio-test", { method: "POST" });
    elements.audioLevel.value = result.peak;
    elements.audioTestResult.textContent = result.message;
  } catch (error) {
    elements.audioTestResult.textContent = error.message;
    throw error;
  }
}

async function testText() {
  const before = state.status?.metrics?.triggers ?? 0;
  const result = await api("/api/test-text", { method: "POST", body: JSON.stringify({ text: elements.testText.value }) });
  setStatus(result.status);
  const matched = result.status.metrics.triggers - before;
  elements.testTextResult.textContent = matched > 0 ? `${matched} gatilho(s) acionado(s). Confira a mensagem simulada nos logs.` : "Nenhum novo gatilho acionado. Confira as palavras, o modo da regra e os intervalos de repetição.";
}

async function exportData(kind) {
  if (kind === "config") await saveConfig({ silent: true });
  const payload = await api(`/api/export/${kind}`);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `aamd-${kind}-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  showFeedback(kind === "logs" ? "Logs exportados. Eles podem conter frases e mensagens; revise antes de compartilhar." : "Configuração exportada sem tokens ou credenciais Google.");
}

function runAction(action) {
  return (event) => {
    const button = event?.currentTarget;
    if (button?.id && state.busyActions.has(button.id)) return;
    if (button?.id) { state.busyActions.add(button.id); button.disabled = true; }
    void Promise.resolve().then(action).catch((error) => {
      showFeedback(error.message, "error");
      appendLog({
        timestamp: new Date().toISOString(),
        level: "error",
        message: `[app] ${error.message}`,
      });
    }).finally(() => {
      if (button?.id) { state.busyActions.delete(button.id); button.disabled = false; }
      updateControls();
    });
  };
}

elements.startButton.addEventListener("click", runAction(startBot));
elements.stopButton.addEventListener("click", runAction(stopBot));
elements.saveConfigButton.addEventListener("click", runAction(saveConfig));
elements.addRuleButton.addEventListener("click", () => {
  renderRule();
  elements.rulesList.lastElementChild.querySelector("textarea").focus();
});
elements.loadDevicesButton.addEventListener("click", runAction(loadDevices));
elements.whisperModelPicker.addEventListener("change", renderWhisperModelDetails);
elements.whisperModelAction.addEventListener("click", runAction(useOrDownloadWhisperModel));
elements.resetOauthButton.addEventListener("click", runAction(resetOauth));
elements.connectGoogleButton.addEventListener("click", runAction(startOauth));
elements.cancelOauthButton.addEventListener("click", runAction(async () => {
  state.openGoogle = false;
  setOauthStatus(await api("/api/oauth/cancel", { method: "POST" }));
}));
elements.cancelModelDownloadButton.addEventListener("click", runAction(async () => {
  const model = getSelectedWhisperModel();
  if (model) await api("/api/whisper-models/cancel", { method: "POST", body: JSON.stringify({ modelId: model.id }) });
}));
elements.checkReadinessButton.addEventListener("click", runAction(verifyPreparation));
elements.testAudioButton.addEventListener("click", runAction(verifyAudio));
elements.exportConfigButton.addEventListener("click", runAction(() => exportData("config")));
elements.exportLogsButton.addEventListener("click", runAction(() => exportData("logs")));
elements.textTestForm.addEventListener("submit", event => {
  event.preventDefault();
  runAction(testText)(event);
});
elements.settingsForm.addEventListener("submit", event => {
  event.preventDefault();
  runAction(saveConfig)(event);
});
const helpLinkStatus = document.querySelector("#helpLinkStatus");
document.querySelector("#cloudOptions").addEventListener("click", openExternalLink);
elements.helpDialog.addEventListener("click", openExternalLink);
const setupGoogleGuide = document.querySelector("#setupGoogleGuide");
setupGoogleGuide.append(elements.helpDialog.querySelector(".oauth-guide").cloneNode(true));
setupGoogleGuide.addEventListener("click", openExternalLink);
async function openExternalLink(event) {
  const link = event.target.closest("a");
  if (!link || window.__LIVE_TRIGGER_DESK_RUNTIME__ !== "tauri") return;
  event.preventDefault();
  const href = link.href;
  const helpLinkStatus = document.querySelector(link.closest("#setupGoogleGuide") ? "#setupLinkStatus"
    : link.closest("#cloudOptions") ? "#cloudLinkStatus" : "#helpLinkStatus");
  const paragraph = link.closest("p, .help-links, li");
  paragraph.after(helpLinkStatus);
  helpLinkStatus.hidden = false;
  helpLinkStatus.textContent = "Abrindo no navegador padrão…";
  helpLinkStatus.dataset.href = href;
  const opened = await api("/api/help/open", { method: "POST", body: JSON.stringify({ href }) }).catch(() => null);
  if (helpLinkStatus.hidden || helpLinkStatus.dataset.href !== href) return;
  helpLinkStatus.textContent = opened
    ? "Se a página não abrir, copie o endereço para o navegador. " + href
    : "Não foi possível abrir a página. Copie o endereço para o navegador. " + href;
  helpLinkStatus.scrollIntoView({ block: "nearest" });
}
elements.helpButton.addEventListener("click", () => {
  helpLinkStatus.hidden = true;
  elements.helpDialog.showModal();
});
elements.closeHelpButton.addEventListener("click", () => {
  elements.helpDialog.close();
});
elements.helpDialog.addEventListener("click", (event) => {
  if (event.target === elements.helpDialog) {
    elements.helpDialog.close();
  }
});

for (const tab of elements.configTabs) {
  tab.addEventListener("click", () => {
    setConfigMode(tab.dataset.configTab);
  });

  tab.addEventListener("keydown", (event) => {
    const currentIndex = elements.configTabs.indexOf(tab);
    let nextIndex = null;

    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % elements.configTabs.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + elements.configTabs.length) % elements.configTabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = elements.configTabs.length - 1;
    }

    if (nextIndex === null) {
      return;
    }

    event.preventDefault();
    setConfigMode(elements.configTabs[nextIndex].dataset.configTab, {
      focusTab: true,
    });
  });
}

elements.settingsForm.elements
  .namedItem("transcriptSource")
  .addEventListener("change", updateSourceVisibility);

elements.audioDevicePicker.addEventListener("change", (event) => {
  elements.settingsForm.elements.namedItem("audioDeviceName").value = event.target.value;
});

async function bootstrap() {
  setConfigMode("simple");
  updateSourceVisibility();
  await loadConfig();
  await Promise.all([loadWhisperModels(), loadOauthStatus(), loadStatus(), loadLogs()]);
  renderSummary(state.status);
  setupGuide = createSetupGuide({ api, state, elements, collectSettings, collectRules, renderRule,
    saveConfig, loadDevices, startOauth, setOauthStatus, showFeedback });
  connectEvents();
  await setupGuide.bootstrap();
  void showAvailableUpdate().catch(() => {});
}

async function showAvailableUpdate() {
  const { version } = await api("/api/update");
  if (!version) return;
  const notice = document.querySelector("#updateNotice");
  notice.querySelector("strong").textContent = "AAMD " + version + " disponível";
  notice.querySelector("button").onclick = () => notice.classList.add("hidden");
  notice.querySelector("a").onclick = async event => {
    if (window.__LIVE_TRIGGER_DESK_RUNTIME__ !== "tauri") return;
    event.preventDefault();
    const href = event.currentTarget.href;
    const opened = await api("/api/help/open", { method: "POST", body: JSON.stringify({ href }) }).catch(() => null);
    if (!opened) notice.querySelector("p").textContent = "Abra no navegador para baixar a atualização " + href;
  };
  notice.classList.remove("hidden");
}

bootstrap().catch((error) => {
  appendLog({
    timestamp: new Date().toISOString(),
    level: "error",
    message: `[app] ${error.message}`,
  });
});

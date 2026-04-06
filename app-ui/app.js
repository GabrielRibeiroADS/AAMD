const state = {
  logs: [],
  rules: [],
  authUrl: null,
  transcripts: [],
};

const elements = {
  settingsForm: document.querySelector("#settingsForm"),
  rulesList: document.querySelector("#rulesList"),
  ruleTemplate: document.querySelector("#ruleTemplate"),
  logsView: document.querySelector("#logsView"),
  transcriptsList: document.querySelector("#transcriptsList"),
  statusBadge: document.querySelector("#statusBadge"),
  statusSource: document.querySelector("#statusSource"),
  statusMode: document.querySelector("#statusMode"),
  statusDevice: document.querySelector("#statusDevice"),
  statusModel: document.querySelector("#statusModel"),
  statusTranscripts: document.querySelector("#statusTranscripts"),
  statusTriggers: document.querySelector("#statusTriggers"),
  statusSilence: document.querySelector("#statusSilence"),
  authCard: document.querySelector("#authCard"),
  authLink: document.querySelector("#authLink"),
  audioDevicePicker: document.querySelector("#audioDevicePicker"),
  startButton: document.querySelector("#startButton"),
  stopButton: document.querySelector("#stopButton"),
  saveConfigButton: document.querySelector("#saveConfigButton"),
  addRuleButton: document.querySelector("#addRuleButton"),
  loadDevicesButton: document.querySelector("#loadDevicesButton"),
  resetOauthButton: document.querySelector("#resetOauthButton"),
};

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
    article.innerHTML = `
      <strong>${transcript.source}</strong>
      <div>${transcript.text}</div>
    `;
    elements.transcriptsList.appendChild(article);
  }
}

function setAuthUrl(url) {
  state.authUrl = url || null;
  if (!state.authUrl) {
    elements.authCard.classList.add("hidden");
    elements.authLink.removeAttribute("href");
    return;
  }

  elements.authCard.classList.remove("hidden");
  elements.authLink.href = state.authUrl;
}

function setStatus(status) {
  const labelByStatus = {
    running: "Rodando",
    starting: "Iniciando",
    error: "Erro",
    stopped: "Parado",
  };

  elements.statusBadge.textContent = labelByStatus[status.status] ?? "Parado";
  elements.statusBadge.className = `status-pill ${status.status === "running" ? "running" : status.status === "starting" ? "starting" : status.status === "error" ? "error" : "idle"}`;

  elements.statusSource.textContent = status.configSummary?.source ?? "-";
  elements.statusMode.textContent =
    status.configSummary?.dryRun === null || status.configSummary?.dryRun === undefined
      ? "-"
      : status.configSummary.dryRun
        ? "Dry-run"
        : "Enviando no chat";
  elements.statusDevice.textContent =
    status.configSummary?.audioDeviceName || "default / nao definido";
  elements.statusModel.textContent =
    status.configSummary?.whisperModelPath ?? "-";
  elements.statusTranscripts.textContent = String(status.metrics?.transcripts ?? 0);
  elements.statusTriggers.textContent = String(status.metrics?.triggers ?? 0);
  elements.statusSilence.textContent = String(
    status.metrics?.skippedSilentChunks ?? 0,
  );

  elements.startButton.disabled = status.status === "running" || status.status === "starting";
  elements.stopButton.disabled = status.status !== "running";
}

function renderRule(rule = {}) {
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
  });

  elements.rulesList.appendChild(fragment);
}

function collectRules() {
  return [...elements.rulesList.querySelectorAll(".rule-card")].map((card, index) => ({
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
}

function collectSettings() {
  const data = new FormData(elements.settingsForm);
  return {
    transcriptSource: data.get("transcriptSource"),
    dryRun: data.get("dryRun") === "true",
    verbose: data.get("verbose") === "true",
    youtubeClientSecretPath: data.get("youtubeClientSecretPath"),
    youtubeTokenPath: data.get("youtubeTokenPath"),
    youtubeOauthPort: Number(data.get("youtubeOauthPort") || 8787),
    globalCooldownMs: Number(data.get("globalCooldownMs") || 20000),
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
    whisperModelPath: data.get("whisperModelPath"),
    whisperThreads: Number(data.get("whisperThreads") || 8),
    whisperLanguage: data.get("whisperLanguage"),
    whisperUseGpu: data.get("whisperUseGpu") === "true",
    whisperPrompt: data.get("whisperPrompt"),
    commandPrefixes: data.get("commandPrefixes"),
  };
}

async function loadConfig() {
  const payload = await api("/api/config");
  elements.rulesList.innerHTML = "";
  fillSettings(payload.settings);
  for (const rule of payload.rules) {
    renderRule(rule);
  }
}

async function loadStatus() {
  const payload = await api("/api/status");
  setStatus(payload.status);
  setAuthUrl(payload.authUrl);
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
}

function connectEvents() {
  const stream = new EventSource("/api/events");

  stream.addEventListener("snapshot", (event) => {
    const payload = JSON.parse(event.data);
    state.logs = payload.logs ?? [];
    renderLogs();
    setAuthUrl(payload.authUrl);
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
}

async function startBot() {
  await api("/api/start", {
    method: "POST",
  });
}

async function stopBot() {
  await api("/api/stop", {
    method: "POST",
  });
}

async function saveConfig() {
  const payload = await api("/api/config", {
    method: "PUT",
    body: JSON.stringify({
      settings: collectSettings(),
      rules: collectRules(),
    }),
  });

  appendLog({
    timestamp: new Date().toISOString(),
    level: payload.restartRequired ? "warn" : "info",
    message: payload.restartRequired
      ? "[app] configuracao salva. Reinicie o bot para aplicar tudo."
      : "[app] configuracao salva.",
  });
}

async function resetOauth() {
  await api("/api/oauth/reset", {
    method: "POST",
  });
  setAuthUrl(null);
  appendLog({
    timestamp: new Date().toISOString(),
    level: "info",
    message: "[app] token OAuth removido. Na proxima inicializacao o login sera pedido novamente.",
  });
}

function runAction(action) {
  return () => {
    void action().catch((error) => {
      appendLog({
        timestamp: new Date().toISOString(),
        level: "error",
        message: `[app] ${error.message}`,
      });
    });
  };
}

elements.startButton.addEventListener("click", runAction(startBot));
elements.stopButton.addEventListener("click", runAction(stopBot));
elements.saveConfigButton.addEventListener("click", runAction(saveConfig));
elements.addRuleButton.addEventListener("click", () => {
  renderRule();
});
elements.loadDevicesButton.addEventListener("click", runAction(loadDevices));
elements.resetOauthButton.addEventListener("click", runAction(resetOauth));

elements.audioDevicePicker.addEventListener("change", (event) => {
  elements.settingsForm.elements.namedItem("audioDeviceName").value = event.target.value;
});

async function bootstrap() {
  await Promise.all([loadConfig(), loadStatus(), loadLogs()]);
  connectEvents();
}

bootstrap().catch((error) => {
  appendLog({
    timestamp: new Date().toISOString(),
    level: "error",
    message: `[app] ${error.message}`,
  });
});

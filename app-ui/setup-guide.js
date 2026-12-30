// A guided view of the same configuration, not a separate set of defaults.
export function createSetupGuide({ api, state, elements, collectSettings, collectRules, renderRule,
  saveConfig, loadDevices, startOauth, setOauthStatus, showFeedback }) {
  const ids = ["Button", "Dialog", "Title", "Close", "Back", "Next", "StepLabel", "Feedback", "Source", "Device",
    "AudioFields", "DeviceHint", "ReloadDevices", "TestAudio", "AudioResult", "Model", "ModelDetails", "ModelIntro",
    "Download", "CancelDownload", "Progress", "DownloadMessage", "Rules", "AddRule", "Google", "GoogleStatus",
    "CancelGoogle", "GoogleLink", "Check", "Checks"];
  const ui = Object.fromEntries(ids.map(id => [id, document.getElementById(`setup${id}`)]));
  let step = 0;
  let pending = false;
  let checked = false;
  let system;
  const field = name => elements.settingsForm.elements.namedItem(name);
  const localVoice = () => ui.Source.value.startsWith("ffmpeg-whispercpp");
  const selectedModel = () => state.whisperModels.find(model => model.id === ui.Model.value);
  const loginBusy = () => ["starting", "waiting"].includes(state.oauth?.status);
  const feedback = (message, level = "info") => {
    ui.Feedback.textContent = message;
    ui.Feedback.className = `feedback ${level}`;
  };

  function refresh() {
    const botBusy = ["starting", "running", "stopping"].includes(state.status?.status);
    ui.Button.disabled = !state.online || !state.status || botBusy || loginBusy() || pending;
    ui.Back.disabled = pending || loginBusy() || step === 0;
    ui.Next.disabled = pending || !state.online || loginBusy() || (step === 4 && !checked);
    ui.Next.textContent = step === 4 ? "Concluir, sem iniciar" : step === 3 && !state.oauth?.channel ? "Continuar para o teste" : "Continuar";
    ui.Source.disabled = pending;
    ui.Device.disabled = pending;
    ui.Model.disabled = pending;
    ui.ReloadDevices.disabled = pending || !state.online;
    ui.TestAudio.disabled = pending || !state.online || botBusy;
    ui.Check.disabled = pending || !state.online;
    ui.Google.disabled = pending || !state.online || botBusy || loginBusy() || !state.oauth?.credentialsConfigured;
    ui.Google.textContent = elements.connectGoogleButton.textContent;
    ui.GoogleStatus.textContent = state.oauth?.credentialsConfigured ? state.oauth.message
      : "Para liberar o login, configure o arquivo OAuth JSON seguindo o passo a passo abaixo. Para simular sem conta, clique em Continuar para o teste.";
    ui.CancelGoogle.classList.toggle("hidden", !loginBusy());
    const url = state.authUrl;
    ui.GoogleLink.classList.toggle("hidden", !url);
    if (url) ui.GoogleLink.href = url; else ui.GoogleLink.removeAttribute("href");
    ui.AudioFields.hidden = ui.Source.value === "stdin";
    const model = selectedModel();
    const download = model?.download;
    const downloading = ["starting", "downloading", "verifying"].includes(download?.state);
    ui.Model.disabled = pending || !localVoice();
    ui.Download.disabled = pending || !state.online || !localVoice() || !model || model.installed || downloading;
    ui.Download.textContent = model?.installed ? "Modelo já disponível" : downloading ? "Baixando..." : `Baixar modelo${model ? ` (${model.sizeLabel})` : ""}`;
    ui.CancelDownload.classList.toggle("hidden", !downloading);
    ui.Progress.classList.toggle("hidden", !downloading);
    ui.Progress.value = download?.percent ?? 0;
    ui.DownloadMessage.textContent = download?.message ?? "";
    ui.ModelDetails.textContent = !localVoice() ? "Esta fonte não utiliza um modelo Whisper local. Você pode continuar."
      : model ? `${model.description} Memória: ${model.memoryLabel}. ${model.installed ? "Download concluído; pronto para selecionar." : "O app baixa do catálogo oficial e verifica a integridade do arquivo."}`
        : "Seu modelo personalizado será mantido. A conferência final verifica se o arquivo está disponível.";
  }

  function action(callback) {
    return async () => {
      if (pending) return;
      pending = true;
      ui.Feedback.classList.add("hidden");
      refresh();
      try { await callback(); }
      catch (error) { feedback(error.message, "error"); }
      finally { pending = false; refresh(); }
    };
  }

  function showStep(nextStep) {
    step = nextStep;
    ui.Dialog.querySelectorAll("[data-setup-step]").forEach(panel => { panel.hidden = Number(panel.dataset.setupStep) !== step; });
    ui.Dialog.querySelectorAll(".setup-steps li").forEach((item, index) => {
      if (index === step) item.setAttribute("aria-current", "step"); else item.removeAttribute("aria-current");
    });
    ui.StepLabel.textContent = `Etapa ${step + 1} de 5`;
    if (step === 3) ui.Dialog.querySelector(".oauth-guide").open = !state.oauth?.credentialsConfigured;
    ui.Dialog.querySelector(".setup-content").scrollTop = 0;
    ui.Title.focus();
    refresh();
  }

  async function populateDevices() {
    const current = ui.Device.value || field("audioDeviceName").value;
    const payload = await loadDevices();
    const devices = [...(payload.devices ?? [])];
    if (current && !devices.some(device => device.id === current)) devices.unshift({ id: current, label: `${current} (configuração atual; confirme no teste)` });
    ui.Device.replaceChildren(new Option("Escolha uma entrada de áudio", ""));
    for (const device of devices) ui.Device.add(new Option(device.label, device.id));
    ui.Device.value = current || (system?.platform === "linux" ? "default" : "");
    ui.DeviceHint.textContent = payload.warning || (system?.platform === "linux"
      ? "Padrão usa a entrada do sistema. Para ouvir o som da live, escolha o monitor da saída correspondente. PulseAudio e PipeWire com compatibilidade Pulse são aceitos."
      : "Escolha seu microfone ou a saída do cabo virtual que recebe o som da live.");
  }

  async function commitStep() {
    if (step === 0) {
      field("transcriptSource").value = ui.Source.value;
      // Do not clear a manually configured device when testing by text.
      if (ui.Source.value !== "stdin") field("audioDeviceName").value = ui.Device.value;
      field("transcriptSource").dispatchEvent(new Event("change"));
    } else if (step === 1 && localVoice()) {
      const model = selectedModel();
      if (model && !model.installed) throw new Error("Baixe o modelo e aguarde a conclusão antes de continuar, ou volte para testar por texto.");
      if (model) {
        field("whisperModelPath").value = model.path;
        elements.whisperModelPicker.value = model.id;
        elements.whisperModelPicker.dispatchEvent(new Event("change"));
      }
    } else if (step === 2) {
      const rules = collectRules(ui.Rules);
      elements.rulesList.replaceChildren();
      rules.forEach(rule => renderRule(rule));
    }
    await saveConfig({ silent: true });
    checked = false;
  }

  async function open() {
    if (["starting", "running", "stopping"].includes(state.status?.status)) throw new Error("Pare o bot antes de abrir o guia.");
    system = await api("/api/setup", { method: "POST", body: JSON.stringify({ action: "begin" }) });
    const settings = collectSettings();
    ui.Source.value = settings.transcriptSource === "ffmpeg-openai" ? "ffmpeg-whispercpp" : settings.transcriptSource;
    ui.Model.replaceChildren(...[...elements.whisperModelPicker.options].map(option => option.cloneNode(true)));
    ui.Model.value = elements.whisperModelPicker.value;
    ui.Rules.replaceChildren();
    const rules = collectRules();
    (rules.length ? rules : [{ id: "like", triggers: ["like"], message: "Gostou da live? Deixe seu like!" }]).forEach(rule => renderRule(rule, ui.Rules));
    checked = false;
    ui.Checks.replaceChildren();
    ui.Dialog.showModal();
    showStep(0);
    if (settings.transcriptSource !== "stdin") await populateDevices();
  }

  const dismiss = action(async () => {
    await api("/api/setup", { method: "POST", body: JSON.stringify({ action: "dismiss" }) });
    ui.Dialog.close();
    showFeedback("Guia fechado. Etapas já salvas foram mantidas; você pode reabrir em Configuração guiada.");
  });
  ui.Button.addEventListener("click", action(open));
  ui.Close.addEventListener("click", dismiss);
  ui.Dialog.addEventListener("cancel", event => { event.preventDefault(); void dismiss(); });
  ui.Back.addEventListener("click", action(async () => { checked = false; showStep(Math.max(0, step - 1)); }));
  ui.Next.addEventListener("click", action(async () => {
    if (step === 4) {
      await api("/api/setup", { method: "POST", body: JSON.stringify({ action: "complete" }) });
      ui.Dialog.close();
      showFeedback("Preparação local concluída. O bot continua parado e em Só simular. Clique em Iniciar Bot quando quiser testar.");
    } else { await commitStep(); showStep(step + 1); }
  }));
  ui.Source.addEventListener("change", action(async () => { checked = false; if (ui.Source.value !== "stdin") await populateDevices(); }));
  ui.ReloadDevices.addEventListener("click", action(populateDevices));
  ui.TestAudio.addEventListener("click", action(async () => {
    await commitStep();
    ui.AudioResult.textContent = "Ouvindo por 3 segundos... fale agora.";
    try { ui.AudioResult.textContent = (await api("/api/audio-test", { method: "POST" })).message; }
    catch (error) { ui.AudioResult.textContent = error.message; throw error; }
  }));
  ui.Model.addEventListener("change", () => { checked = false; refresh(); });
  ui.Download.addEventListener("click", action(async () => {
    const model = selectedModel();
    if (!model || model.installed) return;
    const result = await api("/api/whisper-models/download", { method: "POST", body: JSON.stringify({ modelId: model.id }) });
    model.download = result.download;
  }));
  ui.CancelDownload.addEventListener("click", action(async () => {
    const model = selectedModel();
    if (model) await api("/api/whisper-models/cancel", { method: "POST", body: JSON.stringify({ modelId: model.id }) });
  }));
  ui.AddRule.addEventListener("click", () => renderRule({}, ui.Rules));
  ui.Google.addEventListener("click", action(startOauth));
  ui.CancelGoogle.addEventListener("click", action(async () => {
    state.openGoogle = false;
    setOauthStatus(await api("/api/oauth/cancel", { method: "POST" }));
  }));
  ui.Check.addEventListener("click", action(async () => {
    checked = false;
    field("dryRun").value = "true";
    await saveConfig({ silent: true });
    feedback("Conferindo regras, ferramentas e modelo...");
    const result = await api("/api/readiness", { method: "POST" });
    ui.Checks.replaceChildren();
    for (const check of result.checks) {
      const row = document.createElement("li");
      row.className = check.ok ? check.warning ? "warning" : "" : "failed";
      const title = document.createElement("strong");
      title.textContent = `${check.ok ? "✓" : "!"} ${check.label}`;
      const message = document.createElement("span");
      message.textContent = check.message;
      row.append(title, message);
      ui.Checks.append(row);
    }
    checked = result.ready;
    feedback(checked ? "Conferência local aprovada. Conclua e faça sua simulação." : "Há itens pendentes. Volte à etapa correspondente ou feche o guia para ajustar no modo Avançado.", checked ? "info" : "warn");
  }));

  return { refresh, async bootstrap() {
    system = await api("/api/setup");
    refresh();
    if (system.shouldOpen && !ui.Button.disabled) await action(open)();
  } };
}

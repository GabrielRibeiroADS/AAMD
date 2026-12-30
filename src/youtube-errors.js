export function youtubeErrorInfo(error) {
  const data = error?.response?.data;
  const reason = data?.error?.errors?.[0]?.reason ?? error?.errors?.[0]?.reason ?? data?.error;
  const status = Number(error?.response?.status ?? error?.code);
  if (["deleted_client", "invalid_client"].includes(reason) || ["deleted_client", "invalid_client"].includes(error?.message)) {
    return { kind: "auth", message: "O Google não reconheceu a credencial do aplicativo. Confira o projeto e o arquivo OAuth JSON em Configurações → Avançado e conecte a conta novamente." };
  }
  if (reason === "accessNotConfigured" || data?.error?.details?.some?.(item => item.reason === "SERVICE_DISABLED")) {
    return { kind: "auth", message: "A YouTube Data API v3 está desativada ou indisponível neste projeto. Confira a ativação no Google Cloud e tente novamente." };
  }
  if (["quotaExceeded", "dailyLimitExceeded", "dailyLimitExceededUnreg"].includes(reason)) {
    return { kind: "quota", message: "A cota do projeto YouTube acabou. Aguarde a renovacao ou revise a cota no Google Cloud." };
  }
  if (["rateLimitExceeded", "userRateLimitExceeded"].includes(reason) || status === 429) {
    const headers = error?.response?.headers;
    const header = headers?.get?.("retry-after") ?? headers?.["retry-after"];
    const seconds = Number(header);
    const retryAfterMs = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
    return { kind: "rate-limit", retryAfterMs: Math.max(1000, Math.min(retryAfterMs || 2000, 60000)), message: "O YouTube pediu uma pausa entre mensagens." };
  }
  if (status === 401 || reason === "invalid_grant" || reason === "authError") {
    return { kind: "auth", message: "A autorizacao Google expirou ou foi revogada. Clique em Reconectar conta." };
  }
  if (["liveChatEnded", "liveChatDisabled", "liveChatNotFound", "forbidden"].includes(reason)) {
    return { kind: "chat", reason, message: "O chat da live ficou indisponivel. Confira a live e as permissoes da conta antes de reiniciar." };
  }
  return { kind: "other", message: error?.message ?? "Falha ao comunicar com o YouTube." };
}

export function normalizeText(text) {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function containsTrigger(normalizedText, normalizedTrigger) {
  if (!normalizedText || !normalizedTrigger) {
    return false;
  }

  const paddedText = ` ${normalizedText} `;
  const paddedTrigger = ` ${normalizedTrigger} `;
  return paddedText.includes(paddedTrigger);
}

export function startsWithTrigger(normalizedText, normalizedTrigger) {
  if (!normalizedText || !normalizedTrigger) {
    return false;
  }

  return (
    normalizedText === normalizedTrigger ||
    normalizedText.startsWith(`${normalizedTrigger} `)
  );
}

export function equalsTrigger(normalizedText, normalizedTrigger) {
  if (!normalizedText || !normalizedTrigger) {
    return false;
  }

  return normalizedText === normalizedTrigger;
}

export function stripPrefix(normalizedText, normalizedPrefix) {
  if (!normalizedText || !normalizedPrefix) {
    return null;
  }

  if (normalizedText === normalizedPrefix) {
    return "";
  }

  if (normalizedText.startsWith(`${normalizedPrefix} `)) {
    return normalizedText.slice(normalizedPrefix.length + 1).trim();
  }

  return null;
}

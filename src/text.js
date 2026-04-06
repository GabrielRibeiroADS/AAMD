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

const legacyCodes = { eng: "en", ind: "id", jpn: "ja", kor: "ko", spa: "es", fra: "fr" };

export function normalizeSubtitleLanguage(value) {
  const code = String(value || "und").trim().toLowerCase();
  return legacyCodes[code] || code;
}

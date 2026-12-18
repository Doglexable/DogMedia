export const MEDIA_QUALITIES = ["low", "med", "high", "ori"];
export const MEDIA_QUALITY_STORAGE_KEY = "pfs:media-quality";

export function normalizeMediaQuality(value) {
  return MEDIA_QUALITIES.includes(value) ? value : "high";
}

export function readMediaQuality(storage = globalThis?.localStorage) {
  try {
    const preference = storage?.getItem("pfs:setting-high-quality");
    if (preference === "true") return "high";
    if (preference === "false") return "med";
    const raw = storage?.getItem(MEDIA_QUALITY_STORAGE_KEY);
    return raw === "med" ? "med" : "high";
  } catch {
    return "high";
  }
}

export function actualMediaQuality(requested, available = ["ori"]) {
  const tiers = ["low", "med", "high"];
  if (requested === "ori") return "ori";
  const ready = new Set(available);
  for (let index = tiers.indexOf(requested); index >= 0; index -= 1) {
    if (ready.has(tiers[index])) return tiers[index];
  }
  for (let index = tiers.indexOf(requested) + 1; index < tiers.length; index += 1) {
    if (ready.has(tiers[index])) return tiers[index];
  }
  return ready.has("ori") ? "ori" : null;
}

export function visibleMediaQualities(available) {
  return Array.isArray(available)
    ? MEDIA_QUALITIES.filter((quality) => available.includes(quality))
    : MEDIA_QUALITIES;
}

function parseTimestamp(value) {
  const parts = value.replace(",", ".").split(":").map(Number);
  if (parts.length < 2 || parts.length > 3 || parts.some((part) => !Number.isFinite(part))) return null;
  return parts.reduce((seconds, part) => seconds * 60 + part, 0);
}

export function parseWebVtt(source) {
  if (typeof source !== "string" || !source.trimStart().startsWith("WEBVTT")) return [];
  const cues = [];
  for (const block of source.replace(/^\uFEFF/, "").split(/\r?\n\s*\r?\n/).slice(1)) {
    const lines = block.split(/\r?\n/);
    const timingIndex = lines.findIndex((line) => line.includes("-->"));
    if (timingIndex < 0) continue;
    const [startRaw, endRaw] = lines[timingIndex].split("-->");
    const start = parseTimestamp(startRaw.trim());
    const end = parseTimestamp((endRaw || "").trim().split(/\s+/)[0]);
    if (start === null || end === null || end <= start) continue;
    const text = lines.slice(timingIndex + 1).join("\n").replace(/<[^>]*>/g, "").trim();
    if (text) cues.push({ start, end, text });
  }
  return cues;
}

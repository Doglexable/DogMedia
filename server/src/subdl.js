import { createHash } from "node:crypto";
import { inferSubtitleEpisode } from "./subtitle-match.js";

const SUBDL_API = "https://api.subdl.com";
const SUBDL_DOWNLOAD = "https://dl.subdl.com";
const ALLOWED_HOSTS = new Set(["api.subdl.com", "dl.subdl.com"]);

export class SubdlError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

function checkedUrl(value, base = SUBDL_DOWNLOAD) {
  const url = new URL(value, base);
  if (url.protocol !== "https:" || !ALLOWED_HOSTS.has(url.hostname)) {
    throw new SubdlError("Subtitle provider returned an unsafe download URL");
  }
  return url;
}

async function providerFetch(url, apiKey, fetchImpl) {
  let next = checkedUrl(url, SUBDL_API);
  for (let redirects = 0; redirects <= 3; redirects += 1) {
    const response = await fetchImpl(next, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json, text/plain, */*" },
      redirect: "manual",
      signal: AbortSignal.timeout(12000),
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || redirects === 3) throw new SubdlError("Subtitle provider redirected too many times");
      next = checkedUrl(location, next);
      continue;
    }
    if (response.status === 429) throw new SubdlError("Subtitle provider rate limit reached", 429);
    if (response.status === 401 || response.status === 403) throw new SubdlError("SubDL API key was rejected", 401);
    if (!response.ok) throw new SubdlError("Subtitle provider is unavailable");
    return response;
  }
  throw new SubdlError("Subtitle provider redirected too many times");
}

export async function checkSubdlKey(apiKey, fetchImpl = fetch) {
  const response = await providerFetch(new URL("/api/v2/me", SUBDL_API), apiKey, fetchImpl);
  const data = await response.json();
  if (!data || data.status === false) throw new SubdlError("SubDL API key could not be verified", 401);
  return { plan: data.plan?.name || null };
}

export async function searchSubdl({ apiKey, title, filename, type = "movie", season, episode, imdbId, tmdbId, languages = ["id", "en"], fetchImpl = fetch }) {
  const searchTitle = String(title || "").trim().slice(0, 160);
  const searchFilename = String(filename || "").trim().slice(0, 255);
  if (!searchTitle && !searchFilename && !imdbId && !tmdbId) throw new SubdlError("Enter a title to search", 400);
  const url = new URL("/api/v2/subtitles/search", SUBDL_API);
  if (imdbId) url.searchParams.set("imdb_id", imdbId);
  else if (tmdbId) url.searchParams.set("tmdb_id", String(tmdbId));
  else if (searchFilename) url.searchParams.set("file_name", searchFilename);
  else url.searchParams.set("film_name", searchTitle);
  url.searchParams.set("type", type === "tv" ? "tv" : "movie");
  url.searchParams.set("languages", languages.filter((language) => /^[a-z]{2,3}$/i.test(language)).slice(0, 4).join(","));
  url.searchParams.set("unpack", "1");
  if (type === "tv" && Number.isInteger(season) && season > 0) url.searchParams.set("season", String(season));
  if (type === "tv" && Number.isInteger(episode) && episode > 0) url.searchParams.set("episode", String(episode));
  const response = await providerFetch(url, apiKey, fetchImpl);
  const data = await response.json();
  if (data?.status === false) throw new SubdlError("Subtitle search failed at SubDL");
  const subtitles = Array.isArray(data?.subtitles) ? data.subtitles : [];
  const candidates = [];
  for (const subtitle of subtitles) {
    const parentId = String(subtitle.n_id ?? subtitle.nId ?? "").trim();
    if (!parentId || !/^[\w-]{1,120}$/.test(parentId)) continue;
    const unpacked = Array.isArray(subtitle.unpack_files) && subtitle.unpack_files.length
      ? subtitle.unpack_files : [subtitle];
    for (const file of unpacked) {
      const filenameValue = String(file.file_name || file.filename || file.name || subtitle.file_name || subtitle.name || "Subtitle").slice(0, 255);
      if (!/\.(srt|vtt|ass|ssa)$/i.test(filenameValue)) continue;
      if (unpacked.length > 1 && !file.url) continue;
      const fileId = String(file.file_n_id ?? file.fileNId ?? (file.url ? createHash("sha256").update(file.url).digest("hex") : parentId)).slice(0, 120);
      const downloadUrl = file.url ? checkedUrl(file.url, SUBDL_API).href : new URL(`/api/v2/subtitles/${encodeURIComponent(parentId)}/download?format=file`, SUBDL_API).href;
      const inferred = inferSubtitleEpisode(`${filenameValue} ${file.release_name || subtitle.release_name || ""}`);
      candidates.push({
        provider: "subdl",
        providerFileId: fileId,
        title: filenameValue,
        release: String(file.release_name || subtitle.release_name || "").slice(0, 255),
        language: String(file.language || file.lang || subtitle.language || subtitle.lang || "und").toLowerCase().slice(0, 16),
        season: Number(file.season ?? subtitle.season) || inferred?.season || null,
        episode: Number(file.episode ?? subtitle.episode) || inferred?.episode || null,
        hearingImpaired: Boolean(file.hi ?? subtitle.hi),
        format: filenameValue.split(".").pop().toLowerCase(),
        downloadUrl,
      });
      if (candidates.length >= 30) return candidates;
    }
  }
  return candidates;
}

export async function downloadSubdl({ apiKey, candidate, fetchImpl = fetch, maxBytes = 8 * 1024 * 1024 }) {
  const response = await providerFetch(candidate.downloadUrl, apiKey, fetchImpl);
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > maxBytes) throw new SubdlError("Subtitle exceeds 8 MB", 413);
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > maxBytes) {
      await response.body.cancel?.().catch(() => {});
      throw new SubdlError("Subtitle exceeds 8 MB", 413);
    }
    chunks.push(Buffer.from(chunk));
  }
  const bytes = Buffer.concat(chunks);
  if (!bytes.length) throw new SubdlError("Subtitle file is empty", 422);
  if (bytes.subarray(0, 2).toString() === "PK") throw new SubdlError("Subtitle provider returned an archive instead of one subtitle file", 422);
  return bytes;
}

import { createReadStream, createWriteStream } from "fs";
import { mkdir, open, readFile, rename, rm, stat, unlink, utimes, writeFile } from "fs/promises";
import { join, resolve } from "path";
import { finished, pipeline } from "stream/promises";
import { execFile } from "child_process";
import { promisify } from "util";
import { randomUUID } from "crypto";
import { LyricsValidationError, normalizeWhisperLyrics, upsertUploadedLyrics } from "../lyrics.js";
import {
  blurPathFromCover,
  generateBlurCover,
  normalizeCategoryCover,
  normalizeMediaCover,
  sendCoverFile,
  unlinkCoverWithBlur,
} from "../category-cover.js";
import { ensureArtworkPalette, sharePaletteAccent } from "../artwork-palette.js";
import { isAllowedMediaBrowserRequest } from "../media-request-boundary.js";
import { enqueueEncodingQuality, enqueueMissingVideoQualities, retryFailedEncoding } from "../encoding-queue.js";
import { createEncodingAvailability } from "../encoding-availability.js";
import { enqueueMediaFinalization } from "../media-finalization-queue.js";
import { withActiveUpload } from "../upload-cleanup.js";
import { cleanupOrphanMediaFiles } from "../media-cleanup.js";
import {
  enqueueUploadCompletion,
  UPLOAD_COMPLETION_ACTIVE_IDS_KEY,
  uploadCompletionStatusKey,
} from "../upload-completion-queue.js";
import { ENCODED_QUALITIES, normalizeRequestedQuality, selectActualQuality } from "../media-quality.js";
import { ACCESSIBLE_CATEGORY_TREE_SQL } from "../category-access.js";
import {
  acquireExclusiveLease,
  createPlaybackSession,
  getExclusiveLease,
  publicLeaseHolder,
  readPlaybackClientId,
  readPlaybackSession,
  readPlaybackSessionId,
  readViewerId,
  refreshExclusiveLease,
  requiresExclusiveLease,
  resolveViewerId,
  revokePlaybackSession,
  setPlaybackSessionCookie,
  setViewerCookie,
  validatePlaybackSession,
} from "../playback-session.js";

export function normalizeClientPlatform(headers = {}) {
  const requested = typeof headers["x-client-platform"] === "string"
    ? headers["x-client-platform"].trim().toLowerCase()
    : "";
  if (["web", "mobile", "desktop"].includes(requested)) return requested;
  return headers["x-viewer-id"] ? "mobile" : "web";
}

const execFileAsync = promisify(execFile);
const DATA_DIR = process.env.DATA_DIR || "data";
const UPLOAD_TMP_DIR = process.env.UPLOAD_TMP_DIR || join(DATA_DIR, "tmp");
const CHUNK_SIZE = 4 * 1024 * 1024;
const MAX_RESOURCE_ID = 2147483647;
const CHUNK_UPLOAD_DIR = join(UPLOAD_TMP_DIR, "chunked");
const ORIGINAL_QUALITY_MIN_TIER = Number.parseInt(process.env.MEDIA_ORIGINAL_MIN_TIER || "100", 10);
const MEDIA_ENCODING_FIELDS = `
  ARRAY(
    SELECT requested.quality
    FROM unnest(ARRAY['low','med','high']::text[]) WITH ORDINALITY requested(quality, position)
    WHERE EXISTS (
      SELECT 1 FROM media_encoding_variants variant
      WHERE variant.media_id = m.id AND variant.source_version = m.source_version
        AND variant.quality = requested.quality AND variant.status = 'ready'
    )
    ORDER BY requested.position
  ) || CASE
    WHEN split_part(m.mime_type, '/', 1) = 'image' THEN ARRAY['ori']::text[]
    WHEN split_part(m.mime_type, '/', 1) = 'audio' AND $1 >= ${ORIGINAL_QUALITY_MIN_TIER} THEN ARRAY['ori']::text[]
    WHEN split_part(m.mime_type, '/', 1) = 'video' AND $1 >= ${ORIGINAL_QUALITY_MIN_TIER}
      AND EXISTS (SELECT 1 FROM media_encoding_variants original
        WHERE original.media_id = m.id AND original.source_version = m.source_version
          AND original.quality = 'ori' AND original.status = 'ready') THEN ARRAY['ori']::text[]
    ELSE ARRAY[]::text[]
  END AS available_qualities,
  COALESCE((
    SELECT jsonb_object_agg(variant.quality, jsonb_build_object(
      'status', variant.status, 'attempts', variant.attempts, 'error', variant.last_error,
      'bitrate', variant.bitrate, 'width', variant.width, 'height', variant.height,
      'progress', variant.progress_percent, 'filePath', variant.file_path
    ))
    FROM media_encoding_variants variant
    WHERE variant.media_id = m.id AND variant.source_version = m.source_version
  ), '{}'::jsonb) AS encoding_status
`;

function mimeFromExt(filePath) {
  const ext = filePath.split(".").pop().toLowerCase();
  const map = {
    mp4: "video/mp4",
    m4a: "audio/mp4",
    aac: "audio/aac",
    webm: "video/webm",
    mov: "video/quicktime",
    avi: "video/x-msvideo",
    mkv: "video/x-matroska",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    opus: "audio/opus",
    flac: "audio/flac",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
  };
  return map[ext] || "application/octet-stream";
}

export function extFromFilename(filename, fallback = "bin") {
  const parts = String(filename || "").split(".");
  const raw = parts.length > 1 ? parts.pop() : fallback;
  const sanitized = String(raw || "")
    .replace(/\0/g, "")
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase();
  return sanitized || (fallback ? String(fallback).toLowerCase() : "bin");
}

function applyNoDownloadHeaders(reply, { etag = null } = {}) {
  reply.header("Content-Disposition", "inline");
  if (etag) reply.header("ETag", etag);
  reply.header("Cache-Control", "private, no-store, max-age=0");
  reply.header("Pragma", "no-cache");
  reply.header("Expires", "0");
  reply.header("Cross-Origin-Resource-Policy", "same-origin");
  reply.header("Referrer-Policy", "no-referrer");
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("X-Download-Options", "noopen");
}

export function parseByteRange(value, fileSize) {
  if (!value || !Number.isInteger(fileSize) || fileSize <= 0 || !/^bytes=[^,]+$/.test(value)) return null;
  const [rawStart, rawEnd] = value.slice(6).split("-");
  if (rawStart === "") {
    const suffixLength = Number.parseInt(rawEnd, 10);
    if (!Number.isInteger(suffixLength) || suffixLength <= 0) return null;
    return { start: Math.max(fileSize - suffixLength, 0), end: fileSize - 1 };
  }
  const start = Number.parseInt(rawStart, 10);
  const requestedEnd = rawEnd === "" ? fileSize - 1 : Number.parseInt(rawEnd, 10);
  if (!Number.isInteger(start) || !Number.isInteger(requestedEnd) || start < 0 || start >= fileSize || requestedEnd < start) return null;
  return { start, end: Math.min(requestedEnd, fileSize - 1) };
}

function encodeBrowseCursor(row) {
  return Buffer.from(JSON.stringify({
    categoryOrder: Array.isArray(row.category_order) ? row.category_order.map(Number) : [],
    categoryId: Number(row.category_id),
    trackNull: row.track_order == null ? 1 : 0,
    trackOrder: row.track_order == null ? 0 : Number(row.track_order),
    id: Number(row.id),
  })).toString("base64url");
}

export function decodeBrowseCursor(value) {
  if (!value || typeof value !== "string" || value.length > 2_048) return null;
  try {
    const cursor = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (!Array.isArray(cursor.categoryOrder)
      || cursor.categoryOrder.length === 0
      || cursor.categoryOrder.some((part) => !Number.isInteger(part))
      || !Number.isInteger(cursor.categoryId) || cursor.categoryId < 1
      || ![0, 1].includes(cursor.trackNull)
      || !Number.isInteger(cursor.trackOrder)
      || !Number.isInteger(cursor.id) || cursor.id < 1) return null;
    return cursor;
  } catch {
    return null;
  }
}

export async function probeDuration(filePath, log) {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1",
      filePath,
    ]);
    const duration = Number.parseFloat(stdout.trim());
    return Number.isFinite(duration) && duration >= 0 ? Math.round(duration) : null;
  } catch (err) {
    log.warn(err, "ffprobe duration detection failed");
    return null;
  }
}

function normalizeOptionalText(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function normalizeContentKind(value, mimeType) {
  const normalized = normalizeOptionalText(value);
  if (mimeType?.startsWith("audio/")) return "music";
  if (mimeType?.startsWith("video/")) {
    return ["video_episode", "film", "video"].includes(normalized) ? normalized : "video";
  }
  if (mimeType?.startsWith("image/")) return "image";
  return null;
}

export function parseTrackOrder(value) {
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 1 ? value : null;
  }
  if (typeof value !== "string") return null;

  const match = value.trim().match(/^(\d+)(?:\s*\/\s*\d+)?$/);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : null;
}

function hasTrackOrderValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== "";
}

function firstMetadataValue(tags, keys) {
  if (!tags || typeof tags !== "object") return null;

  for (const key of keys) {
    const match = Object.entries(tags).find(([tagKey]) => tagKey.toLowerCase() === key.toLowerCase());
    const value = normalizeOptionalText(match?.[1]);
    if (value) return value;
  }

  return null;
}

export function mediaMetadataFromTags(tags) {
  return {
    artists: firstMetadataValue(tags, ["artist", "album_artist", "artists", "composer", "performer"]),
    trackOrder: parseTrackOrder(firstMetadataValue(tags, ["track", "tracknumber", "track_number"])),
  };
}

export function resolveTrackOrder(providedValue, detectedValue) {
  return parseTrackOrder(providedValue) ?? parseTrackOrder(detectedValue) ?? null;
}

export async function probeMediaTags(filePath, log) {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error",
      "-show_entries", "format_tags",
      "-of", "json",
      filePath,
    ]);
    const parsed = JSON.parse(stdout || "{}");
    const tags = parsed?.format?.tags || {};

    return mediaMetadataFromTags(tags);
  } catch (err) {
    log.warn(err, "ffprobe metadata detection failed");
    return { probeFailed: true };
  }
}

async function savePartToTemp(part) {
  const uploadDir = join(UPLOAD_TMP_DIR, "multipart");
  await mkdir(uploadDir, { recursive: true });
  const tempPath = join(uploadDir, `${Date.now()}-${randomUUID()}`);
  await pipeline(part.file, createWriteStream(tempPath));
  return {
    tempPath,
    filename: part.filename,
  };
}

async function cleanupUploads(...uploads) {
  await Promise.all(uploads.filter(Boolean).map((upload) => unlink(upload.tempPath).catch(() => {})));
}

function uploadSessionDir(uploadId) {
  if (!/^[0-9a-f-]{36}$/i.test(uploadId)) {
    return null;
  }
  return join(CHUNK_UPLOAD_DIR, uploadId);
}

function chunkPath(uploadDir, kind, index) {
  return join(uploadDir, `${kind}-${index}.part`);
}

async function saveJson(filePath, value) {
  await writeFile(filePath, JSON.stringify(value), "utf8");
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

async function assembleChunks({ uploadDir, kind, filename, totalChunks }) {
  const assembledPath = join(uploadDir, `${kind}-assembled`);
  const handle = await open(assembledPath, "w");

  try {
    for (let index = 0; index < totalChunks; index += 1) {
      const partPath = chunkPath(uploadDir, kind, index);
      await stat(partPath);
      await handle.writeFile(createReadStream(partPath));
    }
  } finally {
    await handle.close();
  }

  return {
    tempPath: assembledPath,
    filename,
  };
}

async function persistMediaUpload({ fastify, request, reply, fields, lyrics = null, mainFileUpload, thumbUpload }) {
  if (!mainFileUpload) {
    await cleanupUploads(thumbUpload);
    return reply.code(400).send({ error: "File required" });
  }
  if (!fields.category_id || !fields.title) {
    await cleanupUploads(mainFileUpload, thumbUpload);
    return reply.code(400).send({ error: "Category and title required" });
  }
  if (hasTrackOrderValue(fields.track_order) && parseTrackOrder(fields.track_order) === null) {
    await cleanupUploads(mainFileUpload, thumbUpload);
    return reply.code(400).send({ error: "Track order must be a positive integer" });
  }

  const { rows: categoryRows } = await fastify.pg.query(
    `${ACCESSIBLE_CATEGORY_TREE_SQL}
     SELECT c.id, c.parent_id, c.cover_path
     FROM categories c
     JOIN accessible_categories ac ON ac.id = c.id
     WHERE c.id = $2`,
    [request.accessTier, fields.category_id]
  );
  if (categoryRows.length === 0) {
    const { rowCount } = await fastify.pg.query("SELECT 1 FROM categories WHERE id = $1", [fields.category_id]);
    await cleanupUploads(mainFileUpload, thumbUpload);
    return rowCount
      ? reply.code(403).send({ error: "Access denied" })
      : reply.code(400).send({ error: "Category not found" });
  }

  const categoryDir = join(DATA_DIR, String(fields.category_id));
  await mkdir(categoryDir, { recursive: true });

  const ext = extFromFilename(mainFileUpload.filename);
  const parsedDuration = fields.duration ? Number(fields.duration) : null;
  const durationObj = Number.isFinite(parsedDuration) && parsedDuration >= 0 ? Math.floor(parsedDuration) : null;
  const providedArtists = normalizeOptionalText(fields.artists);
  const providedTrackOrder = parseTrackOrder(fields.track_order);

  const { rows } = await fastify.pg.query(
    "INSERT INTO media_assets (category_id, title, description, file_path, duration, mime_type, artists, track_order, original_filename, playback_status) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'preparing') RETURNING *",
    [fields.category_id, fields.title, fields.description || "", "", durationObj, null, providedArtists, providedTrackOrder, String(mainFileUpload.filename || "").slice(0, 512)]
  );

  const mediaId = rows[0].id;
  const storedName = `${mediaId}.${ext}`;
  if (!resolve(categoryDir, storedName).startsWith(resolve(categoryDir))) {
    await fastify.pg.query("DELETE FROM media_assets WHERE id = $1", [mediaId]);
    await cleanupUploads(mainFileUpload, thumbUpload);
    return reply.code(400).send({ error: "Invalid file path" });
  }
  const filePath = join(categoryDir, storedName);

  let updated;
  try {
    await pipeline(createReadStream(mainFileUpload.tempPath), createWriteStream(filePath));
    await unlink(mainFileUpload.tempPath).catch(() => {});
    const mimeType = mimeFromExt(filePath);
    const artists = providedArtists;
    const trackOrder = providedTrackOrder;
    const contentKind = normalizeContentKind(fields.content_kind, mimeType);

    let coverPath = categoryRows[0].cover_path;
    let thumbnailPath = null;
    if (thumbUpload && (mimeType.startsWith("video/") || mimeType.startsWith("image/"))) {
      try {
        thumbnailPath = await normalizeMediaCover({
          categoryId: fields.category_id,
          mediaId,
          dataDir: DATA_DIR,
          inputPath: thumbUpload.tempPath,
        });
      } catch (err) {
        request.log.debug({ err }, "uploaded media did not provide a usable item cover");
      }
    } else if (thumbUpload && !coverPath) {
      try {
        coverPath = await normalizeCategoryCover({
          categoryId: fields.category_id,
          dataDir: DATA_DIR,
          inputPath: thumbUpload.tempPath,
        });
        await fastify.pg.query("UPDATE categories SET cover_path = $1 WHERE id = $2 AND cover_path IS NULL", [coverPath, fields.category_id]);
      } catch (err) {
        request.log.debug({ err }, "uploaded media did not provide a usable category cover");
      }
    }
    await cleanupUploads(thumbUpload);

    ({ rows: updated } = await fastify.pg.query(
      "UPDATE media_assets SET file_path = $1, mime_type = $2::text, duration = $3, artists = $4, track_order = $5, thumbnail_path = $6, content_kind = $7, playback_status = CASE WHEN $2::text LIKE 'video/%' THEN 'preparing' ELSE 'ready' END, playback_error = NULL WHERE id = $8 RETURNING *",
      [`${fields.category_id}/${storedName}`, mimeType, durationObj, artists, trackOrder, thumbnailPath, contentKind, mediaId]
    ));
  } catch (error) {
    await fastify.pg.query("DELETE FROM media_assets WHERE id = $1 AND file_path = ''", [mediaId]).catch(() => {});
    await unlink(filePath).catch(() => {});
    await cleanupUploads(mainFileUpload, thumbUpload);
    throw error;
  }

  if (lyrics) {
    await upsertUploadedLyrics(fastify.pg, mediaId, lyrics);
  }

  try {
    await enqueueMediaFinalization({ redis: fastify.redis, mediaId, sourceVersion: updated[0].source_version });
  } catch (error) {
    await fastify.pg.query(
      "UPDATE media_assets SET playback_status = 'failed', playback_error = $2 WHERE id = $1 AND playback_status = 'preparing'",
      [mediaId, String(error.message || error).slice(0, 4000)]
    );
    throw error;
  }

  return reply.code(201).send({ ...updated[0], has_lyrics: Boolean(lyrics) });
}

export async function replaceMediaFiles({
  fastify,
  reply,
  mediaId,
  lyrics,
  mainFileUpload = null,
  thumbUpload = null,
  dataDir = DATA_DIR,
  normalizeCover = normalizeMediaCover,
}) {
  if (!mainFileUpload && !thumbUpload && lyrics === undefined) {
    return reply.code(400).send({ error: "Choose a replacement file, thumbnail, or lyrics file" });
  }

  const { rows } = await fastify.pg.query("SELECT * FROM media_assets WHERE id = $1", [mediaId]);
  if (rows.length === 0) {
    await cleanupUploads(mainFileUpload, thumbUpload);
    return reply.code(404).send({ error: "Not found" });
  }

  const existing = rows[0];
  const replacementMimeType = mainFileUpload ? mimeFromExt(mainFileUpload.filename) : existing.mime_type;
  if (thumbUpload && !replacementMimeType?.startsWith("video/") && !replacementMimeType?.startsWith("image/")) {
    await cleanupUploads(mainFileUpload, thumbUpload);
    return reply.code(400).send({ error: "Replace shared artwork through the category thumbnail endpoint" });
  }
  const categoryDir = join(dataDir, String(existing.category_id));
  await mkdir(categoryDir, { recursive: true });

  let nextFilePath = existing.file_path;
  let nextMimeType = existing.mime_type;
  let nextDuration = existing.duration;
  let nextArtists = existing.artists;
  let nextThumbnailPath = existing.thumbnail_path;

  if (mainFileUpload) {
    const ext = extFromFilename(mainFileUpload.filename);
    const storedName = `${mediaId}.${ext}`;
    if (!resolve(categoryDir, storedName).startsWith(resolve(categoryDir))) {
      await cleanupUploads(mainFileUpload, thumbUpload);
      return reply.code(400).send({ error: "Invalid file path" });
    }
    const absoluteFilePath = join(categoryDir, storedName);
    const previousFilePath = join(dataDir, existing.file_path);

    await pipeline(createReadStream(mainFileUpload.tempPath), createWriteStream(absoluteFilePath));
    await unlink(mainFileUpload.tempPath).catch(() => {});
    if (previousFilePath !== absoluteFilePath) await unlink(previousFilePath).catch(() => {});

    nextFilePath = `${existing.category_id}/${storedName}`;
    nextMimeType = mimeFromExt(absoluteFilePath);
    nextDuration = null;

    await rm(join(categoryDir, String(mediaId)), { recursive: true, force: true }).catch(() => {});
    nextThumbnailPath = null;
  }

  if (thumbUpload) {
    nextThumbnailPath = await normalizeCover({
      categoryId: existing.category_id,
      mediaId,
      dataDir,
      inputPath: thumbUpload.tempPath,
    });
  }

  if (lyrics !== undefined) {
    if (lyrics === null) {
      await fastify.pg.query("DELETE FROM media_lyrics WHERE media_id = $1", [mediaId]);
    } else {
      await upsertUploadedLyrics(fastify.pg, mediaId, lyrics);
    }
  }

  const { rows: updatedRows } = await fastify.pg.query(
    `UPDATE media_assets
     SET file_path = $1,
         mime_type = $2,
         duration = CASE WHEN $7 THEN $3 ELSE COALESCE($3, duration) END,
         artists = $4,
         content_kind = $5,
         original_filename = CASE WHEN $7 THEN $9 ELSE original_filename END,
         source_version = source_version + CASE WHEN $7 THEN 1 ELSE 0 END,
         thumbnail_path = $8,
         playback_status = CASE WHEN $7 AND $2 LIKE 'video/%' THEN 'preparing' WHEN $7 THEN 'ready' ELSE playback_status END,
         playback_error = CASE WHEN $7 THEN NULL ELSE playback_error END
     WHERE id = $6
     RETURNING *`,
    [nextFilePath, nextMimeType, nextDuration, normalizeOptionalText(nextArtists), normalizeContentKind(existing.content_kind, nextMimeType), mediaId, Boolean(mainFileUpload), nextThumbnailPath, String(mainFileUpload?.filename || "").slice(0, 512)]
  );

  if (mainFileUpload) {
    await fastify.pg.query("DELETE FROM media_encoding_variants WHERE media_id = $1 AND source_version <> $2", [mediaId, updatedRows[0].source_version]);
    try {
      await enqueueMediaFinalization({ redis: fastify.redis, mediaId, sourceVersion: updatedRows[0].source_version });
    } catch (error) {
      await fastify.pg.query(
        "UPDATE media_assets SET playback_status = 'failed', playback_error = $2 WHERE id = $1 AND playback_status = 'preparing'",
        [mediaId, String(error.message || error).slice(0, 4000)]
      );
      throw error;
    }
  }

  if (thumbUpload && existing.thumbnail_path && existing.thumbnail_path !== nextThumbnailPath) {
    await unlinkCoverWithBlur(dataDir, existing.thumbnail_path);
  }
  await cleanupUploads(thumbUpload);

  return reply.send({
    ...updatedRows[0],
    artwork_version: updatedRows[0].thumbnail_path,
    has_lyrics: lyrics === undefined ? undefined : lyrics !== null,
  });
}

function captureReply() {
  let statusCode = 200;
  return {
    code(value) {
      statusCode = value;
      return this;
    },
    send(body) {
      return { body, statusCode };
    },
  };
}

export async function processChunkedMediaUpload({ fastify, log, uploadId }) {
  const uploadDir = uploadSessionDir(uploadId);
  if (!uploadDir) throw new Error("Invalid upload id");

  const manifest = await readJson(join(uploadDir, "manifest.json"));
  try {
    const mainFileUpload = manifest.file
      ? await assembleChunks({
          uploadDir,
          kind: "file",
          filename: manifest.file.name,
          totalChunks: manifest.file.totalChunks,
        })
      : null;
    const thumbUpload = manifest.thumbnail
      ? await assembleChunks({
          uploadDir,
          kind: "thumbnail",
          filename: manifest.thumbnail.name,
          totalChunks: manifest.thumbnail.totalChunks,
        })
      : null;
    const reply = captureReply();
    const request = { log, accessTier: manifest.accessTier };
    if (manifest.replaceMediaId) {
      if (!Number.isInteger(manifest.accessTier) || manifest.accessTier < 100) {
        throw new Error("Access denied");
      }
      const { rows } = await fastify.pg.query(
        `${ACCESSIBLE_CATEGORY_TREE_SQL}
         SELECT m.id FROM media_assets m
         JOIN accessible_categories ac ON ac.id = m.category_id
         WHERE m.id = $2`,
        [manifest.accessTier, manifest.replaceMediaId]
      );
      if (!rows.length) throw new Error("Access denied");
    }
    const result = manifest.replaceMediaId
      ? await replaceMediaFiles({
          fastify,
          reply,
          mediaId: manifest.replaceMediaId,
          lyrics: manifest.lyrics,
          mainFileUpload,
          thumbUpload,
        })
      : await persistMediaUpload({
          fastify,
          request,
          reply,
          fields: manifest.fields,
          lyrics: manifest.lyrics,
          mainFileUpload,
          thumbUpload,
        });
    if (result.statusCode >= 400) throw new Error(result.body?.error || "Upload completion failed");
    return result.body;
  } finally {
    await rm(uploadDir, { recursive: true, force: true });
  }
}

export default async function (fastify, options = {}) {
  const scanMediaTags = options.probeMediaTags || probeMediaTags;
  const dataDir = options.dataDir || DATA_DIR;
  const availability = createEncodingAvailability({ dataDir, pg: fastify.pg, redis: fastify.redis, log: fastify.log });
  async function verifiedMediaRows(rows, accessTier) {
    const output = [];
    for (let offset = 0; offset < rows.length; offset += 8) {
      const batch = await Promise.all(rows.slice(offset, offset + 8).map(async (row) => {
        const statuses = row.encoding_status || {};
        const advertised = Array.isArray(row.available_qualities) ? row.available_qualities : [];
        const available = [];
        for (const quality of advertised) {
          const variant = statuses[quality];
          if (quality !== "ori" && variant) {
            const ready = await availability.check({ mediaId: row.id, sourceVersion: row.source_version, quality, filePath: variant.filePath });
            if (!ready) {
              variant.status = "queued";
              variant.error = "Encoded file missing or empty";
              continue;
            }
          }
          if (quality === "ori" && (accessTier >= ORIGINAL_QUALITY_MIN_TIER || row.mime_type?.startsWith("image/"))) {
            const originalPath = row.mime_type?.startsWith("video/") ? statuses.ori?.filePath : row.file_path;
            if (!originalPath) continue;
            const ready = await availability.check({ mediaId: row.id, sourceVersion: row.source_version, quality, filePath: originalPath }, { repair: false });
            if (!ready) continue;
          }
          available.push(quality);
        }
        for (const variant of Object.values(statuses)) {
          if (variant && typeof variant === "object") delete variant.filePath;
        }
        return { ...row, available_qualities: available, encoding_status: statuses };
      }));
      output.push(...batch);
    }
    return output;
  }
  const allowedOrigins = options.allowedOrigins || new Set();
  fastify.addHook("onRequest", async (request, reply) => {
    if (!isAllowedMediaBrowserRequest(request, allowedOrigins)) {
      return reply.code(403).send({ error: "Media request blocked by browser boundary" });
    }
  });
  fastify.get("/", async (request, reply) => {
    // Keep the array response; Admin walks ordered pages with limit and offset.
    const rawLimit = request.query?.limit ?? "100";
    const rawOffset = request.query?.offset ?? "0";
    if (!/^\d+$/.test(String(rawLimit)) || !/^\d+$/.test(String(rawOffset))) {
      return reply.code(400).send({ error: "Invalid media pagination" });
    }
    const limit = Number(rawLimit);
    const offset = Number(rawOffset);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset)) {
      return reply.code(400).send({ error: "Invalid media pagination" });
    }
    const { category_id } = request.query;
    let query = `
      ${ACCESSIBLE_CATEGORY_TREE_SQL}
      SELECT
        m.*,
        ${MEDIA_ENCODING_FIELDS},
        ac.name AS category_name,
        COALESCE(m.thumbnail_path, ac.cover_path) AS artwork_version,
        array_to_string(ac.path_parts, ' / ') AS category_path
      FROM media_assets m
      JOIN accessible_categories ac ON ac.id = m.category_id
      WHERE m.file_path <> '' AND m.mime_type IS NOT NULL
    `;
    const params = [request.accessTier];
    query += " AND ($1 >= 100 OR m.playback_status = 'ready')";

    const rawType = request.query?.type != null ? String(request.query.type).toLowerCase().trim() : "";
    const type = ["audio", "music", "video", "photo", "image"].includes(rawType) ? rawType : "all";

    if (category_id) {
      query += " AND m.category_id = $2";
      params.push(category_id);
    }
    if (type === "audio" || type === "music") {
      query += " AND m.mime_type LIKE 'audio/%'";
    } else if (type === "video") {
      query += " AND m.mime_type LIKE 'video/%'";
    } else if (type === "photo" || type === "image") {
      query += " AND m.mime_type LIKE 'image/%'";
    }
    query += ` ORDER BY ac.order_parts,
                        ac.id,
                        (m.track_order IS NULL)::int,
                        COALESCE(m.track_order, 0),
                        m.id`;
    params.push(limit, offset);
    query += ` LIMIT $${params.length - 1} OFFSET $${params.length}`;

    const { rows } = await fastify.pg.query(query, params);
    return verifiedMediaRows(rows, request.accessTier);
  });

  fastify.get("/browse", async (request, reply) => {
    const parsedLimit = Number.parseInt(request.query?.limit ?? "50", 10);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
      return reply.code(400).send({ error: "limit must be between 1 and 100" });
    }
    const view = request.query?.view === "liked" ? "liked" : "all";
    const categoryId = request.query?.category_id == null
      ? null
      : Number.parseInt(request.query.category_id, 10);
    if (request.query?.category_id != null && (!Number.isInteger(categoryId) || categoryId < 1)) {
      return reply.code(400).send({ error: "Invalid category_id" });
    }
    const search = String(request.query?.q || "").trim().slice(0, 200);
    const cursor = request.query?.cursor ? decodeBrowseCursor(request.query.cursor) : null;
    if (request.query?.cursor && !cursor) {
      return reply.code(400).send({ error: "Invalid cursor" });
    }
    const rawType = request.query?.type != null ? String(request.query.type).toLowerCase().trim() : "";
    if (rawType && !["all", "audio", "music", "video", "photo", "image"].includes(rawType)) {
      return reply.code(400).send({ error: "Invalid type filter" });
    }
    const type = ["audio", "music", "video", "photo", "image"].includes(rawType) ? rawType : "all";

    const params = [request.accessTier, request.user.id];
    const clauses = ["m.file_path <> ''", "m.mime_type IS NOT NULL", "($1 >= 100 OR m.playback_status = 'ready')"];
    if (categoryId !== null) {
      params.push(categoryId);
      clauses.push(`m.category_id = $${params.length}`);
    }
    if (view === "liked") {
      clauses.push("lm.media_id IS NOT NULL");
    }
    if (type === "audio" || type === "music") {
      clauses.push("m.mime_type LIKE 'audio/%'");
    } else if (type === "video") {
      clauses.push("m.mime_type LIKE 'video/%'");
    } else if (type === "photo" || type === "image") {
      clauses.push("m.mime_type LIKE 'image/%'");
    }
    if (search) {
      const escapedSearch = search.replace(/[\\%_]/g, "\\$&");
      params.push(`%${escapedSearch}%`);
      const searchParamIndex = params.length;
      // Materialize category matches before joining media so both trigram indexes
      // remain usable; the outer accessible-category join still enforces access.
      clauses.push(`m.id IN (
        WITH matching_categories AS MATERIALIZED (
          SELECT id FROM categories
          WHERE lower(name) LIKE lower($${searchParamIndex}) ESCAPE '\\'
        )
        SELECT id FROM media_assets
        WHERE lower(coalesce(title, '') || ' ' || coalesce(artists, '') || ' ' || coalesce(description, '')) LIKE lower($${searchParamIndex}) ESCAPE '\\'
        UNION
        SELECT media.id FROM matching_categories category
        JOIN media_assets media ON media.category_id = category.id
      )`);
    }
    if (cursor) {
      const cursorStart = params.length + 1;
      params.push(cursor.categoryOrder, cursor.categoryId, cursor.trackNull, cursor.trackOrder, cursor.id);
      clauses.push(`(
        ac.order_parts,
        ac.id,
        (m.track_order IS NULL)::int,
        COALESCE(m.track_order, 0),
        m.id
      ) > ($${cursorStart}::integer[], $${cursorStart + 1}, $${cursorStart + 2}, $${cursorStart + 3}, $${cursorStart + 4})`);
    }
    params.push(parsedLimit + 1);
    const { rows } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       SELECT m.*, ${MEDIA_ENCODING_FIELDS}, ac.name AS category_name,
              COALESCE(m.thumbnail_path, ac.cover_path) AS artwork_version,
              array_to_string(ac.path_parts, ' / ') AS category_path,
              ac.order_parts AS category_order,
              (lm.media_id IS NOT NULL) AS liked
       FROM media_assets m
       JOIN accessible_categories ac ON ac.id = m.category_id
       LEFT JOIN liked_music lm
         ON lm.media_id = m.id AND lm.user_id = $2
       ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
       ORDER BY ac.order_parts,
                ac.id,
                (m.track_order IS NULL)::int,
                COALESCE(m.track_order, 0),
                m.id
       LIMIT $${params.length}`,
      params
    );
    const hasMore = rows.length > parsedLimit;
    const items = await verifiedMediaRows(rows.slice(0, parsedLimit), request.accessTier);
    return {
      items,
      nextCursor: hasMore && items.length ? encodeBrowseCursor(items.at(-1)) : null,
    };
  });

  fastify.get("/:id", async (request, reply) => {
    const { id } = request.params;
    const parsedId = Number.parseInt(id, 10);
    if (!/^\d+$/.test(id) || !Number.isInteger(parsedId) || parsedId < 1 || parsedId > MAX_RESOURCE_ID) {
      return reply.code(400).send({ error: "Invalid media id" });
    }
    const { rows } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       SELECT
         m.*,
         ${MEDIA_ENCODING_FIELDS},
         ac.name AS category_name,
         COALESCE(m.thumbnail_path, ac.cover_path) AS artwork_version,
         array_to_string(ac.path_parts, ' / ') AS category_path
       FROM media_assets m
       JOIN accessible_categories ac ON ac.id = m.category_id
       WHERE m.id = $2 AND ($1 >= 100 OR m.playback_status = 'ready')`,
      [request.accessTier, id]
    );
    if (rows.length === 0) {
      return reply.code(404).send({ error: "Not found" });
    }
    return (await verifiedMediaRows(rows, request.accessTier))[0];
  });

  fastify.post("/", async (request, reply) => {
    if (request.accessTier < 100) {
      return reply.code(403).send({ error: "Insufficient tier" });
    }

    const fields = {};
    let mainFileUpload = null;
    let thumbUpload = null;
    let lyricsUpload = null;

    for await (const part of request.parts({ throwFileSizeLimit: false })) {
      if (part.type === "file") {
        if (part.fieldname === "file") {
          if (mainFileUpload) await unlink(mainFileUpload.tempPath).catch(() => {});
          mainFileUpload = await savePartToTemp(part);
        } else if (part.fieldname === "thumbnail") {
          if (thumbUpload) await unlink(thumbUpload.tempPath).catch(() => {});
          thumbUpload = await savePartToTemp(part);
        } else if (part.fieldname === "lyrics") {
          if (lyricsUpload) await unlink(lyricsUpload.tempPath).catch(() => {});
          lyricsUpload = await savePartToTemp(part);
        } else {
          // Unrecognized file, just consume to avoid hanging
          part.file.resume();
          await finished(part.file);
        }
        if (part.file.truncated) {
          await cleanupUploads(mainFileUpload, thumbUpload, lyricsUpload);
          return reply.code(413).send({ error: "File exceeds the 20MB direct-upload limit; use /api/media/uploads for chunked upload" });
        }
      } else {
        fields[part.fieldname] = part.value;
      }
    }

    let lyrics = null;
    if (lyricsUpload) {
      try {
        lyrics = normalizeWhisperLyrics(JSON.parse(await readFile(lyricsUpload.tempPath, "utf8")));
      } catch (error) {
        await cleanupUploads(mainFileUpload, thumbUpload, lyricsUpload);
        const message = error instanceof LyricsValidationError || error instanceof SyntaxError
          ? error.message
          : "Invalid lyrics file";
        return reply.code(400).send({ error: message });
      }
      await cleanupUploads(lyricsUpload);
    }

    return persistMediaUpload({ fastify, request, reply, fields, lyrics, mainFileUpload, thumbUpload });
  });

  fastify.post("/uploads", async (request, reply) => {
    if (request.accessTier < 100) {
      return reply.code(403).send({ error: "Insufficient tier" });
    }

    const {
      category_id,
      title,
      description = "",
      artists = "",
      track_order = "",
      duration = "",
      content_kind = "",
      fileName,
      fileSize,
      fileType = "",
      thumbnailName = "",
      thumbnailSize = 0,
      thumbnailType = "",
      lyrics: rawLyrics = null,
      replaceMediaId = null,
    } = request.body || {};

    const replacementId = replaceMediaId === null ? null : Number.parseInt(replaceMediaId, 10);
    const isReplacement = Number.isInteger(replacementId);

    if (!isReplacement && (!category_id || !title || !fileName)) {
      return reply.code(400).send({ error: "Category, title, and file name are required" });
    }

    if (!isReplacement && hasTrackOrderValue(track_order) && parseTrackOrder(track_order) === null) {
      return reply.code(400).send({ error: "Track order must be a positive integer" });
    }

    if (!isReplacement) {
      const { rows } = await fastify.pg.query(
        `${ACCESSIBLE_CATEGORY_TREE_SQL}
         SELECT c.id FROM categories c
         JOIN accessible_categories ac ON ac.id = c.id
         WHERE c.id = $2`,
        [request.accessTier, category_id]
      );
      if (!rows.length) {
        const { rowCount } = await fastify.pg.query("SELECT 1 FROM categories WHERE id = $1", [category_id]);
        return rowCount
          ? reply.code(403).send({ error: "Access denied" })
          : reply.code(400).send({ error: "Category not found" });
      }
    }

    if (isReplacement && !fileName && !thumbnailName && rawLyrics === null) {
      return reply.code(400).send({ error: "Choose a replacement file, thumbnail, or lyrics file" });
    }

    if (isReplacement) {
      const { rows } = await fastify.pg.query(
        `${ACCESSIBLE_CATEGORY_TREE_SQL}
         SELECT m.id FROM media_assets m
         JOIN accessible_categories ac ON ac.id = m.category_id
         WHERE m.id = $2`,
        [request.accessTier, replacementId]
      );
      if (!rows.length) {
        const { rowCount } = await fastify.pg.query("SELECT 1 FROM media_assets WHERE id = $1", [replacementId]);
        return rowCount
          ? reply.code(403).send({ error: "Access denied" })
          : reply.code(404).send({ error: "Not found" });
      }
    }

    let lyrics = undefined;
    if (rawLyrics !== null) {
      try {
        lyrics = normalizeWhisperLyrics(rawLyrics);
      } catch (error) {
        if (error instanceof LyricsValidationError) {
          return reply.code(400).send({ error: error.message });
        }
        throw error;
      }
    }

    const uploadId = randomUUID();
    const uploadDir = join(CHUNK_UPLOAD_DIR, uploadId);
    await mkdir(uploadDir, { recursive: true });
    await saveJson(join(uploadDir, "manifest.json"), {
      accessTier: request.accessTier,
      fields: {
        category_id,
        title,
        description,
        artists,
        track_order,
        duration,
        content_kind,
      },
      file: fileName
        ? {
            name: fileName,
            size: Number(fileSize) || 0,
            type: fileType,
            totalChunks: Math.max(1, Math.ceil((Number(fileSize) || 0) / CHUNK_SIZE)),
          }
        : null,
      thumbnail: thumbnailName
        ? {
            name: thumbnailName,
            size: Number(thumbnailSize) || 0,
            type: thumbnailType,
            totalChunks: Math.max(1, Math.ceil((Number(thumbnailSize) || 0) / CHUNK_SIZE)),
          }
        : null,
      lyrics,
      replaceMediaId: isReplacement ? replacementId : null,
    });

    return reply.code(201).send({ uploadId, chunkSize: CHUNK_SIZE });
  });

  fastify.post("/uploads/:uploadId/chunks", async (request, reply) => withActiveUpload(request.params.uploadId, async () => {
    if (request.accessTier < 100) {
      return reply.code(403).send({ error: "Insufficient tier" });
    }

    const uploadDir = uploadSessionDir(request.params.uploadId);
    if (!uploadDir) {
      return reply.code(400).send({ error: "Invalid upload id" });
    }

    let manifest;
    try {
      manifest = await readJson(join(uploadDir, "manifest.json"));
    } catch {
      return reply.code(404).send({ error: "Upload not found" });
    }

    const fields = {};
    let chunkUpload = null;

    for await (const part of request.parts({ limits: { fileSize: CHUNK_SIZE + 1024 } })) {
      if (part.type === "file" && part.fieldname === "chunk") {
        if (chunkUpload) await unlink(chunkUpload.tempPath).catch(() => {});
        chunkUpload = await savePartToTemp(part);
      } else if (part.type === "file") {
        part.file.resume();
      } else {
        fields[part.fieldname] = part.value;
      }
    }

    const kind = fields.kind === "thumbnail" ? "thumbnail" : "file";
    const index = Number.parseInt(fields.index, 10);
    const expectedChunks = kind === "thumbnail" ? manifest.thumbnail?.totalChunks : manifest.file?.totalChunks;

    if (!chunkUpload || !Number.isInteger(index) || index < 0 || !expectedChunks || index >= expectedChunks) {
      await cleanupUploads(chunkUpload);
      return reply.code(400).send({ error: "Chunk and valid index are required" });
    }

    await rename(chunkUpload.tempPath, chunkPath(uploadDir, kind, index));
    const now = new Date();
    await utimes(uploadDir, now, now);
    return reply.code(204).send();
  }));

  fastify.post("/uploads/:uploadId/complete", async (request, reply) => withActiveUpload(request.params.uploadId, async () => {
    if (request.accessTier < 100) {
      return reply.code(403).send({ error: "Insufficient tier" });
    }

    const uploadDir = uploadSessionDir(request.params.uploadId);
    if (!uploadDir) {
      return reply.code(400).send({ error: "Invalid upload id" });
    }

    let manifest;
    try {
      manifest = await readJson(join(uploadDir, "manifest.json"));
    } catch {
      return reply.code(404).send({ error: "Upload not found" });
    }

    const existingStatusRaw = await fastify.redis.get(uploadCompletionStatusKey(request.params.uploadId));
    if (existingStatusRaw) {
      const existingStatus = JSON.parse(existingStatusRaw);
      if (existingStatus.status === "completed" && existingStatus.media) return existingStatus.media;
      if (["queued", "processing"].includes(existingStatus.status)) {
        return reply.code(202).send({ uploadId: request.params.uploadId, status: existingStatus.status });
      }
      return reply.code(409).send({ error: existingStatus.error || "Upload processing failed" });
    }

    await enqueueUploadCompletion({
      redis: fastify.redis,
      uploadId: request.params.uploadId,
      metadata: {
        title: manifest.fields?.title || manifest.file?.name || `Media #${manifest.replaceMediaId || "new"}`,
        fileName: manifest.file?.name || manifest.thumbnail?.name || null,
        replacementMediaId: manifest.replaceMediaId || null,
      },
    });
    return reply.code(202).send({ uploadId: request.params.uploadId, status: "queued" });
  }));

  fastify.get("/uploads/queue", async (request, reply) => {
    if (request.accessTier < 100) {
      return reply.code(403).send({ error: "Insufficient tier" });
    }

    reply.header("Cache-Control", "no-store");
    let keys = [];
    if (typeof fastify.redis.smembers === "function") {
      const activeIds = await fastify.redis.smembers(UPLOAD_COMPLETION_ACTIVE_IDS_KEY);
      keys = (activeIds || []).map((id) => uploadCompletionStatusKey(id));
    }

    if (keys.length === 0) {
      return {
        jobs: [],
        items: [],
        summary: {
          queued: 0,
          processing: 0,
          completed: 0,
          failed: 0,
        },
      };
    }

    const rawStatuses = [];
    for (let index = 0; index < keys.length; index += 200) {
      rawStatuses.push(...await fastify.redis.mget(...keys.slice(index, index + 200)));
    }
    const jobs = rawStatuses.flatMap((raw) => {
      if (!raw) return [];
      try {
        const value = JSON.parse(raw);
        return value?.uploadId ? [value] : [];
      } catch {
        return [];
      }
    });
    const queuedJobs = jobs
      .filter((job) => job.status === "queued")
      .sort((a, b) => String(a.queuedAt || "").localeCompare(String(b.queuedAt || "")));
    const positions = new Map(queuedJobs.map((job, index) => [job.uploadId, index + 1]));
    const statusOrder = { processing: 0, queued: 1, failed: 2, completed: 3 };
    const visibleJobs = jobs
      .map((job) => {
        const { media, ...publicJob } = job;
        return {
          ...publicJob,
          mediaId: media?.id || null,
          queuePosition: positions.get(job.uploadId) || null,
        };
      })
      .sort((a, b) => {
        const statusDifference = (statusOrder[a.status] ?? 4) - (statusOrder[b.status] ?? 4);
        if (statusDifference) return statusDifference;
        return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
      })
      .filter((job, index) => ["queued", "processing"].includes(job.status) || index < 50);

    return {
      jobs: visibleJobs,
      items: visibleJobs,
      summary: {
        queued: jobs.filter((job) => job.status === "queued").length,
        processing: jobs.filter((job) => job.status === "processing").length,
        completed: jobs.filter((job) => job.status === "completed").length,
        failed: jobs.filter((job) => job.status === "failed").length,
      },
    };
  });

  fastify.get("/uploads/:uploadId/status", async (request, reply) => {
    if (request.accessTier < 100) {
      return reply.code(403).send({ error: "Insufficient tier" });
    }
    const uploadDir = uploadSessionDir(request.params.uploadId);
    if (!uploadDir) return reply.code(400).send({ error: "Invalid upload id" });
    reply.header("Cache-Control", "no-store");
    const rawStatus = await fastify.redis.get(uploadCompletionStatusKey(request.params.uploadId));
    if (!rawStatus) return reply.code(404).send({ error: "Upload status not found" });
    return JSON.parse(rawStatus);
  });

  fastify.delete("/uploads/:uploadId", async (request, reply) => {
    if (request.accessTier < 100) {
      return reply.code(403).send({ error: "Insufficient tier" });
    }

    const uploadDir = uploadSessionDir(request.params.uploadId);
    if (!uploadDir) {
      return reply.code(400).send({ error: "Invalid upload id" });
    }

    await rm(uploadDir, { recursive: true, force: true });
    await fastify.redis.del(uploadCompletionStatusKey(request.params.uploadId));
    return reply.code(204).send();
  });

  fastify.post("/track-orders/scan", async (request, reply) => {
    if (request.accessTier < 100) {
      return reply.code(403).send({ error: "Insufficient tier" });
    }

    const { rows } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       SELECT m.id, m.file_path, m.track_order FROM media_assets m
       JOIN accessible_categories ac ON ac.id = m.category_id
       WHERE m.mime_type LIKE 'audio/%' ORDER BY m.id`,
      [request.accessTier]
    );
    const result = { scanned: rows.length, updated: 0, missing: 0, failed: 0 };
    let nextIndex = 0;

    const worker = async () => {
      while (nextIndex < rows.length) {
        const row = rows[nextIndex];
        nextIndex += 1;
        const tags = await scanMediaTags(join(dataDir, row.file_path), request.log);
        if (tags.probeFailed) {
          result.failed += 1;
          continue;
        }
        if (tags.trackOrder === null || tags.trackOrder === undefined) {
          result.missing += 1;
          continue;
        }
        if (Number(row.track_order) === tags.trackOrder) continue;

        const { rowCount } = await fastify.pg.query(
          `${ACCESSIBLE_CATEGORY_TREE_SQL}
           UPDATE media_assets m SET track_order = $2
           FROM accessible_categories ac
           WHERE m.id = $3 AND m.category_id = ac.id`,
          [request.accessTier, tags.trackOrder, row.id]
        );
        if (rowCount) result.updated += 1;
      }
    };

    await Promise.all(Array.from({ length: Math.min(4, rows.length) }, () => worker()));
    return result;
  });

  fastify.post("/:id/encoding/retry", async (request, reply) => {
    if (request.accessTier < 100) return reply.code(403).send({ error: "Insufficient tier" });
    const { id } = request.params;
    const parsedId = Number.parseInt(id, 10);
    if (!/^\d+$/.test(id) || !Number.isInteger(parsedId) || parsedId < 1 || parsedId > MAX_RESOURCE_ID) {
      return reply.code(400).send({ error: "Invalid media id" });
    }
    const { rows } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       SELECT m.id, m.file_path, m.mime_type, m.content_kind, m.source_version, m.playback_status
       FROM media_assets m
       JOIN accessible_categories ac ON ac.id = m.category_id
       WHERE m.id = $2`,
      [request.accessTier, request.params.id]
    );
    if (!rows.length) {
      const { rowCount } = await fastify.pg.query("SELECT 1 FROM media_assets WHERE id = $1", [request.params.id]);
      return rowCount
        ? reply.code(403).send({ error: "Access denied" })
        : reply.code(404).send({ error: "Not found" });
    }
    if (rows[0].playback_status === "failed") {
      await fastify.pg.query(
        "UPDATE media_assets SET playback_status = 'preparing', playback_error = NULL WHERE id = $1 AND source_version = $2",
        [rows[0].id, rows[0].source_version]
      );
      try {
        await enqueueMediaFinalization({ redis: fastify.redis, mediaId: rows[0].id, sourceVersion: rows[0].source_version });
      } catch (error) {
        await fastify.pg.query(
          "UPDATE media_assets SET playback_status = 'failed', playback_error = $2 WHERE id = $1 AND playback_status = 'preparing'",
          [rows[0].id, String(error.message || error).slice(0, 4000)]
        );
        throw error;
      }
      return reply.code(202).send({ status: "queued", stage: "media-finalization" });
    }
    if (request.body?.missing === true) {
      if (!rows[0].mime_type?.startsWith("video/")) return reply.code(400).send({ error: "Only video has additional resolutions" });
      const queued = await enqueueMissingVideoQualities({
        pg: fastify.pg, redis: fastify.redis, mediaId: rows[0].id, sourceVersion: rows[0].source_version,
      });
      if (!queued.length) return reply.code(409).send({ error: "No missing video qualities to encode" });
      return reply.code(202).send({ status: "queued", qualities: queued });
    }
    const force = request.body?.force === true;
    const retried = await retryFailedEncoding({ pg: fastify.pg, redis: fastify.redis, mediaId: request.params.id, force });
    if (retried) return reply.code(202).send({ status: "queued" });
    return reply.code(409).send({ error: "No encoding variants to retry" });
  });

  fastify.put("/:id", async (request, reply) => {
    if (request.accessTier < 100) {
      return reply.code(403).send({ error: "Insufficient tier" });
    }
    const { id } = request.params;
    const parsedId = Number.parseInt(id, 10);
    if (!/^\d+$/.test(id) || !Number.isInteger(parsedId) || parsedId < 1 || parsedId > MAX_RESOURCE_ID) {
      return reply.code(400).send({ error: "Invalid media id" });
    }
    const { title, description, duration, artists, track_order: trackOrder, offline_allowed: offlineAllowed } = request.body;
    const hasArtists = Object.hasOwn(request.body || {}, "artists");
    const hasDuration = Object.hasOwn(request.body || {}, "duration");
    const hasTrackOrder = Object.hasOwn(request.body || {}, "track_order");
    const hasOfflineAllowed = Object.hasOwn(request.body || {}, "offline_allowed");
    if (hasOfflineAllowed && typeof offlineAllowed !== "boolean") {
      return reply.code(400).send({ error: "offline_allowed must be a boolean" });
    }
    if (hasTrackOrder && hasTrackOrderValue(trackOrder) && parseTrackOrder(trackOrder) === null) {
      return reply.code(400).send({ error: "Track order must be a positive integer" });
    }
    const normalizedArtists = hasArtists ? normalizeOptionalText(artists) : null;
    const parsedDuration = Number.parseInt(duration, 10);
    const normalizedDuration = Number.isFinite(parsedDuration) && parsedDuration >= 0 ? parsedDuration : null;
    const normalizedTrackOrder = parseTrackOrder(trackOrder);
    const { rows } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       UPDATE media_assets m
       SET title = COALESCE($2, m.title), description = COALESCE($3, m.description),
           duration = CASE WHEN $4 THEN $5 ELSE m.duration END,
           artists = CASE WHEN $6 THEN $7 ELSE m.artists END,
           track_order = CASE WHEN $8 THEN $9 ELSE m.track_order END,
           offline_allowed = CASE WHEN $10 THEN $11 ELSE m.offline_allowed END
       FROM accessible_categories ac
       WHERE m.id = $12 AND m.category_id = ac.id
       RETURNING m.*`,
      [request.accessTier, title, description, hasDuration, normalizedDuration, hasArtists, normalizedArtists, hasTrackOrder, normalizedTrackOrder, hasOfflineAllowed, offlineAllowed, id]
    );
    if (rows.length === 0) {
      const { rowCount } = await fastify.pg.query("SELECT 1 FROM media_assets WHERE id = $1", [id]);
      return rowCount
        ? reply.code(403).send({ error: "Access denied" })
        : reply.code(404).send({ error: "Not found" });
    }

    return rows[0];
  });

  fastify.post("/cleanup", async (request, reply) => {
    if (request.accessTier < 100) {
      return reply.code(403).send({ error: "Insufficient tier" });
    }
    const graceMs = typeof request.body?.graceMs === "number"
      ? request.body.graceMs
      : 0;
    const summary = await cleanupOrphanMediaFiles({
      dataDir,
      graceMs,
      log: request.log,
      pg: fastify.pg,
    });
    return reply.send(summary);
  });

  fastify.delete("/:id", async (request, reply) => {
    if (request.accessTier < 100) {
      return reply.code(403).send({ error: "Insufficient tier" });
    }
    const { id } = request.params;
    const parsedId = Number.parseInt(id, 10);
    if (!/^\d+$/.test(id) || !Number.isInteger(parsedId) || parsedId < 1 || parsedId > MAX_RESOURCE_ID) {
      return reply.code(400).send({ error: "Invalid media id" });
    }
    const { rows } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       SELECT m.file_path, m.category_id, m.thumbnail_path
       FROM media_assets m
       JOIN accessible_categories ac ON ac.id = m.category_id
       WHERE m.id = $2`,
      [request.accessTier, id]
    );
    if (rows.length === 0) {
      const { rowCount } = await fastify.pg.query("SELECT 1 FROM media_assets WHERE id = $1", [id]);
      return rowCount
        ? reply.code(403).send({ error: "Access denied" })
        : reply.code(404).send({ error: "Not found" });
    }

    const personalOwners = await fastify.pg.query("SELECT DISTINCT user_id FROM user_media_subtitles WHERE media_id = $1", [id]);

    const { rowCount } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       DELETE FROM media_assets m USING accessible_categories ac
       WHERE m.id = $2 AND m.category_id = ac.id`,
      [request.accessTier, id]
    );
    if (!rowCount) {
      const { rowCount: exists } = await fastify.pg.query("SELECT 1 FROM media_assets WHERE id = $1", [id]);
      return exists
        ? reply.code(403).send({ error: "Access denied" })
        : reply.code(404).send({ error: "Not found" });
    }

    const filePath = join(dataDir, rows[0].file_path);
    await unlink(filePath).catch(() => {});
    if (rows[0].thumbnail_path) {
      await unlinkCoverWithBlur(dataDir, rows[0].thumbnail_path);
    }

    await rm(join(dataDir, String(rows[0].category_id), String(id)), { recursive: true, force: true }).catch(() => {});
    await rm(join(dataDir, "subtitles", String(id)), { recursive: true, force: true }).catch(() => {});
    for (const owner of personalOwners.rows) {
      await rm(join(dataDir, "subtitles", "users", String(owner.user_id), String(id)), { recursive: true, force: true }).catch(() => {});
    }
    return reply.code(204).send();
  });

  fastify.post("/:id/playback-session", async (request, reply) => {
    const { id } = request.params;
    const requestedQuality = normalizeRequestedQuality(request.body?.quality, { defaultQuality: "high" });
    if (!requestedQuality) return reply.code(400).send({ error: "quality must be low, med, high, or ori" });

    const { rows } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       SELECT m.id, m.duration, m.mime_type, m.source_version
       FROM media_assets m
       JOIN accessible_categories ac ON ac.id = m.category_id
       WHERE m.id = $2 AND ($1 >= 100 OR m.playback_status = 'ready')`,
      [request.accessTier, id]
    );
    if (rows.length === 0) return reply.code(404).send({ error: "Media not found" });

    const media = rows[0];
    const protectedMedia = media.mime_type?.startsWith("audio/") || media.mime_type?.startsWith("video/");
    if (protectedMedia && requestedQuality === "ori" && request.accessTier < ORIGINAL_QUALITY_MIN_TIER) {
      return reply.code(403).send({ error: "Original quality requires admin access" });
    }
    if (media.mime_type?.startsWith("video/") && requestedQuality === "ori") {
      const original = await fastify.pg.query(
        "SELECT file_path FROM media_encoding_variants WHERE media_id = $1 AND source_version = $2 AND quality = 'ori' AND status = 'ready'",
        [media.id, media.source_version]
      );
      if (!original.rows[0]?.file_path) return reply.code(409).send({ code: "ORIGINAL_NOT_READY", error: "Browser-safe original is not ready" });
    }

    const viewerId = resolveViewerId(request);
    const clientId = readPlaybackClientId(request, viewerId);
    const leaseRequired = requiresExclusiveLease(request.accessTier, media.mime_type);
    const created = await createPlaybackSession(fastify.redis, {
      mediaId: media.id,
      clientIp: request.clientIp || request.ip,
      accessTier: request.accessTier,
      viewerId,
      clientId,
      leaseRequired,
      quality: requestedQuality,
      mediaType: media.mime_type,
      sourceVersion: media.source_version,
      duration: media.duration,
    });
    if (leaseRequired) {
      const platform = normalizeClientPlatform(request.headers);
      let lease;
      try {
        lease = await acquireExclusiveLease(fastify.redis, {
          viewerId,
          clientId,
          sessionId: created.sessionId,
          mediaId: media.id,
          clientIp: request.clientIp || request.ip,
          platform,
          deviceLabel: request.headers["x-client-name"],
        });
      } catch (error) {
        await revokePlaybackSession(fastify.redis, created.sessionId).catch(() => {});
        request.log.error({ error }, "exclusive playback lease acquisition failed");
        return reply.code(503).send({ code: "PLAYBACK_LEASE_UNAVAILABLE", error: "Playback protection is temporarily unavailable" });
      }
      if (!lease.acquired) {
        await revokePlaybackSession(fastify.redis, created.sessionId);
        const holder = publicLeaseHolder(lease.holder, lease.retryAfter);
        return reply.code(409).send({
          code: "PLAYBACK_IN_USE",
          error: holder ? `Playback is active on ${holder.deviceLabel}` : "Media is currently playing on another device",
          retryAfter: lease.retryAfter,
          ...(holder ? { activeSession: holder } : {}),
        });
      }
      if (lease.previousSessionId && lease.previousSessionId !== created.sessionId) {
        await revokePlaybackSession(fastify.redis, lease.previousSessionId).catch(() => {});
      }
      await fastify.playbackSocketHub?.notify();
    }
    request.log.info({
      mediaId: Number(media.id),
      quality: requestedQuality,
      clientIp: request.clientIp || request.ip,
      expiresAt: created.session.expiresAt,
    }, "protected playback session created");
    setPlaybackSessionCookie(request, reply, media.id, created.sessionId, created.ttlSeconds);
    setViewerCookie(request, reply, viewerId);
    reply.header("Cache-Control", "no-store");
    return {
      streamUrl: `/api/media/${media.id}/stream?quality=${encodeURIComponent(requestedQuality)}`,
      sessionId: created.sessionId,
      viewerId,
      leaseRequired,
      expiresAt: new Date(created.session.expiresAt).toISOString(),
      quality: requestedQuality,
    };
  });

  fastify.post("/:id/playback-session/resume", async (request, reply) => {
    const mediaId = Number(request.params.id);
    if (!Number.isSafeInteger(mediaId) || mediaId < 1 || mediaId > MAX_RESOURCE_ID) {
      return reply.code(400).send({ error: "Invalid media id" });
    }
    const sessionId = request.headers["x-playback-session"];
    const requestedQuality = normalizeRequestedQuality(request.body?.quality, { defaultQuality: "" });
    const session = await readPlaybackSession(fastify.redis, sessionId);
    const viewerId = readViewerId(request);
    const clientId = readPlaybackClientId(request, viewerId);
    const clientIp = request.clientIp || request.ip;
    if (!session || !viewerId || session.viewerId !== viewerId
        || session.clientId !== clientId || session.clientIp !== clientIp
        || Number(session.mediaId) !== mediaId || Number(session.accessTier) !== request.accessTier
        || !requestedQuality || session.quality !== requestedQuality
        || Number(session.expiresAt) <= Date.now()) {
      return reply.code(404).send({ code: "PLAYBACK_SESSION_INVALID", error: "Playback session unavailable" });
    }
    const { rows } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       SELECT m.id, m.mime_type, m.source_version
       FROM media_assets m
       JOIN accessible_categories ac ON ac.id = m.category_id
       WHERE m.id = $2 AND ($1 >= 100 OR m.playback_status = 'ready')`,
      [request.accessTier, mediaId]
    );
    const media = rows[0];
    if (!media || Number(session.sourceVersion) !== Number(media.source_version)
        || session.leaseRequired !== requiresExclusiveLease(request.accessTier, media.mime_type)) {
      return reply.code(404).send({ code: "PLAYBACK_SESSION_INVALID", error: "Playback session unavailable" });
    }
    if (session.leaseRequired) {
      const lease = await getExclusiveLease(fastify.redis, clientIp);
      if (!lease || lease.sessionId !== sessionId || lease.viewerId !== viewerId
          || lease.clientId !== clientId || lease.clientIp !== clientIp) {
        return reply.code(404).send({ code: "PLAYBACK_SESSION_INVALID", error: "Playback session unavailable" });
      }
      const refreshed = await refreshExclusiveLease(fastify.redis, viewerId, sessionId, clientIp);
      if (!refreshed.refreshed) {
        return reply.code(404).send({ code: "PLAYBACK_SESSION_INVALID", error: "Playback session unavailable" });
      }
    }
    setPlaybackSessionCookie(request, reply, mediaId, sessionId,
      Math.max(1, Math.ceil((Number(session.expiresAt) - Date.now()) / 1000)));
    reply.header("Cache-Control", "no-store");
    return {
      streamUrl: `/api/media/${mediaId}/stream?quality=${encodeURIComponent(session.quality)}`,
      sessionId,
      leaseRequired: session.leaseRequired,
      expiresAt: new Date(session.expiresAt).toISOString(),
      quality: session.quality,
    };
  });

  fastify.get("/:id/encoding/status", async (request, reply) => {
    const { id } = request.params;
    const parsedId = Number.parseInt(id, 10);
    if (!/^\d+$/.test(id) || !Number.isInteger(parsedId) || parsedId < 1 || parsedId > MAX_RESOURCE_ID) {
      return reply.code(400).send({ error: "Invalid media id" });
    }
    const { rows } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       SELECT m.id, m.source_version, m.mime_type, m.file_path, m.playback_status, m.playback_error,
         COALESCE(jsonb_object_agg(v.quality, jsonb_build_object(
           'status', v.status, 'progress', v.progress_percent, 'attempts', v.attempts, 'error', v.last_error,
           'filePath', v.file_path
         )) FILTER (WHERE v.quality IS NOT NULL), '{}'::jsonb) AS variants
       FROM media_assets m
       JOIN accessible_categories ac ON ac.id = m.category_id
       LEFT JOIN media_encoding_variants v ON v.media_id = m.id AND v.source_version = m.source_version
       WHERE m.id = $2 AND ($1 >= 100 OR m.playback_status = 'ready')
       GROUP BY m.id, m.source_version, m.mime_type, m.file_path, m.playback_status, m.playback_error`,
      [request.accessTier, parsedId]
    );
    if (!rows.length) return reply.code(404).send({ error: "Not found" });
    const row = rows[0];
    const variants = row.variants || {};
    const availableQualities = [];
    for (const quality of ENCODED_QUALITIES) {
      const variant = variants[quality];
      if (variant?.status === "ready") {
        const ready = await availability.check({ mediaId: row.id, sourceVersion: row.source_version, quality, filePath: variant.filePath }, { force: true });
        if (ready) availableQualities.push(quality);
        else {
          variant.status = "queued";
          variant.error = "Encoded file missing or empty";
        }
      }
    }
    for (const variant of Object.values(variants)) {
      if (variant && typeof variant === "object") delete variant.filePath;
    }
    if (row.mime_type?.startsWith("image/") || request.accessTier >= ORIGINAL_QUALITY_MIN_TIER) {
      const originalPath = row.mime_type?.startsWith("video/") && variants.ori?.status === "ready"
        ? variants.ori.filePath : row.mime_type?.startsWith("video/") ? null : row.file_path;
      if (originalPath && await availability.check({ mediaId: row.id, sourceVersion: row.source_version, quality: "ori", filePath: originalPath }, { force: true, repair: false })) {
        availableQualities.push("ori");
      }
    }
    return {
      mediaId: Number(row.id),
      sourceVersion: Number(row.source_version),
      mimeType: row.mime_type,
      playbackStatus: row.playback_status,
      playbackError: request.accessTier >= 100 ? row.playback_error : null,
      variants,
      availableQualities,
      statusUrl: `/api/media/${row.id}/encoding/status`,
    };
  });

  fastify.get("/:id/stream", async (request, reply) => {
    const { id } = request.params;
    const parsedId = Number.parseInt(id, 10);
    if (!/^\d+$/.test(id) || !Number.isInteger(parsedId) || parsedId < 1 || parsedId > MAX_RESOURCE_ID) {
      return reply.code(400).send({ error: "Invalid media id" });
    }
    const requestedQuality = normalizeRequestedQuality(request.query?.quality, { defaultQuality: "high" });
    if (!requestedQuality) return reply.code(400).send({ error: "quality must be low, med, high, or ori" });
    const { rows } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       SELECT m.* FROM media_assets m
       JOIN accessible_categories ac ON ac.id = m.category_id
       WHERE m.id = $2 AND ($1 >= 100 OR m.playback_status = 'ready')`,
      [request.accessTier, id]
    );
    if (rows.length === 0) return reply.code(404).send({ error: "Not found" });

    const media = rows[0];
    const sessionId = readPlaybackSessionId(request, id);
    const viewerId = readViewerId(request);
    const validation = await validatePlaybackSession(fastify.redis, sessionId, {
      mediaId: id,
      clientIp: request.clientIp || request.ip,
      accessTier: request.accessTier,
      viewerId,
      quality: requestedQuality,
      sourceVersion: media.source_version,
    });
    if (!validation.valid) {
      reply.header("Cache-Control", "no-store");
      return reply.code(401).send({ error: "A valid playback session is required" });
    }
    if (validation.session.leaseRequired) {
      const lease = await refreshExclusiveLease(
        fastify.redis,
        viewerId,
        sessionId,
        request.clientIp || request.ip
      );
      if (!lease.refreshed) {
        reply.header("Cache-Control", "no-store");
        const holder = publicLeaseHolder(lease.holder, lease.retryAfter);
        return reply.code(409).send({
          code: "PLAYBACK_LEASE_LOST",
          error: holder ? `Playback is active on ${holder.deviceLabel}` : "Playback access is no longer active on this device",
          retryAfter: lease.retryAfter,
          ...(holder ? { activeSession: holder } : {}),
        });
      }
    }

    let actualQuality = "ori";
    let selectedPath = media.file_path;
    let selectedMime = media.mime_type;
    let fileStats;
    if (media.mime_type?.startsWith("video/") && requestedQuality === "ori") {
      const original = await fastify.pg.query(
        "SELECT file_path, mime_type FROM media_encoding_variants WHERE media_id = $1 AND source_version = $2 AND quality = 'ori' AND status = 'ready'",
        [id, media.source_version]
      );
      if (!original.rows[0]?.file_path) return reply.code(409).send({ code: "ORIGINAL_NOT_READY", error: "Browser-safe original is not ready" });
      selectedPath = original.rows[0].file_path;
      selectedMime = original.rows[0].mime_type;
    }
    if (requestedQuality !== "ori") {
      const { rows: variants } = await fastify.pg.query(
        `SELECT quality, file_path, mime_type FROM media_encoding_variants
         WHERE media_id = $1 AND source_version = $2 AND status = 'ready'
           AND quality = ANY($3::text[])`,
        [id, media.source_version, ENCODED_QUALITIES]
      );
      const remaining = new Map(variants.map((variant) => [variant.quality, variant]));
      while (remaining.size) {
        const candidateQuality = selectActualQuality(requestedQuality, [...remaining.keys()]);
        const candidate = remaining.get(candidateQuality);
        if (!candidate) break;
        remaining.delete(candidateQuality);
        const ready = await availability.check({ mediaId: id, sourceVersion: media.source_version, quality: candidateQuality, filePath: candidate.file_path }, { force: true });
        if (!ready) continue;
        try {
          const candidateStats = await stat(resolve(dataDir, candidate.file_path));
          if (!candidateStats.isFile() || candidateStats.size === 0) continue;
          const handle = await open(resolve(dataDir, candidate.file_path), "r");
          await handle.close();
          actualQuality = candidateQuality;
          selectedPath = candidate.file_path;
          selectedMime = candidate.mime_type;
          fileStats = candidateStats;
          break;
        } catch {
          // The file disappeared after validation; try another rendition.
        }
      }
    }
    const protectedMedia = media.mime_type?.startsWith("audio/") || media.mime_type?.startsWith("video/");
    if (protectedMedia && requestedQuality !== "ori" && actualQuality !== "ori" && actualQuality !== requestedQuality) {
      await enqueueEncodingQuality({ pg: fastify.pg, redis: fastify.redis, mediaId: id, sourceVersion: media.source_version, quality: requestedQuality });
    }
    if (protectedMedia && actualQuality === "ori" && request.accessTier < ORIGINAL_QUALITY_MIN_TIER) {
      if (requestedQuality !== "ori") {
        await enqueueEncodingQuality({ pg: fastify.pg, redis: fastify.redis, mediaId: id, sourceVersion: media.source_version, quality: requestedQuality });
      }
      return reply.code(409).send({
        code: "ENCODING_NOT_READY",
        error: "A protected encoded rendition is not ready",
        quality: requestedQuality,
        statusUrl: `/api/media/${id}/encoding/status`,
        retryAfter: 5,
      });
    }
    if (requestedQuality !== "ori" && actualQuality === "ori" && request.accessTier >= ORIGINAL_QUALITY_MIN_TIER) {
      await enqueueEncodingQuality({ pg: fastify.pg, redis: fastify.redis, mediaId: id, sourceVersion: media.source_version, quality: requestedQuality });
      reply.header("Retry-After", "5");
      return reply.code(202).send({
        code: "ENCODING_QUEUED",
        error: "Requested rendition is being encoded",
        quality: requestedQuality,
        statusUrl: `/api/media/${id}/encoding/status`,
        retryAfter: 5,
      });
    }
    if (!fileStats) {
      try {
        const originalReady = await availability.check({ mediaId: id, sourceVersion: media.source_version, quality: "ori", filePath: selectedPath }, { force: true, repair: false });
        if (!originalReady) return reply.code(404).send({ error: "File not found on disk" });
        fileStats = await stat(resolve(dataDir, selectedPath));
      } catch {
        return reply.code(404).send({ error: "File not found on disk" });
      }
    }

    const fileSize = fileStats.size;
    const range = request.headers.range;
    const resolvedFilePath = join(dataDir, selectedPath);
    const contentType = selectedMime || mimeFromExt(resolvedFilePath);
    const etag = `"${id}-${media.source_version || 1}-${fileSize}-${actualQuality}"`;
    applyNoDownloadHeaders(reply, { etag });
    reply.header("Accept-Ranges", "bytes");
    reply.header("X-Media-Quality", actualQuality);

    if (request.headers["if-none-match"] === etag && !range) {
      return reply.code(304).send();
    }

    if (range) {
      const parsedRange = parseByteRange(range, fileSize);
      if (!parsedRange) {
        reply.header("Content-Range", `bytes */${fileSize}`);
        return reply.code(416).send();
      }
      const { start, end } = parsedRange;
      const chunkSize = end - start + 1;

      reply.code(206);
      reply.header("Content-Range", `bytes ${start}-${end}/${fileSize}`);
      reply.header("Content-Length", chunkSize);
      reply.header("Accept-Ranges", "bytes");
      reply.type(contentType);

      const stream = createReadStream(resolvedFilePath, { start, end });
      return reply.send(stream);
    }

    reply.header("Content-Length", fileSize);
    reply.header("Accept-Ranges", "bytes");
    reply.type(contentType);
    const stream = createReadStream(resolvedFilePath);
    return reply.send(stream);
  });

  fastify.get("/:id/artwork-palette", async (request, reply) => {
    const { id } = request.params;
    const parsedId = Number.parseInt(id, 10);
    if (!/^\d+$/.test(id) || !Number.isInteger(parsedId) || parsedId < 1 || parsedId > MAX_RESOURCE_ID) {
      return reply.code(400).send({ error: "Invalid media id" });
    }
    const { rows } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       SELECT COALESCE(m.thumbnail_path, ac.cover_path) AS artwork_path
       FROM media_assets m
       JOIN accessible_categories ac ON ac.id = m.category_id
       WHERE m.id = $2 AND ($1 >= 100 OR m.playback_status = 'ready')`,
      [request.accessTier, id]
    );
    if (!rows.length) return reply.code(404).send({ error: "Media not found" });
    if (!rows[0].artwork_path) return reply.code(404).send({ error: "Artwork not found" });
    try {
      const colors = await ensureArtworkPalette({
        pg: fastify.pg,
        dataDir,
        artworkPath: rows[0].artwork_path,
      });
      reply.header("Cache-Control", "private, no-store");
      return { colors, accent: sharePaletteAccent(colors) };
    } catch (error) {
      request.log.warn({ err: error, mediaId: parsedId }, "artwork palette unavailable");
      return reply.code(503).send({ error: "Artwork palette unavailable" });
    }
  });

  fastify.get("/:id/thumbnail", async (request, reply) => {
    const { id } = request.params;
    const parsedId = Number.parseInt(id, 10);
    if (!/^\d+$/.test(id) || !Number.isInteger(parsedId) || parsedId < 1 || parsedId > MAX_RESOURCE_ID) {
      return reply.code(400).send({ error: "Invalid media id" });
    }
    const { rows } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       SELECT m.* FROM media_assets m
       JOIN accessible_categories ac ON ac.id = m.category_id
       WHERE m.id = $2 AND ($1 >= 100 OR m.playback_status = 'ready')`,
      [request.accessTier, id]
    );
    if (rows.length === 0) {
      const { rowCount } = await fastify.pg.query("SELECT 1 FROM media_assets WHERE id = $1", [id]);
      if (rowCount === 0) return reply.code(404).send({ error: "Not found" });
      return reply.code(403).send({ error: "Access denied" });
    }

    const { rows: categories } = await fastify.pg.query("SELECT cover_path FROM categories WHERE id = $1", [rows[0].category_id]);
    const selectedCover = rows[0].thumbnail_path || categories[0]?.cover_path;
    if (!selectedCover) return reply.code(404).send({ error: "No thumbnail available" });
    const isBlurRequested = request.query?.blur === "1" || request.query?.blur === "true" || request.query?.size === "blur";
    const targetPath = isBlurRequested ? blurPathFromCover(selectedCover) : selectedCover;
    const coverFile = join(dataDir, targetPath);
    try {
      return sendCoverFile({ request, reply, filePath: coverFile, stats: await stat(coverFile) });
    } catch {
      if (isBlurRequested) {
        const originalFilePath = join(dataDir, selectedCover);
        try {
          await generateBlurCover({ inputPath: originalFilePath, outputPath: coverFile });
          const stats = await stat(coverFile);
          return sendCoverFile({ request, reply, filePath: coverFile, stats });
        } catch {
          try {
            return sendCoverFile({ request, reply, filePath: originalFilePath, stats: await stat(originalFilePath) });
          } catch {
            return reply.code(404).send({ error: "No thumbnail available" });
          }
        }
      }
      return reply.code(404).send({ error: "No thumbnail available" });
    }
  });
}

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { ACCESSIBLE_CATEGORY_TREE_SQL } from "../category-access.js";
import { authenticateStreamToken } from "../stream-token.js";
import { ENCODED_QUALITIES, normalizeRequestedQuality, selectActualQuality } from "../media-quality.js";
import { parseByteRange } from "./media.js";

const ORIGINAL_QUALITY_MIN_TIER = Number.parseInt(process.env.MEDIA_ORIGINAL_MIN_TIER || "100", 10);
const MAX_ID = 2147483647;

function pageLimit(value) {
  const limit = value === undefined ? 50 : Number(value);
  return Number.isInteger(limit) && limit >= 1 && limit <= 100 ? limit : null;
}

function encodeCursor(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function decodeCursor(value, kind, categoryId = null, query = null) {
  if (value === undefined) return null;
  if (typeof value !== "string" || !value || value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) return false;
  try {
    const cursor = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (cursor?.kind !== kind || !Number.isInteger(cursor.id) || cursor.id < 1 || cursor.id > MAX_ID) return false;
    if (kind === "albums") return cursor.query === query ? cursor : false;
    if (cursor.categoryId !== categoryId || ![0, 1].includes(cursor.trackNull)
        || !Number.isInteger(cursor.trackOrder) || cursor.trackOrder < 0 || cursor.trackOrder > MAX_ID
        || (cursor.trackNull === 1 && cursor.trackOrder !== 0)
        || (cursor.trackNull === 0 && cursor.trackOrder === 0)) return false;
    return cursor;
  } catch { return false; }
}

function botStreamUrl(id, tier, mimeType, originalReady) {
  const quality = tier >= ORIGINAL_QUALITY_MIN_TIER && (!mimeType?.startsWith("video/") || originalReady) ? "ori" : "high";
  return `/api/bot/media/${id}/stream?quality=${quality}`;
}

export default async function (fastify, options = {}) {
  const dataDir = options.dataDir || process.env.DATA_DIR || "data";

  fastify.addHook("onRequest", async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    reply.header("Referrer-Policy", "no-referrer");
    const user = await authenticateStreamToken(fastify, request.headers.authorization);
    if (!user) return reply.code(401).send({ error: "Valid stream token required" });
    request.streamTokenUser = user;
  });

  fastify.get("/media", async (request, reply) => {
    const query = String(request.query?.q || "").trim().slice(0, 200);
    const limit = Number(request.query?.limit || 25);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      return reply.code(400).send({ error: "limit must be between 1 and 100" });
    }
    const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
    const { rows } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       SELECT m.id, m.title, m.artists, m.mime_type, ac.name AS category_name,
              EXISTS (SELECT 1 FROM media_encoding_variants v WHERE v.media_id = m.id
                AND v.source_version = m.source_version AND v.quality = 'ori' AND v.status = 'ready') AS original_ready
       FROM media_assets m JOIN accessible_categories ac ON ac.id = m.category_id
       WHERE ($2 = '' OR (m.title || ' ' || COALESCE(m.artists, '')) ILIKE $3 ESCAPE '\\')
       ORDER BY m.id DESC LIMIT $4`,
      [Number(request.streamTokenUser.access_tier), query, pattern, limit]
    );
    return { media: rows.map((row) => ({
      ...row, streamUrl: botStreamUrl(row.id, Number(request.streamTokenUser.access_tier), row.mime_type, row.original_ready),
    })) };
  });

  fastify.get("/albums", async (request, reply) => {
    const limit = pageLimit(request.query?.limit);
    if (!limit) return reply.code(400).send({ error: "limit must be between 1 and 100" });
    const query = String(request.query?.q || "").trim().slice(0, 200);
    const cursor = decodeCursor(request.query?.cursor, "albums", null, query);
    if (cursor === false) return reply.code(400).send({ error: "Invalid album cursor" });
    const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
    const { rows } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       SELECT ac.id, ac.name, array_to_string(ac.path_parts, ' / ') AS path,
              COUNT(m.id)::int AS "trackCount"
       FROM accessible_categories ac
       JOIN media_assets m ON m.category_id = ac.id AND m.mime_type LIKE 'audio/%'
       WHERE ac.id > $4
         AND ($2 = '' OR ac.name ILIKE $3 ESCAPE '\\'
              OR array_to_string(ac.path_parts, ' / ') ILIKE $3 ESCAPE '\\')
       GROUP BY ac.id, ac.name, ac.path_parts
       ORDER BY ac.id ASC LIMIT $5`,
      [Number(request.streamTokenUser.access_tier), query, pattern, cursor?.id || 0, limit + 1]
    );
    const page = rows.slice(0, limit);
    return {
      albums: page.map((row) => ({ id: Number(row.id), name: row.name, path: row.path, trackCount: Number(row.trackCount) })),
      nextCursor: rows.length > limit ? encodeCursor({ kind: "albums", query, id: Number(page.at(-1).id) }) : null,
    };
  });

  fastify.get("/albums/:categoryId/tracks", async (request, reply) => {
    const categoryId = Number(request.params.categoryId);
    if (!/^\d+$/.test(String(request.params.categoryId)) || !Number.isSafeInteger(categoryId)
        || categoryId < 1 || categoryId > MAX_ID) return reply.code(400).send({ error: "Invalid album id" });
    const limit = pageLimit(request.query?.limit);
    if (!limit) return reply.code(400).send({ error: "limit must be between 1 and 100" });
    const cursor = decodeCursor(request.query?.cursor, "tracks", categoryId);
    if (cursor === false) return reply.code(400).send({ error: "Invalid track cursor" });
    const tier = Number(request.streamTokenUser.access_tier);
    const { rows: categories } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL} SELECT id FROM accessible_categories WHERE id = $2`,
      [tier, categoryId]
    );
    if (!categories.length) return reply.code(404).send({ error: "Album not found" });
    const { rows } = await fastify.pg.query(
      `SELECT id, title, artists, track_order AS "trackOrder"
       FROM media_assets m
       WHERE m.category_id = $1 AND m.mime_type LIKE 'audio/%'
         AND (($2::int IS NULL) OR
              ((m.track_order IS NULL)::int, COALESCE(m.track_order, 0), m.id) > ($2, $3, $4))
       ORDER BY (m.track_order IS NULL) ASC, m.track_order ASC, m.id ASC
       LIMIT $5`,
      [categoryId, cursor ? cursor.trackNull : null, cursor?.trackOrder || 0, cursor?.id || 0, limit + 1]
    );
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      tracks: page.map((row) => ({
        id: Number(row.id), title: row.title, artists: row.artists,
        trackOrder: row.trackOrder === null ? null : Number(row.trackOrder),
        streamUrl: botStreamUrl(row.id, tier),
      })),
      nextCursor: rows.length > limit ? encodeCursor({
        kind: "tracks", categoryId, id: Number(last.id),
        trackNull: last.trackOrder === null ? 1 : 0,
        trackOrder: last.trackOrder === null ? 0 : Number(last.trackOrder),
      }) : null,
    };
  });

  fastify.get("/media/:id/stream", async (request, reply) => {
    const id = String(request.params.id);
    if (!/^\d+$/.test(id) || Number(id) < 1 || Number(id) > MAX_ID) {
      return reply.code(400).send({ error: "Invalid media id" });
    }
    const tier = Number(request.streamTokenUser.access_tier);
    const quality = normalizeRequestedQuality(request.query?.quality, { defaultQuality: tier >= ORIGINAL_QUALITY_MIN_TIER ? "ori" : "high" });
    if (!quality) return reply.code(400).send({ error: "quality must be low, med, high, or ori" });
    const { rows } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       SELECT m.id, m.file_path, m.mime_type, m.source_version
       FROM media_assets m JOIN accessible_categories ac ON ac.id = m.category_id
       WHERE m.id = $2`,
      [tier, id]
    );
    const media = rows[0];
    if (!media) return reply.code(404).send({ error: "Media not found" });
    const protectedMedia = /^audio\/|^video\//.test(media.mime_type || "");
    if (quality === "ori" && protectedMedia && tier < ORIGINAL_QUALITY_MIN_TIER) {
      return reply.code(403).send({ error: "Original quality requires admin access" });
    }

    let actualQuality = "ori";
    let selectedPath = media.file_path;
    let mimeType = media.mime_type;
    if (quality === "ori" && media.mime_type?.startsWith("video/")) {
      const original = await fastify.pg.query(
        "SELECT file_path, mime_type FROM media_encoding_variants WHERE media_id = $1 AND source_version = $2 AND quality = 'ori' AND status = 'ready'",
        [id, media.source_version]
      );
      if (!original.rows[0]?.file_path) {
        return reply.code(409).send({ error: "Browser-safe original is not ready", code: "ORIGINAL_NOT_READY" });
      }
      selectedPath = original.rows[0].file_path;
      mimeType = original.rows[0].mime_type;
    }
    if (quality !== "ori") {
      const { rows: variants } = await fastify.pg.query(
        `SELECT quality, file_path, mime_type FROM media_encoding_variants
         WHERE media_id = $1 AND source_version = $2 AND status = 'ready'
           AND quality = ANY($3::text[])`,
        [id, media.source_version, ENCODED_QUALITIES]
      );
      actualQuality = selectActualQuality(quality, variants.map((variant) => variant.quality));
      const selected = variants.find((variant) => variant.quality === actualQuality);
      if (selected) {
        selectedPath = selected.file_path;
        mimeType = selected.mime_type;
      }
      if (actualQuality === "ori" && protectedMedia) {
        return reply.code(409).send({ error: "Requested quality is not ready", code: "ENCODING_NOT_READY" });
      }
    }
    let fileStats;
    try { fileStats = await stat(join(dataDir, selectedPath)); }
    catch { return reply.code(404).send({ error: "Media file not found" }); }
    const range = request.headers.range;
    const filePath = join(dataDir, selectedPath);
    reply.header("Content-Disposition", "inline");
    reply.header("Accept-Ranges", "bytes");
    reply.header("X-Media-Quality", actualQuality);
    reply.type(mimeType || "application/octet-stream");
    if (range) {
      const parsed = parseByteRange(range, fileStats.size);
      if (!parsed) {
        reply.header("Content-Range", `bytes */${fileStats.size}`);
        return reply.code(416).send();
      }
      reply.code(206);
      reply.header("Content-Range", `bytes ${parsed.start}-${parsed.end}/${fileStats.size}`);
      reply.header("Content-Length", parsed.end - parsed.start + 1);
      return reply.send(createReadStream(filePath, parsed));
    }
    reply.header("Content-Length", fileStats.size);
    return reply.send(createReadStream(filePath));
  });
}

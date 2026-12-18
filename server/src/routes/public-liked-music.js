import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { ACCESSIBLE_CATEGORY_TREE_SQL } from "../category-access.js";
import { sendCoverFile } from "../category-cover.js";

export const LIKED_SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{40,60}$/;

export function likedShareHash(token) {
  return createHash("sha256").update(token).digest("hex");
}

export async function loadLikedShare(fastify, token) {
  if (!LIKED_SHARE_TOKEN_RE.test(token)) return null;
  const { rows } = await fastify.pg.query(
    `SELECT s.user_id, s.token_hash, s.embed_enabled, s.allow_preview, u.access_tier, u.username
     FROM liked_music_shares s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND u.password_hash <> 'disabled'`,
    [likedShareHash(token)]
  );
  return rows[0] || null;
}

export async function loadLikedTracks(fastify, share) {
  const { rows } = await fastify.pg.query(
    `${ACCESSIBLE_CATEGORY_TREE_SQL}
     SELECT m.id, m.title, m.artists, m.duration,
            COALESCE(m.thumbnail_path, ac.cover_path) AS artwork_path
     FROM liked_music l
     JOIN media_assets m ON m.id = l.media_id
     JOIN accessible_categories ac ON ac.id = m.category_id
     WHERE l.user_id = $2 AND m.mime_type LIKE 'audio/%'
     ORDER BY l.liked_at DESC, m.id DESC`,
    [share.access_tier, share.user_id]
  );
  return rows;
}

export default async function (fastify, options = {}) {
  const dataDir = options.dataDir || process.env.DATA_DIR || "data";

  fastify.get("/liked-music/:token", async (request, reply) => {
    reply.header("Cache-Control", "no-store, private, max-age=0");
    reply.header("Referrer-Policy", "no-referrer");
    const token = String(request.params.token || "");
    const share = await loadLikedShare(fastify, token);
    if (!share) return reply.code(404).send({ error: "Shared list not found" });
    const rows = await loadLikedTracks(fastify, share);
    if (!share.embed_enabled) return { titles: rows.map((row) => row.title) };
    return {
      ownerDisplayName: share.username,
      trackCount: rows.length,
      allowPreview: Boolean(share.allow_preview),
      titles: rows.map((row) => row.title),
      tracks: rows.map((row) => ({
        id: Number(row.id), title: row.title, artists: row.artists || "",
        duration: Number(row.duration) || 0,
        artworkUrl: row.artwork_path ? `/api/public/liked-music/${token}/artwork/${row.id}` : null,
        previewAvailable: Boolean(share.allow_preview),
      })),
    };
  });

  fastify.get("/liked-music/:token/artwork/:mediaId", async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    reply.header("Referrer-Policy", "no-referrer");
    const token = String(request.params.token || "");
    const mediaId = Number(request.params.mediaId);
    if (!Number.isSafeInteger(mediaId) || mediaId < 1) return reply.code(404).send({ error: "Artwork not found" });
    const share = await loadLikedShare(fastify, token);
    if (!share?.embed_enabled) return reply.code(404).send({ error: "Artwork not found" });
    const { rows } = await fastify.pg.query(
      `${ACCESSIBLE_CATEGORY_TREE_SQL}
       SELECT COALESCE(m.thumbnail_path, ac.cover_path) AS artwork_path
       FROM liked_music l JOIN media_assets m ON m.id = l.media_id
       JOIN accessible_categories ac ON ac.id = m.category_id
       WHERE l.user_id = $2 AND m.id = $3 AND m.mime_type LIKE 'audio/%'`,
      [share.access_tier, share.user_id, mediaId]
    );
    const artworkPath = rows[0]?.artwork_path;
    if (!artworkPath) return reply.code(404).send({ error: "Artwork not found" });
    const filePath = join(dataDir, artworkPath);
    try { return sendCoverFile({ request, reply, filePath, stats: await stat(filePath) }); }
    catch { return reply.code(404).send({ error: "Artwork not found" }); }
  });
}

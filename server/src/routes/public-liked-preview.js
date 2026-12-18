import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { ACCESSIBLE_CATEGORY_TREE_SQL } from "../category-access.js";
import { getClientIp } from "../plugins/auth.js";
import { ensureLikedPreview } from "../public-liked-preview.js";
import { parseByteRange } from "./media.js";
import { loadLikedShare } from "./public-liked-music.js";

const SESSION_TTL_SECONDS = 600;

async function accessibleLikedAudio(fastify, userId, accessTier, mediaId) {
  const { rows } = await fastify.pg.query(
    `${ACCESSIBLE_CATEGORY_TREE_SQL}
     SELECT m.id, m.file_path, m.source_version
     FROM liked_music l JOIN media_assets m ON m.id = l.media_id
     JOIN accessible_categories ac ON ac.id = m.category_id
     WHERE l.user_id = $2 AND m.id = $3 AND m.mime_type LIKE 'audio/%'`,
    [accessTier, userId, mediaId]
  );
  return rows[0] || null;
}

export default async function (fastify, options = {}) {
  const dataDir = options.dataDir || process.env.DATA_DIR || "data";
  const ensurePreview = options.ensurePreview || ensureLikedPreview;

  fastify.post("/liked-music/:token/preview-session", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    reply.header("Referrer-Policy", "no-referrer");
    const mediaId = Number(request.body?.mediaId);
    if (!Number.isSafeInteger(mediaId) || mediaId < 1) return reply.code(400).send({ error: "Invalid media id" });
    const clientIp = getClientIp(request);
    const rateKey = `public:liked-preview:exchange:${clientIp}`;
    const attempts = await fastify.redis.incr(rateKey);
    if (attempts === 1) await fastify.redis.expire(rateKey, 60);
    if (attempts > 30) return reply.code(429).send({ error: "Too many preview requests" });
    const share = await loadLikedShare(fastify, String(request.params.token || ""));
    if (!share?.embed_enabled || !share.allow_preview) return reply.code(404).send({ error: "Preview not available" });
    const media = await accessibleLikedAudio(fastify, share.user_id, share.access_tier, mediaId);
    if (!media) return reply.code(404).send({ error: "Preview not available" });
    const sessionId = randomBytes(32).toString("base64url");
    await fastify.redis.set(`public:liked-preview:session:${sessionId}`,
      JSON.stringify({ tokenHash: share.token_hash, mediaId, userId: share.user_id }), "EX", SESSION_TTL_SECONDS);
    return { streamUrl: `/api/public/liked-music/preview/${sessionId}`, expiresIn: SESSION_TTL_SECONDS };
  });

  fastify.get("/liked-music/preview/:sessionId", async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    reply.header("Referrer-Policy", "no-referrer");
    const rateKey = `public:liked-preview:stream:${getClientIp(request)}`;
    const requests = await fastify.redis.incr(rateKey);
    if (requests === 1) await fastify.redis.expire(rateKey, 60);
    if (requests > 300) return reply.code(429).send({ error: "Too many preview requests" });
    const sessionId = String(request.params.sessionId || "");
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId)) return reply.code(404).send({ error: "Preview not found" });
    const raw = await fastify.redis.get(`public:liked-preview:session:${sessionId}`);
    if (!raw) return reply.code(404).send({ error: "Preview not found" });
    let session;
    try { session = JSON.parse(raw); } catch { return reply.code(404).send({ error: "Preview not found" }); }
    const { rows } = await fastify.pg.query(
      `SELECT s.user_id, u.access_tier FROM liked_music_shares s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.embed_enabled = TRUE AND s.allow_preview = TRUE AND u.password_hash <> 'disabled'`,
      [session.tokenHash]
    );
    const share = rows[0];
    if (!share || Number(share.user_id) !== Number(session.userId)) return reply.code(404).send({ error: "Preview not found" });
    const media = await accessibleLikedAudio(fastify, share.user_id, share.access_tier, session.mediaId);
    if (!media) return reply.code(404).send({ error: "Preview not found" });

    let filePath;
    let stats;
    try {
      filePath = await ensurePreview(dataDir, media);
      stats = await stat(filePath);
    } catch (error) {
      request.log.warn({ err: error, mediaId: session.mediaId }, "liked music preview unavailable");
      return reply.code(503).send({ error: "Preview is unavailable" });
    }
    // A cold preview can take time to encode; check revocation and favorite state again.
    const { rows: currentShares } = await fastify.pg.query(
      "SELECT 1 FROM liked_music_shares WHERE token_hash = $1 AND embed_enabled = TRUE AND allow_preview = TRUE AND user_id = $2",
      [session.tokenHash, session.userId]
    );
    if (!currentShares.length || !await accessibleLikedAudio(fastify, share.user_id, share.access_tier, session.mediaId)) {
      return reply.code(404).send({ error: "Preview not found" });
    }
    reply.header("Content-Disposition", "inline");
    reply.header("Accept-Ranges", "bytes");
    reply.type("audio/mpeg");
    const range = request.headers.range;
    if (range) {
      const parsed = parseByteRange(range, stats.size);
      if (!parsed) {
        reply.header("Content-Range", `bytes */${stats.size}`);
        return reply.code(416).send();
      }
      reply.code(206);
      reply.header("Content-Range", `bytes ${parsed.start}-${parsed.end}/${stats.size}`);
      reply.header("Content-Length", parsed.end - parsed.start + 1);
      return reply.send(createReadStream(filePath, parsed));
    }
    reply.header("Content-Length", stats.size);
    return reply.send(createReadStream(filePath));
  });
}

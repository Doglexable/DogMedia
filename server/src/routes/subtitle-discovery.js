import { createReadStream } from "node:fs";
import { copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { extname, join } from "node:path";
import { promisify } from "node:util";
import { ACCESSIBLE_CATEGORY_IDS_SQL } from "../category-access.js";
import { serializeSubtitle } from "../subtitles.js";
import { downloadSubdl, searchSubdl, SubdlError } from "../subdl.js";
import { getSubdlApiKey } from "../subdl-config.js";
import { normalizeSubtitleMatch } from "../subtitle-match.js";

const execFileAsync = promisify(execFile);
const FORMATS = new Set([".srt", ".vtt", ".ass", ".ssa"]);
const MAX_BYTES = 8 * 1024 * 1024;
const subtitleLanguage = (value) => ({ eng: "en", ind: "id", jpn: "ja", kor: "ko", spa: "es", fra: "fr" })[value] || value || "und";

function serializePersonal(row) {
  return {
    id: `mine:${row.id}`,
    mediaId: Number(row.media_id),
    language: row.language,
    title: row.title,
    format: row.format,
    isDefault: false,
    hasAssStyling: row.has_ass_styling,
    vttUrl: `/api/media/${row.media_id}/my-subtitles/${row.id}/vtt`,
    assUrl: row.ass_path ? `/api/media/${row.media_id}/my-subtitles/${row.id}/ass` : null,
    source: row.provider,
  };
}

async function accessibleVideo(fastify, request, reply) {
  const id = Number(request.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    reply.code(400).send({ error: "Invalid media ID" });
    return null;
  }
  const { rows } = await fastify.pg.query(
    `${ACCESSIBLE_CATEGORY_IDS_SQL}
     SELECT m.id, m.title, m.mime_type, m.content_kind, m.original_filename,
            m.subtitle_type, m.subtitle_series_title, m.subtitle_year, m.subtitle_season,
            m.subtitle_episode, m.subtitle_absolute_episode, m.subtitle_imdb_id, m.subtitle_tmdb_id,
            c.name AS category_name
     FROM media_assets m
     JOIN categories c ON c.id = m.category_id
     JOIN accessible_categories ac ON ac.id = c.id
     WHERE m.id = $2`,
    [request.accessTier, id],
  );
  if (!rows.length) {
    reply.code(404).send({ error: "Media not found" });
    return null;
  }
  if (!rows[0].mime_type?.startsWith("video/")) {
    reply.code(400).send({ error: "Subtitles are only supported for video" });
    return null;
  }
  return rows[0];
}

export default async function subtitleDiscoveryRoutes(fastify, options = {}) {
  const dataDir = options.dataDir || process.env.DATA_DIR || join(process.cwd(), "data");
  const fetchImpl = options.fetchImpl || fetch;
  const apiKey = options.apiKey ?? getSubdlApiKey();

  fastify.get("/subtitle-provider/subdl", async () => {
    return { configured: Boolean(apiKey) };
  });

  fastify.get("/media/:id/subtitle-match", async (request, reply) => {
    const media = await accessibleVideo(fastify, request, reply);
    if (!media) return;
    return {
      type: media.subtitle_type || (media.content_kind === "video_episode" ? "tv" : "movie"),
      seriesTitle: media.subtitle_series_title || "",
      title: media.subtitle_series_title || (media.content_kind === "video_episode" ? media.category_name : media.title) || "",
      year: media.subtitle_year,
      season: media.subtitle_season,
      episode: media.subtitle_episode,
      absoluteEpisode: media.subtitle_absolute_episode,
      imdbId: media.subtitle_imdb_id || "",
      tmdbId: media.subtitle_tmdb_id,
      originalFilename: media.original_filename || "",
    };
  });

  fastify.put("/media/:id/subtitle-match", async (request, reply) => {
    if (request.accessTier < 100) return reply.code(403).send({ error: "Administrator access required" });
    const media = await accessibleVideo(fastify, request, reply);
    if (!media) return;
    let match;
    try { match = normalizeSubtitleMatch(request.body); }
    catch (error) { return reply.code(400).send({ error: error.message }); }
    const { rows } = await fastify.pg.query(
      `UPDATE media_assets SET subtitle_type = $2, subtitle_series_title = $3, subtitle_year = $4,
       subtitle_season = $5, subtitle_episode = $6, subtitle_absolute_episode = $7,
       subtitle_imdb_id = $8, subtitle_tmdb_id = $9 WHERE id = $1 RETURNING *`,
      [media.id, match.type, match.seriesTitle, match.year, match.season, match.episode, match.absoluteEpisode, match.imdbId, match.tmdbId],
    );
    return rows[0];
  });

  fastify.get("/media/:id/subtitle-candidates", async (request, reply) => {
    const media = await accessibleVideo(fastify, request, reply);
    if (!media) return;
    if (!apiKey) return reply.code(503).send({ error: "SubDL API key is not configured on the server", code: "SUBDL_NOT_CONFIGURED" });
    const title = String(request.query?.title || media.subtitle_series_title || (media.content_kind === "video_episode" ? media.category_name : media.title) || "").trim().slice(0, 160);
    const explicitTitle = Boolean(request.query?.title);
    const filename = request.query?.strategy === "filename" ? media.original_filename : explicitTitle ? "" : media.original_filename;
    if (request.query?.strategy === "filename" && !filename) return reply.code(400).send({ error: "Original filename is not available for this video" });
    const season = Number(request.query?.season ?? media.subtitle_season);
    const episode = Number(request.query?.episode ?? media.subtitle_episode ?? request.query?.absoluteEpisode ?? media.subtitle_absolute_episode);
    const languages = String(request.query?.languages || "id,en").split(",").map((value) => value.trim().toLowerCase()).filter((value) => /^[a-z]{2,3}$/.test(value)).slice(0, 4);
    if (!languages.length) return reply.code(400).send({ error: "Choose a subtitle language" });
    const type = request.query?.type === "tv" || request.query?.type === "movie" ? request.query.type : media.subtitle_type || (media.content_kind === "video_episode" ? "tv" : "movie");
    const imdbId = !explicitTitle && request.query?.strategy !== "filename" ? media.subtitle_imdb_id : null;
    const tmdbId = !explicitTitle && request.query?.strategy !== "filename" ? media.subtitle_tmdb_id : null;
    const search = {
      title, filename, type, imdbId, tmdbId,
      season: Number.isInteger(season) && season > 0 ? season : undefined,
      episode: Number.isInteger(episode) && episode > 0 ? episode : undefined,
      languages,
    };
    const cacheHash = createHash("sha256").update(JSON.stringify([apiKey, search])).digest("hex");
    const cacheKey = `subtitle:search:${request.user.id}:${media.id}:${cacheHash}`;
    try {
      const cached = await fastify.redis.get(cacheKey);
      let candidates;
      if (cached) candidates = JSON.parse(cached);
      else {
        const searchLimitKey = `subtitle:search:limit:${request.user.id}`;
        const searchCount = await fastify.redis.incr(searchLimitKey);
        if (searchCount === 1) await fastify.redis.expire(searchLimitKey, 60);
        if (searchCount > 10) return reply.code(429).send({ error: "Wait a minute before searching again" });
        candidates = await searchSubdl({ apiKey, ...search, fetchImpl });
        await fastify.redis.set(cacheKey, JSON.stringify(candidates), "EX", 300);
      }
      const result = [];
      for (const candidate of candidates) {
        if (type === "tv" && Number.isInteger(season) && season > 0 && candidate.season && candidate.season !== season) continue;
        if (type === "tv" && Number.isInteger(episode) && episode > 0 && candidate.episode && candidate.episode !== episode) continue;
        const lookupId = randomUUID();
        await fastify.redis.set(`subtitle:lookup:${request.user.id}:${media.id}:${lookupId}`, JSON.stringify(candidate), "EX", 600);
        result.push({
          lookupId, title: candidate.title, release: candidate.release,
          language: candidate.language, season: candidate.season, episode: candidate.episode,
          hearingImpaired: candidate.hearingImpaired, format: candidate.format,
          match: type === "tv" && ((!candidate.episode && episode > 0) || (!candidate.season && season > 0)) ? "review" : "candidate",
        });
      }
      return { items: result };
    } catch (error) {
      if (error instanceof SubdlError) return reply.code(error.status).send({ error: error.message });
      request.log.warn({ err: error, mediaId: media.id }, "subtitle search failed");
      return reply.code(502).send({ error: "Could not search subtitles" });
    }
  });

  fastify.get("/media/:id/my-subtitles", async (request, reply) => {
    const media = await accessibleVideo(fastify, request, reply);
    if (!media) return;
    const { rows } = await fastify.pg.query(
      "SELECT * FROM user_media_subtitles WHERE user_id = $1 AND media_id = $2 ORDER BY created_at, id",
      [request.user.id, media.id],
    );
    return rows.map(serializePersonal);
  });

  fastify.post("/media/:id/subtitle-candidates/import", async (request, reply) => {
    const media = await accessibleVideo(fastify, request, reply);
    if (!media) return;
    const lookupId = String(request.body?.lookupId || "");
    if (!/^[0-9a-f-]{36}$/i.test(lookupId)) return reply.code(400).send({ error: "Invalid subtitle candidate" });
    const raw = await fastify.redis.get(`subtitle:lookup:${request.user.id}:${media.id}:${lookupId}`);
    if (!raw) return reply.code(410).send({ error: "Subtitle search expired. Search again." });
    const candidate = JSON.parse(raw);
    const extension = extname(candidate.title || "").toLowerCase();
    if (!FORMATS.has(extension)) return reply.code(400).send({ error: "Unsupported subtitle format" });
    const isAdmin = request.accessTier >= 100;
    const replaceId = request.body?.replaceId == null ? "" : String(request.body.replaceId);
    if (replaceId && (!isAdmin || !/^\d+$/.test(replaceId))) return reply.code(isAdmin ? 400 : 403).send({ error: isAdmin ? "Invalid subtitle track to replace" : "Administrator access required" });
    let replaced = null;
    if (replaceId) {
      const { rows } = await fastify.pg.query("SELECT * FROM media_subtitles WHERE id = $1 AND media_id = $2", [replaceId, media.id]);
      if (!rows.length) return reply.code(404).send({ error: "Subtitle track to replace was not found" });
      replaced = rows[0];
      if (subtitleLanguage(replaced.language) !== subtitleLanguage(candidate.language)) return reply.code(400).send({ error: "Choose a subtitle track with the same language" });
    }
    const lockKey = !isAdmin
      ? `subtitle:import:${request.user.id}:${media.id}:language:${subtitleLanguage(candidate.language)}`
      : `subtitle:import:shared:${media.id}:${replaceId ? `track:${replaceId}` : `provider:${candidate.providerFileId}`}`;
    const lockToken = randomUUID();
    const acquired = await fastify.redis.set(lockKey, lockToken, "EX", 120, "NX");
    if (!acquired) return reply.code(409).send({ error: "This subtitle is already being imported" });
    try {
    if (!isAdmin) {
      const { rows: available } = await fastify.pg.query(
        `SELECT language FROM media_subtitles WHERE media_id = $1
         UNION ALL SELECT language FROM user_media_subtitles WHERE media_id = $1 AND user_id = $2`,
        [media.id, request.user.id],
      );
      if (available.some((track) => subtitleLanguage(track.language) === subtitleLanguage(candidate.language))) {
        return reply.code(409).send({ error: "A subtitle in this language is already available", code: "SUBTITLE_LANGUAGE_EXISTS" });
      }
    }
    if (isAdmin) {
      const { rows: existing } = await fastify.pg.query(
        "SELECT * FROM media_subtitles WHERE media_id = $1 AND provider = 'subdl' AND provider_file_id = $2 ORDER BY id LIMIT 1",
        [media.id, candidate.providerFileId],
      );
      if (existing.length) {
        if (replaced && String(existing[0].id) !== String(replaced.id)) return reply.code(409).send({ error: "This SubDL subtitle is already saved as another track" });
        return serializeSubtitle(existing[0]);
      }
    }
    if (!apiKey) return reply.code(503).send({ error: "SubDL API key is not configured on the server", code: "SUBDL_NOT_CONFIGURED" });
    let bytes;
    try {
      bytes = await downloadSubdl({ apiKey, candidate, fetchImpl, maxBytes: MAX_BYTES });
    } catch (error) {
      if (error instanceof SubdlError) return reply.code(error.status).send({ error: error.message });
      return reply.code(502).send({ error: "Could not download subtitle" });
    }
    const directory = isAdmin ? join(dataDir, "subtitles", String(media.id)) : join(dataDir, "tmp", "subtitles");
    await mkdir(directory, { recursive: true });
    const fileId = randomUUID();
    const sourcePath = join(directory, `${fileId}${extension}`);
    const vttPath = join(directory, `${fileId}.vtt`);
    const relativeBase = isAdmin ? `subtitles/${media.id}/${fileId}` : `tmp/subtitles/${fileId}`;
    let saved = false;
    try {
      await writeFile(sourcePath, bytes);
      if (extension !== ".vtt") {
        await execFileAsync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", sourcePath, "-f", "webvtt", vttPath]);
      }
      const vtt = await readFile(vttPath, "utf8");
      if (!vtt.trimStart().startsWith("WEBVTT") || !vtt.includes("-->")) {
        throw new Error("Subtitle file has no valid cues");
      }
      if (!isAdmin) return {
        id: `temporary:${fileId}`, mediaId: media.id, language: candidate.language || "und", title: candidate.title,
        format: "vtt", hasAssStyling: false, temporary: true, vtt,
      };
      const assRelative = extension === ".ass" || extension === ".ssa" ? `${relativeBase}${extension}` : null;
      const values = [media.id, candidate.language || "und", candidate.title, extension.slice(1), Boolean(assRelative), `${relativeBase}.vtt`, assRelative, candidate.providerFileId];
      const result = replaced
        ? await fastify.pg.query(
          `UPDATE media_subtitles SET language = $2, title = $3, format = $4, has_ass_styling = $5,
           vtt_path = $6, ass_path = $7, provider = 'subdl', provider_file_id = $8,
           source_user_subtitle_id = NULL, updated_at = NOW() WHERE id = $9 AND media_id = $1 RETURNING *`,
          [...values, replaced.id],
        )
        : await fastify.pg.query(
          `INSERT INTO media_subtitles
           (media_id, stream_index, language, title, format, is_default, has_ass_styling, vtt_path, ass_path, provider, provider_file_id, updated_at)
           VALUES ($1, (SELECT COALESCE(MAX(stream_index), -1) + 1 FROM media_subtitles WHERE media_id = $1), $2, $3, $4, FALSE, $5, $6, $7, 'subdl', $8, NOW()) RETURNING *`,
          values,
        );
      saved = true;
      if (replaced) {
        for (const oldPath of [replaced.vtt_path, replaced.ass_path]) {
          if (oldPath && oldPath !== `${relativeBase}.vtt` && oldPath !== assRelative) await rm(join(dataDir, oldPath), { force: true }).catch(() => {});
        }
      }
      return reply.code(replaced ? 200 : 201).send(serializeSubtitle(result.rows[0]));
    } catch (error) {
      request.log.warn({ err: error, mediaId: media.id }, "subtitle import failed");
      return reply.code(422).send({ error: "Could not import this subtitle" });
    } finally {
      if (!isAdmin || !saved) {
        await rm(sourcePath, { force: true }).catch(() => {});
        if (vttPath !== sourcePath) await rm(vttPath, { force: true }).catch(() => {});
      } else if (extension === ".srt") {
        await rm(sourcePath, { force: true }).catch(() => {});
      }
    }
    } finally {
      await fastify.redis.eval(
        "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end",
        1, lockKey, lockToken,
      ).catch(() => {});
    }
  });

  fastify.post("/media/:id/my-subtitles/:subtitleId/promote", async (request, reply) => {
    if (request.accessTier < 100) return reply.code(403).send({ error: "Administrator access required" });
    const media = await accessibleVideo(fastify, request, reply);
    if (!media) return;
    if (!/^\d+$/.test(String(request.params.subtitleId))) return reply.code(404).send({ error: "Subtitle not found" });
    const { rows } = await fastify.pg.query(
      "SELECT * FROM user_media_subtitles WHERE id = $1 AND user_id = $2 AND media_id = $3",
      [request.params.subtitleId, request.user.id, media.id],
    );
    const personal = rows[0];
    if (!personal) return reply.code(404).send({ error: "Subtitle not found" });
    const replaceId = request.body?.replaceId == null ? "" : String(request.body.replaceId);
    if (replaceId && !/^\d+$/.test(replaceId)) return reply.code(400).send({ error: "Invalid subtitle track to replace" });
    let replaced = null;
    if (replaceId) {
      const { rows: targets } = await fastify.pg.query(
        "SELECT * FROM media_subtitles WHERE id = $1 AND media_id = $2",
        [replaceId, media.id],
      );
      if (!targets.length) return reply.code(404).send({ error: "Subtitle track to replace was not found" });
      replaced = targets[0];
      if (subtitleLanguage(replaced.language) !== subtitleLanguage(personal.language)) {
        return reply.code(400).send({ error: "Choose a subtitle track with the same language" });
      }
    }
    const { rows: shared } = await fastify.pg.query("SELECT * FROM media_subtitles WHERE source_user_subtitle_id = $1", [personal.id]);
    if (shared.length) {
      if (replaced && String(shared[0].id) !== String(replaced.id)) return reply.code(409).send({ error: "This subtitle is already shared as another track" });
      return serializeSubtitle(shared[0]);
    }
    const base = randomUUID();
    const directory = join(dataDir, "subtitles", String(media.id));
    await mkdir(directory, { recursive: true });
    const vttRelative = `subtitles/${media.id}/${base}.vtt`;
    const assRelative = personal.ass_path ? `subtitles/${media.id}/${base}.${personal.format}` : null;
    try {
      await copyFile(join(dataDir, personal.vtt_path), join(dataDir, vttRelative));
      if (assRelative) await copyFile(join(dataDir, personal.ass_path), join(dataDir, assRelative));
      const result = replaced
        ? await fastify.pg.query(
          `UPDATE media_subtitles SET language = $3, title = $4, format = $5, has_ass_styling = $6,
           vtt_path = $7, ass_path = $8, source_user_subtitle_id = $9, updated_at = NOW()
           WHERE id = $1 AND media_id = $2 RETURNING *`,
          [replaced.id, media.id, personal.language, personal.title, personal.format, personal.has_ass_styling, vttRelative, assRelative, personal.id],
        )
        : await fastify.pg.query(
          `INSERT INTO media_subtitles (media_id, stream_index, language, title, format, is_default, has_ass_styling, vtt_path, ass_path, source_user_subtitle_id, updated_at)
           VALUES ($1, (SELECT COALESCE(MAX(stream_index), -1) + 1 FROM media_subtitles WHERE media_id = $1), $2, $3, $4, FALSE, $5, $6, $7, $8, NOW()) RETURNING *`,
          [media.id, personal.language, personal.title, personal.format, personal.has_ass_styling, vttRelative, assRelative, personal.id],
        );
      if (replaced) {
        for (const oldPath of [replaced.vtt_path, replaced.ass_path]) {
          if (oldPath && oldPath !== vttRelative && oldPath !== assRelative) await rm(join(dataDir, oldPath), { force: true }).catch(() => {});
        }
      }
      return reply.code(replaced ? 200 : 201).send(serializeSubtitle(result.rows[0]));
    } catch (error) {
      await rm(join(dataDir, vttRelative), { force: true }).catch(() => {});
      if (assRelative) await rm(join(dataDir, assRelative), { force: true }).catch(() => {});
      request.log.warn({ err: error, mediaId: media.id }, "subtitle promotion failed");
      return reply.code(500).send({ error: "Could not share subtitle" });
    }
  });

  for (const format of ["vtt", "ass"]) {
    fastify.get(`/media/:id/my-subtitles/:subtitleId/${format}`, async (request, reply) => {
      const media = await accessibleVideo(fastify, request, reply);
      if (!media) return;
      if (!/^\d+$/.test(String(request.params.subtitleId))) return reply.code(404).send({ error: "Subtitle not found" });
      const { rows } = await fastify.pg.query(
        "SELECT * FROM user_media_subtitles WHERE id = $1 AND user_id = $2 AND media_id = $3",
        [request.params.subtitleId, request.user.id, media.id],
      );
      const relative = rows[0]?.[`${format}_path`];
      if (!relative) return reply.code(404).send({ error: "Subtitle not found" });
      const path = join(dataDir, relative);
      try { await stat(path); } catch { return reply.code(404).send({ error: "Subtitle file missing" }); }
      reply.header("Content-Type", format === "vtt" ? "text/vtt; charset=utf-8" : "text/plain; charset=utf-8");
      reply.header("Cache-Control", "private, no-store");
      return reply.send(createReadStream(path));
    });
  }
}

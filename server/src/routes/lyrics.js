import { LyricsValidationError, normalizeWhisperLyrics, upsertUploadedLyrics } from "../lyrics.js";
import {
  LrclibProviderError,
  normalizeLyricsIdentity,
  parseLrcToSegments,
  resolveLrclibLyrics,
} from "../lrclib.js";
import { ACCESSIBLE_CATEGORY_IDS_SQL } from "../category-access.js";

const ACCESSIBLE_MEDIA_SQL = `
  ${ACCESSIBLE_CATEGORY_IDS_SQL}
  SELECT
    m.id AS media_id,
    m.title,
    m.artists,
    m.duration,
    m.mime_type,
    c.name AS category_name,
    parent_c.name AS parent_category_name,
    ml.language,
    ml.segments,
    ml.source AS lyrics_source,
    ml.lookup_title,
    ml.lookup_artists,
    ml.updated_at
  FROM media_assets m
  JOIN accessible_categories ac ON ac.id = m.category_id
  JOIN categories c ON c.id = m.category_id
  LEFT JOIN categories parent_c ON parent_c.id = c.parent_id
  LEFT JOIN media_lyrics ml ON ml.media_id = m.id
  WHERE m.id = $2
`;

function serializeLyrics(row) {
  return {
    mediaId: Number(row.media_id ?? row.id),
    language: row.language,
    segments: row.segments,
    updatedAt: row.updated_at,
  };
}

function isCurrentProviderRow(row, title, artists) {
  return row.lyrics_source === "lrclib"
    && normalizeLyricsIdentity(row.lookup_title) === normalizeLyricsIdentity(title)
    && normalizeLyricsIdentity(row.lookup_artists) === normalizeLyricsIdentity(artists);
}

async function persistLrclibLyrics(pg, row, lyrics, title, artists) {
  const mediaId = Number(row.media_id ?? row.id);
  if (!pg?.query) {
    return {
      mediaId,
      language: lyrics.language,
      segments: lyrics.segments,
      source: "lrclib",
      updatedAt: row.updated_at ?? new Date().toISOString(),
    };
  }
  const { rows } = await pg.query(
    `INSERT INTO media_lyrics (
       media_id, language, segments, source, lookup_title, lookup_artists
     ) VALUES ($1, $2, $3::jsonb, 'lrclib', $4, $5)
     ON CONFLICT (media_id) DO UPDATE
     SET language = EXCLUDED.language,
         segments = EXCLUDED.segments,
         source = 'lrclib',
         lookup_title = EXCLUDED.lookup_title,
         lookup_artists = EXCLUDED.lookup_artists,
         updated_at = NOW()
     WHERE media_lyrics.source = 'lrclib'
     RETURNING media_id, language, segments, source, updated_at`,
    [mediaId, lyrics.language, JSON.stringify(lyrics.segments), title, artists]
  );
  if (rows.length > 0) return serializeLyrics(rows[0]);

  const { rows: currentRows } = await pg.query(
    "SELECT media_id, language, segments, source, updated_at FROM media_lyrics WHERE media_id = $1",
    [mediaId]
  );
  return currentRows.length > 0 ? serializeLyrics(currentRows[0]) : null;
}

export async function resolveMediaLyrics(row, options = {}) {
  const title = typeof row.title === "string" ? row.title.trim() : "";
  const artists = typeof row.artists === "string" ? row.artists.trim() : "";

  // If lyrics already exist and match current track, return them permanently.
  // 7-day validation cycle is eliminated to preserve translations and user edits.
  if (row.segments) {
    const isProviderSource = row.lyrics_source === "lrclib";
    if (!isProviderSource || isCurrentProviderRow(row, title, artists)) {
      return serializeLyrics(row);
    }
  }

  if (!row.mime_type?.startsWith("audio/") || !title || !artists) {
    if (row.lyrics_source === "lrclib") {
      await options.pg?.query?.("DELETE FROM media_lyrics WHERE media_id = $1 AND source = 'lrclib'", [row.media_id]);
    }
    return null;
  }

  const isCurrent = isCurrentProviderRow(row, title, artists);
  const hasExistingSegments = Boolean(row.segments && isCurrent);

  let lyrics;
  try {
    lyrics = await resolveLrclibLyrics({
      ...options,
      artist: artists,
      song: title,
      duration: row.duration,
    });
  } catch (error) {
    if (hasExistingSegments && error instanceof LrclibProviderError) {
      options.log?.warn?.({ err: error, mediaId: row.media_id }, "LRCLIB lookup failed; retaining existing lyrics");
      return serializeLyrics(row);
    }
    throw error;
  }

  if (!lyrics) {
    if (hasExistingSegments) {
      await options.pg?.query?.(
        "UPDATE media_lyrics SET updated_at = NOW() WHERE media_id = $1 AND source = 'lrclib'",
        [row.media_id]
      );
      return serializeLyrics(row);
    }

    if (row.lyrics_source === "lrclib") {
      await options.pg?.query?.("DELETE FROM media_lyrics WHERE media_id = $1 AND source = 'lrclib'", [row.media_id]);
    }
    return null;
  }

  return persistLrclibLyrics(options.pg, row, lyrics, title, artists);
}

export async function ensureAudioLrclibLyrics(row, options = {}) {
  const mediaId = Number(row.media_id ?? row.id);
  const title = typeof row.title === "string" ? row.title.trim() : "";
  let artists = typeof row.artists === "string" ? row.artists.trim() : "";

  // Infer artists from category if not explicitly set on track
  if (!artists && typeof row.parent_category_name === "string" && row.parent_category_name.trim()) {
    artists = row.parent_category_name.trim();
  } else if (!artists && typeof row.category_name === "string" && row.category_name.trim()) {
    artists = row.category_name.trim();
  }

  // If track already has lyrics segments (uploaded, translated, or prior lrclib fetch), respect and keep them
  if (Array.isArray(row.segments) && row.segments.length > 0) {
    return serializeLyrics({ ...row, media_id: mediaId });
  }

  // Always query lrclib.net first for audio tracks
  if (title) {
    let queryArtist = artists;
    let querySong = title;
    if (!queryArtist && title.includes(" - ")) {
      const parts = title.split(" - ");
      queryArtist = parts[0].trim();
      querySong = parts.slice(1).join(" - ").trim();
    }

    try {
      const lrclibLyrics = await resolveLrclibLyrics({
        ...options,
        artist: queryArtist,
        song: querySong,
        duration: row.duration,
      });

      if (lrclibLyrics && Array.isArray(lrclibLyrics.segments) && lrclibLyrics.segments.length > 0) {
        const persisted = await persistLrclibLyrics(
          options.pg,
          { ...row, media_id: mediaId },
          lrclibLyrics,
          querySong,
          queryArtist
        );
        return persisted;
      }
    } catch (err) {
      options.log?.warn?.({ err, mediaId }, "Failed to fetch lyrics from LRCLIB before translating");
    }
  }

  // Fallback: If LRCLIB had no match or was unreachable, but we already have segments (e.g. from prior translation)
  if (Array.isArray(row.segments) && row.segments.length > 0) {
    const cleanSegments = row.segments.map((seg) => ({
      start: seg.start,
      end: seg.end,
      text: seg.text,
    }));
    return {
      mediaId,
      language: row.language,
      segments: cleanSegments,
      updatedAt: row.updated_at,
    };
  }

  return null;
}

async function sendMissingMedia(fastify, reply, mediaId) {
  const { rowCount } = await fastify.pg.query("SELECT 1 FROM media_assets WHERE id = $1", [mediaId]);
  if (rowCount === 0) return reply.code(404).send({ error: "Media not found" });
  return reply.code(403).send({ error: "Access denied" });
}

export default async function lyricsRoutes(fastify) {
  fastify.get("/media/:id/lyrics", async (request, reply) => {
    const { rows } = await fastify.pg.query(ACCESSIBLE_MEDIA_SQL, [request.accessTier, request.params.id]);
    if (rows.length === 0) return sendMissingMedia(fastify, reply, request.params.id);

    try {
      const lyrics = await resolveMediaLyrics(rows[0], {
        pg: fastify.pg,
        redis: fastify.redis,
        log: request.log,
      });
      if (!lyrics) return reply.code(404).send({ error: "Lyrics not found" });
      return lyrics;
    } catch (error) {
      if (!(error instanceof LrclibProviderError)) throw error;

      request.log.warn({ err: error, mediaId: request.params.id }, "LRCLIB lookup failed");
      if (error.kind === "rate-limit") {
        if (error.retryAfter != null) reply.header("Retry-After", error.retryAfter);
        return reply.code(503).send({ error: "Lyrics provider rate limited" });
      }
      return reply.code(502).send({ error: "Lyrics provider unavailable" });
    }
  });

  fastify.put("/media/:id/lyrics", async (request, reply) => {
    if (request.accessTier < 100) {
      return reply.code(403).send({ error: "Insufficient tier" });
    }

    const { rows } = await fastify.pg.query(ACCESSIBLE_MEDIA_SQL, [request.accessTier, request.params.id]);
    if (rows.length === 0) return sendMissingMedia(fastify, reply, request.params.id);

    let payload = request.body;
    if (typeof payload?.lrcText === "string") {
      const parsed = parseLrcToSegments(payload.lrcText, rows[0].duration);
      payload = {
        language: payload.language || rows[0].language || null,
        segments: parsed,
      };
    }

    let lyrics;
    try {
      lyrics = normalizeWhisperLyrics(payload);
    } catch (error) {
      if (error instanceof LyricsValidationError) {
        return reply.code(400).send({ error: error.message });
      }
      throw error;
    }

    const row = await upsertUploadedLyrics(fastify.pg, request.params.id, lyrics, request.body?.source);
    return serializeLyrics(row);
  });

  fastify.post("/media/:id/lyrics/fetch", async (request, reply) => {
    if (request.accessTier < 100) {
      return reply.code(403).send({ error: "Insufficient tier" });
    }

    const { rows } = await fastify.pg.query(ACCESSIBLE_MEDIA_SQL, [request.accessTier, request.params.id]);
    if (rows.length === 0) return sendMissingMedia(fastify, reply, request.params.id);

    const row = rows[0];
    const title = typeof row.title === "string" ? row.title.trim() : "";
    let artists = typeof row.artists === "string" ? row.artists.trim() : "";
    if (!artists && typeof row.parent_category_name === "string" && row.parent_category_name.trim()) {
      artists = row.parent_category_name.trim();
    } else if (!artists && typeof row.category_name === "string" && row.category_name.trim()) {
      artists = row.category_name.trim();
    }

    if (!row.mime_type?.startsWith("audio/") || !title) {
      return reply.code(400).send({ error: "Media is not an audio track with a valid title" });
    }

    let queryArtist = artists;
    let querySong = title;
    if (!queryArtist && title.includes(" - ")) {
      const parts = title.split(" - ");
      queryArtist = parts[0].trim();
      querySong = parts.slice(1).join(" - ").trim();
    }

    let lyrics;
    try {
      lyrics = await resolveLrclibLyrics({
        artist: queryArtist,
        song: querySong,
        duration: row.duration,
        redis: fastify.redis,
        log: request.log,
      });
    } catch (error) {
      if (error instanceof LrclibProviderError) {
        return reply.code(502).send({ error: `LRCLIB error: ${error.message}` });
      }
      throw error;
    }

    if (!lyrics || !Array.isArray(lyrics.segments) || lyrics.segments.length === 0) {
      return reply.code(404).send({ error: "Lirik tidak ditemukan di LRCLIB untuk lagu ini" });
    }

    // Preserve translations where text matches
    let segmentsToSave = lyrics.segments;
    if (Array.isArray(row.segments) && row.segments.length > 0) {
      const existingTransMap = new Map();
      row.segments.forEach((s) => {
        if (s.text && s.translation) {
          existingTransMap.set(s.text.toLowerCase().trim(), s.translation);
        }
      });
      segmentsToSave = lyrics.segments.map((s) => {
        const trans = existingTransMap.get(s.text.toLowerCase().trim());
        return trans ? { ...s, translation: trans } : s;
      });
    }

    const persisted = await persistLrclibLyrics(
      fastify.pg,
      row,
      { ...lyrics, segments: segmentsToSave },
      querySong,
      queryArtist
    );
    return persisted;
  });

  fastify.delete("/media/:id/lyrics", async (request, reply) => {
    if (request.accessTier < 100) {
      return reply.code(403).send({ error: "Insufficient tier" });
    }

    const { rows } = await fastify.pg.query(ACCESSIBLE_MEDIA_SQL, [request.accessTier, request.params.id]);
    if (rows.length === 0) return sendMissingMedia(fastify, reply, request.params.id);

    const { rowCount } = await fastify.pg.query("DELETE FROM media_lyrics WHERE media_id = $1", [request.params.id]);
    if (rowCount === 0) return reply.code(404).send({ error: "Lyrics not found" });
    return reply.code(204).send();
  });

  fastify.post("/media/:id/lyrics/translate", async (request, reply) => {
    if (request.accessTier < 100) {
      return reply.code(403).send({ error: "Insufficient tier" });
    }

    const gasUrl = process.env.TRANSLATOR_GAS_URL;
    const adminSecret = process.env.TRANSLATOR_ADMIN_SECRET || process.env.TRANSLATE_ADMIN_SECRET || "pfs_admin_secret_key_123";
    if (!gasUrl) {
      return reply.code(400).send({ error: "TRANSLATOR_GAS_URL is not configured" });
    }

    const { rows } = await fastify.pg.query(ACCESSIBLE_MEDIA_SQL, [request.accessTier, request.params.id]);
    if (rows.length === 0) return sendMissingMedia(fastify, reply, request.params.id);

    const existingLyrics = await ensureAudioLrclibLyrics(rows[0], {
      pg: fastify.pg,
      redis: fastify.redis,
      log: request.log,
    });
    if (!existingLyrics || !Array.isArray(existingLyrics.segments) || existingLyrics.segments.length === 0) {
      return reply.code(404).send({ error: "No lyrics available on LRCLIB to translate" });
    }

    const targetLang = (request.body?.targetLang || "id").trim().toLowerCase();
    let sourceLang = (existingLyrics.language || "").trim().toLowerCase();
    const codeMap = { eng: "en", ind: "id", jpn: "ja", kor: "ko", spa: "es", fra: "fr", deu: "de", zho: "zh" };
    if (codeMap[sourceLang]) sourceLang = codeMap[sourceLang];
    if (sourceLang === targetLang || sourceLang === "und") {
      sourceLang = "";
    }

    let gasResponse;
    try {
      gasResponse = await fetch(gasUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adminSecret,
          type: "lyrics",
          targetLang,
          sourceLang,
          segments: existingLyrics.segments,
        }),
      });
    } catch (fetchErr) {
      return reply.code(502).send({ error: `Failed to connect to translator: ${fetchErr.message}` });
    }

    if (!gasResponse.ok) {
      const errText = await gasResponse.text().catch(() => "");
      return reply.code(502).send({ error: `Translation service failed: ${gasResponse.status} ${errText}` });
    }

    const gasResult = await gasResponse.json().catch(() => ({}));
    if (!Array.isArray(gasResult.segments)) {
      return reply.code(502).send({ error: gasResult.error || "Translation returned invalid format" });
    }

    const mergedSegments = existingLyrics.segments.map((originalSegment, idx) => {
      const translatedSegment = gasResult.segments[idx];
      return {
        start: originalSegment.start,
        end: originalSegment.end,
        text: originalSegment.text,
        translation: translatedSegment?.text || "",
      };
    });

    const { rows: updatedRows } = await fastify.pg.query(
      `INSERT INTO media_lyrics (
         media_id, language, segments, source, updated_at
       ) VALUES ($1, $2, $3::jsonb, 'translated', NOW())
       ON CONFLICT (media_id) DO UPDATE
       SET language = EXCLUDED.language,
           segments = EXCLUDED.segments,
           source = 'translated',
           updated_at = NOW()
       RETURNING media_id, language, segments, updated_at`,
      [request.params.id, targetLang, JSON.stringify(mergedSegments)]
    );

    return serializeLyrics(updatedRows[0]);
  });
}

import { enqueueScheduledVideoHigh, URGENT_ENCODING_STREAM } from "./encoding-queue.js";
import { stat } from "fs/promises";
import { join } from "path";

export async function backfillOriginalPlayback({ dataDir, pg, redis, log }) {
  let afterId = 0;
  let queued = 0;
  while (true) {
    const { rows } = await pg.query(
      `SELECT m.id, m.source_version, h.status AS high_status, o.status AS original_status,
              o.file_path AS original_path
       FROM media_assets m
       LEFT JOIN media_encoding_variants h ON h.media_id = m.id AND h.source_version = m.source_version AND h.quality = 'high'
       LEFT JOIN media_encoding_variants o ON o.media_id = m.id AND o.source_version = m.source_version AND o.quality = 'ori'
       WHERE m.id > $1 AND m.mime_type LIKE 'video/%' AND m.file_path <> ''
       ORDER BY m.id LIMIT 100`,
      [afterId]
    );
    if (!rows.length) return queued;
    for (const row of rows) {
      afterId = Number(row.id);
      try {
        if (row.original_status === "ready") {
          const file = row.original_path ? await stat(join(dataDir, row.original_path)).catch(() => null) : null;
          if (file?.isFile() && file.size > 0) continue;
          await pg.query(
            `UPDATE media_encoding_variants SET status = 'queued', last_error = 'Browser-safe original missing', updated_at = NOW()
             WHERE media_id = $1 AND source_version = $2 AND quality = 'ori' AND status = 'ready'`,
            [row.id, row.source_version]
          );
        }
        if (row.original_status === "processing") {
          const recovered = await pg.query(
            `UPDATE media_encoding_variants SET status = 'queued', updated_at = NOW()
             WHERE media_id = $1 AND source_version = $2 AND quality = 'ori'
               AND status = 'processing' AND updated_at < NOW() - INTERVAL '1 hour' RETURNING id`,
            [row.id, row.source_version]
          );
          if (!recovered.rows.length) continue;
        }
        if (["ready", "skipped"].includes(row.high_status) && row.original_status !== "failed") {
          await redis.xadd(URGENT_ENCODING_STREAM, "*", "mediaId", String(row.id),
            "sourceVersion", String(row.source_version), "quality", "high");
          queued += 1;
        } else if (!row.high_status || row.high_status === "queued") {
          if (await enqueueScheduledVideoHigh({ pg, redis, mediaId: row.id,
            sourceVersion: row.source_version })) queued += 1;
        }
      } catch (error) {
        log?.warn?.({ err: error, mediaId: row.id }, "could not backfill browser-safe original");
      }
    }
  }
}

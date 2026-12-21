import { join } from "path";
import { enqueueEncodingQuality } from "./encoding-queue.js";
import { probeSource } from "./encoding-worker.js";

// Older 1080p uploads can have HIGH=skipped because the former policy only
// considered sources taller than 1080p. Probe those originals once and queue
// only files whose decoded video actually reaches the HIGH tier.
export async function backfillSkippedHighVideos({ dataDir, log, pg, redis, probe = probeSource, enqueue = enqueueEncodingQuality }) {
  let afterId = 0;
  let queued = 0;
  while (true) {
    const { rows } = await pg.query(
      `SELECT m.id, m.file_path, m.source_version
       FROM media_assets m
       JOIN media_encoding_variants v ON v.media_id = m.id AND v.source_version = m.source_version
       WHERE m.id > $1 AND m.mime_type LIKE 'video/%'
         AND v.quality = 'high' AND v.status = 'skipped'
       ORDER BY m.id LIMIT 100`,
      [afterId]
    );
    if (!rows.length) return queued;
    for (const row of rows) {
      afterId = Number(row.id);
      try {
        const source = await probe(join(dataDir, row.file_path));
        if (source.height < 1080) continue;
        if (await enqueue({ pg, redis, mediaId: row.id, sourceVersion: row.source_version, quality: "high", ensureQueued: true })) queued += 1;
      } catch (error) {
        log?.warn?.({ err: error, mediaId: row.id }, "could not inspect skipped HIGH video");
      }
    }
  }
}

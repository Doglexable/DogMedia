import { realpath, stat } from "fs/promises";
import { isAbsolute, resolve, sep } from "path";
import { enqueueEncodingQuality } from "./encoding-queue.js";

export function createEncodingAvailability({ dataDir, pg, redis, log, ttlMs = 15_000 }) {
  const root = resolve(dataDir);
  const realRoot = realpath(root).catch(() => root);
  const healthy = new Map();

  async function check({ mediaId, sourceVersion, quality, filePath }, { force = false, repair = true } = {}) {
    const key = `${mediaId}:${sourceVersion}:${quality}:${filePath}`;
    if (!force && (healthy.get(key) || 0) > Date.now()) return true;
    let valid = false;
    if (typeof filePath === "string" && filePath && !isAbsolute(filePath)) {
      const absolute = resolve(root, filePath);
      if (absolute.startsWith(`${root}${sep}`)) {
        try {
          const actual = await realpath(absolute);
          if (actual.startsWith(`${await realRoot}${sep}`)) {
            const details = await stat(actual);
            valid = details.isFile() && details.size > 0;
          }
        } catch {
          // Missing files are repaired below.
        }
      }
    }
    if (valid) {
      healthy.set(key, Date.now() + ttlMs);
      if (healthy.size > 10_000) healthy.clear();
      return true;
    }
    healthy.delete(key);
    if (repair && quality !== "ori") {
      const result = await pg.query(
        `UPDATE media_encoding_variants SET status = 'failed', last_error = 'Encoded file missing or empty', updated_at = NOW()
         WHERE media_id = $1 AND source_version = $2 AND quality = $3 AND status = 'ready'`,
        [mediaId, sourceVersion, quality]
      );
      if (result.rowCount) {
        log?.warn?.({ mediaId, sourceVersion, quality }, "ready encoding file is unavailable; requeueing");
        await enqueueEncodingQuality({ pg, redis, mediaId, sourceVersion, quality });
      }
    }
    return false;
  }

  return { check };
}

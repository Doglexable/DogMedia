import pg from "pg";
import Redis from "ioredis";
import { hostname } from "os";
import { runEncodingWorker } from "./encoding-worker.js";
import { backfillSkippedHighVideos } from "./encoding-backfill.js";
import { backfillOriginalPlayback } from "./original-playback-backfill.js";
import { runMusicReelWorker } from "./music-reel-worker.js";
import { runMediaFinalizationWorker } from "./media-finalization-worker.js";
import { runUploadCompletionWorker } from "./upload-completion-worker.js";
import { startOrphanMediaCleanupScheduler } from "./media-cleanup.js";
import { startMusicReelCleanupScheduler } from "./music-reel-cleanup.js";

const dataDir = process.env.DATA_DIR || "data";
const concurrency = Math.max(1, Number.parseInt(process.env.ENCODING_CONCURRENCY || "1", 10));
const scheduleEnabled = process.env.ENCODING_SCHEDULE_ENABLED !== "false";
const parsedScheduleHour = Number.parseInt(process.env.ENCODING_SCHEDULE_HOUR || "0", 10);
const parsedScheduleEndHour = Number.parseInt(process.env.ENCODING_SCHEDULE_END_HOUR || "5", 10);
const scheduleHour = scheduleEnabled && Number.isInteger(parsedScheduleHour) && parsedScheduleHour >= 0 && parsedScheduleHour <= 23
  ? parsedScheduleHour
  : scheduleEnabled ? 0 : null;
const scheduleEndHour = Number.isInteger(parsedScheduleEndHour) && parsedScheduleEndHour >= 0 && parsedScheduleEndHour <= 23
  ? parsedScheduleEndHour
  : 5;
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL || "postgres://pfs:pfs_secret@localhost:5432/pfs" });
const controller = new AbortController();
const workers = Array.from({ length: concurrency }, (_, index) => {
  const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379");
  return { redis, promise: runEncodingWorker({
    dataDir, pg: pool, redis, signal: controller.signal,
    consumer: `${hostname()}-${process.pid}-${index}`,
    scheduleEndHour,
    scheduleHour,
    log: console,
  }) };
});
const reelRedis = new Redis(process.env.REDIS_URL || "redis://localhost:6379");
const reelWorker = {
  redis: reelRedis,
  promise: runMusicReelWorker({
    dataDir, pg: pool, redis: reelRedis, signal: controller.signal,
    consumer: `${hostname()}-${process.pid}-music-reels`, log: console,
  }),
};
workers.push(reelWorker);
const highBackfill = backfillSkippedHighVideos({
  dataDir, log: console, pg: pool, redis: workers[0].redis,
}).then((queued) => {
  if (queued) console.info(`Queued HIGH renditions for ${queued} existing 1080p videos`);
}).catch((error) => console.error("Skipped HIGH video backfill failed", error));
const originalBackfill = backfillOriginalPlayback({ dataDir, pg: pool, redis: workers[0].redis, log: console })
  .then((queued) => {
    if (queued) console.info(`Queued browser-safe original preparation for ${queued} videos`);
  })
  .catch((error) => console.error("Browser-safe original backfill failed", error));
const finalizationRedis = new Redis(process.env.REDIS_URL || "redis://localhost:6379");
workers.push({
  redis: finalizationRedis,
  promise: runMediaFinalizationWorker({
    dataDir, pg: pool, redis: finalizationRedis, signal: controller.signal,
    consumer: `${hostname()}-${process.pid}-media-finalization`, log: console,
  }),
});
const uploadCompletionRedis = new Redis(process.env.REDIS_URL || "redis://localhost:6379");
workers.push({
  redis: uploadCompletionRedis,
  promise: runUploadCompletionWorker({
    fastify: { pg: pool, redis: uploadCompletionRedis },
    redis: uploadCompletionRedis,
    signal: controller.signal,
    consumer: `${hostname()}-${process.pid}-upload-completion`,
    log: console,
  }),
});

const orphanCleanup = startOrphanMediaCleanupScheduler({
  dataDir,
  log: console,
  pg: pool,
});
const reelCleanup = startMusicReelCleanupScheduler({
  dataDir,
  log: console,
  pg: pool,
});

async function shutdown() {
  controller.abort();
  orphanCleanup?.stop();
  reelCleanup?.stop();
  await Promise.all(workers.map(({ redis }) => redis.quit().catch(() => {})));
  await pool.end();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
await Promise.all([highBackfill, originalBackfill, ...workers.map(({ promise }) => promise)]);

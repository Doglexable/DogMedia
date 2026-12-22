import { mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_ENCODING_ATTEMPTS,
  getMessageDeliveryAttempts,
  processEncodingJob,
  runEncodingWorker,
} from "./encoding-worker.js";

describe("encoding worker retry and failure handling", () => {
  it("reclaims an interrupted urgent quality job after a worker restart", async () => {
    const controller = new AbortController();
    const processJob = vi.fn().mockResolvedValue({ created: 1 });
    const redis = {
      xgroup: vi.fn().mockResolvedValue("OK"),
      xautoclaim: vi.fn().mockResolvedValueOnce([
        "0-0", [["interrupted-low", ["mediaId", "277", "sourceVersion", "1", "quality", "low"]]],
      ]),
      xlen: vi.fn().mockResolvedValue(0),
      xreadgroup: vi.fn(),
      xack: vi.fn().mockImplementation(async () => { controller.abort(); return 1; }),
    };
    await runEncodingWorker({ consumer: "replacement-worker", dataDir: "/media", pg: { query: vi.fn() },
      processJob, redis, signal: controller.signal });
    expect(processJob).toHaveBeenCalledWith(expect.objectContaining({ mediaId: 277, sourceVersion: 1, quality: "low" }));
    expect(redis.xack).toHaveBeenCalledWith("media:encoding:urgent", "media-encoders-urgent", "interrupted-low");
    expect(redis.xreadgroup).not.toHaveBeenCalled();
  });

  it("creates a playable MED video with audio when a 720p source requests HIGH", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "encoding-video-fallback-"));
    const queries = [];
    const pg = { query: vi.fn(async (sql, params) => {
      queries.push({ sql, params });
      if (sql.includes("SELECT id, category_id, file_path")) {
        return { rows: [{ id: 276, category_id: 13, file_path: "13/276.mp4", mime_type: "video/mp4", source_version: 1 }] };
      }
      if (sql.includes("SELECT quality, status")) return { rows: [{ quality: "high", status: "queued" }] };
      if (sql.includes("SELECT source_version FROM media_assets")) return { rows: [{ source_version: 1 }] };
      return { rows: [], rowCount: 1 };
    }) };
    const probeSourceImpl = vi.fn()
      .mockResolvedValueOnce({ hasVideo: true, hasAudio: true, height: 720, bitrate: 413_000, videoBitrate: 210_000, audioBitrate: 192_000, duration: 4.87 })
      .mockResolvedValueOnce({ hasVideo: true, hasAudio: true, height: 720, duration: 4.8 });
    const runFfmpegImpl = vi.fn(async ({ args }) => {
      expect(args).toContain("0:a:0?");
      await writeFile(args.at(-1), "video-with-audio");
    });
    try {
      const result = await processEncodingJob({ dataDir, mediaId: 276, pg, sourceVersion: 1, quality: "high", probeSourceImpl, runFfmpegImpl });
      expect(result).toEqual({ created: 1, skipped: 1 });
      expect(queries.some(({ sql, params }) => sql.includes("playback_status = 'ready'") && params?.[0] === 276)).toBe(true);
      expect(queries.some(({ sql, params }) => sql.includes("INSERT INTO media_encoding_variants") && params?.includes("med"))).toBe(true);
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("encodes low-bitrate audio into a playable low rendition", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "encoding-low-audio-"));
    const queries = [];
    const pg = { query: vi.fn(async (sql, params) => {
      queries.push({ sql, params });
      if (sql.includes("SELECT id, category_id, file_path")) {
        return { rows: [{ id: 7, category_id: 2, file_path: "2/7.mp3", mime_type: "audio/mpeg", source_version: 1 }] };
      }
      if (sql.includes("SELECT quality, status")) return { rows: [{ quality: "low", status: "queued" }] };
      if (sql.includes("SELECT source_version FROM media_assets")) return { rows: [{ source_version: 1 }] };
      return { rows: [], rowCount: 1 };
    }) };
    const probeSourceImpl = vi.fn()
      .mockResolvedValueOnce({ hasAudio: true, bitrate: 64_000, audioBitrate: 64_000, duration: 60 })
      .mockResolvedValueOnce({ hasAudio: true, bitrate: 64_000, duration: 60 });
    const runFfmpegImpl = vi.fn(async ({ args }) => {
      expect(args).toContain("64000");
      await writeFile(args.at(-1), "encoded-audio");
    });
    try {
      const result = await processEncodingJob({ dataDir, mediaId: 7, pg, sourceVersion: 1, quality: "high", probeSourceImpl, runFfmpegImpl });
      expect(result.created).toBe(1);
      expect(result.skipped).toBe(1);
      expect(queries.some(({ sql }) => sql.includes("INSERT INTO media_encoding_variants"))).toBe(true);
      expect(queries.some(({ params }) => params?.includes("ready"))).toBe(true);
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("resolves message delivery attempts via fields or xpending", async () => {
    const redis = {
      xpending: vi.fn().mockResolvedValue([["msg-1", "consumer-1", 1000, 3]]),
    };

    await expect(
      getMessageDeliveryAttempts({ fields: { attempts: "2" }, messageId: "msg-1", redis })
    ).resolves.toBe(2);

    await expect(
      getMessageDeliveryAttempts({ fields: {}, messageId: "msg-1", redis })
    ).resolves.toBe(3);
    expect(redis.xpending).toHaveBeenCalledWith(
      "media:encoding", "media-encoders", "msg-1", "msg-1", 1
    );

    redis.xpending.mockRejectedValueOnce(new Error("Redis error"));
    await expect(
      getMessageDeliveryAttempts({ fields: {}, messageId: "msg-1", redis })
    ).resolves.toBe(1);

    await expect(
      getMessageDeliveryAttempts({ fields: {}, messageId: "msg-1", redis: {} })
    ).resolves.toBe(1);
  });

  it("rejects when probeSource fails on missing or unreadable source file", async () => {
    const pg = {
      query: vi.fn().mockResolvedValue({
        rows: [{
          id: 42,
          category_id: 1,
          file_path: "missing/file.mp4",
          mime_type: "video/mp4",
          source_version: 1,
        }],
      }),
    };
    const probeSourceImpl = vi.fn().mockRejectedValue(new Error("ENOENT: file not found"));

    await expect(processEncodingJob({
      dataDir: "/media",
      log: { error: vi.fn(), warn: vi.fn() },
      mediaId: 42,
      pg,
      probeSourceImpl,
      sourceVersion: 1,
    })).rejects.toThrow("ENOENT: file not found");

    expect(probeSourceImpl).toHaveBeenCalledWith("/media/missing/file.mp4");
  });

  it("permanently acknowledges (xack) and does not re-add (xadd) after reaching max attempts", async () => {
    const controller = new AbortController();
    const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
    const queries = [];
    const pg = {
      query: vi.fn().mockImplementation(async (sql, params) => {
        queries.push({ sql, params });
        return { rows: [], rowCount: 1 };
      }),
    };

    const redis = {
      xgroup: vi.fn().mockResolvedValue("OK"),
      xautoclaim: vi.fn().mockResolvedValue(["0-0", []]),
      xreadgroup: vi.fn().mockResolvedValue([
        [
          "media:encoding",
          [["msg-exhausted-1", ["mediaId", "99", "sourceVersion", "1", "attempts", "3"]]],
        ],
      ]),
      xpending: vi.fn(),
      xack: vi.fn().mockImplementation(async () => {
        controller.abort();
        return 1;
      }),
      xadd: vi.fn(),
    };

    const failingProcessJob = vi.fn().mockRejectedValue(new Error("ENOENT: file not found"));

    await runEncodingWorker({
      consumer: "test-consumer",
      dataDir: "/media",
      log,
      maxAttempts: MAX_ENCODING_ATTEMPTS,
      pg,
      processJob: failingProcessJob,
      redis,
      signal: controller.signal,
    });

    expect(redis.xack).toHaveBeenCalledTimes(1);
    expect(redis.xack).toHaveBeenCalledWith("media:encoding", "media-encoders", "msg-exhausted-1");
    expect(redis.xadd).not.toHaveBeenCalled();

    const failUpdate = queries.find(({ sql }) =>
      sql.includes("UPDATE media_encoding_variants SET status = 'failed'")
    );
    expect(failUpdate).toBeDefined();
    expect(failUpdate.params).toEqual([
      "ENOENT: file not found",
      99,
      1,
    ]);

    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ attempts: 3, mediaId: 99, sourceVersion: 1 }),
      "encoding permanently failed after reaching max attempts"
    );
  });

  it("terminates retry loop when message attempts reach 3 via xpending", async () => {
    const controller = new AbortController();
    const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
    const queries = [];
    const pg = {
      query: vi.fn().mockImplementation(async (sql, params) => {
        queries.push({ sql, params });
        return { rows: [], rowCount: 1 };
      }),
    };

    const redis = {
      xgroup: vi.fn().mockResolvedValue("OK"),
      xautoclaim: vi.fn().mockResolvedValue(["0-0", []]),
      xreadgroup: vi.fn().mockResolvedValue([
        [
          "media:encoding",
          [["msg-pending-3", ["mediaId", "77", "sourceVersion", "1"]]],
        ],
      ]),
      xpending: vi.fn().mockResolvedValue([["msg-pending-3", "test-consumer", 60000, 3]]),
      xack: vi.fn().mockImplementation(async () => {
        controller.abort();
        return 1;
      }),
      xadd: vi.fn(),
    };

    const failingProcessJob = vi.fn().mockRejectedValue(new Error("ENOENT: missing video"));

    await runEncodingWorker({
      consumer: "test-consumer",
      dataDir: "/media",
      log,
      maxAttempts: 3,
      pg,
      processJob: failingProcessJob,
      redis,
      signal: controller.signal,
    });

    expect(redis.xack).toHaveBeenCalledWith("media:encoding", "media-encoders", "msg-pending-3");
    expect(redis.xadd).not.toHaveBeenCalled();
    expect(queries.some(({ sql }) => sql.includes("UPDATE media_encoding_variants SET status = 'failed'"))).toBe(true);
  });

  it("re-enqueues job with incremented attempts when attempts < maxAttempts", async () => {
    const controller = new AbortController();
    const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
    const queries = [];
    const pg = {
      query: vi.fn().mockImplementation(async (sql, params) => {
        queries.push({ sql, params });
        return { rows: [], rowCount: 1 };
      }),
    };

    const redis = {
      xgroup: vi.fn().mockResolvedValue("OK"),
      xautoclaim: vi.fn().mockResolvedValue(["0-0", []]),
      xreadgroup: vi.fn().mockResolvedValue([
        [
          "media:encoding",
          [["msg-first-try", ["mediaId", "88", "sourceVersion", "2", "attempts", "1"]]],
        ],
      ]),
      xpending: vi.fn(),
      xack: vi.fn().mockImplementation(async () => {
        controller.abort();
        return 1;
      }),
      xadd: vi.fn().mockResolvedValue("1-0"),
    };

    const failingProcessJob = vi.fn().mockRejectedValue(new Error("ENOENT: file not found"));

    await runEncodingWorker({
      consumer: "test-consumer",
      dataDir: "/media",
      log,
      maxAttempts: 3,
      pg,
      processJob: failingProcessJob,
      redis,
      retryDelayFn: () => 0,
      signal: controller.signal,
    });

    expect(redis.xadd).toHaveBeenCalledWith(
      "media:encoding",
      "*",
      "mediaId", "88",
      "sourceVersion", "2",
      "attempts", "2"
    );
    expect(redis.xack).toHaveBeenCalledWith("media:encoding", "media-encoders", "msg-first-try");

    const queuedUpdate = queries.find(({ sql }) =>
      sql.includes("UPDATE media_encoding_variants SET status = 'queued'")
    );
    expect(queuedUpdate).toBeDefined();
    expect(queuedUpdate.params).toEqual([88, 2]);
  });

  it("successfully processes job and acknowledges without re-enqueuing", async () => {
    const controller = new AbortController();
    const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
    const pg = { query: vi.fn() };

    const redis = {
      xgroup: vi.fn().mockResolvedValue("OK"),
      xautoclaim: vi.fn().mockResolvedValue(["0-0", []]),
      xreadgroup: vi.fn().mockResolvedValue([
        [
          "media:encoding",
          [["msg-success-1", ["mediaId", "77", "sourceVersion", "1"]]],
        ],
      ]),
      xpending: vi.fn(),
      xack: vi.fn().mockImplementation(async () => {
        controller.abort();
        return 1;
      }),
      xadd: vi.fn(),
    };

    const successfulProcessJob = vi.fn().mockResolvedValue({ created: 3, skipped: 0 });

    await runEncodingWorker({
      consumer: "test-consumer",
      dataDir: "/media",
      log,
      maxAttempts: 3,
      pg,
      processJob: successfulProcessJob,
      redis,
      signal: controller.signal,
    });

    expect(successfulProcessJob).toHaveBeenCalledWith(expect.objectContaining({
      dataDir: "/media",
      log,
      mediaId: 77,
      pg,
      sourceVersion: 1,
    }));
    expect(redis.xack).toHaveBeenCalledWith("media:encoding", "media-encoders", "msg-success-1");
    expect(redis.xadd).not.toHaveBeenCalled();
  });

  it("catches and logs transient progress update database errors without failing the job", async () => {
    const log = { error: vi.fn(), warn: vi.fn() };
    const pg = {
      query: vi.fn().mockImplementation(async (sql) => {
        if (sql.includes("SELECT id, category_id")) {
          return {
            rows: [{
              id: 42,
              category_id: 1,
              file_path: "42.mp4",
              mime_type: "video/mp4",
              source_version: 1,
            }],
          };
        }
        if (sql.includes("SELECT quality, status FROM media_encoding_variants")) {
          return { rows: [] };
        }
        if (sql.includes("UPDATE media_encoding_variants SET progress_percent")) {
          throw new Error("transient db error");
        }
        return { rows: [], rowCount: 1 };
      }),
    };

    const probeSourceImpl = vi.fn().mockResolvedValue({
      hasAudio: true,
      hasVideo: true,
      audioStreamCount: 1,
      subtitleStreamCount: 0,
      bitrate: 10_000_000,
      duration: 100,
      videoBitrate: 8_000_000,
      audioBitrate: 320_000,
      width: 1920,
      height: 1080,
    });

    const runFfmpegImpl = vi.fn().mockImplementation(async ({ onProgress }) => {
      onProgress(20);
      onProgress(50);
      throw new Error("stop ffmpeg early for testing");
    });

    const testDir = await mkdtemp(join(tmpdir(), "encoding-test-"));
    try {
      await expect(processEncodingJob({
        dataDir: testDir,
        log,
        mediaId: 42,
        pg,
        probeSourceImpl,
        runFfmpegImpl,
        sourceVersion: 1,
      })).rejects.toThrow("stop ffmpeg early for testing");
    } finally {
      await rm(testDir, { force: true, recursive: true }).catch(() => {});
    }

    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), mediaId: 42, quality: "low" }),
      "failed to update encoding variant progress"
    );
  });
});

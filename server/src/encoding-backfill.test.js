import { describe, expect, it, vi } from "vitest";
import { backfillSkippedHighVideos } from "./encoding-backfill.js";

describe("skipped HIGH video backfill", () => {
  it("queues only originals at least 1080p and retains the source version", async () => {
    const rows = [
      { id: 1, file_path: "1/one.mp4", source_version: 2 },
      { id: 2, file_path: "2/two.mp4", source_version: 4 },
    ];
    const pg = { query: vi.fn(async (_sql, [afterId]) => ({ rows: afterId ? [] : rows })) };
    const probe = vi.fn(async (path) => ({ height: path.includes("one") ? 720 : 1080 }));
    const enqueue = vi.fn(async () => true);
    expect(await backfillSkippedHighVideos({ dataDir: "/data", pg, redis: {}, probe, enqueue })).toBe(1);
    expect(enqueue).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ mediaId: 2, sourceVersion: 4, quality: "high", ensureQueued: true }));
  });
});

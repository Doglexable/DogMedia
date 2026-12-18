import { mkdtemp, mkdir, rm, symlink, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { describe, expect, it, vi } from "vitest";
import { createEncodingAvailability } from "./encoding-availability.js";

describe("encoding availability", () => {
  it("verifies a nonempty file and repairs a vanished ready rendition once", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "encoding-availability-"));
    const outsideDir = await mkdtemp(join(tmpdir(), "encoding-outside-"));
    const pg = { query: vi.fn()
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ quality: "high" }] })
      .mockResolvedValue({ rowCount: 0 }) };
    const redis = { xadd: vi.fn().mockResolvedValue("1-0") };
    const availability = createEncodingAvailability({ dataDir, pg, redis });
    try {
      await mkdir(join(dataDir, "album"));
      await writeFile(join(dataDir, "album", "med.m4a"), "audio");
      const med = { mediaId: 9, sourceVersion: 2, quality: "med", filePath: "album/med.m4a" };
      const high = { mediaId: 9, sourceVersion: 2, quality: "high", filePath: "album/high.m4a" };
      expect(await availability.check(med)).toBe(true);
      expect(await availability.check(high, { force: true })).toBe(false);
      expect(redis.xadd).toHaveBeenCalledTimes(1);
      expect(await availability.check(high, { force: true })).toBe(false);
      expect(redis.xadd).toHaveBeenCalledTimes(1);
      expect(await availability.check({ ...high, filePath: "../outside.m4a" }, { repair: false })).toBe(false);
      await writeFile(join(outsideDir, "outside.m4a"), "secret");
      await symlink(join(outsideDir, "outside.m4a"), join(dataDir, "album", "linked.m4a"));
      expect(await availability.check({ ...high, filePath: "album/linked.m4a" }, { repair: false })).toBe(false);
      await writeFile(join(dataDir, "album", "empty.m4a"), "");
      expect(await availability.check({ ...high, filePath: "album/empty.m4a" }, { repair: false })).toBe(false);
    } finally {
      await rm(dataDir, { recursive: true, force: true });
      await rm(outsideDir, { recursive: true, force: true });
    }
  });
});

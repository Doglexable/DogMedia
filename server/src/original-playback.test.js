import { execFile } from "child_process";
import { mkdtemp, rm, stat } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { promisify } from "util";
import { describe, expect, it, vi } from "vitest";
import { probeSource } from "./encoding-worker.js";
import { originalPlaybackArgs, prepareOriginalPlayback } from "./original-playback.js";

const execFileAsync = promisify(execFile);

describe("browser-safe original playback", () => {
  it("re-encodes H.264 with unsupported pixel format", () => {
    const args = originalPlaybackArgs("input.mp4", "output.mp4", { videoCodec: "h264", videoPixelFormat: "yuv422p" });
    expect(args.slice(args.indexOf("-c:v"), args.indexOf("-c:a"))).toEqual([
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "medium", "-crf", "20",
    ]);
  });

  it("waits for High before inspecting the source", async () => {
    const pg = { query: vi.fn().mockResolvedValue({ rows: [{ status: "processing" }] }) };
    const probe = vi.fn();
    expect(await prepareOriginalPlayback({ dataDir: "/missing", media: { id: 1 }, pg, sourceVersion: 1, probe }))
      .toEqual({ pending: true });
    expect(probe).not.toHaveBeenCalled();
    expect(pg.query).toHaveBeenCalledTimes(1);
  });

  it("keeps the AC-3 source and makes an H.264/AAC playback file", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "pfs-original-"));
    const sourcePath = join(dataDir, "source.mp4");
    try {
      await execFileAsync("ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", "testsrc=size=160x90:rate=12",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
        "-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p",
        "-c:a", "ac3", "-ac", "6", sourcePath,
      ]);
      const pg = { query: vi.fn(async (sql) => {
        if (sql.includes("SELECT status FROM media_encoding_variants")) return { rows: [{ status: "ready" }] };
        if (sql.includes("RETURNING id")) return { rows: [{ id: 1 }] };
        if (sql.includes("SELECT source_version FROM media_assets")) return { rows: [{ source_version: 1 }] };
        return { rows: [] };
      }) };
      const media = { id: 8, category_id: 3, file_path: "source.mp4", mime_type: "video/mp4" };
      const result = await prepareOriginalPlayback({ dataDir, media, pg, sourceVersion: 1 });
      expect(result.filePath).toBe("3/8/v1/ori.mp4");
      const original = await probeSource(sourcePath);
      const playable = await probeSource(join(dataDir, result.filePath));
      expect(original.audioCodec).toBe("ac3");
      expect(playable.videoCodec).toBe("h264");
      expect(playable.audioCodec).toBe("aac");
      expect(playable.audioStreamCount).toBe(1);
      expect((await stat(sourcePath)).size).toBeGreaterThan(0);
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

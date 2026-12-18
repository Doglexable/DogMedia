import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureLikedPreview } from "./public-liked-preview.js";

const directories = [];
afterEach(async () => Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true }))));

describe("liked music preview encoding", () => {
  it("encodes at most 30 seconds and reuses the cached result", async () => {
    const directory = await mkdtemp(join(tmpdir(), "dogmedia-preview-cache-"));
    directories.push(directory);
    const calls = [];
    const run = async (_binary, args) => {
      calls.push(args);
      await writeFile(args.at(-1), "preview-bytes");
    };
    const media = { id: 17, source_version: 1, file_path: "song.flac" };
    const first = await ensureLikedPreview(directory, media, run);
    const second = await ensureLikedPreview(directory, media, run);
    expect(first).toBe(second);
    expect(calls).toHaveLength(1);
    expect(calls[0].slice(calls[0].indexOf("-t"), calls[0].indexOf("-t") + 2)).toEqual(["-t", "30"]);
    expect(calls[0]).toContain("libmp3lame");
  });
});

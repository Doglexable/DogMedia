import { describe, expect, it, vi } from "vitest";
import { checkSubdlKey, downloadSubdl, searchSubdl, SubdlError } from "./subdl.js";

describe("SubDL adapter", () => {
  it("verifies a key with the account endpoint without spending search quota", async () => {
    const fetchImpl = vi.fn(async (url) => {
      expect(String(url)).toBe("https://api.subdl.com/api/v2/me");
      return new Response(JSON.stringify({ plan: { name: "Free" } }));
    });
    expect(await checkSubdlKey("private-key", fetchImpl)).toEqual({ plan: "Free" });
  });
  it("selects individual episode files and never returns a whole season archive", async () => {
    const fetchImpl = vi.fn(async (url) => {
      expect(String(url)).toContain("episode=2");
      return new Response(JSON.stringify({ subtitles: [{
        n_id: "pack-1", name: "Season.zip", language: "id", unpack_files: [
          { file_n_id: "ep-1", file_name: "Show.S01E01.srt", episode: 1, url: "https://dl.subdl.com/ep1" },
          { file_n_id: "ep-2", file_name: "Show.S01E02.srt", episode: 2, url: "https://dl.subdl.com/ep2" },
        ],
      }] }), { headers: { "Content-Type": "application/json" } });
    });
    const found = await searchSubdl({ apiKey: "private-key", title: "Show", type: "tv", season: 1, episode: 2, fetchImpl });
    expect(found).toHaveLength(2);
    expect(found[1]).toMatchObject({ providerFileId: "ep-2", episode: 2, downloadUrl: "https://dl.subdl.com/ep2" });
  });

  it("rejects provider URLs outside its allowlist", async () => {
    const fetchImpl = async () => new Response(JSON.stringify({ subtitles: [{
      n_id: "bad", unpack_files: [{ file_name: "bad.srt", url: "http://localhost/private" }],
    }] }));
    await expect(searchSubdl({ apiKey: "private-key", title: "Film", fetchImpl })).rejects.toBeInstanceOf(SubdlError);
  });

  it("prefers an exact IMDb ID and infers episode numbers from a subtitle filename", async () => {
    const fetchImpl = vi.fn(async (url) => {
      expect(String(url)).toContain("imdb_id=tt1234567");
      expect(String(url)).not.toContain("film_name=");
      return new Response(JSON.stringify({ subtitles: [{ n_id: "file-1", name: "Show.S01E03.srt", lang: "id" }] }));
    });
    const items = await searchSubdl({ apiKey: "private-key", title: "Show", imdbId: "tt1234567", type: "tv", fetchImpl });
    expect(items[0]).toMatchObject({ season: 1, episode: 3 });
  });

  it("rejects archives when a provider download is not a single subtitle file", async () => {
    const fetchImpl = async () => new Response(Buffer.from("PK\x03\x04archive"));
    await expect(downloadSubdl({ apiKey: "private-key", candidate: { downloadUrl: "https://api.subdl.com/download" }, fetchImpl })).rejects.toMatchObject({ status: 422 });
  });
});

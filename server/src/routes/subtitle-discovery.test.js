import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import subtitleDiscoveryRoutes from "./subtitle-discovery.js";

function buildApp(query, tier = 0, apiKey = "test-provider-key", dataDir, fetchImpl) {
  const app = Fastify();
  app.decorate("pg", { query });
  app.decorate("redis", { get: vi.fn(), incr: vi.fn(async () => 1), expire: vi.fn(), set: vi.fn(async () => "OK"), eval: vi.fn(async () => 1) });
  app.addHook("onRequest", async (request) => { request.user = { id: 42 }; request.accessTier = tier; });
  return app.register(subtitleDiscoveryRoutes, { prefix: "/api", apiKey, dataDir, fetchImpl });
}

describe("personal subtitle access", () => {
  it("returns 404 for a video outside the account's allowed folders", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const app = await buildApp(query);
    for (const url of ["/api/media/9/my-subtitles", "/api/media/9/subtitle-candidates", "/api/media/9/my-subtitles/4/vtt"]) {
      expect((await app.inject({ method: "GET", url })).statusCode).toBe(404);
    }
    expect(query).toHaveBeenCalledWith(expect.stringContaining("accessible_categories"), [0, 9]);
    await app.close();
  });

  it("only lists the current account's imported tracks", async () => {
    const query = vi.fn(async (sql) => sql.includes("SELECT m.id, m.title")
      ? { rows: [{ id: 9, mime_type: "video/mp4", title: "Film" }] }
      : { rows: [{ id: 7, user_id: 42, media_id: 9, language: "id", format: "srt", title: "Film.srt", has_ass_styling: false }] });
    const app = await buildApp(query);
    const response = await app.inject({ method: "GET", url: "/api/media/9/my-subtitles" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject([{ id: "mine:7", vttUrl: "/api/media/9/my-subtitles/7/vtt" }]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("user_id = $1 AND media_id = $2"), [42, 9]);
    await app.close();
  });

  it("reports missing server configuration without a 500", async () => {
    const query = vi.fn(async () => ({ rows: [{ id: 9, mime_type: "video/mp4", title: "Film" }] }));
    const app = await buildApp(query, 0, "");
    expect((await app.inject({ method: "GET", url: "/api/subtitle-provider/subdl" })).json()).toEqual({ configured: false });
    const response = await app.inject({ method: "GET", url: "/api/media/9/subtitle-candidates?title=Film" });
    expect(response.statusCode).toBe(503);
    expect(response.json().code).toBe("SUBDL_NOT_CONFIGURED");
    await app.close();
  });

  it("lets admins correct episode metadata and rejects malformed IDs", async () => {
    const query = vi.fn(async (sql) => sql.includes("SELECT m.id, m.title")
      ? { rows: [{ id: 9, mime_type: "video/mp4", content_kind: "video_episode", title: "E3", category_name: "Show" }] }
      : { rows: [{ id: 9, subtitle_season: 1, subtitle_episode: 3 }] });
    const regular = await buildApp(query);
    expect((await regular.inject({ method: "PUT", url: "/api/media/9/subtitle-match", payload: { type: "tv" } })).statusCode).toBe(403);
    await regular.close();
    const admin = await buildApp(query, 100);
    const invalid = await admin.inject({ method: "PUT", url: "/api/media/9/subtitle-match", payload: { type: "tv", imdbId: "oops" } });
    expect(invalid.statusCode).toBe(400);
    const response = await admin.inject({ method: "PUT", url: "/api/media/9/subtitle-match", payload: { type: "tv", seriesTitle: "Show", season: 1, episode: 3 } });
    expect(response.statusCode).toBe(200);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("UPDATE media_assets SET subtitle_type"), [9, "tv", "Show", null, 1, 3, null, null, null]);
    await admin.close();
  });

  it("lets a regular user use a VTT subtitle temporarily without saving a database row", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "pfs-subtitle-import-"));
    const cache = new Map();
    const query = vi.fn(async (sql) => {
      if (sql.includes("SELECT m.id, m.title")) return { rows: [{ id: 9, title: "Film", mime_type: "video/mp4", content_kind: "film" }] };
      if (sql.includes("SELECT language FROM media_subtitles")) return { rows: [] };
      throw new Error(`Unexpected query: ${sql}`);
    });
    const fetchImpl = vi.fn(async (url) => String(url).includes("/search")
      ? new Response(JSON.stringify({ subtitles: [{ n_id: "a", name: "Film.vtt", lang: "id" }] }))
      : new Response("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n"));
    const app = Fastify();
    app.decorate("pg", { query });
    app.decorate("redis", {
      get: async (name) => cache.get(name),
      set: async (name, value) => { cache.set(name, value); return "OK"; },
      eval: async () => 1,
      incr: async () => 1,
      expire: async () => 1,
    });
    app.addHook("onRequest", async (request) => { request.user = { id: 42 }; request.accessTier = 0; });
    await app.register(subtitleDiscoveryRoutes, { prefix: "/api", dataDir, fetchImpl, apiKey: "test-provider-key" });
    try {
      const search = await app.inject({ method: "GET", url: "/api/media/9/subtitle-candidates?title=Film" });
      expect(search.statusCode).toBe(200);
      const lookupId = search.json().items[0].lookupId;
      const first = await app.inject({ method: "POST", url: "/api/media/9/subtitle-candidates/import", payload: { lookupId } });
      expect(first.statusCode).toBe(200);
      expect(first.json()).toMatchObject({ temporary: true, language: "id", vtt: expect.stringContaining("Hello") });
      expect(query).not.toHaveBeenCalledWith(expect.stringContaining("INSERT INTO user_media_subtitles"), expect.anything());
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("does not let a regular user import a language already supplied by a shared track", async () => {
    const candidate = { providerFileId: "sample", title: "Film.vtt", language: "id" };
    const query = vi.fn(async (sql) => sql.includes("SELECT m.id, m.title")
      ? { rows: [{ id: 9, mime_type: "video/mp4", title: "Film" }] }
      : { rows: [{ language: "ind" }] });
    const app = await buildApp(query);
    app.redis.get.mockResolvedValue(JSON.stringify(candidate));
    const response = await app.inject({ method: "POST", url: "/api/media/9/subtitle-candidates/import", payload: { lookupId: "00000000-0000-0000-0000-000000000001" } });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("SUBTITLE_LANGUAGE_EXISTS");
    await app.close();
  });

  it("saves a SubDL subtitle directly as a shared track only for an admin", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "pfs-subtitle-shared-"));
    const candidate = { providerFileId: "provider-123", title: "Film.vtt", language: "id", downloadUrl: "https://api.subdl.com/file" };
    let saved = null;
    const query = vi.fn(async (sql, values) => {
      if (sql.includes("SELECT m.id, m.title")) return { rows: [{ id: 9, mime_type: "video/mp4", title: "Film" }] };
      if (sql.includes("SELECT * FROM media_subtitles WHERE media_id = $1 AND provider")) return { rows: saved ? [saved] : [] };
      if (sql.includes("INSERT INTO media_subtitles")) {
        saved = { id: 21, media_id: 9, stream_index: 0, language: values[1], title: values[2], format: "vtt", vtt_path: values[5], provider: "subdl", provider_file_id: values[7] };
        return { rows: [saved] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    });
    const fetchImpl = vi.fn(async () => new Response("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nSaved\n"));
    const app = await buildApp(query, 100, "test-provider-key", dataDir, fetchImpl);
    app.redis.get.mockResolvedValue(JSON.stringify(candidate));
    try {
      const payload = { lookupId: "00000000-0000-0000-0000-000000000001" };
      const first = await app.inject({ method: "POST", url: "/api/media/9/subtitle-candidates/import", payload });
      expect(first.statusCode).toBe(201);
      expect(first.json()).toMatchObject({ id: 21, language: "id", vttUrl: "/api/media/9/subtitles/21/vtt" });
      expect(await readFile(join(dataDir, saved.vtt_path), "utf8")).toContain("Saved");
      const second = await app.inject({ method: "POST", url: "/api/media/9/subtitle-candidates/import", payload });
      expect(second.statusCode).toBe(200);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(query).not.toHaveBeenCalledWith(expect.stringContaining("INSERT INTO user_media_subtitles"), expect.anything());
    } finally {
      await app.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("replaces a shared subtitle from SubDL while preserving the track ID", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "pfs-subtitle-direct-replace-"));
    const target = { id: 21, media_id: 9, stream_index: 2, language: "ind", title: "Old.vtt", vtt_path: "subtitles/9/old.vtt", ass_path: null };
    await mkdir(join(dataDir, "subtitles/9"), { recursive: true });
    await writeFile(join(dataDir, target.vtt_path), "OLD");
    const query = vi.fn(async (sql, values) => {
      if (sql.includes("SELECT m.id, m.title")) return { rows: [{ id: 9, mime_type: "video/mp4", title: "Film" }] };
      if (sql.includes("SELECT * FROM media_subtitles WHERE id")) return { rows: [target] };
      if (sql.includes("SELECT * FROM media_subtitles WHERE media_id = $1 AND provider")) return { rows: [] };
      if (sql.includes("UPDATE media_subtitles SET language")) return { rows: [{ ...target, language: values[1], title: values[2], vtt_path: values[5] }] };
      throw new Error(`Unexpected query: ${sql}`);
    });
    const fetchImpl = vi.fn(async () => new Response("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nReplacement\n"));
    const app = await buildApp(query, 100, "test-provider-key", dataDir, fetchImpl);
    app.redis.get.mockResolvedValue(JSON.stringify({ providerFileId: "provider-new", title: "New.vtt", language: "id", downloadUrl: "https://api.subdl.com/file" }));
    try {
      const response = await app.inject({ method: "POST", url: "/api/media/9/subtitle-candidates/import", payload: { lookupId: "00000000-0000-0000-0000-000000000001", replaceId: 21 } });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ id: 21, title: "New.vtt", streamIndex: 2 });
      expect(query).toHaveBeenCalledWith(expect.stringContaining("UPDATE media_subtitles SET language"), expect.arrayContaining(["provider-new", 21]));
      expect(await readFile(join(dataDir, target.vtt_path)).catch(() => null)).toBeNull();
    } finally {
      await app.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("lets an admin replace a shared track of the same language without changing its ID", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "pfs-subtitle-replace-"));
    const personal = { id: 17, user_id: 42, media_id: 9, language: "id", title: "New.vtt", format: "vtt", has_ass_styling: false, vtt_path: "subtitles/users/42/9/new.vtt", ass_path: null };
    const target = { id: 5, media_id: 9, stream_index: 0, language: "ind", title: "Old.vtt", vtt_path: "subtitles/9/old.vtt", ass_path: null };
    await mkdir(join(dataDir, "subtitles/users/42/9"), { recursive: true });
    await mkdir(join(dataDir, "subtitles/9"), { recursive: true });
    await writeFile(join(dataDir, personal.vtt_path), "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nNew\n");
    await writeFile(join(dataDir, target.vtt_path), "OLD");
    const query = vi.fn(async (sql) => {
      if (sql.includes("SELECT m.id, m.title")) return { rows: [{ id: 9, mime_type: "video/mp4", title: "Film" }] };
      if (sql.includes("SELECT * FROM user_media_subtitles WHERE id")) return { rows: [personal] };
      if (sql.includes("SELECT * FROM media_subtitles WHERE id")) return { rows: [target] };
      if (sql.includes("SELECT * FROM media_subtitles WHERE source_user_subtitle_id")) return { rows: [] };
      if (sql.includes("UPDATE media_subtitles SET language")) return { rows: [{ ...target, language: "id", title: personal.title, vtt_path: "subtitles/9/new.vtt" }] };
      throw new Error(`Unexpected query: ${sql}`);
    });
    const app = await buildApp(query, 100, "test-provider-key", dataDir);
    try {
      target.language = "en";
      const mismatch = await app.inject({ method: "POST", url: "/api/media/9/my-subtitles/17/promote", payload: { replaceId: 5 } });
      expect(mismatch.statusCode).toBe(400);
      target.language = "ind";
      const response = await app.inject({ method: "POST", url: "/api/media/9/my-subtitles/17/promote", payload: { replaceId: 5 } });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ id: 5, language: "id", title: "New.vtt" });
      expect(query).toHaveBeenCalledWith(expect.stringContaining("UPDATE media_subtitles SET language"), expect.arrayContaining([5, 9, "id", "New.vtt"]));
      expect(await readFile(join(dataDir, "subtitles/9/old.vtt")).catch(() => null)).toBeNull();
    } finally {
      await app.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

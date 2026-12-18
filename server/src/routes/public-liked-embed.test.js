import { afterEach, describe, expect, it } from "vitest";
import Fastify from "fastify";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import publicLikedMusicRoutes from "./public-liked-music.js";
import publicLikedPreviewRoutes from "./public-liked-preview.js";
import likedSharePageRoutes from "./liked-share-page.js";

const opened = [];
const directories = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

function createStore() {
  const state = { active: true, embedEnabled: true, allowPreview: true, liked: true };
  const redisValues = new Map();
  const app = Fastify();
  opened.push(app);
  app.decorate("redis", {
    async incr(key) { const count = Number(redisValues.get(key) || 0) + 1; redisValues.set(key, count); return count; },
    async expire() {},
    async set(key, value) { redisValues.set(key, value); },
    async get(key) { return redisValues.get(key) || null; },
  });
  app.decorate("pg", { async query(sql, params) {
    if (sql.includes("FROM liked_music_shares s JOIN users u")) {
      return { rows: state.active ? [{ user_id: 4, token_hash: params[0], embed_enabled: state.embedEnabled, allow_preview: state.allowPreview, access_tier: 100, username: "Alice" }] : [] };
    }
    if (sql.includes("FROM liked_music_shares s") && sql.includes("s.allow_preview = TRUE")) {
      return { rows: state.active && state.embedEnabled && state.allowPreview ? [{ user_id: 4, access_tier: 100 }] : [] };
    }
    if (sql.includes("SELECT 1 FROM liked_music_shares")) {
      return { rows: state.active && state.embedEnabled && state.allowPreview ? [{ "?column?": 1 }] : [] };
    }
    if (sql.includes("SELECT m.id, m.file_path, m.source_version")) {
      return { rows: state.liked && Number(params[2]) === 17 ? [{ id: 17, file_path: "song.mp3", source_version: 1 }] : [] };
    }
    if (sql.includes("FROM liked_music l") && sql.includes("ORDER BY")) {
      return { rows: state.liked ? [{ id: 17, title: "Song", artists: "Artist", duration: 120, artwork_path: null }] : [] };
    }
    throw new Error(`Unexpected query: ${sql}`);
  } });
  return { app, state };
}

describe("public favorite embed", () => {
  it("keeps legacy titles, exposes scoped display metadata, and renders escaped OG HTML", async () => {
    const { app, state } = createStore();
    await app.register(publicLikedMusicRoutes, { prefix: "/api/public" });
    await app.register(likedSharePageRoutes, { prefix: "/share/likes" });
    const token = "a".repeat(43);
    const response = await app.inject(`/api/public/liked-music/${token}`);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ titles: ["Song"], trackCount: 1, ownerDisplayName: "Alice", allowPreview: true,
      tracks: [{ id: 17, title: "Song", artists: "Artist", previewAvailable: true }] });
    const page = await app.inject(`/share/likes/${token}`);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('property="og:title"');
    expect(page.body).toContain("Alice&#39;s Favorites");
    state.embedEnabled = false;
    const legacy = (await app.inject(`/api/public/liked-music/${token}`)).json();
    expect(legacy).toEqual({ titles: ["Song"] });
    expect((await app.inject(`/share/likes/${token}`)).body).not.toContain("Alice&#39;s Favorites");
    state.embedEnabled = true;
    state.liked = false;
    expect((await app.inject(`/api/public/liked-music/${token}`)).json().trackCount).toBe(0);
    state.active = false;
    expect((await app.inject(`/api/public/liked-music/${token}`)).statusCode).toBe(404);
    expect((await app.inject(`/share/likes/${token}`)).statusCode).toBe(404);
  });

  it("issues short preview sessions, handles Range, and revokes playback when share or favorite changes", async () => {
    const directory = await mkdtemp(join(tmpdir(), "dogmedia-liked-preview-"));
    directories.push(directory);
    const previewPath = join(directory, "preview.mp3");
    await writeFile(previewPath, "abcdefghij");
    const { app, state } = createStore();
    await app.register(publicLikedPreviewRoutes, { prefix: "/api/public", dataDir: directory, ensurePreview: async () => previewPath });
    const token = "b".repeat(43);
    const create = () => app.inject({ method: "POST", url: `/api/public/liked-music/${token}/preview-session`, payload: { mediaId: 17 } });
    const response = await create();
    expect(response.statusCode).toBe(200);
    expect(response.json().expiresIn).toBe(600);
    const streamUrl = response.json().streamUrl;
    const stream = await app.inject({ url: streamUrl, headers: { range: "bytes=2-5" } });
    expect(stream.statusCode).toBe(206);
    expect(stream.body).toBe("cdef");
    expect(stream.headers["content-type"]).toContain("audio/mpeg");
    state.liked = false;
    expect((await app.inject(streamUrl)).statusCode).toBe(404);
    state.liked = true;
    state.allowPreview = false;
    expect((await app.inject(streamUrl)).statusCode).toBe(404);
    expect((await create()).statusCode).toBe(404);
    state.allowPreview = true;
    state.embedEnabled = false;
    expect((await create()).statusCode).toBe(404);
    expect((await app.inject(streamUrl)).statusCode).toBe(404);
    state.embedEnabled = true;
    state.active = false;
    expect((await app.inject(streamUrl)).statusCode).toBe(404);
  });
});

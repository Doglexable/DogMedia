import { afterEach, describe, expect, it } from "vitest";
import Fastify from "fastify";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import botStreamRoutes from "./bot-stream.js";
import { createStreamToken, hashStreamToken } from "../stream-token.js";

const apps = [];
const directories = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("bot stream token", () => {
  it("does not expose a raw video original before browser-safe Ori is ready", async () => {
    const token = createStreamToken();
    const tokenHash = hashStreamToken(token);
    const app = Fastify();
    apps.push(app);
    app.decorate("pg", { async query(sql, params) {
      if (sql.includes("FROM stream_tokens t")) {
        return { rows: params[0] === tokenHash ? [{ id: 3, access_tier: 100 }] : [] };
      }
      if (sql.includes("FROM media_assets m")) {
        return { rows: [{ id: 1675, file_path: "151/1675.mp4", mime_type: "video/mp4", source_version: 1 }] };
      }
      return { rows: [] };
    } });
    await app.register(botStreamRoutes, { prefix: "/api/bot" });
    const catalog = await app.inject({ url: "/api/bot/media", headers: { authorization: `Bearer ${token}` } });
    expect(catalog.json().media[0].streamUrl).toBe("/api/bot/media/1675/stream?quality=high");
    const response = await app.inject({ url: "/api/bot/media/1675/stream?quality=ori",
      headers: { authorization: `Bearer ${token}` } });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("ORIGINAL_NOT_READY");
  });

  it("reads accessible media with a bearer token and supports byte ranges without a playback session", async () => {
    const directory = await mkdtemp(join(tmpdir(), "dogmedia-bot-stream-"));
    directories.push(directory);
    await writeFile(join(directory, "track.mp3"), "abcdefghij");
    const token = createStreamToken();
    const tokenHash = hashStreamToken(token);
    const app = Fastify();
    apps.push(app);
    app.decorate("pg", { async query(sql, params) {
      if (sql.includes("FROM stream_tokens t")) {
        return { rows: params[0] === tokenHash ? [{ id: 3, username: "bot-owner", access_tier: 100 }] : [] };
      }
      if (sql.includes("FROM media_assets m")) {
        if (sql.includes("WHERE m.id = $2")) {
          return { rows: params[1] === "7" ? [{ id: 7, file_path: "track.mp3", mime_type: "audio/mpeg", source_version: 1 }] : [] };
        }
        return { rows: [{ id: 7, title: "Track", artists: "Artist", mime_type: "audio/mpeg", category_name: "Music" }] };
      }
      if (sql.includes("FROM media_encoding_variants")) return { rows: [] };
      throw new Error(`Unexpected query: ${sql}`);
    } });
    await app.register(botStreamRoutes, { prefix: "/api/bot", dataDir: directory });
    const headers = { authorization: `Bearer ${token}` };

    expect((await app.inject("/api/bot/media")).statusCode).toBe(401);
    const catalog = await app.inject({ url: "/api/bot/media?q=Track", headers });
    expect(catalog.statusCode).toBe(200);
    expect(catalog.json().media[0].streamUrl).toBe("/api/bot/media/7/stream?quality=ori");
    const stream = await app.inject({ url: "/api/bot/media/7/stream?quality=ori", headers: { ...headers, range: "bytes=2-5" } });
    expect(stream.statusCode).toBe(206);
    expect(stream.body).toBe("cdef");
    expect(stream.headers["content-range"]).toBe("bytes 2-5/10");
    expect((await app.inject({ url: "/api/bot/media/8/stream?quality=ori", headers })).statusCode).toBe(404);
    expect((await app.inject({ url: "/api/bot/media/7/stream?quality=ori", headers: { authorization: `Bearer ${token}broken` } })).statusCode).toBe(401);
  });

  it("paginates accessible album folders and direct audio tracks in track order", async () => {
    const token = createStreamToken();
    const tokenHash = hashStreamToken(token);
    const albums = [
      { id: 2, name: "Greatest Hits", path: "Music / Artist A / Greatest Hits", trackCount: 4 },
      { id: 5, name: "Greatest Hits", path: "Music / Artist B / Greatest Hits", trackCount: 1 },
      { id: 8, name: "Live", path: "Music / Artist C / Live", trackCount: 1 },
    ];
    const tracks = [
      { id: 21, title: "Intro", artists: "Artist A", trackOrder: 1 },
      { id: 22, title: "Verse", artists: "Artist A", trackOrder: 2 },
      { id: 23, title: "Reprise", artists: "Artist A", trackOrder: 2 },
      { id: 24, title: "Bonus", artists: "Artist A", trackOrder: null },
    ];
    const app = Fastify();
    apps.push(app);
    app.decorate("pg", { async query(sql, params) {
      if (sql.includes("FROM stream_tokens t")) return { rows: params[0] === tokenHash ? [{ id: 3, access_tier: 100 }] : [] };
      if (sql.includes("FROM accessible_categories ac")) {
        expect(sql).toContain("m.category_id = ac.id AND m.mime_type LIKE 'audio/%'");
        return { rows: albums.filter((album) => album.id > params[3] && (!params[1] || album.path.toLowerCase().includes(params[1].toLowerCase()))).slice(0, params[4]) };
      }
      if (sql.includes("SELECT id FROM accessible_categories")) return { rows: params[1] === 2 ? [{ id: 2 }] : [] };
      if (sql.includes("FROM media_assets m")) {
        expect(sql).toContain("m.category_id = $1 AND m.mime_type LIKE 'audio/%'");
        expect(sql).toContain("ORDER BY (m.track_order IS NULL) ASC, m.track_order ASC, m.id ASC");
        return { rows: tracks.filter((track) => {
          if (params[1] === null) return true;
          const key = [track.trackOrder === null ? 1 : 0, track.trackOrder || 0, track.id];
          const after = [params[1], params[2], params[3]];
          return key[0] > after[0] || key[0] === after[0] && (key[1] > after[1] || key[1] === after[1] && key[2] > after[2]);
        }).slice(0, params[4]) };
      }
      throw new Error(`Unexpected query: ${sql}`);
    } });
    await app.register(botStreamRoutes, { prefix: "/api/bot" });
    const headers = { authorization: `Bearer ${token}` };

    const firstAlbums = (await app.inject({ url: "/api/bot/albums?limit=1", headers })).json();
    expect(firstAlbums.albums).toEqual([albums[0]]);
    expect(firstAlbums.nextCursor).toBeTruthy();
    const nextAlbums = (await app.inject({ url: `/api/bot/albums?limit=1&cursor=${firstAlbums.nextCursor}`, headers })).json();
    expect(nextAlbums.albums).toEqual([albums[1]]);
    const filtered = (await app.inject({ url: "/api/bot/albums?q=Artist%20B", headers })).json();
    expect(filtered.albums).toEqual([albums[1]]);
    expect((await app.inject({ url: `/api/bot/albums?q=Live&cursor=${firstAlbums.nextCursor}`, headers })).statusCode).toBe(400);

    const firstTracks = (await app.inject({ url: "/api/bot/albums/2/tracks?limit=2", headers })).json();
    expect(firstTracks.tracks.map((track) => [track.id, track.trackOrder])).toEqual([[21, 1], [22, 2]]);
    expect(firstTracks.tracks[0].streamUrl).toBe("/api/bot/media/21/stream?quality=ori");
    const nextTracks = (await app.inject({ url: `/api/bot/albums/2/tracks?limit=2&cursor=${firstTracks.nextCursor}`, headers })).json();
    expect(nextTracks.tracks.map((track) => [track.id, track.trackOrder])).toEqual([[23, 2], [24, null]]);
    expect(nextTracks.nextCursor).toBeNull();
    expect((await app.inject({ url: "/api/bot/albums/9/tracks", headers })).statusCode).toBe(404);
    expect((await app.inject({ url: `/api/bot/albums/9/tracks?cursor=${firstTracks.nextCursor}`, headers })).statusCode).toBe(400);
    expect((await app.inject({ url: "/api/bot/albums/2/tracks?limit=0", headers })).statusCode).toBe(400);
    expect((await app.inject("/api/bot/albums")).statusCode).toBe(401);
  });
});

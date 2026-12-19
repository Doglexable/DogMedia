import Fastify from "fastify";
import multipart from "@fastify/multipart";
import { mkdtemp, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import subtitlesRoutes from "./subtitles.js";

const previousDataDir = process.env.DATA_DIR;

afterEach(() => {
  if (previousDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = previousDataDir;
});

function subtitlePayload({ filename = "captions.vtt", contents = "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello\n", replaceId = "" } = {}) {
  const boundary = "subtitle-test-boundary";
  const fields = [
    `--${boundary}\r\nContent-Disposition: form-data; name="language"\r\n\r\nen\r\n`,
    ...(replaceId ? [`--${boundary}\r\nContent-Disposition: form-data; name="replaceId"\r\n\r\n${replaceId}\r\n`] : []),
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: text/vtt\r\n\r\n${contents}\r\n`,
    `--${boundary}--\r\n`,
  ];
  return { payload: Buffer.from(fields.join("")), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

describe("video subtitle upload", () => {
  it("stores a VTT track and replaces only the selected track", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "pfs-subtitle-test-"));
    process.env.DATA_DIR = dataDir;
    const query = vi.fn(async (sql, params) => {
      if (sql.includes("JOIN accessible_categories")) return { rows: [{ id: 8, mime_type: "video/mp4" }] };
      if (sql.includes("SELECT * FROM media_subtitles")) return { rows: [{ id: 4, media_id: 8, stream_index: 0, vtt_path: null, ass_path: null }] };
      if (sql.includes("INSERT INTO media_subtitles")) return { rows: [{ id: 5, media_id: 8, stream_index: 1, language: params[1], title: params[2], format: params[3], vtt_path: params[5] }] };
      if (sql.includes("UPDATE media_subtitles")) return { rows: [{ id: 4, media_id: 8, stream_index: 0, language: params[2], title: params[3], format: params[4], vtt_path: params[6] }] };
      return { rows: [] };
    });
    const app = Fastify();
    app.decorate("pg", { query });
    app.addHook("onRequest", async (request) => { request.accessTier = 100; });
    await app.register(multipart);
    await app.register(subtitlesRoutes, { prefix: "/api" });
    try {
      const created = await app.inject({ method: "POST", url: "/api/media/8/subtitles", ...subtitlePayload() });
      expect(created.statusCode).toBe(201);
      expect(created.json().language).toBe("en");
      const createParams = query.mock.calls.find(([sql]) => sql.includes("INSERT INTO media_subtitles"))[1];
      expect(await readFile(join(dataDir, createParams[5]), "utf8")).toContain("Hello");

      const replaced = await app.inject({ method: "POST", url: "/api/media/8/subtitles", ...subtitlePayload({ replaceId: "4", contents: "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nUpdated\n" }) });
      expect(replaced.statusCode).toBe(200);
      expect(replaced.json().id).toBe(4);
      expect(query.mock.calls.some(([sql]) => sql.includes("UPDATE media_subtitles"))).toBe(true);
    } finally {
      await app.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

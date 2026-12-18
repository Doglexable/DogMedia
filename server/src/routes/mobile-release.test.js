import Fastify from "fastify";
import multipart from "@fastify/multipart";
import { mkdtemp, rm, stat, utimes } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { Readable } from "stream";
import { afterEach, describe, expect, it } from "vitest";
import mobileReleaseRoutes from "./mobile-release.js";
import { hasActiveUpload } from "../upload-cleanup.js";

const tempDirs = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function buildApp(accessTier = 100) {
  const dataDir = await mkdtemp(join(tmpdir(), "pfs-mobile-release-"));
  tempDirs.push(dataDir);
  const app = Fastify();
  await app.register(multipart, { limits: { fileSize: 1024 * 1024 } });
  app.addHook("onRequest", async (request) => {
    request.accessTier = accessTier;
    request.clientIp = "127.0.0.1";
  });
  await app.register(mobileReleaseRoutes, { prefix: "/api/mobile-release", dataDir });
  return app;
}

function multipartChunk(index, bytes) {
  const boundary = "pfs-release-test-boundary";
  const prefix = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="index"\r\n\r\n${index}\r\n`
    + `--${boundary}\r\nContent-Disposition: form-data; name="chunk"; filename="release.apk"\r\n`
    + "Content-Type: application/vnd.android.package-archive\r\n\r\n",
  );
  const suffix = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    payload: Buffer.concat([prefix, bytes, suffix]),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}

describe("mobile release routes", () => {
  it("reports an unavailable release before an APK is published", async () => {
    const app = await buildApp();
    const status = await app.inject({ method: "GET", url: "/api/mobile-release" });
    const download = await app.inject({ method: "GET", url: "/api/mobile-release/download" });

    expect(status.statusCode).toBe(200);
    expect(status.json()).toEqual({ available: false });
    expect(download.statusCode).toBe(404);
    await app.close();
  });

  it("rejects release mutations below the admin access tier", async () => {
    const app = await buildApp(99);
    const response = await app.inject({
      method: "POST",
      url: "/api/mobile-release/uploads",
      payload: { version: "1.0.0", filename: "release.apk", size: 4 },
    });

    expect(response.statusCode).toBe(403);
    await app.close();
  });

  it("publishes, downloads, and removes a chunked APK", async () => {
    const app = await buildApp();
    const apk = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x44, 0x4d]);
    const init = await app.inject({
      method: "POST",
      url: "/api/mobile-release/uploads",
      payload: { version: "1.2.3", filename: "dogmedia.apk", size: apk.length },
    });
    expect(init.statusCode).toBe(201);

    const { uploadId } = init.json();
    const chunk = multipartChunk(0, apk);
    const uploaded = await app.inject({
      method: "POST",
      url: `/api/mobile-release/uploads/${uploadId}/chunks`,
      ...chunk,
    });
    expect(uploaded.statusCode).toBe(200);

    const complete = await app.inject({ method: "POST", url: `/api/mobile-release/uploads/${uploadId}/complete` });
    expect(complete.statusCode).toBe(200);
    expect(complete.json()).toMatchObject({ available: true, version: "1.2.3", size: apk.length });

    const download = await app.inject({ method: "GET", url: "/api/mobile-release/download" });
    expect(download.statusCode).toBe(200);
    expect(download.headers["content-type"]).toContain("application/vnd.android.package-archive");
    expect(download.rawPayload).toEqual(apk);

    const removed = await app.inject({ method: "DELETE", url: "/api/mobile-release" });
    expect(removed.statusCode).toBe(204);
    const status = await app.inject({ method: "GET", url: "/api/mobile-release" });
    expect(status.json()).toEqual({ available: false });
    await app.close();
  });

  it("drains unconsumed stream and returns 400 on invalid chunk index", async () => {
    const app = await buildApp();
    const initRes = await app.inject({
      method: "POST",
      url: "/api/mobile-release/uploads",
      payload: {
        version: "1.0.0",
        filename: "release.apk",
        size: 1024 * 1024,
        versionName: "1.0.0",
        versionCode: 10,
        totalChunks: 2,
        totalBytes: 1024,
      },
    });
    const { uploadId } = JSON.parse(initRes.body);

    const chunk = multipartChunk(999, Buffer.alloc(100));
    const chunkRes = await app.inject({
      method: "POST",
      url: `/api/mobile-release/uploads/${uploadId}/chunks`,
      ...chunk,
    });
    expect(chunkRes.statusCode).toBe(400);
    expect(JSON.parse(chunkRes.body).error).toBe("Invalid upload chunk");
    await app.close();
  });

  it("refreshes the staging directory timestamp when an existing chunk is uploaded again", async () => {
    const app = await buildApp();
    const init = await app.inject({
      method: "POST",
      url: "/api/mobile-release/uploads",
      payload: { version: "1.0.0", filename: "release.apk", size: 6 },
    });
    const { uploadId } = init.json();
    const chunk = multipartChunk(0, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x44, 0x4d]));
    const url = `/api/mobile-release/uploads/${uploadId}/chunks`;
    expect((await app.inject({ method: "POST", url, ...chunk })).statusCode).toBe(200);

    const uploadDir = join(tempDirs.at(-1), "mobile-release", "uploads", uploadId);
    const staleTime = new Date("2025-01-01T00:00:00Z");
    await utimes(uploadDir, staleTime, staleTime);
    expect((await app.inject({ method: "POST", url, ...chunk })).statusCode).toBe(200);
    expect((await stat(uploadDir)).mtimeMs).toBeGreaterThan(staleTime.getTime());
    await app.close();
  });

  it("marks a chunk upload active while its multipart stream is still being written", async () => {
    const app = await buildApp();
    const init = await app.inject({
      method: "POST",
      url: "/api/mobile-release/uploads",
      payload: { version: "1.0.0", filename: "release.apk", size: 4 },
    });
    const { uploadId } = init.json();
    const chunk = multipartChunk(0, Buffer.from("WAIT"));
    const fileOffset = chunk.payload.indexOf(Buffer.from("WAIT"));
    let releaseStream;
    const waitForStream = new Promise((resolve) => { releaseStream = resolve; });
    const payload = Readable.from((async function* () {
      yield chunk.payload.subarray(0, fileOffset);
      await waitForStream;
      yield chunk.payload.subarray(fileOffset);
    })());
    const uploading = app.inject({
      method: "POST",
      url: `/api/mobile-release/uploads/${uploadId}/chunks`,
      headers: chunk.headers,
      payload,
    });
    try {
      for (let attempt = 0; attempt < 50 && !hasActiveUpload(uploadId); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(hasActiveUpload(uploadId)).toBe(true);
    } finally {
      releaseStream();
    }
    expect((await uploading).statusCode).toBe(200);
    expect(hasActiveUpload(uploadId)).toBe(false);
    await app.close();
  });
});

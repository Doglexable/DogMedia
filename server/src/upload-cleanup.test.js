import * as fs from "fs/promises";
import { join } from "path";
import { tmpdir } from "os";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_INCOMPLETE_UPLOAD_MAX_IDLE_MS,
  cleanupIncompleteUploads,
  getIncompleteUploadCleanupConfig,
  withActiveUpload,
} from "./upload-cleanup.js";

let roots = [];

async function makeRoot() {
  const root = await fs.mkdtemp(join(tmpdir(), "pfs-upload-cleanup-"));
  roots.push(root);
  return root;
}

async function makeSession(root, uploadId, mtime) {
  const session = join(root, uploadId);
  await fs.mkdir(session);
  await fs.writeFile(join(session, "manifest.json"), "{}");
  await fs.utimes(session, mtime, mtime);
  return session;
}

async function exists(path) {
  try {
    await fs.stat(path);
    return true;
  } catch {
    return false;
  }
}

afterEach(async () => {
  await Promise.all(roots.map((root) => fs.rm(root, { recursive: true, force: true })));
  roots = [];
});

describe("incomplete upload cleanup", () => {
  it("deletes UUID upload sessions idle for 30 minutes and keeps recent sessions", async () => {
    const root = await makeRoot();
    const stale = await makeSession(root, "11111111-1111-4111-8111-111111111111", new Date("2026-09-20T00:00:00Z"));
    const recent = await makeSession(root, "22222222-2222-4222-8222-222222222222", new Date("2026-09-20T00:20:01Z"));

    const summary = await cleanupIncompleteUploads({
      now: new Date("2026-09-20T00:30:00Z").getTime(),
      uploadRoot: root,
    });

    expect(await exists(stale)).toBe(false);
    expect(await exists(recent)).toBe(true);
    expect(summary).toMatchObject({ scanned: 2, deleted: 1, errors: 0 });
  });

  it("never removes a session while a chunk or completion request is active", async () => {
    const root = await makeRoot();
    const uploadId = "33333333-3333-4333-8333-333333333333";
    const session = await makeSession(root, uploadId, new Date("2026-09-20T00:00:00Z"));

    await withActiveUpload(uploadId, async () => {
      const summary = await cleanupIncompleteUploads({
        now: new Date("2026-09-20T01:00:00Z").getTime(),
        uploadRoot: root,
      });
      expect(summary.active).toBe(1);
      expect(await exists(session)).toBe(true);
    });
  });

  it("removes only abandoned Android release staging directories", async () => {
    const dataDir = await makeRoot();
    const releaseRoot = join(dataDir, "mobile-release", "uploads");
    await fs.mkdir(releaseRoot, { recursive: true });
    const stale = await makeSession(releaseRoot, "44444444-4444-4444-8444-444444444444", new Date("2026-09-20T00:00:00Z"));
    const fresh = await makeSession(releaseRoot, "55555555-5555-4555-8555-555555555555", new Date("2026-09-20T00:50:00Z"));
    const activeId = "66666666-6666-4666-8666-666666666666";
    const active = await makeSession(releaseRoot, activeId, new Date("2026-09-20T00:00:00Z"));
    const published = join(dataDir, "mobile-release", "dogmedia-android.apk");
    await fs.writeFile(published, "published");

    await withActiveUpload(activeId, async () => {
      const summary = await cleanupIncompleteUploads({
        now: new Date("2026-09-20T01:00:00Z").getTime(),
        uploadRoot: releaseRoot,
      });
      expect(summary).toMatchObject({ scanned: 3, deleted: 1, active: 1, errors: 0 });
    });
    expect(await exists(stale)).toBe(false);
    expect(await exists(fresh)).toBe(true);
    expect(await exists(active)).toBe(true);
    expect(await fs.readFile(published, "utf8")).toBe("published");
  });

  it("accepts a release staging root that has not been created yet", async () => {
    const dataDir = await makeRoot();
    const summary = await cleanupIncompleteUploads({
      uploadRoot: join(dataDir, "mobile-release", "uploads"),
    });
    expect(summary).toMatchObject({ scanned: 0, deleted: 0, errors: 0 });
  });

  it("uses a 30-minute default and accepts environment overrides", () => {
    expect(getIncompleteUploadCleanupConfig({}).maxIdleMs).toBe(DEFAULT_INCOMPLETE_UPLOAD_MAX_IDLE_MS);
    expect(getIncompleteUploadCleanupConfig({
      INCOMPLETE_UPLOAD_CLEANUP_ENABLED: "false",
      INCOMPLETE_UPLOAD_CLEANUP_INTERVAL_MS: "1000",
      INCOMPLETE_UPLOAD_MAX_IDLE_MS: "2000",
    })).toEqual({ enabled: false, intervalMs: 1000, maxIdleMs: 2000 });
  });
});

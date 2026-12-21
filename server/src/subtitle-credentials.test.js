import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decryptSubtitleCredential, encryptSubtitleCredential, getSubtitleCredentialKey } from "./subtitle-credentials.js";

describe("subtitle credential storage", () => {
  let directory;
  afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });
  it("persists a key and authenticates ciphertext", async () => {
    directory = await mkdtemp(join(tmpdir(), "subtitle-key-"));
    const key = await getSubtitleCredentialKey(directory);
    expect(await getSubtitleCredentialKey(directory)).toEqual(key);
    const encrypted = encryptSubtitleCredential("secret-value", key);
    expect(encrypted).not.toContain("secret-value");
    expect(decryptSubtitleCredential(encrypted, key)).toBe("secret-value");
    expect(() => decryptSubtitleCredential(encrypted, Buffer.alloc(32))).toThrow();
  });
});

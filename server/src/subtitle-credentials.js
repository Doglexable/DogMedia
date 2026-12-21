import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function getSubtitleCredentialKey(dataDir) {
  const configured = process.env.SUBTITLE_CREDENTIAL_KEY;
  if (configured) {
    const key = Buffer.from(configured, "base64");
    if (key.length !== 32) throw new Error("SUBTITLE_CREDENTIAL_KEY must be a base64-encoded 32-byte key");
    return key;
  }
  await mkdir(dataDir, { recursive: true });
  const path = join(dataDir, ".subtitle-credential-key");
  try {
    const existing = await readFile(path);
    if (existing.length !== 32) throw new Error("Stored subtitle credential key is invalid");
    return existing;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const generated = randomBytes(32);
  try {
    await writeFile(path, generated, { mode: 0o600, flag: "wx" });
    return generated;
  } catch (error) {
    if (error.code === "EEXIST") return readFile(path);
    throw error;
  }
}

export function encryptSubtitleCredential(plainText, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}

export function decryptSubtitleCredential(encoded, key) {
  const payload = Buffer.from(encoded, "base64");
  if (payload.length < 29) throw new Error("Invalid encrypted subtitle credential");
  const decipher = createDecipheriv("aes-256-gcm", key, payload.subarray(0, 12));
  decipher.setAuthTag(payload.subarray(12, 28));
  return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString("utf8");
}

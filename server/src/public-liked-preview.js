import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

const execFileAsync = promisify(execFile);
const pending = new Map();

export async function ensureLikedPreview(dataDir, media, runFfmpeg = execFileAsync) {
  const id = Number(media.id);
  const version = Number(media.source_version) || 1;
  const source = String(media.file_path || "");
  if (!Number.isSafeInteger(id) || id < 1 || !source) throw new Error("Invalid preview source");
  const directory = join(dataDir, ".public-liked-previews");
  const sourceKey = createHash("sha256").update(source).digest("hex").slice(0, 12);
  const filename = `${id}-${version}-${sourceKey}.mp3`;
  const outputPath = join(directory, filename);
  try { await stat(outputPath); return outputPath; } catch {}
  if (pending.has(outputPath)) return pending.get(outputPath);

  const task = (async () => {
    await mkdir(directory, { recursive: true });
    const temporary = `${outputPath}.${process.pid}.${Date.now()}.tmp.mp3`;
    try {
      await runFfmpeg("ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        "-i", join(dataDir, source), "-map", "0:a:0", "-vn", "-t", "30",
        "-ac", "2", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "128k", temporary,
      ], { timeout: 120_000, maxBuffer: 1024 * 1024 });
      const result = await stat(temporary);
      if (result.size === 0) throw new Error("Empty preview");
      await rename(temporary, outputPath);
      const siblings = await readdir(directory);
      await Promise.all(siblings.filter((name) => new RegExp(`^${id}-[0-9]+-[a-f0-9]{12}\\.mp3$`).test(name) && name !== filename)
        .map((name) => rm(join(directory, name), { force: true }).catch(() => {})));
      return outputPath;
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => {});
      throw error;
    }
  })();
  pending.set(outputPath, task);
  try { return await task; } finally { pending.delete(outputPath); }
}

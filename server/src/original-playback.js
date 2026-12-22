import { execFile } from "child_process";
import { randomUUID } from "crypto";
import { mkdir, rename, rm, stat, statfs } from "fs/promises";
import { dirname, join } from "path";
import { promisify } from "util";
import { probeSource, validateEncodedStreams } from "./encoding-worker.js";

const execFileAsync = promisify(execFile);

export function originalPlaybackArgs(inputPath, outputPath, source) {
  const copyVideo = source.videoCodec === "h264" && source.videoPixelFormat === "yuv420p";
  return [
    "-hide_banner", "-loglevel", "error", "-y", "-i", inputPath,
    "-map", "0:v:0", "-map", "0:a?", "-map_metadata", "0",
    "-c:v", copyVideo ? "copy" : "libx264",
    ...(copyVideo ? [] : ["-pix_fmt", "yuv420p", "-preset", "medium", "-crf", "20"]),
    "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "48000",
    "-sn", "-dn", "-movflags", "+faststart", outputPath,
  ];
}

export async function prepareOriginalPlayback({ dataDir, media, pg, sourceVersion, probe = probeSource, runFfmpeg = execFileAsync }) {
  const { rows: highRows } = await pg.query(
    "SELECT status FROM media_encoding_variants WHERE media_id = $1 AND source_version = $2 AND quality = 'high'",
    [media.id, sourceVersion]
  );
  if (!["ready", "skipped"].includes(highRows[0]?.status)) return { pending: true };
  await pg.query(
    `INSERT INTO media_encoding_variants (media_id, source_version, quality, status)
     VALUES ($1, $2, 'ori', 'queued') ON CONFLICT (media_id, quality, source_version) DO NOTHING`,
    [media.id, sourceVersion]
  );
  const { rows: claimed } = await pg.query(
    `UPDATE media_encoding_variants SET status = 'processing', last_error = NULL, attempts = attempts + 1, updated_at = NOW()
     WHERE media_id = $1 AND source_version = $2 AND quality = 'ori' AND status = 'queued' RETURNING id`,
    [media.id, sourceVersion]
  );
  if (!claimed.length) return { pending: true };
  const inputPath = join(dataDir, media.file_path);
  let temporaryPath;
  try {
    const source = await probe(inputPath);
    if (!source.hasVideo) throw new Error("Original source has no video stream");
    const compatible = source.videoCodec === "h264" && source.videoPixelFormat === "yuv420p"
      && (!source.hasAudio || (source.audioCodecs.every((codec) => codec === "aac")
        && source.audioProfiles.every((profile) => profile === "LC")))
      && media.mime_type === "video/mp4";
    const relativePath = compatible ? media.file_path : `${media.category_id}/${media.id}/v${sourceVersion}/ori.mp4`;
    const outputPath = join(dataDir, relativePath);
    temporaryPath = join(dirname(outputPath), `.ori-${randomUUID()}.mp4`);
    if (!compatible) {
      await mkdir(dirname(outputPath), { recursive: true });
      const sourceSize = (await stat(inputPath)).size;
      const free = await statfs(dirname(outputPath));
      if (Number(free.bavail) * Number(free.bsize) < sourceSize + 512 * 1024 * 1024) {
        throw new Error("Insufficient free disk space for browser-safe original");
      }
      await runFfmpeg("ffmpeg", originalPlaybackArgs(inputPath, temporaryPath, source));
    }
    const candidatePath = compatible ? inputPath : temporaryPath;
    const encoded = await probe(candidatePath);
    validateEncodedStreams("video", source, encoded);
    if (encoded.videoCodec !== "h264" || encoded.videoPixelFormat !== "yuv420p") {
      throw new Error("Original playback video is not browser-compatible H.264");
    }
    if (encoded.audioStreamCount < source.audioStreamCount) throw new Error("Original playback lost an audio stream");
    if (encoded.audioCodecs.some((codec) => codec !== "aac") || encoded.audioProfiles.some((profile) => profile !== "LC")) {
      throw new Error("Original playback audio is not browser-compatible AAC-LC");
    }
    if (source.hasAudio) {
      await execFileAsync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-t", "5",
        "-i", candidatePath, "-map", "0:a:0", "-vn", "-f", "null", "-"]);
    }
    const outputStats = await stat(candidatePath);
    if (!outputStats.isFile() || outputStats.size === 0) throw new Error("Original playback is empty");
    const { rows: currentRows } = await pg.query("SELECT source_version FROM media_assets WHERE id = $1", [media.id]);
    if (Number(currentRows[0]?.source_version) !== Number(sourceVersion)) return { stale: true };
    if (!compatible) await rename(temporaryPath, outputPath);
    await pg.query(
      `UPDATE media_encoding_variants SET status = 'ready', file_path = $3, mime_type = 'video/mp4',
       byte_size = $4, last_error = NULL, updated_at = NOW()
       WHERE media_id = $1 AND source_version = $2 AND quality = 'ori'`,
      [media.id, sourceVersion, relativePath, outputStats.size]
    );
    return { ready: true, filePath: relativePath };
  } catch (error) {
    await pg.query(
      `UPDATE media_encoding_variants SET status = 'failed', last_error = $3, updated_at = NOW()
       WHERE media_id = $1 AND source_version = $2 AND quality = 'ori'`,
      [media.id, sourceVersion, String(error.message || error).slice(0, 4000)]
    );
    throw error;
  } finally {
    if (temporaryPath) await rm(temporaryPath, { force: true }).catch(() => {});
  }
}

import { describe, expect, it } from "vitest";
import {
  ENCODING_PRESETS,
  normalizeRequestedQuality,
  selectActualQuality,
  shouldCreateVariant,
} from "./media-quality.js";
import { encodingProgressPercent, ffmpegArgs, validateEncodedStreams } from "./encoding-worker.js";

describe("media quality selection", () => {
  it("keeps omitted stream requests compatible with original media", () => {
    expect(normalizeRequestedQuality(undefined)).toBe("ori");
    expect(normalizeRequestedQuality("cinema")).toBeNull();
  });

  it.each([
    ["high", ["low", "med"], "med"],
    ["high", ["low"], "low"],
    ["med", ["high"], "high"],
    ["low", ["med", "high"], "med"],
    ["low", [], "ori"],
    ["ori", ["low", "med", "high"], "ori"],
  ])("resolves %s against %j to %s", (requested, ready, expected) => {
    expect(selectActualQuality(requested, ready)).toBe(expected);
  });
});

describe("encoding decisions", () => {
  it.each([
    [95_999, true],
    [96_000, true],
    [96_001, true],
  ])("keeps a playable low audio rendition at source bitrate %i", (bitrate, expected) => {
    expect(shouldCreateVariant("audio", { bitrate }, ENCODING_PRESETS.audio.low)).toBe(expected);
  });

  it("creates a low audio rendition when source bitrate is unknown", () => {
    expect(shouldCreateVariant("audio", { bitrate: 0 }, ENCODING_PRESETS.audio.low)).toBe(true);
    expect(shouldCreateVariant("audio", { bitrate: 0 }, ENCODING_PRESETS.audio.high)).toBe(false);
  });

  it("allows an audio tier at the source bitrate without increasing bitrate", () => {
    expect(shouldCreateVariant("audio", { audioBitrate: 160_000 }, ENCODING_PRESETS.audio.med)).toBe(true);
    expect(shouldCreateVariant("audio", { audioBitrate: 160_000 }, ENCODING_PRESETS.audio.high)).toBe(false);
  });

  it.each([
    [{ height: 479, bitrate: 999_999 }, true],
    [{ height: 480, bitrate: 1_000_000 }, true],
    [{ height: 481, bitrate: 900_000 }, true],
    [{ height: 360, bitrate: 1_000_001 }, true],
  ])("always creates a playable low video rendition", (source, expected) => {
    expect(shouldCreateVariant("video", source, ENCODING_PRESETS.video.low)).toBe(expected);
  });

  it("preserves a low-bitrate 720p source as MED without upscaling to HIGH", () => {
    const source = { width: 1280, height: 720, bitrate: 413_704 };
    expect(shouldCreateVariant("video", source, ENCODING_PRESETS.video.med)).toBe(true);
    expect(shouldCreateVariant("video", source, ENCODING_PRESETS.video.high)).toBe(false);
  });

  it("creates HIGH for an exact 1080p source even below the bitrate ceiling", () => {
    const source = { width: 1920, height: 1080, bitrate: 2_000_000 };
    expect(shouldCreateVariant("video", source, ENCODING_PRESETS.video.med)).toBe(true);
    expect(shouldCreateVariant("video", source, ENCODING_PRESETS.video.high)).toBe(true);
  });

  it.each([
    [{ width: 639, height: 400 }, false],
    [{ width: 640, height: 640 }, false],
    [{ width: 400, height: 641 }, true],
  ])("does not upscale low image variants", (source, expected) => {
    expect(shouldCreateVariant("image", source, ENCODING_PRESETS.image.low)).toBe(expected);
  });

  it("uses bounded dimensions in video and image ffmpeg filters", () => {
    expect(ffmpegArgs({ inputPath: "in", outputPath: "out", kind: "video", preset: ENCODING_PRESETS.video.med }).join(" ")).toContain("min(720,ih)");
    expect(ffmpegArgs({ inputPath: "in", outputPath: "out", kind: "image", preset: ENCODING_PRESETS.image.med }).join(" ")).toContain("min(1280,iw)");
  });

  it("maps MKV audio into browser-safe stereo video variants", () => {
    const args = ffmpegArgs({ inputPath: "source.mkv", outputPath: "out.mp4", kind: "video", preset: ENCODING_PRESETS.video.med });
    expect(args).toEqual(expect.arrayContaining([
      "-map", "0:v:0", "0:a:0?", "-c:a", "aac", "-ac", "2", "-ar", "48000",
    ]));
  });

  it("rejects a video rendition when source audio was lost", () => {
    expect(() => validateEncodedStreams("video", { hasAudio: true }, { hasVideo: true, hasAudio: false }))
      .toThrow("missing its source audio stream");
    expect(() => validateEncodedStreams("video", { hasAudio: true }, { hasVideo: true, hasAudio: true }))
      .not.toThrow();
  });
});

describe("encoding progress", () => {
  it("converts ffmpeg microsecond timestamps into bounded percentages", () => {
    expect(encodingProgressPercent("out_time_ms=30000000", 120)).toBe(25);
    expect(encodingProgressPercent("out_time_ms=999000000", 120)).toBe(99);
    expect(encodingProgressPercent("progress=end", 120)).toBe(100);
    expect(encodingProgressPercent("frame=20", 120)).toBeNull();
  });
});

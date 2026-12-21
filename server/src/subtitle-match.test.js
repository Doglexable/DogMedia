import { describe, expect, it } from "vitest";
import { inferSubtitleEpisode, normalizeSubtitleMatch } from "./subtitle-match.js";

describe("subtitle matching metadata", () => {
  it("validates film and episode identifiers before saving", () => {
    expect(normalizeSubtitleMatch({ type: "tv", seriesTitle: "Anime", season: "2", episode: "11", imdbId: "TT1234567" })).toMatchObject({
      type: "tv", seriesTitle: "Anime", season: 2, episode: 11, imdbId: "tt1234567",
    });
    expect(() => normalizeSubtitleMatch({ type: "tv", episode: "-1" })).toThrow("Invalid episode");
    expect(() => normalizeSubtitleMatch({ imdbId: "not-an-id" })).toThrow("Invalid IMDb ID");
  });

  it("infers season and episode from common release names", () => {
    expect(inferSubtitleEpisode("Show.S02E04.1080p.srt")).toEqual({ season: 2, episode: 4 });
    expect(inferSubtitleEpisode("Show 2x04 subtitle.ass")).toEqual({ season: 2, episode: 4 });
    expect(inferSubtitleEpisode("Anime EP13.id.srt")).toEqual({ season: null, episode: 13 });
    expect(inferSubtitleEpisode("Movie.2024.srt")).toBeNull();
  });
});

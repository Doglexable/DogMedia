const TEXT_LIMIT = 160;

function optionalText(value, maxLength = TEXT_LIMIT) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") throw new Error("Subtitle text fields must be strings");
  const result = value.trim();
  if (result.length > maxLength) throw new Error(`Subtitle text must be at most ${maxLength} characters`);
  return result || null;
}

function optionalNumber(value, name, min, max) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw new Error(`Invalid ${name}`);
  return number;
}

export function normalizeSubtitleMatch(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid subtitle metadata");
  const type = optionalText(body.type, 8);
  if (type && type !== "movie" && type !== "tv") throw new Error("Subtitle type must be movie or tv");
  const imdbId = optionalText(body.imdbId, 16);
  if (imdbId && !/^tt\d{7,10}$/i.test(imdbId)) throw new Error("Invalid IMDb ID");
  return {
    type,
    seriesTitle: optionalText(body.seriesTitle),
    year: optionalNumber(body.year, "year", 1888, 2100),
    season: optionalNumber(body.season, "season", 1, 999),
    episode: optionalNumber(body.episode, "episode", 1, 9999),
    absoluteEpisode: optionalNumber(body.absoluteEpisode, "absolute episode", 1, 99999),
    imdbId: imdbId?.toLowerCase() || null,
    tmdbId: optionalNumber(body.tmdbId, "TMDB ID", 1, 2_147_483_647),
  };
}

export function inferSubtitleEpisode(value) {
  const text = String(value || "");
  const seasonEpisode = /(?:^|[^a-z0-9])s(\d{1,3})[ ._-]*e(\d{1,4})(?:[^0-9]|$)/i.exec(text)
    || /(?:^|[^a-z0-9])(\d{1,3})x(\d{1,4})(?:[^0-9]|$)/i.exec(text);
  if (seasonEpisode) return { season: Number(seasonEpisode[1]), episode: Number(seasonEpisode[2]) };
  const episode = /(?:^|[^a-z0-9])(?:ep|episode)[ ._-]*(\d{1,4})(?:[^0-9]|$)/i.exec(text);
  return episode ? { season: null, episode: Number(episode[1]) } : null;
}

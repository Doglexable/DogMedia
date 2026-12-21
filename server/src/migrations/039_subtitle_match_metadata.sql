ALTER TABLE media_assets
  ADD COLUMN IF NOT EXISTS subtitle_type VARCHAR(8),
  ADD COLUMN IF NOT EXISTS subtitle_series_title VARCHAR(160),
  ADD COLUMN IF NOT EXISTS subtitle_year INTEGER,
  ADD COLUMN IF NOT EXISTS subtitle_season INTEGER,
  ADD COLUMN IF NOT EXISTS subtitle_episode INTEGER,
  ADD COLUMN IF NOT EXISTS subtitle_absolute_episode INTEGER,
  ADD COLUMN IF NOT EXISTS subtitle_imdb_id VARCHAR(16),
  ADD COLUMN IF NOT EXISTS subtitle_tmdb_id INTEGER;

ALTER TABLE media_assets
  ADD CONSTRAINT media_assets_subtitle_type_check CHECK (subtitle_type IS NULL OR subtitle_type IN ('movie', 'tv')),
  ADD CONSTRAINT media_assets_subtitle_year_check CHECK (subtitle_year IS NULL OR subtitle_year BETWEEN 1888 AND 2100),
  ADD CONSTRAINT media_assets_subtitle_season_check CHECK (subtitle_season IS NULL OR subtitle_season BETWEEN 1 AND 999),
  ADD CONSTRAINT media_assets_subtitle_episode_check CHECK (subtitle_episode IS NULL OR subtitle_episode BETWEEN 1 AND 9999),
  ADD CONSTRAINT media_assets_subtitle_absolute_episode_check CHECK (subtitle_absolute_episode IS NULL OR subtitle_absolute_episode BETWEEN 1 AND 99999),
  ADD CONSTRAINT media_assets_subtitle_tmdb_id_check CHECK (subtitle_tmdb_id IS NULL OR subtitle_tmdb_id > 0);

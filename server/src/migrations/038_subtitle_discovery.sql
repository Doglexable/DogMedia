ALTER TABLE media_assets
ADD COLUMN IF NOT EXISTS original_filename VARCHAR(512);

CREATE TABLE IF NOT EXISTS subtitle_provider_keys (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  provider VARCHAR(32) NOT NULL DEFAULT 'subdl',
  encrypted_key TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_media_subtitles (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_id INTEGER NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  provider VARCHAR(32) NOT NULL,
  provider_file_id VARCHAR(255) NOT NULL,
  language VARCHAR(16) NOT NULL DEFAULT 'und',
  title VARCHAR(255),
  format VARCHAR(16) NOT NULL,
  has_ass_styling BOOLEAN NOT NULL DEFAULT FALSE,
  vtt_path VARCHAR(512) NOT NULL,
  ass_path VARCHAR(512),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, media_id, provider, provider_file_id)
);

CREATE INDEX IF NOT EXISTS user_media_subtitles_user_media
ON user_media_subtitles (user_id, media_id);

ALTER TABLE media_subtitles
ADD COLUMN IF NOT EXISTS source_user_subtitle_id BIGINT REFERENCES user_media_subtitles(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS media_subtitles_source_user_subtitle_id_unique
ON media_subtitles (source_user_subtitle_id) WHERE source_user_subtitle_id IS NOT NULL;

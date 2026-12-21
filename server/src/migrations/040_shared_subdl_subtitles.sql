ALTER TABLE media_subtitles
ADD COLUMN IF NOT EXISTS provider VARCHAR(32),
ADD COLUMN IF NOT EXISTS provider_file_id VARCHAR(255);

UPDATE media_subtitles AS shared
SET provider = personal.provider,
    provider_file_id = personal.provider_file_id
FROM user_media_subtitles AS personal
WHERE shared.source_user_subtitle_id = personal.id
  AND shared.provider IS NULL;

CREATE INDEX IF NOT EXISTS media_subtitles_provider_file
ON media_subtitles (media_id, provider, provider_file_id)
WHERE provider_file_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS media_subtitles_direct_subdl_file_unique
ON media_subtitles (media_id, provider_file_id)
WHERE provider = 'subdl' AND provider_file_id IS NOT NULL AND source_user_subtitle_id IS NULL;

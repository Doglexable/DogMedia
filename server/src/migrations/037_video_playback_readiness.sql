-- Existing media remains visible. New video uploads enter preparing explicitly.
ALTER TABLE media_assets
ADD COLUMN IF NOT EXISTS playback_status VARCHAR(16) NOT NULL DEFAULT 'ready';

ALTER TABLE media_assets
ADD COLUMN IF NOT EXISTS playback_error TEXT;

ALTER TABLE media_assets
DROP CONSTRAINT IF EXISTS media_assets_playback_status_check;

ALTER TABLE media_assets
ADD CONSTRAINT media_assets_playback_status_check
CHECK (playback_status IN ('preparing', 'ready', 'failed'));

CREATE INDEX IF NOT EXISTS idx_media_assets_playback_status
ON media_assets (playback_status) WHERE playback_status <> 'ready';

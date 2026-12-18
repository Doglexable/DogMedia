CREATE TABLE stream_tokens (
    id BIGSERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(80) NOT NULL,
    token_hash CHAR(64) NOT NULL UNIQUE,
    session_version INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ
);

CREATE INDEX stream_tokens_user_active_idx ON stream_tokens (user_id, created_at DESC) WHERE revoked_at IS NULL;

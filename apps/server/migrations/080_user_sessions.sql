-- Where an account is signed in: one row per sign-in, named by the token's own id. Only a coarse
-- name of the browser and system is kept, never the full browser text, an address or a place.
CREATE TABLE user_sessions (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_version BIGINT NOT NULL,
    client TEXT NOT NULL DEFAULT 'unknown',
    platform TEXT NOT NULL DEFAULT 'unknown',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    -- A signed-out sign-in stays until its token has expired, so the token stays refused.
    revoked_at TIMESTAMPTZ,
    CONSTRAINT user_sessions_client CHECK (char_length(client) <= 32),
    CONSTRAINT user_sessions_platform CHECK (char_length(platform) <= 32)
);

CREATE INDEX idx_user_sessions_user ON user_sessions(user_id, last_used_at DESC);
CREATE INDEX idx_user_sessions_expires ON user_sessions(expires_at);

-- "Sign out all others" also ends sign-ins from before this table that were not used since and
-- so have no row: tokens without a row issued up to this moment are refused.
ALTER TABLE users ADD COLUMN unlisted_sessions_ended_at TIMESTAMPTZ;

-- The sign-in a browser subscribed from, so ending that sign-in ends its notifications too.
ALTER TABLE push_subscriptions
    ADD COLUMN session_id UUID REFERENCES user_sessions(id) ON DELETE SET NULL;

CREATE INDEX idx_push_subscriptions_session ON push_subscriptions(session_id)
    WHERE session_id IS NOT NULL;

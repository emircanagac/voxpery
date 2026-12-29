-- Bots are accounts that belong to one server and sign in with a token instead of a password.
-- The server owner manages them; their permissions come from roles, like any member's.
ALTER TABLE users
    ADD COLUMN is_bot BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE server_bots (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    server_id UUID NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    -- SHA-256 of the token (hex). The token itself is shown once and never stored.
    token_hash TEXT NOT NULL UNIQUE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    token_created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_server_bots_server ON server_bots(server_id);

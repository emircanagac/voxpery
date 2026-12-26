-- Invite links beside a server's own lasting code: each can expire, admit a limited number of
-- people, and be removed on its own.
CREATE TABLE server_invites (
    code VARCHAR(32) PRIMARY KEY,
    server_id UUID NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ,
    max_uses INTEGER CHECK (max_uses > 0),
    uses INTEGER NOT NULL DEFAULT 0 CHECK (uses >= 0 AND (max_uses IS NULL OR uses <= max_uses))
);
CREATE INDEX idx_server_invites_server ON server_invites(server_id, created_at);
CREATE INDEX idx_server_invites_created_by ON server_invites(created_by);
CREATE INDEX idx_server_invites_expires_at ON server_invites(expires_at) WHERE expires_at IS NOT NULL;

-- People who joined with the server's own code since it was last reset.
ALTER TABLE servers ADD COLUMN invite_uses INTEGER NOT NULL DEFAULT 0;

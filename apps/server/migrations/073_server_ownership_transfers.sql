-- An owner's open offer to hand a server to one of its members. Nothing changes until that member
-- accepts. Both people must stay members: the offer goes with either membership.
CREATE TABLE server_ownership_transfers (
    server_id UUID PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
    from_user_id UUID NOT NULL,
    to_user_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    CHECK (from_user_id <> to_user_id),
    FOREIGN KEY (server_id, from_user_id) REFERENCES server_members(server_id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (server_id, to_user_id) REFERENCES server_members(server_id, user_id) ON DELETE CASCADE
);
CREATE INDEX idx_server_ownership_transfers_to ON server_ownership_transfers(to_user_id);
CREATE INDEX idx_server_ownership_transfers_from ON server_ownership_transfers(server_id, from_user_id);

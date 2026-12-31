-- Two-step sign-in, only for accounts that turned it on. The authenticator app's key is stored
-- encrypted; `last_used_step` is the time step of the newest accepted code, so no code works twice.
CREATE TABLE user_two_step (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    secret BYTEA NOT NULL,
    recovery_salt BYTEA NOT NULL,
    last_used_step BIGINT NOT NULL,
    enabled_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Unused recovery codes, as slow hashes. A code is deleted when it is used.
CREATE TABLE user_recovery_codes (
    user_id UUID NOT NULL REFERENCES user_two_step(user_id) ON DELETE CASCADE,
    code_hash BYTEA NOT NULL,
    PRIMARY KEY (user_id, code_hash)
);

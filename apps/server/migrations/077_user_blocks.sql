-- People a user blocked. The list belongs to the blocker alone; the blocked person is never told.
CREATE TABLE user_blocks (
    blocker_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    blocked_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (blocker_id, blocked_id),
    CONSTRAINT user_blocks_not_self CHECK (blocker_id <> blocked_id)
);

-- Every direct message and friend request asks in both directions, and account deletion by the
-- blocked side.
CREATE INDEX idx_user_blocks_blocked ON user_blocks(blocked_id);

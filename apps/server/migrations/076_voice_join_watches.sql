-- Voice channels a user asked to hear about when someone joins them. The choice belongs to the
-- user alone; nobody else can see it.
CREATE TABLE voice_join_watches (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, channel_id)
);

-- Every voice join asks who watches the channel.
CREATE INDEX idx_voice_join_watches_channel ON voice_join_watches(channel_id);

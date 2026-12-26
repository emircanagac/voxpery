-- Mutes can end by themselves and also cover direct messages and groups, and every server can
-- have its own notification level.

-- NULL: muted until turned back on. An ended mute counts as no mute; its row is removed with the
-- account's next mute change.
ALTER TABLE notification_mutes ADD COLUMN muted_until TIMESTAMPTZ;
ALTER TABLE notification_mutes ADD COLUMN dm_channel_id UUID REFERENCES dm_channels(id) ON DELETE CASCADE;

ALTER TABLE notification_mutes DROP CONSTRAINT notification_mutes_one_target;
ALTER TABLE notification_mutes ADD CONSTRAINT notification_mutes_one_target
    CHECK (num_nonnulls(server_id, channel_id, dm_channel_id) = 1);

CREATE UNIQUE INDEX idx_notification_mutes_user_dm_channel
    ON notification_mutes(user_id, dm_channel_id)
    WHERE dm_channel_id IS NOT NULL;

-- What a server notifies this user about. A server without a row follows the setting of the
-- device.
CREATE TABLE server_notification_levels (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    server_id UUID NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    level TEXT NOT NULL CHECK (level IN ('all', 'mentions', 'none')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, server_id)
);

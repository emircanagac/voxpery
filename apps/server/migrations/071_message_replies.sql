-- A reply points to the message it answers instead of carrying a copy of its text. Both messages
-- are always in the same channel. `is_reply` stays when the answered message is deleted, so the
-- reply can say that it answers a deleted message.

ALTER TABLE messages
    ADD COLUMN reply_to_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
    ADD COLUMN is_reply BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE dm_messages
    ADD COLUMN reply_to_message_id UUID REFERENCES dm_messages(id) ON DELETE SET NULL,
    ADD COLUMN is_reply BOOLEAN NOT NULL DEFAULT FALSE;

-- Deleting a message looks up its replies.
CREATE INDEX idx_messages_reply_to
    ON messages (reply_to_message_id) WHERE reply_to_message_id IS NOT NULL;
CREATE INDEX idx_dm_messages_reply_to
    ON dm_messages (reply_to_message_id) WHERE reply_to_message_id IS NOT NULL;

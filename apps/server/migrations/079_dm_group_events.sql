-- Who joined and left a group DM, shown as small lines between its messages. One row per person.
-- They are not messages: nothing about them is unread, searched, pinned or exported.
CREATE TABLE dm_group_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    channel_id UUID NOT NULL REFERENCES dm_channels(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    -- Who added the member. Not kept for the other kinds.
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    member_id UUID REFERENCES users(id) ON DELETE SET NULL,
    -- True when the group got a new owner because this member left.
    owner_changed BOOLEAN NOT NULL DEFAULT FALSE,
    new_owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT dm_group_events_kind CHECK (kind IN ('added', 'left', 'removed')),
    CONSTRAINT dm_group_events_actor CHECK (kind = 'added' OR actor_id IS NULL),
    CONSTRAINT dm_group_events_owner CHECK (kind = 'left' OR NOT owner_changed),
    CONSTRAINT dm_group_events_new_owner CHECK (owner_changed OR new_owner_id IS NULL)
);

CREATE INDEX idx_dm_group_events_channel ON dm_group_events(channel_id, created_at DESC);

-- Account deletion looks up every reference to the account.
CREATE INDEX idx_dm_group_events_actor ON dm_group_events(actor_id) WHERE actor_id IS NOT NULL;
CREATE INDEX idx_dm_group_events_member ON dm_group_events(member_id) WHERE member_id IS NOT NULL;
CREATE INDEX idx_dm_group_events_new_owner ON dm_group_events(new_owner_id) WHERE new_owner_id IS NOT NULL;

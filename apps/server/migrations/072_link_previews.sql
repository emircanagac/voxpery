-- Cards with the title, text and picture of the pages a message links to. The server reads each
-- page once; a message keeps its own copy, so old messages do not depend on the cache.

ALTER TABLE messages
    ADD COLUMN link_previews JSONB,
    ADD COLUMN link_previews_hidden BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE dm_messages
    ADD COLUMN link_previews JSONB,
    ADD COLUMN link_previews_hidden BOOLEAN NOT NULL DEFAULT FALSE;

-- What was read from a page, for up to 24 hours, without who linked to it. A page without a title,
-- or one that could not be read, has no title here and is tried again sooner.
CREATE TABLE link_preview_cache (
    url_hash BYTEA PRIMARY KEY,
    host TEXT NOT NULL,
    title TEXT,
    description TEXT,
    image_url TEXT,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_link_preview_cache_fetched_at ON link_preview_cache (fetched_at);

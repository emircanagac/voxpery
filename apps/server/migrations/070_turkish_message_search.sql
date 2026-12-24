-- Search treats the Turkish pairs I/ı and İ/i as one letter, which ILIKE does not. The search
-- compares this expression, so the trigram indexes hold it instead of the plain text.

CREATE INDEX idx_messages_search_trgm
    ON messages USING GIN (translate(content, 'İIı', 'iii') gin_trgm_ops);
CREATE INDEX idx_dm_messages_search_trgm
    ON dm_messages USING GIN (translate(content, 'İIı', 'iii') gin_trgm_ops);

DROP INDEX IF EXISTS idx_messages_content_trgm;
DROP INDEX IF EXISTS idx_dm_messages_content_trgm;

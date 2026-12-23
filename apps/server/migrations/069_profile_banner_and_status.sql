-- Profile banners are files in the attachment storage, like uploaded avatars. The version changes
-- with the image, so clients can cache each URL indefinitely.
ALTER TABLE users
    ADD COLUMN banner_version TEXT,
    ADD COLUMN banner_file_backend TEXT CHECK (banner_file_backend IN ('local', 's3')),
    ADD COLUMN banner_file_key TEXT;

CREATE FUNCTION public_banner_url(user_id UUID, banner_version TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
    SELECT '/api/images/users/' || user_id::text || '/banner?v=' || banner_version
$$;

-- A short status message under the name, with an optional end.
ALTER TABLE users
    ADD COLUMN status_text TEXT CHECK (char_length(status_text) BETWEEN 1 AND 80),
    ADD COLUMN status_expires_at TIMESTAMPTZ;

-- NULL without a message or once it has ended.
CREATE FUNCTION public_status_message(status_text TEXT, status_expires_at TIMESTAMPTZ)
RETURNS JSONB
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    SELECT CASE
        WHEN status_text IS NOT NULL AND (status_expires_at IS NULL OR status_expires_at > NOW())
            THEN jsonb_build_object('text', status_text, 'expires_at', status_expires_at)
    END
$$;

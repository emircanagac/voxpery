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

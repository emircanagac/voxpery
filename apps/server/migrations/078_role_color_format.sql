-- Role colors are written into styles, so only #rrggbb is stored. A short #rgb color keeps its
-- look; anything else is cleared and shows as a role without a color.
UPDATE server_roles SET color = NULLIF(TRIM(color), '') WHERE color IS NOT NULL;

UPDATE server_roles
SET color = '#' || repeat(substr(color, 2, 1), 2)
                || repeat(substr(color, 3, 1), 2)
                || repeat(substr(color, 4, 1), 2)
WHERE color ~ '^#[0-9A-Fa-f]{3}$';

UPDATE server_roles SET color = NULL WHERE color !~ '^#[0-9A-Fa-f]{6}$';

ALTER TABLE server_roles
    ADD CONSTRAINT server_roles_color_format CHECK (color ~ '^#[0-9A-Fa-f]{6}$');

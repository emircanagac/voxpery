# Database

Voxpery uses PostgreSQL 16+ and SQLx migrations in `apps/server/migrations`.

## Schema Overview

```
users
 +--< server_members >-- servers --< channels --< messages
 |                       |           |          +--< channel_pins
 |                       |           |          +--< message_reactions
 |                       |           +--< channel_role_overrides
 |                       |
 |                       +--< server_roles --< server_member_roles
 |                       +--< server_channel_categories --< channel_category_role_overrides
|                       +--< server_bans
|                       +--< server_invites
|                       +--- server_ownership_transfers
|                       +--< server_reports
|                       +--< server_automod_rules
|                       +--< server_member_timeouts
|                       +--< server_raid_events
|                       +--< audit_log
 |
 +--< friend_requests
 +--< friendships
 +--< password_reset_tokens
 +--< uploaded_attachments
 |
 +--< channel_reads, message_mentions, notification_mutes, voice_join_watches (per user, see Notifications)
 |
 +--< dm_channel_members >-- dm_channels --< dm_messages --< dm_message_reactions
                             +--< dm_channel_reads
                             +--< dm_channel_pins
```

## Core Tables (Current)

### `users`

Key columns:

- `id`, `username` (case-preserving and case-insensitively unique), `email` (unique), `password_hash`
- `email_verified` (`BOOLEAN`)
- `token_version` (session invalidation counter)
- `unlisted_sessions_ended_at` (sign-ins without a `user_sessions` row issued up to this moment are refused; set by "Sign out all others")
- `about_me` (at most 190 characters, empty by default)
- `avatar_url`
- `avatar_file_backend`, `avatar_file_key`: where an uploaded avatar is stored (migration `064`). Uploaded avatars are files in the attachment storage and `avatar_url` holds `file:<version>` (`file:<version>-gif` for a GIF that moves); a background job moves older data URLs there and keeps their version.
- `avatar_version` (generated: the first 16 hex characters of the MD5 of `avatar_url` when it is a data URL, otherwise `NULL`). `public_avatar_url(id, avatar_version, avatar_url)` turns it into the `/api/images/users/:user_id/avatar?v=` path that list queries return instead of the inline image.
- `banner_version`, `banner_file_backend`, `banner_file_key`: the profile banner, a file in the attachment storage like an avatar (migration `069`); all `NULL` without one. `public_banner_url(id, banner_version)` returns its `/api/images/users/:user_id/banner?v=` path.
- `status_text` (1 to 80 characters, nullable), `status_expires_at` (nullable; `NULL` keeps the message until it is changed): the status message (migration `069`). `public_status_message(status_text, status_expires_at)` returns it as JSON, or `NULL` once it has ended; the server clears ended messages every ten minutes.
- `status` (string; runtime uses `online`/`dnd`/`offline`)
- `dm_privacy` (`everyone` or `friends`; new accounts default to `everyone`)
- `google_id` (nullable unique)
- `username_changed_at`
- `terms_version`, `terms_accepted_at`
- `privacy_notice_version`, `privacy_notice_acknowledged_at`
- `kvkk_notice_version`, `kvkk_notice_acknowledged_at`
- `is_system` (`BOOLEAN`): marks the single deleted-account placeholder that keeps the servers, moderation records and pins of deleted users (unique partial index, migration `059`). The placeholder is found by this flag only; its `system.local` address is reserved for registration.
- `disabled_at` (`TIMESTAMPTZ`, nullable): set when an operator disabled the account; such an account cannot sign in and every session check refuses its tokens (see `docs/DEPLOYMENT.md`). A check constraint keeps the `is_system` placeholder enabled. Added in migration `068`.
- `created_at`

### `pending_google_registrations`

- Migration `051` stores short-lived context for a verified Google identity awaiting explicit signup acknowledgements.
- Columns: hashed opaque cookie secret, CSRF token, verified Google ID/email, normalized username seed, allowlisted return origin/path, optional desktop PKCE challenge, and expiry.
- No Google access/refresh token is stored. Context expires after 10 minutes, is checked on every read, and expired rows are cleaned every minute and before creating another context.
- Finalization locks the pending row and creates the user, privacy audit, and pending deletion in one transaction. Unique identity constraints and row locking reject concurrent/replayed completion.

### `pending_desktop_registrations`

- Migration `052` stores short-lived context for desktop email registration completed in the browser.
- Columns: hashed opaque cookie secret (primary key), CSRF token, allowlisted return origin (`voxpery://auth`), sanitized redirect path, desktop PKCE challenge, and expiry (10 minutes).
- No account data, password or CAPTCHA token is stored. Expired rows are ignored on every read and removed every minute and before a new context is created. Starting a context is rate-limited per client IP, with a shared wider limit when the IP is unknown.
- Finalization locks the row, creates the user and privacy audit, and deletes the context in one transaction. Fixable validation errors keep the context so the form can be resubmitted; the single-use desktop code is issued only after commit.

### `servers`

- `id`, `name`, `icon_url`, `description`, `owner_id`, `invite_code`, `created_at`, `client_request_id` (nullable; the client's id for a create request, so a retry returns the same server)

### `server_onboarding_guides`

- One optional welcome guide row per server.
- Columns: `server_id`, `enabled`, `title`, `body`, `recommended_channel_ids`, `starter_tasks`, `updated_at`
- `recommended_channel_ids` stores up to 6 server channel UUIDs; route validation ensures they belong to the server.
- `starter_tasks` stores up to 6 short checklist items shown to members in the welcome panel.

### `server_members`

- `server_id`, `user_id`, `joined_at`
- `voice_server_muted`, `voice_server_deafened` store moderator-enforced voice restrictions; `server_voice_moderation_holds` keeps them across a departure. Voice leave, channel switches, and WebSocket reconnects do not clear them; a moderator update and its audit entries commit together.
- Ownership is read only from `servers.owner_id`; authorization comes from role bitmasks. The legacy `role` column was dropped in migration `057`.
- Migration `049` backfills missing membership in the official `voxpery` community for existing unbanned accounts. It preserves existing roles and join dates and does not add banned accounts. If the official server is first created after migration, its creation path adds existing accounts instead.

### `server_roles`

- `id`, `server_id`, `name`, `color`, `position`, `permissions` (`BIGINT`)
- Case-insensitive unique role name per server (`idx_server_roles_server_name`)
- `color` is `#rrggbb` or `NULL` (check `server_roles_color_format`). Migration `078` writes short `#rgb` colors out and clears anything else.

### `server_member_roles`

- Many-to-many mapping for role assignments
- Primary key: `(server_id, user_id, role_id)`
- Roles belong to a membership: the foreign key to `server_members` removes them with it. Migration `060` removed rows left by earlier kicks and departures.

### `server_voice_moderation_holds`

- `server_id`, `user_id`, `voice_server_muted`, `voice_server_deafened`
- Keeps a server mute or deafen while the person is not a member; the row returns to `server_members` when they rejoin, so leaving cannot lift it.

### `channels`

- `id`, `server_id`, `name`, `channel_type` (`text` / `voice`)
- `category` (nullable string)
- `description` (nullable text)
- `position`, `created_at`

Uniqueness (case-insensitive):

- `(server_id, COALESCE(category,''), channel_type, name)` via migration `022`.

### `server_channel_categories`

- Category entities (including empty categories)
- Primary key: `(server_id, name)`
- Position-based ordering

### `channel_role_overrides`

- Channel-level permission overrides per role
- Columns: `channel_id`, `role_id`, `allow`, `deny`

### `channel_category_role_overrides`

- Category-level permission overrides per role
- Columns: `server_id`, `category`, `role_id`, `allow`, `deny`
- FK to `(server_id, name)` in `server_channel_categories`
- Rename-safe FK behavior added in migration `023`.
- Deleting a category removes its overrides in the same transaction; migration `059` removed overrides left behind by earlier deletions.

### `messages`

- `id`, `channel_id`, `user_id`, `content`, `attachments`, `edited_at`, `created_at`, `client_request_id` (nullable; makes a retried send return the first message)
- `is_reply`, `reply_to_message_id` (nullable, `ON DELETE SET NULL`; same channel): the answered message. `is_reply` with no `reply_to_message_id` is a reply to a deleted message. No text of the answered message is stored. Partial index `idx_messages_reply_to`; added in migration `071`, also for `dm_messages`.

- `link_previews` (JSONB, nullable), `link_previews_hidden`: the cards of linked pages, and whether the author removed them. Added in migration `072`, also for `dm_messages`.

### `link_preview_cache`

- `url_hash` (SHA-256 of the address without its `#` part, primary key), `host`, `title`, `description`, `image_url`, `fetched_at`
- What the server read from a linked page, without who linked to it. Rows are deleted after 24 hours; one without a title is a page that could not be read and is tried again after 10 minutes.

### `message_reactions`

- `message_id`, `user_id`, `emoji`, `created_at`
- One reaction per `(message_id, user_id, emoji)`

### `channel_pins`

- `channel_id`, `message_id`, `pinned_by_id`, `pinned_at`
- `pinned_by_id` is nullable (migration `054`): deleting the pinning account clears it and the pin stays.

### `friend_requests`

- `id`, `requester_id`, `receiver_id`, `status`, `created_at`, `responded_at`

### `friendships`

- Canonicalized pair table (`user_a < user_b`)
- Primary key `(user_a, user_b)`

### `channel_reads`

- `user_id`, `channel_id`, `last_read_message_id` (nullable, `ON DELETE SET NULL`), `last_read_at`, `updated_at`
- Primary key `(user_id, channel_id)`. `last_read_at` is the creation time of the last message read, not the time of reading; the upsert only moves it forward. A channel without a row counts as read up to `server_members.joined_at`. Added in migration `066`.

### `message_mentions`

- `message_id`, `user_id`, `channel_id`, `created_at`; primary key `(message_id, user_id)`
- Mentions by name in server messages, at most 20 per message, only members who can see the channel. `channel_id` and `created_at` copy the message's values so mention counts read one index (`idx_message_mentions_user_channel`). Rewritten in the transaction that edits the message; all references cascade. `@everyone`/`@here` are the boolean `messages.mention_everyone` instead (partial index `idx_messages_channel_mention_everyone`). Added in migration `066`.

### `user_sessions`

- `id` (the `jti` of the sign-in's token), `user_id`, `token_version`, `client`, `platform`, `created_at`, `last_used_at`, `expires_at`, `revoked_at`
- One row per sign-in, written when a token is issued. `client` and `platform` are coarse names; no user agent or IP address is stored. A signed-out row keeps `revoked_at` until its token has expired, so the token stays refused. Expired rows, and rows of an earlier `token_version`, are deleted every 10 minutes; a password change deletes them at once. Cascades with the account. Added in migration `080`.

### `user_two_step` and `user_recovery_codes`

- `user_two_step`: `user_id` (primary key), `secret` (the authenticator app's key, encrypted by the application), `recovery_salt`, `last_used_step`, `enabled_at`. A row exists only while two-step sign-in is on.
- `user_recovery_codes`: `user_id`, `code_hash`; primary key both. One row per unused code; a used one is deleted.
- Turning it off deletes the row and its codes; both cascade with the account. Added in migration `081`.

### `push_subscriptions`

- `id`, `user_id`, `endpoint` (unique, at most 2048 characters), `p256dh`, `auth`, `created_at`, `last_used_at`, `session_id` (the sign-in of the browser, migration `080`)
- One row per browser (Web Push). An endpoint subscribed again by another account moves to it; the application keeps an account's newest 10. Rows are deleted by turning the setting off, signing out there or from another device, a changed password, a `404`/`410` from the push service, or account deletion (cascade). The endpoint is a capability URL of the push service and is never logged or exported. Added in migration `067`.

### `notification_mutes`

- `user_id`, `server_id`, `channel_id`, `dm_channel_id`, `created_at`, `muted_until`; exactly one of the three targets is set (`CHECK num_nonnulls(...) = 1`)
- `muted_until` is `NULL` for a mute without an end. An ended mute counts as no mute everywhere (`muted_until > NOW()`); its row is removed with the account's next mute change.
- Partial unique indexes on `(user_id, server_id)`, `(user_id, channel_id)` and `(user_id, dm_channel_id)`. All references cascade. Rows of a server the user left stay and apply again on rejoin. Added in migration `066`; `dm_channel_id` and `muted_until` in `075`.

### `server_notification_levels`

- `user_id`, `server_id` (primary key together), `level` (`all`, `mentions` or `none`), `updated_at`
- A server without a row follows the notification setting of the device. Both references cascade. Added in migration `075`.

### `voice_join_watches`

- `user_id`, `channel_id` (primary key together), `created_at`; index on `channel_id`
- The voice channels a user wants to hear about when someone joins them. Both references cascade; rows of a server the user left stay without effect and apply again on rejoin. Added in migration `076`.

### `user_notes`

- `author_id`, `target_user_id`, `note` (1-1,000 characters), `created_at`, `updated_at`
- Primary key `(author_id, target_user_id)`; a user has one private note per other user. Both references cascade, so a note disappears with either account.

### Message search

- `idx_messages_search_trgm` and `idx_dm_messages_search_trgm` (migration `070`) are `pg_trgm` GIN indexes for substring search on `translate(content, 'İIı', 'iii')`, so the Turkish I/ı and İ/i match each other; a query must compare that same expression to use them. Terms shorter than three characters cannot use them and fall back to the channel index. A server-wide search on 1.2 million messages (1 million in the 40 channels searched) took under 1 ms for a rare word, 0.45 s for a word in every third message, and 0.6 s for one or two letters.

### `user_blocks`

- `blocker_id`, `blocked_id` (primary key together), `created_at`; index on `blocked_id`
- Whom a user blocked. A block works in both directions for direct messages and friend requests, but only the blocker can see it. Both references cascade. Added in migration `077`.

### `dm_friendship_ends`

- `user_a`, `user_b` (canonicalized like `friendships`), `ended_at`
- A `friends`-only account stays reachable by someone it wrote to, but only through messages written after this time. Friendships that ended before migration `060` have no row.

### `dm_channels`

- `id`, `created_at`, `is_group`, `name`, `owner_id`
- One-to-one DMs have `is_group = FALSE` and exactly two members. Group DMs (`is_group = TRUE`) have up to 8 members, an optional `name` (1-64 characters) and an `owner_id` that falls back to the longest-standing member when the owner leaves or deletes their account.

### `dm_channel_members`

- `channel_id`, `user_id`, `joined_at`, `hidden_at`, `pinned_at`
- `hidden_at` stores whether that specific user has hidden the DM from their sidebar.
- `pinned_at` stores that user's pinned-conversation preference; it is not shared with the peer.
- Hidden DMs remain intact and return only when explicitly reopened or when a message newer than `hidden_at` arrives. Hiding a DM also clears its pin.
- DM lists put pinned conversations first, then order each group by latest message activity.

### `dm_group_events`

- `id`, `channel_id`, `kind` (`added`, `left`, `removed`), `actor_id`, `member_id`, `owner_changed`, `new_owner_id`, `created_at`
- The lines "added", "left" and "was removed" between the messages of a group DM, one row per person. `actor_id` is set only for `added`; `new_owner_id` only when a leaving owner handed the group over.
- They are not messages: nothing is unread, searched, pinned or exported. They go with the group. When an account is deleted its references become `NULL` and the lines say "Deleted User"; a deleted account leaves its groups with such a line. Added in migration `079`; earlier changes have no row.

### `dm_messages`

- `id`, `channel_id`, `user_id`, `content`, `attachments`, `edited_at`, `created_at`, `client_request_id` (nullable; makes a retried send return the first message)
- `is_reply`, `reply_to_message_id`: as in `messages` (index `idx_dm_messages_reply_to`)
- `link_previews`, `link_previews_hidden`: as in `messages`

### `dm_message_reactions`

- `message_id`, `user_id`, `emoji`, `created_at`

### `dm_channel_reads`

- `channel_id`, `user_id`, `last_read_message_id`, `read_at`
- Used by `GET /api/dm/channels` to derive per-user `unread_count`, and by `DmRead` WebSocket events to synchronize unread badges across sessions.

### `dm_channel_pins`

- `dm_channel_id`, `dm_message_id`, `pinned_by_id`, `pinned_at`
- `pinned_by_id` is nullable (migration `054`), as in `channel_pins`.

### `audit_log`

- `id`, `at`, `actor_id`, `server_id`, `action`, `resource_type`, `resource_id`, `channel_id`, `reason`, `details`
- Voice moderation rows use `resource_id` for the target member and `channel_id` for the affected or destination voice channel. Move details preserve both source and destination channel names/IDs.
- `message_delete` rows (a moderator deleted someone else's message) use `resource_id` for the author, `channel_id` for the channel and `details.message_id`; the text is never stored.
- Retention: rows older than 180 days are deleted by a job that runs every 10 minutes, in batches of 5000 (`services::audit::purge_stale`, index `idx_audit_log_at`).
- Quoted message text: `message_edit` rows hold `before_preview`/`after_preview` and `automod_message_block` rows hold `content_preview`/`matched_value` (up to 160 characters). The quote follows the message: deleting a message clears its edit rows in the same transaction, deleting an account clears the rows of its messages and its AutoMod rows before they move to the placeholder account, and the periodic job clears edit rows whose message went away with its channel or server. Migration `065` added the partial index `idx_audit_log_message_edit_resource` and cleared what was left from before.

### `server_invites`

- Links beside `servers.invite_code`: `code` (primary key), `server_id`, `created_by` (nullable), `created_at`, `expires_at` (nullable), `max_uses` (nullable), `uses`. Added in migration `074`, with `servers.invite_uses`, which counts joins with the server's own code since its last reset.
- Expired links are deleted 30 days later by the periodic cleanup, so they can say that they expired until then.

### `server_ownership_transfers`

- The open offer to hand a server to a member, at most one per server: `server_id` (primary key), `from_user_id`, `to_user_id`, `created_at`, `expires_at`. Added in migration `073`.
- Both people reference `server_members`, so the offer goes when either leaves the server.

### `server_bans`

- `server_id`, `user_id`, `banned_by`, `reason`, `created_at`

### `server_reports`

- `id`, `server_id`, `reporter_user_id`, `reported_user_id`
- optional linkage: `channel_id`, `message_id`
- moderation fields: `reason`, `details`, `status`, `resolved_at`, `resolved_by`
- timeline: `created_at`

### `server_automod_rules`

- Server-level AutoMod configuration for blocked keywords, invite links, links, and mention spam.
- Key fields: `trigger_type`, `pattern`, `mention_limit`, `enabled`, `exempt_role_ids`, `exempt_channel_ids`.
- Matching rules block server-channel sends/edits before message persistence and write `automod_message_block` audit entries.

### `server_member_timeouts`

- Active temporary moderation actions keyed by `(server_id, user_id)`.
- Key fields: `timed_out_until`, `timeout_by`, `reason`, `created_at`, `updated_at`.
- Active rows block message sends/edits and new reactions until expiration or moderator clearing.

### `server_raid_events`

- Persistent moderation activity timeline for raid signals.
- `event_type` values: `join_burst`, `new_account_join_burst`, `message_burst`, `invite_spike`.
- Optional linkage: `user_id`, `channel_id`, `metadata`.
- `metadata` holds counts and windows only, never IP addresses; migration `059` removed the `client_ip` that join-burst events (and their `audit_log` entries) stored before.

### `password_reset_tokens`

- `id`, `user_id` (unique), `token_hash`, `expires_at`, `created_at`

### `email_verification_tokens`

- `user_id` (unique), `email`, `token_hash`, `expires_at`, `created_at`
- Used for new-account verification and verified email changes.

### `uploaded_attachments`

- `id`, `user_id`, `storage_backend`, `storage_key` (unique)
- `original_name`, `content_type`, `size_bytes`, `sha256`
- malware fields: `scan_status`, `malware_signature`
- `created_at`
- `last_claimed_at`: when the file was last uploaded (an identical re-upload reuses the row and updates it).
- `release_check_at`: when the server next checks whether the upload is still used; `NULL` once it was found in use.
- Unused uploads are released (migration `055`). Triggers on `messages` and `dm_messages` set `release_check_at` for the files of every deleted message, including messages removed with their channel, server or DM. A periodic job (every 10 minutes, and right after a message delete) deletes uploads that no message references and that were last uploaded more than 24 hours ago, subtracts their size from `users.storage_used_bytes` in the same transaction and removes the files after the commit. Unsent uploads therefore stay usable for 24 hours.
- `storage_backend` says where the file is: `local` or `s3`. Files are removed after the commit through `pending_file_deletions` (below), so a failed removal is retried.
- Message `attachments` reference uploads by `id`; migration `055` added the id to older references that only had a URL. GIN indexes on `messages.attachments` and `dm_messages.attachments` serve the "still in use" and attachment-access lookups.

### `pending_file_deletions`

- `storage_key` (primary key), `attempts`, `last_attempt_at`, `created_at`
- Account deletion and the unused-upload release queue the files of the rows they delete in the same transaction and remove them after the commit. An entry is dropped once its file is gone; failed removals are retried by the 10-minute release job (migration `059`), which locks each entry with `FOR UPDATE SKIP LOCKED` so instances never work on the same one.

## Transactional Write Invariants

Critical multi-row writes use explicit PostgreSQL transactions and serialize competing requests before checking invariants:

- Direct-message creation acquires a transaction-scoped advisory lock for the canonical user pair. Channel creation, both membership rows, and caller unhide then commit together, so concurrent opens resolve to one shared DM.
- Server creation commits the server, owner membership, default text/voice channels, default category, and bootstrap roles as one unit. A failed bootstrap cannot expose a partially initialized server.
- Member-role replacement locks the server and target membership rows, re-checks permissions on the same connection, validates requested roles in one batch, replaces assignments in bulk, and writes its audit entry in one transaction.
- Channel creation and deletion serialize on the same server-row lock. Text-channel deletion counts the remaining channels while holding that lock, so concurrent deletes cannot remove the final text channel.
- Pin additions lock their server or DM channel before enforcing the 50-pin limit. Reaction additions lock their server or DM message before enforcing the 20-distinct-emoji limit.
- Open user and message reports are protected by partial unique indexes. Concurrent duplicate submissions resolve to the existing moderation-queue item instead of creating duplicate rows.
- Releasing unused uploads locks candidate rows with `FOR UPDATE SKIP LOCKED`, so several server instances can run the job at once. An upload that is being reused takes the same row lock first and restarts its grace period.

Lookup indexes added in migration `056`: `users (lower(email))` for case-insensitive sign-in and registration checks, and `token_hash` on `password_reset_tokens` and `email_verification_tokens`.

WebSocket broadcasts and LiveKit reconciliation happen only after the database commit. They may report or reconcile committed state, but they cannot cause a successful database transaction to be presented as rolled back.

## Removed/Deprecated

- `server_webhooks` was created in migration `021` and removed in migration `025`.
- Webhook permission bit cleanup also happened in migration `025`.

## Migrations

Committed migrations are immutable after they have been applied. Never edit,
rename, or delete an existing migration, including comments or whitespace,
because SQLx verifies the complete file checksum at startup. Add a new numbered
migration for every subsequent schema change. CI rejects historical migration
changes once the migration-history guard is present on the target branch.

All migrations currently present:

- `001_initial.sql`
- `002_friends.sql`
- `003_dm.sql`
- `004_dm_reads.sql`
- `005_audit_log.sql`
- `006_dm_privacy.sql`
- `007_rename_admin_to_moderator.sql`
- `008_google_oauth.sql`
- `009_username_changed_at.sql`
- `010_pinned_messages.sql`
- `011_set_idle_status_to_online.sql`
- `012_roles_and_permissions.sql`
- `013_backfill_moderator_roles.sql`
- `014_legacy_role_admin.sql`
- `015_collapse_admin_to_member.sql`
- `016_default_moderator_color.sql`
- `017_password_reset_tokens.sql`
- `018_update_default_moderator_permissions.sql`
- `019_seed_everyone_role_and_assign_members.sql`
- `020_channel_categories_and_overrides.sql`
- `021_bans_and_webhooks.sql`
- `022_channel_name_and_category_uniqueness.sql`
- `023_category_override_fk_on_update_cascade.sql`
- `024_grant_ban_to_moderator_roles.sql`
- `025_remove_webhooks_feature.sql`
- `026_message_reactions.sql`
- `027_user_token_version.sql`
- `028_status_offline_to_invisible.sql`
- `029_uploaded_attachments.sql`
- `030_server_reports.sql`
- `031_channel_descriptions.sql`
- `032_user_storage_used_bytes.sql`
- `033_email_verification.sql`
- `034_server_automod_rules.sql`
- `035_server_description.sql`
- `036_server_rules.sql`
- `037_member_timeouts_and_raid_events.sql`
- `038_server_onboarding_guides.sql`
- `039_default_dm_privacy_everyone.sql`
- `040_dm_channel_hidden_state.sql`
- `041_open_report_uniqueness.sql`
- `042_idempotent_write_requests.sql`
- `043_dm_channel_pinned_state.sql`
- `044_username_case_insensitive_uniqueness.sql`
- `045_privacy_compliance.sql`
- `046_user_profile_fields.sql`
- `047_versioned_legal_consent.sql`
- `048_voice_moderation_audit.sql`
- `049_backfill_official_community_members.sql`
- `050_persist_server_voice_moderation.sql`
- `051_pending_google_registration.sql`
- `052_pending_desktop_registration.sql`
- `053_group_dms.sql`
- `054_nullable_pin_authors.sql`
- `055_release_unused_uploads.sql`
- `056_lookup_indexes.sql`
- `057_drop_legacy_member_role.sql`
- `058_avatar_urls.sql`
- `059_security_cleanup.sql`
- `060_membership_cleanup.sql`

### Privacy audit log

`privacy_audit_log` stores only the user reference, allowlisted event type, Terms/Privacy/KVKK document versions where applicable, and timestamp. `legal_documents_acknowledged` proves a stale account accepted the current set without storing request content. It must never contain message/file content, credentials, IP addresses, export bytes, or archive paths.

## Notes

- Source of truth is migrations plus current route/model usage.
- If docs conflict with SQL in migrations, migrations win.

---

Last verified against code on 2026-08-20.

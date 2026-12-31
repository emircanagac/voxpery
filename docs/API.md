# API Reference

REST API for auth, servers, channels/categories, messages/reactions, friends, DMs, and voice token minting.

## Base URL

- Development: `http://127.0.0.1:3001`
- Production: your API domain (for example `https://api.example.com`)

## Authentication

- Web: httpOnly cookie (`voxpery_token` by default)
- Desktop: `Authorization: Bearer <jwt>`

Cookie-authenticated `POST`, `PUT`, `PATCH`, and `DELETE` requests must come from an
origin listed in `CORS_ORIGINS` or the configured `PUBLIC_API_URL` origin (for API-hosted registration forms). The API verifies `Origin` (or same-origin `Referer`
when `Origin` is absent); cross-site cookie mutations return `403`. Bearer-authenticated
desktop requests are not subject to browser CSRF checks.

## Authorization Model

Role/permission system is bitmask-based (`apps/server/src/services/permissions.rs`).

- `1 << 0` `VIEW_SERVER`
- `1 << 1` `MANAGE_SERVER`
- `1 << 2` `MANAGE_ROLES`
- `1 << 3` `MANAGE_CHANNELS`
- `1 << 4` `KICK_MEMBERS`
- `1 << 5` `BAN_MEMBERS`
- `1 << 6` `VIEW_AUDIT_LOG`
- `1 << 7` `SEND_MESSAGES`
- `1 << 8` `MANAGE_MESSAGES`
- `1 << 9` `MANAGE_PINS`
- `1 << 10` `CONNECT_VOICE`
- `1 << 11` `MUTE_MEMBERS`
- `1 << 12` `DEAFEN_MEMBERS`
- `1 << 13` `MOVE_MEMBERS`

Important behavior:

- Server owner is always effectively full-access.
- `Everyone` role is seeded by default per server and implicitly included for members.
- Effective channel permissions are computed as: server roles -> category overrides -> channel overrides. At each override level the `Everyone` override is applied first and the member's role overrides after it (each deny before allow), so a role's deny is not undone by an `Everyone` allow.
- Only members have permissions. A user who is not a member (including after leaving, being kicked or being banned) gets no permissions from any role or override, including `Everyone`'s.
- Category and channel overrides only carry channel-scoped bits: `VIEW_SERVER`, `MANAGE_CHANNELS`, `SEND_MESSAGES`, `MANAGE_MESSAGES`, `MANAGE_PINS`, `CONNECT_VOICE`, `MUTE_MEMBERS`, `DEAFEN_MEMBERS`, `MOVE_MEMBERS`. Other bits are rejected with `400` and ignored if already stored.
- Role and permission management is limited to the server owner: creating, editing, deleting and reordering roles, assigning member roles, and creating, editing or deleting category and channel overrides. `MANAGE_ROLES` currently grants read access to roles only; `MANAGE_CHANNELS` still allows editing channels and categories themselves.

## Auth Endpoints

- `POST /api/auth/register`
  - Subject to the server's registration mode (`REGISTRATION_MODE`, reported by `GET /api/system/features`). `closed`: `403`. `invite`: the body must carry `invite_code`, the invite code of a server on this instance; a missing or unknown code (and the default community code) returns `400`, and the new account joins that server. The same rule applies to desktop registration and to a first Google sign-in, which read the invite from the `/invite/<code>` return path. Signing in to an existing account is never affected.
- `POST /api/auth/login`
  - A disabled account (see `docs/DEPLOYMENT.md`) returns `403` with code `ACCOUNT_DISABLED`, but only after the password matched; a wrong password still returns `401`. Google sign-in for a disabled account returns to the sign-in page with `error=account_disabled`.
  - An account with two-step sign-in on gets `403` with code `TWO_STEP_REQUIRED` and `challenge` instead of a token, after the password matched. `desktop-exchange` answers the same way, and the web Google callback returns to `/login?redirect=...#two_step=<challenge>`. Nothing changes on the account until the code is right.
- `POST /api/auth/login/two-step`
  - `{ "challenge", "code" }`: the second step of any sign-in; answers like `login`. `code` is the 6-digit code of the authenticator app or an unused recovery code (`xxxx-xxxx`); spaces, dashes and case do not matter. Each code works once.
  - `403` with code `TWO_STEP_EXPIRED` means the sign-in has to start again: 10 minutes passed, five codes were wrong, the password changed, or it was already finished. Any other wrong code is a `403` without a code. After 10 wrong codes in 15 minutes or 50 in a day (app and recovery codes counted apart) the account gets `429`; requests are also limited to 60 a minute per client IP.
- `POST /api/auth/logout`
  - Idempotent and available without authentication. A presented valid token is blacklisted in Redis until it can no longer validate (its expiry plus the validation leeway); if revocation cannot be stored the endpoint returns `503` but still clears the session cookie, so a reload cannot restore the browser session. Desktop clients complete sign-out and sign-in regardless; a token whose revocation failed is kept only in the OS keyring revocation list and retried on later starts.
- `GET /api/auth/me`
  - The authenticated user includes `created_at` for the own-profile membership date. This field is not added to the WebSocket broadcast profile.
- `GET /api/auth/session`
  - Authenticated startup snapshot: `{ user: UserPublic, legal_consent: { required, terms_required, privacy_notice_required, kvkk_notice_required, current_terms_version, current_privacy_notice_version, current_kvkk_notice_version }, image_proxy: { grant, expires_at } }`. `image_proxy` is the grant the client appends to image proxy URLs (see Image Proxy Endpoint). Supports the web cookie and desktop Bearer token, returns `Cache-Control: no-store`, and never records acknowledgement.
  - Available even when acknowledgement is missing so the client can display the form. Missing/revoked credentials return `401`; protected application routes retain their independent legal gate. `/me` keeps its existing response for compatibility.
  - `session_id` names this sign-in in the list below; it opens nothing.
- `GET /api/auth/sessions`
  - `{ sessions: [{ id, client, platform, created_at, last_used_at, current, active }] }`: where the account is signed in, the asking sign-in (`current`) first. `client` is `app`, `chrome`, `edge`, `firefox`, `opera`, `safari`, `samsung` or `unknown`; `platform` is `android`, `chromeos`, `ipad`, `iphone`, `linux`, `macos`, `windows` or `unknown`. `last_used_at` is written at most every 5 minutes; `active` means in use within the last few minutes. No IP address, location or user agent is stored or returned.
- `DELETE /api/auth/sessions/{id}`
  - Signs one device out: `204`, or `404` when the account has no such open sign-in. Its token is refused from then on, its WebSocket closes at once with code `4001` and its browser's push subscription is removed.
- `DELETE /api/auth/sessions`
  - Signs every other device out and returns `{ signed_out }`, the number of listed sign-ins ended. All three share a limit of 60 requests per 5 minutes per account.
- `GET /api/auth/two-step`
  - `{ enabled, recovery_codes_left }`.
- `POST /api/auth/two-step/setup`
  - `{ key, uri }`: a new key for an authenticator app, as text and as the `otpauth://` address for a QR code. It waits 10 minutes for `enable`; nothing changes before. `400` while the email address is not verified (on servers that verify addresses), `409` when two-step sign-in is on. An account without a password needs a Google sign-in within the last 10 minutes here and for `enable` (`REAUTH_REQUIRED` otherwise).
- `POST /api/auth/two-step/enable`
  - `{ "code", "password"? }`, the code made with the new key. Returns `{ recovery_codes }`: ten codes, shown only here.
- `POST /api/auth/two-step/recovery-codes`
  - `{ "code", "password"? }`. Returns ten new `recovery_codes`; the earlier ones stop working.
- `POST /api/auth/two-step/disable`
  - `{ "code", "password"? }`, `204`. This and the previous one take an app or a recovery code. The four `POST` routes share a limit of 10 requests per 15 minutes per account, and their answers are not cacheable.
- `GET /api/auth/legal-documents`
  - Public current Terms, Privacy Notice, and KVKK version metadata; no account status or invented acceptance.
  - `operator` is `hosted` on the official service and `self_hosted` elsewhere; `terms_url`, `privacy_url` and `kvkk_url` are the documents a self-hosted operator published, or `null`. `GET /api/auth/session` and `/api/auth/legal-consent` return the same fields.
- `GET /api/auth/legal-consent`
  - Returns whether the authenticated account must acknowledge newer legal documents (`required`), which of them changed since (`terms_required`, `privacy_notice_required`, `kvkk_notice_required`), and the current Terms, Privacy Notice, and KVKK versions.
- `POST /api/auth/legal-consent`
  - Requires explicit acknowledgement of all three current document versions.
  - Updates the account and inserts the privacy-safe audit event in one database transaction; repeating the same current acknowledgement is idempotent. A document whose version did not change keeps its earlier time.
- `PATCH /api/auth/status` (`status` values: `online`, `dnd`, `invisible`)
  - Limited to 10 requests per minute per account (`429`). Sending the status the account already has changes nothing and broadcasts no `PresenceUpdate`.
- `PATCH /api/auth/profile`
  - `dm_privacy` values: `everyone`, `friends`; new accounts default to `everyone`. With `friends`, a non-friend cannot start a DM, send to one, edit their messages there, add a reaction or pin, except in a one-to-one DM where the `friends` user has written themselves (writing to someone is consent to their reply); otherwise `403`. Ending a friendship resets that consent: only messages written after it ended count. Removing a reaction or a pin and deleting your own message stay possible.
  - Optional profile field: `about_me` (maximum 190 characters).
  - `status_text` sets the status message shown under the name: one line, at most 80 characters; an empty text removes it. `status_duration_secs` (60 to 604800) ends it after that time; without it the message stays until it is changed. The profile returns it as `status_message` (`{ text, expires_at }` or `null`), and so do the member, friend and direct message lists (`peer_status_message` for the other person of a direct message). Lists return `null` for anyone who appears offline, so an invisible user cannot be told from an absent one.
  - `banner` uploads the wide picture on top of the profile card as a base64 `data:` PNG, JPEG, GIF or WebP (same limits as an uploaded avatar and server icon: a file of 5 MB and 4,194,304 pixels; addresses on other hosts are refused); `clear_banner: true` removes it. The profile and the member, friend and direct message lists return it as `banner_url` (`peer_banner_url` for the other person of a direct message).
  - Usernames may contain ASCII letters in either case, digits, underscores, and periods. Display casing is preserved, while uniqueness, login, search, mentions, and friend lookup remain case-insensitive.
  - A username can be changed once every 7 days; the API is the authority for the cooldown.
- `GET /api/auth/check-username?username=...`
  - `everyone`, `here`, `admin` and `system` are reserved in any case: they are never available, and registration and profile updates refuse them with `400`. Accounts that already have one keep it. A Google registration whose name leads to one gets a random suffix.
- `POST /api/auth/change-password`
- `POST /api/auth/set-password` (auth required)
  - Lets an account that signs in only with Google add its first local password. Rate limited per account.
  - Needs a Google sign-in within the last 10 minutes (`REAUTH_REQUIRED` otherwise). Only one request can replace the Google-only marker; a second one gets `400`.
- `POST /api/auth/forgot-password`
- `POST /api/auth/reset-password`
- `POST /api/auth/email/request-verification` (auth required)
- `POST /api/auth/email/confirm`
- `GET /api/auth/google`
  - Web and desktop Google sign-in default to `/servers`; explicit redirect paths are preserved.
- `GET /api/auth/google/callback`
  - Callback errors (including consent denial without a code) validate the OAuth state cookie before returning to the originating client and clear the state cookie. Web failures return to `/login?error=...&redirect=...`; desktop failures use the `voxpery://auth` handoff. The `redirect` destination must be an in-app path: values that are not same-origin paths, or that contain whitespace, control characters or backslashes, fall back to the default route on the server and in the web client. Login shows cancellation, expired/invalid state, unverified-email, and generic failure messages.
- `GET /api/auth/google/registration`
  - A verified new Google identity without current signup acknowledgements is redirected here, including when OAuth was started from Login. The browser receives a short-lived, HttpOnly pending-registration cookie, not a full session.
- `POST /api/auth/google/registration`
  - Form-encoded current document versions, three explicit acknowledgements, and a pending-context CSRF token. Account creation, privacy audit, and pending consumption are atomic. Invalid acknowledgements retain the form; stale versions reset its selections. Expired or replayed context cannot create an account.
  - Web completion sets the web auth cookie; desktop completion returns only a single-use, PKCE-bound exchange code and never signs in the system browser (the same applies to desktop Google sign-in). The desktop handoff page also shows that code so it can be pasted into the app ("Use a sign-in code") when the browser cannot open Voxpery; it is useless without the PKCE verifier held by the app that started the flow. Verified Google identity, JWTs, and pending handles are not placed in redirect URLs.
- `GET /api/auth/captcha-frame?parent=<desktop app origin>`
  - Turnstile page for in-app desktop registration. Only the packaged desktop origins (`https://tauri.localhost`, `http://tauri.localhost`, `tauri://localhost`) and local development origins listed in `CORS_ORIGINS` may embed it (`frame-ancestors` is set to the requested origin; any other `parent` gets `400`). The page posts only the Turnstile token to that origin with `postMessage`; the desktop app then calls `POST /api/auth/register` with it, so Siteverify, legal acknowledgements and rate limits are unchanged. `404` when CAPTCHA is not configured.
- `GET /api/auth/desktop-registration`
- `POST /api/auth/desktop-registration`
  - Browser-hosted desktop email registration used by desktop builds before 0.4.2 (newer builds register in the app with `captcha-frame`). The form binds a short-lived HttpOnly cookie, CSRF token, and PKCE challenge; after legal/CAPTCHA validation it returns only a one-time `voxpery://auth` code. JWT and CAPTCHA tokens are never placed in the URL.
  - No web auth cookie is issued by email desktop registration. It uses the normal email/IP registration limits and Siteverify validation. Fixable submission errors (taken username/email, invalid fields, password mismatch, CAPTCHA, rate limits) re-render the same form with an error and the entered username/email; passwords are never echoed. Only `voxpery://auth` is an accepted return origin. If the one-time code cannot be issued after the account was committed (for example Redis is unavailable), the page confirms the account and asks the user to sign in from the app instead of offering a retry that would fail as expired.
- `POST /api/auth/desktop-exchange`
- `POST /api/auth/google/desktop-exchange` (the same exchange, only while Google sign-in is enabled)
  - Provider-independent `{ "code": "...", "code_verifier": "..." }` exchange for desktop email/Google handoffs. Codes expire after 5 minutes and are consumed atomically; wrong PKCE, replay, expired/revoked JWTs and obsolete token versions fail closed. This endpoint does not require Google OAuth to be enabled. The older Google-specific exchange route remains feature-gated for compatibility.
- `POST /api/auth/data-export`
  - Password accounts must submit `{ "password": "..." }`; Google-only accounts require a Google-authenticated session issued within the last 10 minutes.
  - Returns a non-cacheable ZIP containing `voxpery-data-export.json` and eligible user-owned avatar/attachment files. Stored PNG, JPEG, WebP and GIF avatars and the profile banner are included; `profile.status_message` holds the status message; `profile.avatar_in_archive` is `false` when the profile picture is an external link and no file could be added.
  - The manifest is explicitly a bounded convenience export (latest 20,000 authored server messages and 20,000 authored DMs), not a complete legal access-response package.
  - GDPR/KVKK data export JSON payload for authenticated user.
  - Export format: `voxpery-user-data-v3`; an archive larger than 256 MB is refused with `409`.
  - Export is intentionally user-readable and data-minimized: internal database IDs, tokens, sessions, password hashes, raw avatar URLs, signed attachment URLs, and storage identifiers are omitted.
  - Payload sections include export metadata, account, profile summary, servers, personal notes, relationships, and authored messages.
- `GET /api/auth/account/deletion-preview`
  - Lists the servers the account owns as `owned_servers: [{ id, name, successor: { id, username } | null }]`: who takes each one over if the account is deleted now, chosen like the deletion below. `successor` is `null` when nobody else is a member. The delete-account dialog shows it.
- `DELETE /api/auth/account`
  - Body: `{ "confirm": "DELETE", "password"?: "..." }`
  - Permanently deletes account and authored content, including the files the account uploaded (removed from storage after the database commit).
  - The response carries `files_pending_removal`: files that could not be removed from storage right away. They stay queued in `pending_file_deletions` and are retried every 10 minutes until they are gone.
  - Password accounts confirm with `password`; Google-only accounts need a sign-in within the last 10 minutes (`REAUTH_REQUIRED` otherwise).
  - Owned servers that still have members pass to the highest-ranked remaining member (earliest to join on a tie); servers without other members go to the deleted-account placeholder (the account flagged `is_system`). Addresses in the `system.local` domain are reserved and refused at registration and email change.
  - One-to-one DMs stay with the other member, listed as "Deleted User" (`peer_id` is the nil UUID) with their own messages until they delete them; nobody can write to a deleted account. DM conversations left without members are removed, and the uploads of members who had left them are released from storage and quotas.
  - After the commit the account's servers get `MemberLeft`, friends and request counterparts get `FriendUpdate`, and DM partners get `DmChannelsUpdated`.

Notes:

- Authenticated application, WebSocket, attachment, and voice endpoints return `428` with code `LEGAL_CONSENT_REQUIRED` while the account's legal-document versions are missing or stale. Session inspection, legal acknowledgement, public legal pages, and logout remain available.
- Tokens of a disabled account are refused like signed-out ones: `401` on every authenticated endpoint, including `GET /api/auth/session`, and on the WebSocket handshake; an open WebSocket closes with code `4001` at its next 30-second session check.
- With `EMAIL_VERIFICATION_REQUIRED=true`, the same endpoints return `403` with code `EMAIL_VERIFICATION_REQUIRED` (the WebSocket handshake `403`) until the account's email address is verified. Session inspection, legal acknowledgement, logout and the account's own `/api/auth/*` routes (verification email, password, status, profile, data export, deletion) remain available.
- `forgot-password` always returns a generic success message to prevent account enumeration.
- Unknown emails and disabled accounts do not receive reset messages. Google-connected accounts use the same email recovery flow and can establish or replace a local password without disconnecting Google Sign-In.
- Connecting Google Sign-In to an existing email/password account preserves the existing local password when that account's email was already verified. If the email was never verified, Google proves ownership of the address but not of the earlier password, so the local password is removed and the user can set a new one through password recovery. Linking ends existing sessions either way.
- `email/request-verification` issues a fresh verification token, optionally for a new address (`{ "email", "current_password" }`). A different address needs the current password, or for a Google-only account a sign-in within the last 10 minutes (`REAUTH_REQUIRED` otherwise). The account email does not change until the link is confirmed; the pending address is kept with the token.
- `GET /api/auth/google` and `GET /api/auth/desktop-registration` take the same optional `language`. A short-lived HttpOnly cookie (`voxpery_page_language`) keeps it for the pages the server shows on the way (registration, Google sign-up, back to the app); without it they follow `Accept-Language`.
- `forgot-password` and `email/request-verification` take an optional `language` (`en` or `tr`), the language the email is written in; without it, or with another value, the email is in English.
- `email/confirm` returns 409 when another account took the pending address after the link was sent.
- Pending verification and password reset links end when the account changes hands: a Google link, a password change, set or reset, and a confirmed move to another address. That move also ends every session of the account; verifying the current address ends none.
- New passwords are limited to 1024 bytes (`400`), and login treats anything longer as wrong credentials. These account routes take request bodies of at most 64 KiB (`413`).
- Login lockout counts failures per account, whichever of its identifiers was typed.
- `email/confirm` accepts the verification token from the email link and can be redeemed without an existing session. Tokens that are not UUIDs return `400` without a lookup, and confirmations are rate-limited per client IP.
- `desktop-exchange` (and the Google-specific exchange) are rate-limited per client IP in addition to the single-use PKCE code.

## System Endpoints

- `GET /api/system/features`
  - Public integration capability flags used by web and desktop clients.
  - `turn_enabled` is true when `TURN_URLS` is configured; voice clients request TURN credentials only then.
  - `registration_mode` is `open`, `invite` or `closed`. Clients hide sign-up when it is `closed` and ask for an invite when it is `invite`. Servers older than v0.6.0 do not send it; treat a missing value as `open`.
  - `link_previews_enabled` tells whether the server makes cards for linked pages. Servers older than v1.0.0 do not send it; treat a missing value as `false`.
  - `voice_url` is the public LiveKit address (`LIVEKIT_WS_URL`), or `null`. The desktop app reads it when a user connects to a self-hosted server, to allow that voice origin.
- `POST /api/system/observability/events`
  - Public, rate-limited, best-effort operational event endpoint.
  - Accepts only `{ "event": "<allowlisted_code>", "client": "web|desktop" }` and rejects unknown fields.
  - Returns an empty `204` when accepted, disabled, or unavailable so event delivery never affects product behavior.
  - Disabled by default; see [OBSERVABILITY.md](OBSERVABILITY.md) for the event list and privacy contract.
- `GET /api/releases/latest`
  - While GitHub cannot be reached, the last answer is returned, or `503` when there is none; it is asked again after a minute.
  - Public. The latest GitHub release with its download links, used by the landing page and by the desktop app button that browser users see above their user panel; cached on the server for 15 minutes so visitors' browsers never call GitHub.

## Server Endpoints

- `GET /api/servers`
- `POST /api/servers`
  - Optional `client_request_id` (1-128 URL-safe characters) makes retries return the originally created server. Reusing the ID with different server data returns `409`.
  - An account can own at most 50 servers (`400` beyond that) and create at most 5 servers per hour (`429`). A retry that returns an existing server through `client_request_id` does not count.
- `GET /api/servers/:server_id`
- `PATCH /api/servers/:server_id` (requires `MANAGE_SERVER`)
  - Members are told through the `ServerUpdated` WebSocket event.
- `DELETE /api/servers/:server_id` (owner)
- `POST /api/servers/join`
- `GET /api/servers/invite/:invite_code` (public invite preview)
- `POST /api/servers/:server_id/invite/rotate` (requires `MANAGE_SERVER`)
  - Replaces the invite code and returns the server with the new one. The old code stops working at once for joining and for the invite preview; current members stay. The audit log records `invite_rotate` without either code, and members receive `ServerUpdated` and reload their server list for the new code.
  - Returns `403` for the official Voxpery community, whose `voxpery` code is fixed. Limited to 5 resets per user per hour (`429`).
  - Includes `icon_grant` when the server has an `icon_url`: an image proxy grant valid for that icon only, so visitors who are not signed in can see it.
- `GET /api/servers/:server_id/invites` (requires `MANAGE_SERVER`): `{ invite_uses, invites: [{ code, created_at, expires_at, max_uses, uses }] }`. `invite_uses` counts the people who joined with the server's own code since it was last reset; `invites` are the links below that have not expired, newest first.
- `POST /api/servers/:server_id/invites` (requires `MANAGE_SERVER`; body `{ "expires_in_minutes": 10080, "max_uses": 10 }`)
  - Creates a link beside the server's own code. Either limit can be absent or `null`: up to 30 days and 1000 people otherwise. At most 25 open links per server and 30 creations per user per hour. `403` for the official Voxpery community.
- `DELETE /api/servers/:server_id/invites/:code` (requires `MANAGE_SERVER`): the link stops working at once.
  - Every endpoint that takes an invite code (join, preview, rules, registration in invite mode) accepts these links. An expired or used-up link gets `404` (`400` in registration) with that reason. A person counts once when they join; simultaneous joins never pass the limit. The audit log records `invite_create` and `invite_delete` without the code.
- `GET /api/servers/invite/:invite_code/rules` (public; the invite code grants access to the rules shown before joining)
- `GET /api/servers/:server_id/rules` (members only)
- `POST /api/servers/:server_id/rules` (requires `MANAGE_SERVER`; at most 50 rules per server)
- `PATCH /api/servers/:server_id/rules/:rule_id` (requires `MANAGE_SERVER`)
- `DELETE /api/servers/:server_id/rules/:rule_id` (requires `MANAGE_SERVER`)
  - `rule_text` is 1 to 1000 characters; without `position` a new rule goes to the end.
- `POST /api/servers/:server_id/leave` (`403` for the owner, who transfers or deletes the server first, and for somebody who is not a member)
- `GET /api/servers/:server_id/ownership-transfer` (owner): the open offer `{ to_user_id, to_username, created_at, expires_at }`, or `null`.
- `POST /api/servers/:server_id/ownership-transfer` (owner; body `{ "user_id": "...", "password": "..." }`): offers the server to a member for 7 days. An account without a password sends none and needs a sign-in at most 10 minutes old (`403 REAUTH_REQUIRED`). `409` while another offer is open; 5 attempts per hour.
- `DELETE /api/servers/:server_id/ownership-transfer`: the owner withdraws the offer, or the member it was made to declines it.
- `POST /api/servers/:server_id/ownership-transfer/accept` (that member): the server changes hands and the former owner stays as a regular member. `404` once the offer was closed, expired, or either side left the server.
- `GET /api/servers/ownership-offers`: servers offered to the caller.
  - Returns `403` for the official Voxpery community (identified by its reserved `voxpery` invite code); members can leave other servers as before. Existing unbanned accounts are backfilled by migration `049`; new and returning accounts join on registration or login, including Google OAuth.
- `GET /api/servers/:server_id/channels`
  - Returns only channels visible to caller (`VIEW_SERVER` at effective channel scope).
  - Each item includes `my_permissions` bitmask.
- `GET /api/servers/:server_id/channels/:channel_id/members`
  - Returns only members who can view that channel.

### Onboarding

- New servers start with a disabled, empty welcome guide. Administrators select recommended channels and enable it explicitly; members can dismiss it locally. Recommendations follow channel IDs: renaming is reflected, deleted or inaccessible channels are omitted, and newly created channels are not added automatically. Existing guide preferences are unchanged.

- `GET /api/servers/:server_id/onboarding` (requires `VIEW_SERVER`)
  - Returns the server welcome guide, including enabled state, intro copy, starter tasks, and recommended channel IDs.
  - The web client displays a compact, wrapping guide. An `Introduce yourself` task is combined with the first available recommended text-channel action; other tasks and custom copy are preserved. This presentation does not change the API payload.
- `PATCH /api/servers/:server_id/onboarding` (requires `MANAGE_SERVER`)
  - Body: `{ "enabled": true, "title": "Welcome", "body": "Start here", "recommended_channel_ids": ["uuid"], "starter_tasks": ["Read the rules"] }`
  - Limits: title 80 chars, body 1000 chars, up to 6 recommended channels, up to 6 starter tasks of 120 chars each.
  - Recommended channels must belong to the same server.
  - The welcome guide editor supports both text and voice channels, with distinct type icons even when their names match.

### Roles

- `GET /api/servers/:server_id/roles`
  - Supports query `?include_system=true` to include `Everyone`.
- `POST /api/servers/:server_id/roles` (owner only; `permissions` must contain only known bits)
  - A server can have at most 100 roles, `Everyone` included (`400` beyond that). At most 30 role creations per user in 10 minutes (`429`).
- `PATCH /api/servers/:server_id/roles/:role_id` (owner only)
- `DELETE /api/servers/:server_id/roles/:role_id` (owner only)
- `PATCH /api/servers/:server_id/roles/reorder` (owner only)

### Member Role Assignment

- `GET /api/servers/:server_id/members/:user_id/roles`
- `PUT /api/servers/:server_id/members/:user_id/roles` (owner only)
- Member lists include `role` (`owner` or `member`, derived from `servers.owner_id`) and `highest_role_position` (`-1` for the owner, lower outranks). Kick, ban and timeout require a strictly higher position than the target, and clients show those actions by the same rule. They also include `timed_out_until` (RFC 3339, or `null`) for members with an active timeout; the timeout reason stays in the moderation list. `voice_server_muted` and `voice_server_deafened` report a server mute or deafen stored on the membership, which stays after the member leaves voice.

### Moderation

- `DELETE /api/servers/:server_id/members/:user_id` (kick, requires `KICK_MEMBERS`)
  - Optional body `{ "reason": "..." }` (at most 500 characters), recorded in the `member_kick` audit entry.
- `POST /api/servers/:server_id/members/:user_id/ban` (requires `BAN_MEMBERS`)
  - Body `{ "reason"?: "..." }` (at most 500 characters), stored with the ban and in the `member_ban` audit entry.
- `POST /api/servers/:server_id/members/:user_id/timeout` (requires `MANAGE_MESSAGES`)
  - Body: `{ "duration_minutes": 60, "reason": "optional note" }`
  - Duration must be 1 minute to 7 days. Active timeouts block server-channel sends, edits, new reactions and voice: the member cannot join a voice channel of the server (`GET /api/webrtc/livekit-token` returns `403` naming the timeout), and a member already in voice there is removed from the room at once. Clearing the timeout, or its end, lets them join again; nothing rejoins them automatically.
- `DELETE /api/servers/:server_id/members/:user_id/timeout` (requires `MANAGE_MESSAGES`)
- `GET /api/servers/:server_id/timeouts` (requires `VIEW_AUDIT_LOG`, `BAN_MEMBERS`, or `MANAGE_MESSAGES`)
- `GET /api/servers/:server_id/voice-restrictions` (requires `MUTE_MEMBERS`, `DEAFEN_MEMBERS`, or `MANAGE_SERVER`)
  - Members with a stored server mute or deafen: `user_id`, `username`, `voice_server_muted`, `voice_server_deafened`.
- `DELETE /api/servers/:server_id/members/:user_id/voice-moderation?muted=true&deafened=true`
  - Lifts a stored server mute (`MUTE_MEMBERS`) and/or deafen (`DEAFEN_MEMBERS`; `MANAGE_SERVER` covers both) from a member who is not in voice in this server; it never adds one. A member in voice in this server returns `409`: the voice participant menu changes it there (voice in another server does not count). A member who joined this server's voice while the change was made gets the new state on their voice session too. Returns the new `voice_server_muted` and `voice_server_deafened`, and writes `voice_member_unmute`/`voice_member_undeafen` audit entries with `out_of_voice: true`.
- `GET /api/servers/:server_id/raid-events` (requires `VIEW_AUDIT_LOG`, `BAN_MEMBERS`, or `MANAGE_MESSAGES`)
- `GET /api/servers/:server_id/bans` (requires `BAN_MEMBERS`)
- `DELETE /api/servers/:server_id/bans/:user_id` (requires `BAN_MEMBERS`)
- `POST /api/servers/:server_id/reports/user` (requires `VIEW_SERVER`)
- `POST /api/servers/:server_id/reports/message` (requires `VIEW_SERVER` and access to the message's channel)
- `GET /api/servers/:server_id/reports` (requires `VIEW_AUDIT_LOG` or `BAN_MEMBERS`; open reports first, at most 200. Report, timeout, ban and audit entries carry the avatar URL of the person they are about, for audit entries of the actor)
  - `about_message` is `true` for a reported message, also after it was deleted and `message_id` became `null`; it is `false` for a reported member.
  - See the report rules under Message Endpoints.
- `POST /api/servers/:server_id/reports/:report_id/resolve` (requires `VIEW_AUDIT_LOG` or `BAN_MEMBERS`)
- `GET /api/servers/:server_id/audit-log` (requires `VIEW_AUDIT_LOG`)
  - Message text quoted in entries (`before_preview`, `after_preview`, `content_preview`) is omitted, with `content_hidden: true`, for channels the caller cannot view.
  - Entries for edited, pinned and unpinned messages name their channel, like deleted ones, and the `channel_id` filter finds them.
  - Optional exact filters: `action`, `actor_id`, `target_id`, and `channel_id`. The `channel_update` filter also returns `channel_rename` entries written before v0.8.0.
  - Channel edits are recorded as `channel_update` with `changes` (any of `name`, `description`, `category`) and the old and new values; a save that changes nothing writes no entry.
  - Cursor pagination uses `before=<audit-entry-id>` and `limit` from 1 to 100 (default 50).
  - Returns `{ entries, next_before }`, newest first. Pass `next_before` as the next request's `before` value.
  - Voice moderation entries identify the actor, target member, channel, action, and optional reason.
  - A moderator deleting someone else's message writes `message_delete` in the same transaction: `resource_id` is the author, `channel_id` the channel and `details.message_id` the message. Its text is not kept, and deleting one's own message writes nothing.
  - Permission and structure changes are recorded in the same transaction as the change, so a change whose entry cannot be written is rolled back: `role_create`, `role_update` (old and new name and color, permission flags `added`/`removed`), `role_reorder`, `role_delete`, `member_role_change`, `channel_override_update`/`channel_override_delete` and `category_override_update`/`category_override_delete` (role, old and new `allow`/`deny` flag names), `category_create`, `category_delete`, `channel_reorder` (moved channels with old and new positions), `category_reorder` and `server_rule_update` (new position and whether the text changed). Unchanged saves and reorders write no entry.
- `GET /api/servers/:server_id/automod-rules` (requires `MANAGE_MESSAGES`)
- `POST /api/servers/:server_id/automod-rules` (requires `MANAGE_MESSAGES`; at most 100 filters per server)
  - `exempt_role_ids` and `exempt_channel_ids` must belong to the server (`400` otherwise). When a filter is edited, exemptions whose role or channel was deleted since are dropped.
- `PATCH /api/servers/:server_id/automod-rules/:rule_id` (requires `MANAGE_MESSAGES`)
- `DELETE /api/servers/:server_id/automod-rules/:rule_id` (requires `MANAGE_MESSAGES`)
  - `trigger_type` values: `blocked_keyword`, `invite_filter`, `link_filter`, `mention_spam`.
  - Rules support `exempt_role_ids` and `exempt_channel_ids`.
  - Enabled rules block matching server-channel sends/edits before persistence or broadcast.

## Channel & Category Endpoints

### Channels

Text/voice channel and category names accept 1-32 Unicode characters: letters,
numbers, spaces, `#`, `-`, and `_`. Consecutive spaces are rejected. The same
validation applies to creation and renaming; uniqueness and permission checks
are unchanged. Category names in URL path segments must be percent-encoded
(for example, `#Topics` becomes `%23Topics`).

- `POST /api/channels` (requires `MANAGE_CHANNELS`)
  - If `category` is empty/missing, backend uses `General`.
  - Name uniqueness is enforced by scope: `(server, category, channel_type, case-insensitive name)`.
  - A server can have at most 200 channels and 50 categories (`400` beyond that); a new category name given here counts toward the category cap. At most 30 channel creations per user in 10 minutes (`429`). Servers already above a cap keep their channels and categories.
- `PATCH /api/channels/:channel_id` (requires `MANAGE_CHANNELS` at channel scope)
  - Moving the channel to a category whose role overrides differ from its current category changes its permissions, so that move is owner only (`403` otherwise). Moves between categories with identical overrides, including two categories without any, stay open to channel managers.
- `DELETE /api/channels/:channel_id` (requires `MANAGE_CHANNELS` at channel scope)
- `PATCH /api/channels/reorder`
- `GET /api/channels/:channel_id/friends`: the ids of the caller's friends who are in the server and could come to the channel (they see it and, for a voice channel, may join it). `404` when the caller cannot see the channel.
- `GET /api/channels/:channel_id/overrides` (requires `MANAGE_CHANNELS` at channel scope)
- `PUT /api/channels/:channel_id/overrides/:role_id` (owner only; body `{ "allow": 0, "deny": 0 }` with channel-scoped bits)
- `DELETE /api/channels/:channel_id/overrides/:role_id` (owner only)

### Categories

- `GET /api/channels/server/:server_id/categories`
- `POST /api/channels/server/:server_id/categories`
  - Same 50-category cap; at most 30 category creations per user in 10 minutes (`429`).
- `PATCH /api/channels/server/:server_id/categories/:category`
- `DELETE /api/channels/server/:server_id/categories/:category`
  - Optional `move_to` query parameter; channels default-move to `General`.
  - Deletion is blocked if channels cannot be moved safely.
  - Moving the channels to a category with different role overrides is owner only, as for `PATCH /api/channels/:channel_id`. The deleted category's overrides are removed with it, so deleting an empty category that has overrides is owner only too.
  - The path name matches the stored category regardless of letter case, for both `PATCH` and `DELETE`. Moving a channel into a category that already has a channel of the same name and type is refused with `409`.
- Category routes and creating a channel in a category apply that category's overrides on top of server-wide `MANAGE_CHANNELS`: the caller needs `VIEW_SERVER` and `MANAGE_CHANNELS` in it (`404` for a category they cannot see, `403` otherwise). The category list contains only categories the caller can see, and `reorder` takes those; hidden categories keep their places.
- `GET /api/channels/server/:server_id/categories/:category/overrides`
- `PUT /api/channels/server/:server_id/categories/:category/overrides/:role_id` (owner only; channel-scoped bits)
- `DELETE /api/channels/server/:server_id/categories/:category/overrides/:role_id` (owner only)
- `PATCH /api/channels/server/:server_id/categories/reorder`

## Attachment Upload Endpoint

- `POST /api/attachments/upload` (auth required)
  - `multipart/form-data` with one or more `files` fields.
  - Default per-file limit is 50 MB (`ATTACHMENTS_MAX_FILE_BYTES=52428800`). A request may be that large plus 1 MB for the form, so the apps send one file per request; every other route takes at most 10 MB. At most 60 upload requests per user per minute.
  - A file the server does not take (type, content, size, malware scan) returns `400` with the code `ATTACHMENT_REFUSED`; sending it again changes nothing.
  - The client MIME value must be allowlisted, but it is not trusted as proof of content. The server checks magic bytes, rejects MIME mismatches (except one picture type declared as another, which is stored under its detected type), active markup, executable formats, and unidentified binary data, then stores the canonical detected MIME. Text files under any `text/*` type or a known text type such as `application/json` (HTML, XML and scripts excepted) follow the `text/plain` allowlist entry and are stored and served as `text/plain`. Office documents (`.docx`, `.xlsx`, `.pptx`, `.odt`, `.ods`, `.odp`, `.doc`, `.xls`, `.ppt`) follow the `application/zip` entry.
  - Generic `application/octet-stream` declarations remain compatible with files whose actual type is safely detected, including ZIP uploads from browsers that do not report a specific ZIP MIME.
  - Returns uploaded attachment objects with `id`, signed `url`, `type`, `name`, `size`, `sha256`, and `metadata_remains: true` when the file may still say where or with what it was made (Matroska, AVI and MPEG videos, and files whose structure cannot be read). Such a file can be sent; the app tells the sender. The field is missing otherwise.
  - Upload pipeline: size/allowlist validation -> magic-byte content validation -> bounded JPEG/PNG decode, and removal of place and device details from pictures and videos -> optional ClamAV scan (a refused file returns `400` "This file did not pass the security scan"; the signature is logged for operators only) -> atomic local storage write -> quota and metadata transaction -> short-lived signed URL.
  - Multi-file uploads are all-or-nothing. If validation, quota reservation, metadata persistence, or transaction commit fails, database changes are rolled back and files already written for that request are removed.
  - Retry-equivalent files from the same user reuse the existing clean attachment record and do not consume storage quota twice.
  - Each user has 1 GB of upload storage by default (`ATTACHMENTS_USER_QUOTA_BYTES`); an operator can also cap all uploads together (`ATTACHMENTS_TOTAL_QUOTA_BYTES`). Either limit refuses the upload with `400` and a message naming it. Files that no message uses any more (after message, channel or server deletion) are deleted and their size is returned to the quota; files that were never sent are deleted 24 hours after their last upload. See `docs/DATABASE.md`.
- `GET /api/attachments/content/:attachment_id?exp=...&sig=...`
  - Auth-required endpoint guarded by signature + expiry + attachment ACL checks.
  - Streams attachment media in chat without exposing permanent public file URLs. Follows a `Range` header with one part (`206`, or `416` past the end).
  - ZIP archives, Office documents and text files other than notes (`.txt`, `.md`, `.log`) come with `Content-Disposition: attachment` and a sanitized filename, so browsers download them instead of opening a new tab.

- `GET /api/attachments/link/:attachment_id` (auth required)
  - Returns `{ url, media_url }` with `Cache-Control: no-store`, for a file the user can see: a new signed content URL (the one in a message works for `ATTACHMENTS_URL_TTL_SECS`, 15 minutes by default) and, for a video or sound, the address a player reads it from (`null` for other files). At most 120 requests per user per minute.
- `GET /api/attachments/media/:attachment_id?grant=...`
  - For `<video>` and `<audio>`, which cannot send the desktop Bearer token. The grant from `link` covers this file for the sign-in that asked, for at most 4 hours; signing out, a password change or losing access to the message ends it (`403`). Supports `Range` like the content route. At most 600 requests per user per minute.

## Image Proxy Endpoint

- `GET /api/images/grant` (auth, current legal consent and, where required, a verified email address)
  - Returns `{ grant, expires_at }` (Unix seconds) with `Cache-Control: no-store`. The session snapshot carries the first grant; clients refresh it while they stay open. A grant is valid for 2 to 4 hours and stays the same within each 2-hour window, so proxy URLs remain cacheable. It belongs to the sign-in it was issued to: the proxy refuses it after that sign-in logs out, and after a password change or account deletion.
- `GET /api/images/avatar?url=<encoded-https-url>&grant=<grant>`
  - Proxies third-party avatar images so viewers do not request user-supplied image hosts directly.
  - Requires a server-signed `grant`: a signed-in user's grant from the session snapshot or `/api/images/grant`, or a grant bound to that exact URL (invite preview icons). Requests without a valid grant return `401` before anything is fetched. `<img>` requests cannot send the desktop Bearer token, so the grant travels in the URL.
  - Accepts only public `https://` URLs, rejects redirects, local/private host resolution, unsupported content types, images over 3 MB, and pictures of more than 4,194,304 pixels (2048 x 2048).
  - Returns `image/jpeg`, `image/png`, `image/gif`, or `image/webp` with cache headers and `X-Content-Type-Options: nosniff`.
- `GET /api/images/users/:user_id/avatar?v=<version>&grant=<grant>[&still=1]`
  - Serves an uploaded avatar (stored as a data URL). Direct message, group member, friend, server member and message author lists return such avatars as this relative path instead of the inline data URL; `v` changes whenever the image does, so each URL can be cached indefinitely (`Cache-Control: private, max-age=31536000, immutable`). Clients prefix the API origin and append the grant.
  - Requires the same grant as the proxy (`401` without one). Only base64 PNG, JPEG, GIF or WebP data whose content matches its declared type is served, with `X-Content-Type-Options: nosniff`; anything else, a picture of more than 33,554,432 pixels, or a user without an uploaded avatar, returns `404`.
  - The version of an uploaded GIF with more than one frame ends with `-gif`. `still=1` returns only its first frame; clients use it until the photo should play (open profile card, pointer over the row, speaking). The parameter changes nothing for other images.
  - `GET /api/images/users/:user_id/banner?v=<version>&grant=<grant>[&still=1]` serves the profile banner under the same rules. Clients load it only when a profile card opens.
  - The signed-in user's own profile (`/api/auth/session`, `/api/auth/me`) and WebSocket profile events still carry the stored value.
- `GET /api/images/remote?url=<encoded-https-url>&grant=<grant>`
  - Uses the same grant, SSRF, MIME, size, redirect, cache, and rate-limit controls for remote server icons and inline GIF/sticker previews; pictures may have up to 33,554,432 pixels.
  - Intended for user-controlled remote media that should render without exposing viewer IP/user-agent to the original host.

## Message Endpoints (Server Channels)

- `GET /api/messages/:channel_id?before=<uuid>&limit=<n>`
- `GET /api/messages/:channel_id?around=<uuid>&limit=<n>` returns a bounded page, oldest first, with the target message in the middle: up to half of the page before it, the rest from the target on. The target must exist in the requested channel; missing targets return `404`. All forms require channel view access.
- `GET /api/messages/:channel_id?after=<uuid>&limit=<n>` returns the messages right after one, oldest first; a page shorter than `limit` reaches the latest message. An unknown message returns `404`. Only one of `before`, `after` and `around` may be given.
- `GET /api/messages/:channel_id/search?q=<term>&from=<username>&has_attachment=<bool>&days=<n>&limit=<n>`
- `GET /api/messages/servers/:server_id/search` (same query)
  - Searches every channel of the server that the caller can see, voice channel chats included; `404` for a server the caller is not in. 30 searches a minute per user and server.
  - `days` (1 to 3650) keeps only messages of the last so many days, in all three searches; on its own it finds nothing.
  - Returns the newest `limit` matches (1 to 200, 100 by default), oldest first. Matching ignores case, and the Turkish I/ı and İ/i count as one letter.
  - `from` filters by message author username.
  - `has_attachment=true` returns only messages with one or more attachments.
- `POST /api/messages/:channel_id` (requires `SEND_MESSAGES`)
  - Works for text channels and for voice channels, whose chat uses the same endpoints; being in voice is not needed.
  - Optional `client_request_id` makes network retries return the original message without a second database row or WebSocket broadcast. Reusing the ID with different content returns `409`.
- `PATCH /api/messages/item/:message_id` (author only; requires `SEND_MESSAGES`, and shares the message rate limit and raid protection)
- Server-channel and direct messages are limited to 4000 Unicode code points. Send and edit requests exceeding this limit are rejected by the API.
- Replies: `POST /api/messages/:channel_id` and `POST /api/dm/messages/:channel_id` accept an optional `reply_to_message_id`, a message of the same channel or conversation. A message that is a reply carries `reply_to: { id, author: { user_id, username }, preview, has_attachments, deleted }` wherever messages are returned; other messages have no `reply_to`.
  - `preview` is the start of the answered message (at most 120 characters, GIF links named "GIF"), read from it each time, so edits and renames show. It keeps formatting marks; clients remove them.
  - When the answered message is deleted, `id` and `author` are `null`, `preview` is empty and `deleted` is `true`. A `reply_to_message_id` that is unknown or belongs to another channel gives the same result instead of an error, and tells nothing about that message.
  - Clients before 1.0.0 wrote the quote into the text (`> @name: quote`, an empty line, the answer). Those messages are not converted.
- Link previews: a message whose links have cards carries `link_previews: [{ url, host, title, description?, image_url? }]` (at most 3) wherever messages are returned; other messages have no `link_previews`. The server reads the pages after the message is saved, so the cards arrive with a later `MessageUpdated`. `image_url` is the address on the linked site; load it through the image proxy.
  - `link_previews: false` in a send request asks for no cards on that message.
  - An edit that changes the links reads the new ones; other edits keep the cards.
  - `DELETE /api/messages/item/:message_id/link-previews` and `DELETE /api/dm/messages/item/:message_id/link-previews` (author only) take the cards off for everyone, for good, and return the message.
- `DELETE /api/messages/item/:message_id` (author or `MANAGE_MESSAGES`)
- Enabled AutoMod rules are evaluated before server-channel sends/edits are stored or broadcast. Keyword, link, invite, and mention-spam checks normalize invisible Unicode format/control characters before matching, and compare text case-insensitively with Turkish letters folded onto their base letter (`I`/`İ`/`ı`/`i` all match, as do `ş`/`s`, `ğ`/`g`, `ü`/`u`, `ö`/`o`, `ç`/`c` and `â`/`a`). The rule tester in Server Settings > Safety > AutoMod applies the same rules.
- Active member timeouts block server-channel sends/edits and new reactions before persistence or broadcast.
- Server-level raid protection records join bursts, new-account join bursts, message bursts, and invite spikes in moderation activity/audit logs; message and invite bursts can return `429`.
- User and message reports are rate limited per reporter/server, deduplicated while an open report for the same target exists, and moderation report listing returns the most recent 200 entries.
- A message can only be reported by someone who can view its channel (otherwise `404`), and the report list returns `message_excerpt: null` for channels the caller cannot view.

### Pins

- `GET /api/messages/:channel_id/pins`
- `POST /api/messages/:channel_id/pins` (requires `MANAGE_PINS`)
- `DELETE /api/messages/:channel_id/pins/:message_id` (requires `MANAGE_PINS`)
- Server channels and direct-message conversations accept at most 50 pinned messages. Concurrent pin requests are serialized against the parent channel.

### Reactions

- `POST /api/messages/item/:message_id/reactions`
- `DELETE /api/messages/item/:message_id/reactions?emoji=...`
- Reaction add/remove requires effective `SEND_MESSAGES`.
- A new reaction must be exactly one emoji (flags, keycaps, skin tones and joined emoji included); other text gets `400`. Older reactions with other text can still be removed.
- Server and direct messages accept at most 20 distinct reaction emoji. Concurrent additions are serialized against the parent message.
- Adding and removing reactions share one budget per account across server channels and DMs: 30 changes per 10 seconds (`429`).

## Notifications

Unread counts, mention counts and mutes of server channels are kept per account, so badges survive a closed app and agree between devices. Direct messages keep their own read state (`/api/dm`).

- `GET /api/notifications/state`
  - Returns `{ channels, muted_server_ids, muted_channel_ids, muted_dm_channel_ids, mute_seconds_left, server_levels, voice_join_channel_ids }`; all but `channels` are the caller's *choices*, described below. `channels` lists only channels the caller can see (voice channels too, for their chat) that have messages from other people after the caller's read mark: `{ channel_id, server_id, unread_count, mention_count }`, both counts capped at 99. A channel without a read mark counts as read up to the moment the caller joined the server.
  - `mention_count` adds mentions by name and `@everyone`/`@here` messages. Mutes are returned, not applied; clients decide what a muted server or channel shows.
- `POST /api/notifications/channels/:channel_id/read`
  - Body `{ "message_id": "..." }` (optional): moves the caller's read mark to that message, or to the newest message of the channel when it is absent or no longer exists. The mark is the creation time of the message, never the time of the request, and it only moves forward; a late request for an older message changes nothing.
  - Requires that the caller can see the channel (`403` otherwise). When the mark moves, the caller's other sessions receive `ChannelRead`. Limited to 120 requests per minute, shared with `POST /api/dm/channels/:channel_id/read`.
- `POST /api/notifications/channels/:channel_id/unread` ("Mark unread")
  - Body `{ "message_id": "..." }`: moves the caller's read mark back to just before that message, so the channel is unread from it on. Returns `{ channel_id, last_read_at, unread_count }`; `unread_count` leaves out the caller's own messages, like the badge.
  - Requires that the caller can see the channel (`403`); an unknown message or one of another channel returns `404`. Other sessions of the caller see the change with their next `GET /api/notifications/state`. Shares the read-mark rate limit.
- `POST /api/notifications/servers/:server_id/read` ("Mark all as read")
  - Moves the caller's read marks of all channels they can see in that server to the newest message. Returns `{ channel_ids }`, the channels whose mark moved; the caller's other sessions receive one `ChannelRead` for each. Shares the read-mark rate limit. `404` for a server the caller is not in.
- `PUT /api/notifications/mutes`
  - Body `{ "server_ids": [...], "channel_ids": [...], "dm_channel_ids": [...], "muted": true|false, "minutes": 60 }`, at most 200 ids of each kind. `minutes` (1 to 1440) ends the mute by itself; without it, or with `null`, the mute lasts until it is turned off. Muting again replaces the time that is left. Servers, channels and conversations the caller is not a member of are ignored.
  - Returns the caller's choices: the three lists of muted ids (`muted_dm_channel_ids` holds direct messages and groups), `mute_seconds_left` (id to seconds, only for mutes with an end), `server_levels` and `voice_join_channel_ids`. A mute whose time is over is not listed and holds nothing back; no job has to run for that.
- `PUT /api/notifications/servers/:server_id/level`
  - Body `{ "level": "all" | "mentions" | "none" | null }`: what this server may notify the caller about; `null` follows the setting of each device again. Returns the caller's choices. `404` for a server the caller is not in.
- `PUT /api/notifications/channels/:channel_id/joins` ("Tell me when someone joins")
  - Body `{ "notify": true|false }`, for a voice channel the caller can see (`403` otherwise, `400` for a text channel). Returns the caller's choices; `voice_join_channel_ids` lists the chosen channels. Nobody else can see the choice.
  - When someone joins such a channel, the caller's open sessions receive `VoiceChannelJoined`, or a Web Push without one. Nothing is sent while the caller is in voice or in Do Not Disturb, has muted the server or the channel, or cannot see the channel; an invisible newcomer is not told of, and neither is someone who was in the channel less than 5 minutes ago (a dropped connection).
  - These three changes share a limit of 60 requests per minute and reach the caller's open sessions as `NotificationChoicesUpdated`.
- Mentions by name: when a server message is sent or edited, `@username` words (whole words, at most 20 per message) are matched to members who can see the channel; the author is never mentioned. An edit replaces the mentions of the message but keeps its original time, so it never turns an old message into a new mention. `@everyone`/`@here` set `messages.mention_everyone` only for authors allowed to use them.
- The data export lists mutes, the levels chosen per server, the voice channels to hear about, read marks and received mentions under `notifications`, with names instead of ids.

## Push Notifications

Web Push for direct messages, mentions and joins of chosen voice channels while the recipient has no open connection on any instance. Off unless the server has VAPID keys; `GET /api/system/features` then returns `web_push_public_key` (the key browsers subscribe with), otherwise `null`.

- `POST /api/push/subscriptions`
  - Body: the browser's `PushSubscription.toJSON()` (`endpoint`, `keys.p256dh`, `keys.auth`). Only `https` endpoints of the known push services are accepted (`fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com`, `*.notify.windows.com`); others and malformed keys return `400`. Returns `204`; `503 FEATURE_DISABLED` without VAPID keys.
  - One row per browser: an endpoint subscribed by another account moves to the caller. An account keeps its newest 10 browsers. Limited to 30 changes per hour together with `DELETE`.
- `DELETE /api/push/subscriptions`
  - Body `{ "endpoint": "..." }`: forgets the caller's subscription for that browser (turning the setting off, signing out). Returns `204`, also when there was none.
- Sending: after a direct message, to the other members; after a message with mentions, to the mentioned members (all members who can see the channel for `@everyone`/`@here`). Skipped for recipients who are connected anywhere, in Do Not Disturb, who muted that server or conversation, or who chose `none` for that server (a chosen voice channel counts regardless of that level). The encrypted payload is `{ "type": "dm", "sender", "channel_id" }` or `{ "type": "mention", "sender", "server_id", "channel_id" }` or `{ "type": "voice_join", "sender", "others", "channel", "server", "server_id", "channel_id" }`, never message text; `TTL` 3600 (600 for a voice join), `Urgency: high`, one `Topic` per channel. Requests go out without redirects or retries, 5 s timeout, at most 16 at once, only to public addresses of the push service; a `404`/`410` answer deletes the subscription.
- The data export lists each subscription's push service and dates under `notifications.push_subscriptions`, without endpoint or keys.

## Personal Notes

- `GET /api/users/:user_id/note`
  - Returns the caller's own note about a user as `{ "note": string | null, "updated_at": string | null }`. Notes are visible only to their author.
- `PUT /api/users/:user_id/note`
  - Body `{ "note": "..." }`, at most 1,000 characters after trimming; an empty note deletes it. An unknown user returns `404`. Limited to 30 changes per minute.
- Notes are included in the author's data export as `personal_notes` and are deleted with either account.

## Shared Servers and Friends

- `GET /api/users/:user_id/mutuals`
  - Returns `{ "server_ids": [uuid], "friend_ids": [uuid] }`: the servers and friends the caller has in common with someone. The official community is left out. `friend_ids` stays empty for strangers (no friendship and no shared server) and while either of the two blocks the other. The caller's own id returns two empty lists.

## Friends Endpoints

- `GET /api/friends`
- `DELETE /api/friends/:friend_id`
- `GET /api/friends/requests`
  - Returns `incoming` and `outgoing`. Each request has both usernames and avatar URLs. `mutual_server_name` names one server that both people are in, for incoming requests only; it is `null` when there is none, and never names the official community.
- `POST /api/friends/requests`
  - Concurrent requests for the same unordered user pair create at most one pending request.
  - `status` tells what happened: `sent`, `already_sent` (the caller's earlier request still waits) or `already_received` (the other person asked first; accept that request instead). Nothing is added in the last two cases.
- `POST /api/friends/requests/:request_id/accept`
- `POST /api/friends/requests/:request_id/reject`

## Blocking Endpoints

- `GET /api/blocks`
  - The people the caller blocked, newest first: `id`, `username`, `avatar_url`, `blocked_at`. No endpoint tells anyone that they are blocked.
- `PUT /api/blocks/:user_id`
  - Blocks someone (at most 1,000 people) and ends their friendship and pending friend requests with the caller. `400` for the caller's own id, `404` for an unknown user; a repeated call changes nothing.
- `DELETE /api/blocks/:user_id`
  - Lifts the block. The friendship does not come back by itself.
- Both changes share a limit of 30 per minute. The caller's sessions receive `FriendUpdate`; the other person receives it only when a friendship or pending request ended.
- While either person blocks the other, opening their one-to-one DM and sending, editing, pinning, reacting and typing in it are refused in both directions, and so are friend requests (`403`). The person who was blocked gets a general answer that does not mention a block.
- Only friends can be added to a group, so the two cannot add each other; a third person can still put both into one. In servers and groups a block changes nothing for others: the blocker's unread and mention counts, Web Push notifications and voice join notices leave out the blocked person.
- The data export lists the caller's own blocks as `relationships.blocked_users`. Rows disappear with either account.

## Direct Message Endpoints

- `GET /api/dm/channels`
  - Returns visible DM channel metadata including `unread_count`, `last_message_at`, and the per-user `is_pinned` / `pinned_at` preference.
  - `last_message` is the newest message as the list shows it, or `null`: `{ id, author_id, author, preview, attachment_type, attachment_count }`. `preview` is the start of its text (at most 120 characters, without quotes that earlier clients wrote; a GIF reads "GIF"), empty for a message of files only; `attachment_type` is the type of the first file. An edit (`MessageUpdated`) or a deletion (`MessageDeleted`) of that message changes it; after a deletion the client asks for the list again.
  - `peer_about_me` and `peer_account_created_at` describe the other person of a one-to-one DM. They are `null` unless that person is the caller's friend or shares a server with them.
  - Pinned conversations are returned first; pinned and unpinned groups are each ordered by latest message activity.
  - Channels hidden by the current user are excluded until explicitly reopened or a message newer than the hide action arrives.
- `POST /api/dm/channels/:peer_id`
  - Opens or creates a DM channel with the peer and restores it if the current user had hidden it.
- `POST /api/dm/groups`
  - Accepts `{ "member_ids": [uuid, ...], "name": string|null }` and creates a group DM owned by the caller.
  - A list longer than a group can hold (8 ids) is refused with `400` before any other check.
  - Needs at least two other people, all of them the caller's friends (403 otherwise); a group holds at most 8 people including the creator. Names are trimmed, at most 64 characters, and an empty name falls back to the members' names.
  - Group DMs appear in `GET /api/dm/channels` with `is_group: true`, `name`, `owner_id`, `members` and a nil `peer_id`; `peer_username` carries the display name. DM privacy settings do not apply inside a group the user is a member of.
- `PATCH /api/dm/groups/:channel_id`
  - Accepts `{ "name": string }`; any member can rename the group.
- `POST /api/dm/groups/:channel_id/members`
  - Accepts `{ "user_ids": [uuid, ...] }`; any member can add their own friends while the group has room. Lists longer than 8 ids are refused with `400`.
- `DELETE /api/dm/groups/:channel_id/members/:user_id`
  - Members can remove themselves (leave); only the owner can remove others. When the owner leaves or deletes their account, the longest-standing member becomes owner; the group is deleted when its last member leaves.
  - Every create, rename and membership change sends `DmChannelsUpdated` to the current and removed members.
  - Somebody the owner removed also receives `DmGroupRemoved`.
  - Creating, renaming and changing members share a limit of 20 requests per minute (`429`).
- `GET /api/dm/groups/:channel_id/events`
  - Who was added, left or was removed, for the lines between the messages. Members only (`403` otherwise). Returns the latest 200, oldest first: `{ id, kind, actor, member, new_owner, created_at }`.
  - `kind` is `added`, `left` or `removed`. `actor` is who added the member and `null` for the other kinds. `new_owner` is set when the group got a new owner because this member left. People are usernames; a deleted account is "Deleted User".
  - Events are not messages: they are never unread, searched, pinned or exported. Changes made before 1.3.0 have none.
- `POST /api/dm/channels/:channel_id/hide`
  - Hides and unpins the channel for the current user without deleting messages or hiding it for the peer.
- `PATCH /api/dm/channels/:channel_id/preferences`
  - Accepts `{ "pinned": true|false }`, persists the preference for the current user, and restores a hidden DM when pinning it.
- `GET /api/dm/messages/:channel_id?before=<uuid>&limit=<n>`
  - Returns chronological pages (default 50), with a stable timestamp/ID cursor so messages sharing a timestamp are not skipped.
  - `?around=<uuid>` and `?after=<uuid>` work as they do for server channels.
  - Fetching or prefetching history does not mark a conversation read. Visible clients explicitly call the read endpoint after loading the active conversation and when returning to it.
- `GET /api/dm/messages/:channel_id/search?q=<term>&from=<username>&has_attachment=<bool>&days=<n>&limit=<n>`
  - `from` filters by message author username.
  - `has_attachment=true` returns only messages with one or more attachments.
- `POST /api/dm/messages/:channel_id`
  - Supports the same optional `client_request_id` retry contract as server-channel messages.
- `PATCH /api/dm/messages/item/:message_id`
- `DELETE /api/dm/messages/item/:message_id`
- `GET /api/dm/channels/:channel_id/read-state`
- `POST /api/dm/channels/:channel_id/read`
  - Marks the current user's DM read state through the latest message in the channel and emits a `DmRead` WebSocket event for the user's other sessions.
  - Shares the 120 requests per minute read limit with server channel read marks (`429`).
- `GET /api/dm/channels/:channel_id/pins`
- `POST /api/dm/channels/:channel_id/pins`
- `DELETE /api/dm/channels/:channel_id/pins/:message_id`
- `POST /api/dm/messages/item/:message_id/reactions`
- `DELETE /api/dm/messages/item/:message_id/reactions?emoji=...`

Attachment note:
- Message/DM `attachments[].url` only accepts `http://` or `https://`.
- `data:` URLs are blocked intentionally; upload via `/api/attachments/upload`.
- Backend canonicalizes attachment references to uploaded IDs and returns fresh signed URLs in message payloads.

## WebRTC Endpoints

- `GET /api/webrtc/turn-credentials`
  - Short-lived credentials for the server's own TURN (`TURN_URLS`, `TURN_SHARED_SECRET`); empty `urls` when none is configured.
- `GET /api/webrtc/livekit-token?channel_id=<voice-channel-uuid>`
  - Requires effective voice access (`VIEW_SERVER` + `CONNECT_VOICE` on the target channel).
  - The token's room is always the canonical (lower-case, hyphenated) channel id, whichever spelling of the UUID was requested; the webhook ignores rooms with any other name.
  - Returns `503` with `FEATURE_DISABLED` when the voice media service is not configured.
- `POST /api/webrtc/livekit-webhook`
  - Called only by the LiveKit server. Requests must carry LiveKit's signed `Authorization` header for the configured API key; anything else gets `401`.

## Health

- `GET /health`
  - `200` when DB + Redis connected
  - `503` when any critical dependency is unhealthy

## Rate Limit Notes

Current key limits (Redis-backed):

- Register: per-email + per-IP protection
- Login: per-identifier + per-IP protection
- Login brute-force lock: temporary lockout per identifier and per IP after repeated failed attempts; successful logins do not count, and all logins from one IP have a higher limit of their own
- Forgot password: 10/min per IP and 3/hour per email; malformed emails get the generic response without being stored
- Reset password: 10/min per IP and 5/hour per token; tokens that are not UUIDs are rejected with `400`
- Public auth endpoints (`/api/auth/*` without a session) accept request bodies up to 64 KiB (`413` above)
- Profile update: 12/min per user
- Change password: 5/hour per user
- Friend request: 5/min per user
- Block and unblock: 30/min per user, together
- DM channel create: 5/min per user, for new conversations only; opening one, new or not: 60/min per user
- Server and DM message search: 30/min per user/channel, and 30/min per user and server for a whole server
- Message send: `MESSAGE_RATE_LIMIT_MAX` / `MESSAGE_RATE_LIMIT_WINDOW_SECS`
- TURN credentials: 30/min per user
- LiveKit tokens: 30/min per user and 20/min per user/voice channel
- Attachment content: 240/min per user and 30/min per user/attachment
- Report submit: 5/min per reporter/server
- WS connect: 3/10s per user

## Error Shape

Errors are JSON:

```json
{ "error": "Human-readable message" }
```

Common statuses:

- `400` validation/invalid request; also any address, JSON body or form with a NUL character in its text
- `401` unauthorized
- `403` forbidden
- `404` not found
- `428` current legal-document acknowledgement required
- `429` too many requests
- `500` internal error
- `503` with code `SERVICE_UNAVAILABLE` and `Retry-After: 5` when the server cannot check the session because the database or Redis did not answer. Access is refused, but it is not a `401`: clients keep the session and try again.

---

Last verified against code on 2026-08-29.

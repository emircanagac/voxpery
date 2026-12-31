# Security

Authentication, authorization, CORS policies, and security best practices.

## User Trust Notes

These notes are written for users who want a short answer before reading the full technical details:

- Voxpery is open source and self-hostable; the hosted service and self-hosted deployments use the same public codebase.
- Google OAuth is used only for sign-in. Voxpery never receives or stores a Google password.
- Hosted Voxpery has no ads or analytics by default.
- Users can export account data and permanently delete their account from settings.
- Attachments are not exposed as public permanent files; access is scoped by signed URLs and viewer authorization.

## Authentication

### JWT (JSON Web Token)

- **Algorithm**: HS256 (HMAC with SHA-256)
- **Signing key**: `JWT_SECRET` from environment (never hardcode)
- **Expiration**: 30 days (configurable via `JWT_EXPIRATION`)
- **Claims**: `sub` (user ID), `username`, `exp` (expiration time), `iat` (issue time), `ver` (token version), `jti` (random sign-in id; tokens issued before v0.4.6 have none)
- **Sensitive comparisons**: OAuth state and desktop PKCE checks use constant-time comparison helpers.

**Session lifetime**: one signed token per sign-in, with no refresh token. Decision (November 2026): keep it this way. A token can be ended on the server at any time: signing out blacklists it, and a password change or reset raises `token_version`, which ends every session of the account. Short-lived access tokens with rotating refresh tokens would shorten the window for a stolen token, but the refresh token would sit in the same keyring or cookie, and a rotation failure signs real users out. Operators who want a shorter window can lower `JWT_EXPIRATION`. Since v1.4.0 one sign-in can also be ended alone (next paragraph), which covers a lost device without ending the others.

**Sign-ins list**: every sign-in has a row in `user_sessions` named by the token's `jti`, so the account can see where it is signed in and end one sign-in or all others (Settings > Security). A row holds a coarse browser and system name derived from the request (`chrome`, `windows`), when it began and when it was last used; the full user agent, IP address and location are neither stored nor shown. Every check of a token (REST, WebSocket upgrade, every 30 seconds and before each frame on an open WebSocket, image proxy grants) reads the row and refuses a revoked one; other devices close at once instead of at the next check. Tokens issued before v1.4.0 get their row on first use; "Sign out all others" also refuses those that were not used yet (`users.unlisted_sessions_ended_at`). Ending a sign-in removes the push subscription of its browser.

**Two-step sign-in** (optional, since v1.4.0): an account can ask for a code from an authenticator app (TOTP, RFC 6238: SHA-1, 6 digits, 30 seconds, one step of clock difference either way) after the password or the Google sign-in. Until the code is right nothing changes: no token, no sign-in in the list, and no Google identity linked to the account. The first step returns a random challenge that lives 10 minutes in Redis and ends with the first success, five wrong codes, or a changed password; resetting the password does not skip the code.
- *Stored data*: the app's key encrypted with AES-256-GCM (key derived from `TWO_STEP_SECRET_KEY`, bound to the account), the time step of the last used code so no code works twice, and ten single-use recovery codes as Argon2 hashes.
- *Guessing*: 10 wrong codes per 15 minutes and 50 per day for each account, counted apart for app and recovery codes, so somebody who knows the password and guesses cannot use up the owner's recovery codes.
- *Changes*: turning it on needs the password (or a Google sign-in from the last 10 minutes) and a code of the new key, and a verified email address where the server verifies addresses. Turning it off and getting new recovery codes need the password and a code together.
- *Limits*: like every code that is typed, it does not protect against a fake sign-in page that passes the code on at once. Sign-ins that were open before it was turned on stay open; they can be ended in the list above.

**Token storage**:
- **Web**: httpOnly cookie (`Secure` flag in production)
- **Desktop**: Secure keyring (OS-native credential store via Tauri)

Startup uses the authenticated, non-cacheable `/api/auth/session` snapshot. User identity and current legal acknowledgement come from the same database row; the endpoint is read-only and exposes only `UserPublic` plus current document status. Persisted browser profile hints cannot unlock app routes, and legal status is never persisted. Request-generation guards prevent a late bootstrap result or `401` from affecting a newer login. Other protected API failures retain normal session-expiry handling. API/WS legal gates are unchanged; missing consent never becomes implicit acceptance.

### Desktop Capabilities

- Production desktop HTTP access is scoped to the official API origin.
- Desktop URL opening uses Tauri's default `http(s)`, `mailto`, and `tel` URL scope instead of an unscoped opener command.
- No production `fs:*` or `shell:*` capability is granted to the main window.
- Of Tauri's core permissions the main window gets only the sets the page uses (`app`, `event`, `path`, `window`); menus, the tray and images are built in Rust, so `core:menu`, `core:tray`, `core:image`, `core:resources` and `core:webview` are not granted (checked by `validate-security-policies.mjs`).
- Push-to-talk and the mute and deafen shortcuts are watched in other applications only while the user is in a voice channel, without taking the keys from them. The listener compares each key with the assigned bindings and stores, logs or sends nothing else; the page receives only presses and releases of those bindings (`docs/DESKTOP_RELEASE_HARDENING.md` 2.2).

### Password Hashing

- **Algorithm**: Argon2id (memory-hard, GPU-resistant)
- **Library**: `argon2` crate with default params
- **Salt**: Generated per-password (automatic)

**Never**:
- Log passwords
- Store plaintext passwords
- Transmit passwords over unencrypted connections

## Authorization

### Access Control

Every protected operation checks effective permissions:

- **Server-level bitmask**: computed from `@everyone` + assigned roles
- **Category/channel overrides**: at each level the `Everyone` override first, then the member's role overrides (each DENY first, then ALLOW)
- **Owner override**: server owner has full access
- **Message ownership**: author can edit/delete own messages (non-author moderation requires permission)

**Example**:
```rust
pub async fn ensure_channel_permission(
    db: &PgPool,
    channel_id: Uuid,
    user_id: Uuid,
    required: Permissions,
) -> Result<(), AppError> {
    let perms = get_user_channel_permissions(db, channel_id, user_id).await?;
    if perms.contains(required) {
        Ok(())
    } else {
        Err(AppError::Forbidden("Missing required permission".into()))
    }
}
```

### WebSocket Authorization

- **Connection**: JWT validated on upgrade
- **Subscribe**: Authorization check per channel
- **Broadcast delivery**: event delivery re-checks current channel/server visibility (not just initial subscribe state)
- **Voice join**: Authorization check for voice channel
- **Voice events**: require current server membership (removed members stop receiving server-scoped voice updates)
- **Signal**: Only allowed between users in same voice channel

## CORS (Cross-Origin Resource Sharing)

### Configuration

```bash
CORS_ORIGINS=https://voxpery.com,https://www.voxpery.com,tauri://localhost,voxpery://auth
```

- **Comma-separated** list of allowed origins
- **Wildcard (`*`) rejected** at startup (security guardrail)
- **Credentials**: Always enabled (`Access-Control-Allow-Credentials: true`)

### Validation

```rust
pub fn validate_security_config(cors_origins: &[String], cookie_secure: bool) -> Result<(), String> {
    // Reject wildcard
    if cors_origins.iter().any(|o| o == "*") {
        return Err("CORS_ORIGINS cannot contain '*'".into());
    }
    // Enforce Secure cookie for non-local origins
    let has_non_local = cors_origins.iter().any(|o| !is_local_origin(o));
    if has_non_local && !cookie_secure {
        return Err("COOKIE_SECURE must be true for non-local origins".into());
    }
    Ok(())
}
```

**Backend fails fast on startup** if config is insecure.

### Cookie Security

- **httpOnly**: Prevents JavaScript access (XSS mitigation)
- **Secure**: Only sent over HTTPS (enforced for non-local origins)
- **SameSite**: `Lax` (defense in depth; not the sole CSRF control)
- **State-changing requests**: Cookie-authenticated non-safe methods require an exact
  `Origin` match against `CORS_ORIGINS` or the configured `PUBLIC_API_URL` origin, with same-origin `Referer` as a fallback. The API origin supports its server-rendered Google registration form; it does not broaden CORS response access.
- **Desktop exception**: Bearer-authenticated desktop requests do not require browser
  origin proof. OAuth callbacks retain their separate state-cookie validation.
- **Opaque origins**: `Origin: null` is never accepted as proof for a cookie-authenticated
  write, even if it exists in the CORS list for a legacy desktop integration.

**Production requirement**: `COOKIE_SECURE=1` when `CORS_ORIGINS` includes non-localhost domains.

## Rate Limiting

### Endpoints

- **Auth** (`/api/auth/login`, `/api/auth/register`): 10 requests per minute per username or email (`AUTH_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_SECS`), plus separate limits on failed sign-ins per address, per account from one address, and per account from all addresses together. Successful sign-ins do not use up the limit on failures; all sign-ins from one address have a higher limit of their own. One address cannot use up the attempts of somebody else's account.
- **Friend request** (`/api/friends/requests`): 5 requests per minute per user
- **Blocking** (`/api/blocks/:user_id`): 30 changes per minute per user; the server enforces blocks for direct messages and friend requests, and never tells the blocked person
- **DM create** (`/api/dm/channels/:peer_id`): 5 requests per minute per user
- **Message search** (server and DM): 15 requests per minute per user/channel
- **TURN credentials**: 30 requests per minute per user
- **LiveKit tokens**: 30 requests per minute per user and 20 requests per minute per user/voice channel
- **Attachment content**: 240 requests per minute per user and 30 requests per minute per user/attachment
- **Server join raid signals**: join bursts and new-account join bursts are recorded for moderator review.
- **Server message raid protection**: message bursts and invite spikes are tracked per server/user; bursts can be rejected with `429` and write raid audit events.
- **Changes to servers** (every write under `/api/servers` and `/api/channels`): 120 requests per minute per user together
- **Changes to group conversations**: 20 requests per minute per user
- **Pins**: 30 changes per minute per user, channels and direct messages together
- **Message deletion**: 60 requests per minute per user, channels and direct messages together
- **Messages** (`/api/messages/:id`): 30 messages per 10 seconds per user
- **WebSocket connect**: 3 attempts per 10 seconds per user, and at most 10 open connections per user
- **WebSocket frames**: 120 frames per 10 seconds per user
- **WebSocket subscriptions**: at most 1,000 new channel ids per `Subscribe` and 5,000 per connection
- **WebSocket output**: at most 256 queued events per connection; a client that does not read for 20 seconds is disconnected
- **Password reset** (`/api/auth/forgot-password`, `/api/auth/reset-password`): per-IP limits plus per-email or per-token limits. The answer comes before the account is looked up, so its text and its time are the same with and without an account

Values that come from the client (identifiers, emails, tokens) are validated before they become part of a Redis key, and any key part longer than 128 bytes is stored as a SHA-256 hash, so request bodies cannot grow Redis memory. Unauthenticated auth endpoints accept request bodies of at most 64 KiB.

Client-IP rate limits use the direct socket peer by default. `X-Forwarded-For`,
`X-Real-IP`, and `CF-Connecting-IP` are accepted only when the direct peer belongs
to an explicitly configured `TRUSTED_PROXY_CIDRS` range. Trust-all CIDRs are rejected
at startup, and forwarded chains are evaluated from the trusted proxy edge.

One IPv6 connection owns at least a /64 network, so limits per address count an IPv6
client by its /64 network. IPv4 addresses count one by one.

A server can hold at most 50 rules and 100 AutoMod filters. Role colors are stored only as `#rrggbb`.

### Implementation

Rate limits are enforced with Redis sliding windows (`ZSET` based). Cleanup, count, insert, and expiry run inside one Redis Lua script so each rate-limit decision is atomic across concurrent app instances. Each hit uses a unique sorted-set member to avoid same-millisecond request collapse:

```rust
pub async fn enforce_rate_limit(
    redis: &SharedRedis,
    key: String,
    max_requests: usize,
    window: Duration,
    message: &str,
) -> Result<(), AppError> {
    let mut conn = redis.connection().await?;
    let allowed: i64 = redis::Script::new(RATE_LIMIT_SCRIPT)
        .key(format!("rate:{}", key))
        .arg(cutoff)
        .arg(now_ms)
        .arg(unique_member)
        .arg(max_requests)
        .arg(ttl_secs)
        .invoke_async(&mut conn)
        .await?;
    if allowed == 0 {
        return Err(AppError::TooManyRequests(message.to_string()));
    }
    Ok(())
}
```

This keeps enforcement consistent across instances and avoids per-process counters.

## JWT Blacklist

Invalidated tokens (logout, password change) stored in Redis. Logout reports `503` when the blacklist write fails instead of reporting success for a still-valid token, while still clearing the web session cookie; desktop keeps such tokens in a bounded keyring revocation list and retries them on later starts:

```rust
pub async fn blacklist_until_exp(redis: &SharedRedis, token: &str, exp: usize) -> Result<(), RedisError> {
    // Until `exp` plus the validation leeway, after which the token no longer validates.
    let ttl = blacklist_ttl_secs(exp, now_epoch_secs());
    let mut conn = redis.connection().await?;
    conn.set_ex(format!("jwt:blacklist:{token}"), 1u8, ttl as u64).await
}
```

**Checked on**:
- REST API auth middleware
- WebSocket upgrade

Password changes/resets also increment `users.token_version`, so previously issued tokens for that user are rejected even if they were not individually blacklisted.

## Input Validation

### SQL Injection

- **Use parameterized queries** (SQLx)
- **Never** concatenate user input into SQL strings

**Safe**:
```rust
sqlx::query("SELECT * FROM users WHERE username = $1")
    .bind(username)
    .fetch_one(&db)
    .await?;
```

**Unsafe** (never do this):
```rust
let query = format!("SELECT * FROM users WHERE username = '{}'", username); // SQL injection!
```

### XSS (Cross-Site Scripting)

- **React**: Auto-escapes by default (`dangerouslySetInnerHTML` avoided)
- **Backend**: A JSON API, apart from a few server-rendered pages: Google and desktop registration, the desktop OAuth handoff and the CAPTCHA frame. They escape every value they insert, send a strict nonce-based CSP and `Cache-Control: no-store`, and the registration forms carry a per-registration CSRF token.
- **Message content**: Stored as plain text, rendered as text (no `<script>` execution)

### Remote Image Proxy

- User-supplied external avatar URLs are rendered through `GET /api/images/avatar?url=...` so viewers do not request third-party avatar hosts directly.
- User-controlled remote server icons and inline GIF/sticker previews are rendered through `GET /api/images/remote?url=...`.
- The proxy fetches only for requests carrying a server-signed, short-lived grant (HMAC-SHA256 with the server signing secret): a signed-in user's grant from the session snapshot, or a grant bound to one image URL for public invite previews. A user grant names its sign-in (user, token version and the token's `jti`) and lives at most 4 hours; logout marks that sign-in revoked in Redis, and a password change or account deletion invalidates it through the token version. It is not an open image fetcher, and its rate limit is keyed by the client address resolved through `TRUSTED_PROXY_CIDRS`.
- The proxy accepts only `https://` image URLs, rejects localhost/private/reserved hosts, resolves DNS before fetch, pins the outbound request to the validated public IP addresses to prevent DNS rebinding, disables redirects, and rate-limits proxy requests.
- Responses must be `image/jpeg`, `image/png`, `image/gif`, or `image/webp`, are capped at 3 MB, and are returned with cache headers plus `X-Content-Type-Options: nosniff`.
- Uploaded profile photos and server icons are `data:` URLs checked with the same rule the image route serves them by: base64 PNG, JPEG, GIF or WebP only, with the type taken from the file signature (a mislabeled image is stored under its real type), anything else rejected, SVG never accepted, and the image file capped at 5 MB.

### Link Previews

- The server reads the pages that messages link to; readers never contact them. Card pictures load through the remote image proxy above.
- Only `https://` links on the default port and without a user name or password are read. Private, local and reserved hosts are rejected, and the request is pinned to the validated public IP addresses. Up to 3 redirects are followed, each checked in the same way.
- A page gets 5 seconds and at most 1 MB is read, up to the end of its `<head>`. Scripts are never run and nothing else is requested. The request carries no user data.
- Limits: 3 links per message, 30 page reads per user and 60 per site in a minute, and 8 reads at a time for the whole server. A page is read again after 24 hours (10 minutes when it failed); this cache does not say who linked to it.
- Titles and descriptions are untrusted text: length-limited, stored as plain text and rendered as text. A click on a card shows the external link warning with the full address.
- `LINK_PREVIEWS_ENABLED=false` turns all of it off.

### API Data Minimization

- Database user records are not serializable as API payloads.
- Current-account endpoints use explicit self-only DTOs, while WebSocket profile broadcasts use the smaller `UserBroadcastProfile` DTO.
- Password hashes, token versions, OAuth provider IDs, and emails are not included in cross-user WebSocket profile events.

### Path Traversal

- **Avatar URLs**: validated to allowed image URL/data-url schemes and proxied before third-party rendering.
- **Attachments**: message payload URLs are restricted to `http(s)` only; `data:` URLs are blocked for new messages.

### File Upload Security

- **Upload endpoint**: `POST /api/attachments/upload` (`multipart/form-data`, auth required)
- **Validation**:
  - per-file size limit (`ATTACHMENTS_MAX_FILE_BYTES`, default 50 MB); only the upload route takes requests over 10 MB
  - an arriving file over 1 MB waits on disk, and at most 3 files are checked and stored at a time, so slow or parallel uploads do not fill the memory
  - per-request file count limit (`ATTACHMENTS_MAX_FILES_PER_REQUEST`)
  - declared MIME allowlist (`ATTACHMENTS_ALLOWED_MIME_PREFIXES`) followed by server-side magic-byte detection
  - a picture declared as another picture type is accepted under its detected type; every other declared/detected MIME mismatch, unidentified binary data, executable signatures/installers/scripts, and active HTML/XML/SVG content are rejected
  - control characters and invisible or direction-changing characters are removed from file names when a file arrives and when a message is shown, so a name cannot hide its real ending (`services/file_names.rs`)
  - Office documents and text files such as CSS or JSON are accepted for download only: the text is stored and served as `text/plain`
  - generic `application/octet-stream` declarations are accepted only when the actual content resolves to a supported allowlisted type; the canonical detected MIME is persisted and served
  - JPEG and PNG uploads are decoded with dimension/allocation limits and re-encoded before scanning and storage to remove metadata and appended payloads
  - WebP pictures lose their EXIF and XMP parts. TIFF, HEIC and AVIF pictures and MP4 and QuickTime videos keep their pixels and sound; the place, device and similar details in them are overwritten with blanks (`services/file_metadata.rs`). M4A recordings lose the place only. For Matroska, AVI and MPEG videos, and files whose structure cannot be read to the end, the upload response says `metadata_remains: true` and the app tells the sender before the message is sent
- **Malware scan**:
  - Optional ClamAV (`ATTACHMENTS_CLAMAV_ENABLED=1`)
  - `ATTACHMENTS_CLAMAV_FAIL_CLOSED=1` blocks uploads if scanner is unavailable
  - An upload waits up to `ATTACHMENTS_CLAMAV_TIMEOUT_MS` (default 90 seconds) for the scanner: a large archive or a signature update takes a while
  - Docker Compose keeps ClamAV disabled by default; enable it explicitly with `--profile security`
- **Storage backends**:
  - Local filesystem (`ATTACHMENTS_LOCAL_DIR` + `ATTACHMENTS_KEY_PREFIX`)
  - Optional S3 compatible bucket (`ATTACHMENTS_S3_*`), which stays private: the server signs every request with AWS Signature Version 4, follows no redirects and accepts only server-generated keys. Files reach clients through the same signed, permission-checked API route as local files
  - Local files are written to a same-directory temporary path, flushed, and atomically renamed so partially written files are never exposed under final storage keys
  - Local storage keys must match the configured prefix plus a fixed `YYYY/MM/canonical-UUID` layout. The filesystem path is reconstructed from those parsed values beneath a canonical storage root; keys with a foreign prefix, traversal input, malformed date/UUID components, or symlink escapes cannot be served
  - Upload metadata persisted in `uploaded_attachments`
  - Multi-file requests reserve quota and insert metadata in one database transaction; any request or commit failure rolls back the transaction and removes every file already finalized by that request
  - Retry-equivalent uploads are serialized by content identity and reuse the existing clean attachment record, preventing duplicate files and quota accounting
- **Delivery model**:
  - Files are not exposed under a permanent public `/uploads` route.
  - API returns short-lived signed URLs (`/api/attachments/content/:id?exp=...&sig=...`).
  - A video or sound is played from its own address (`/api/attachments/media/:id?grant=...`), because a player cannot send a token and keeps asking for parts while it plays. The grant covers that one file for one signed-in session for at most 4 hours; every request checks again that the session has not ended and that the user can still see a message with the file. It is requested only when play is pressed.
  - Signed attachment content is streamed after signature and viewer ACL checks, preserving no-sniff headers, private cache headers, and forced download for active content types.

### Email Verification Security

- Verification emails use short-lived, single-use tokens stored only as hashes in `email_verification_tokens`.
- The verification link can be redeemed without an existing session because possession of the mailbox is the proof step.
- After successful redemption, the token row is deleted immediately.
- Expired tokens are rejected and removed on use.

## TLS/SSL

- **Development**: HTTP (localhost only)
- **Production**: HTTPS required
  - Terminate TLS at a reverse proxy: the bundled Caddy (`docker-compose.proxy.yml`) or your own
  - Compose publishes the backend on `127.0.0.1` only
  - Enforce Secure cookie flag

## Security Headers

The API applies a restrictive response policy at the Axum router boundary, including error and CORS preflight responses:

- `Content-Security-Policy: default-src 'none'; ... frame-ancestors 'none'`
- `Strict-Transport-Security: max-age=31536000`
- `X-Frame-Options: DENY`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: no-referrer`
- `Permissions-Policy` with camera, microphone, display capture, geolocation, and payment disabled

The desktop Google OAuth handoff, desktop registration and the CAPTCHA frame are the only API HTML responses that need executable browser code. Each supplies a per-response CSP nonce for its fixed inline style and script, retains the restrictive API directives, and uses `Cache-Control: no-store`. The global middleware preserves this stricter route-specific policy instead of replacing it.

The production web container applies the browser-facing policy:

```nginx
add_header Strict-Transport-Security "max-age=31536000" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "no-referrer" always;
add_header Permissions-Policy "camera=(self), microphone=(self), display-capture=(self), fullscreen=(self), geolocation=(), payment=()" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://challenges.cloudflare.com; connect-src 'self' https://api.your-domain.com wss://api.your-domain.com https://livekit.your-domain.com wss://livekit.your-domain.com; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; media-src 'self' blob: https://api.your-domain.com; manifest-src 'self'; form-action 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none';" always;
```

`'wasm-unsafe-eval'` is required for the RNNoise WebAssembly voice suppression runtime. It is narrower than broad JavaScript `'unsafe-eval'` and should stay in `script-src` for production voice releases.

The production web image passes `APP_ENV=production` and uses `apps/web/nginx.production.conf`, which does not allow browser connections to visitor loopback targets. Local Docker compose passes `APP_ENV=development` by default and uses `apps/web/nginx.development.conf` so `localhost` API and LiveKit smoke tests keep working. Development omits HSTS, while both configs deny framing and keep the same media permissions. The `/healthz` location uses `default_type` rather than a nested `add_header`, so it inherits the server-level security policy. The web container runs with the unprivileged nginx image and listens on container port `8080`; Compose still exposes it on `127.0.0.1:${WEB_PORT:-5173}`.

CI validates the nginx and Tauri policy files statically. Release smoke validates the headers returned by the deployed API `/health` and web `/healthz` endpoints, including HSTS on HTTPS URLs and production CSP loopback exclusion.

## Secrets Management

### Environment Variables

- Store in `.env` file (never commit)
- Use strong random values (`openssl rand -base64 32`)
- Rotate regularly (JWT_SECRET, LIVEKIT_API_SECRET). `TWO_STEP_SECRET_KEY` stays as it is; see [DEPLOYMENT.md](DEPLOYMENT.md) before changing `JWT_SECRET` without it

### Production

- Use secret manager (e.g., Vault, AWS Secrets Manager)
- Inject secrets at runtime (environment variables or mounted files)
- Never log secrets

### Container Isolation (Docker Compose)

- The server connects to PostgreSQL as the non-superuser `POSTGRES_APP_USER`. Compose blanks `POSTGRES_USER` and `POSTGRES_PASSWORD` in the server container, so the superuser password from `.env` is not in its environment.
- Redis requires `REDIS_PASSWORD` (`--requirepass`); the server adds it to `REDIS_URL` and LiveKit reads it from its config. An installation whose `.env` has no `REDIS_PASSWORD` keeps running without one, and the server logs a warning in production.
- Each service is on the networks it needs only: PostgreSQL (`db`) with the server and the role setup, Redis (`cache`) with the server and LiveKit, ClamAV (`scan`) with the server. ClamAV, which reads uploaded files, cannot reach the database or Redis.
- The server and web containers run without Linux capabilities, with `no-new-privileges` and a read-only root filesystem. Only the attachment volume and a small in-memory `/tmp` are writable.
- Every container has a memory and a process limit, so one service cannot take the whole host with it. See `docs/DEPLOYMENT.md`.
- The deploy workflow connects only to a server whose SSH host key matches the `SSH_HOST_FINGERPRINT` secret, and no workflow keeps the repository token in the checkout.

## Log Hygiene

- Sensitive fields are not exposed in serialized user output (`password_hash` is skipped).
- `User` debug output is redacted for sensitive fields (`password_hash`, email, OAuth linkage detail).
- OAuth failure paths avoid logging raw state/cookie nonce values, PKCE challenges, full email addresses, and third-party token bodies.
- Server logs never contain usernames or full user ids; WebSocket, voice and attachment log lines identify the account only by `ShortId` (the first eight hex digits of its id), which is enough to follow one session but not to look the account up.
- Third-party service failures log status and safe metadata instead of raw response bodies.
- SMTP failures log only the failure kind and reply code (for example `permanent SMTP error (550)`), never the mail server's reply text, which often quotes the recipient address.

### Pending Google Registration

A verified new identity without current signup acknowledgements receives a 10-minute pending context, not an authenticated session. Only the hash of its random browser-cookie secret is stored. The cookie is HttpOnly, SameSite=Lax, Secure when configured, and scoped to the registration path. Finalization requires a constant-time checked CSRF token, rate limiting, explicit current document versions, and a locked database transaction containing user creation, privacy audit, and context consumption. Expired records are cleaned periodically. The server-rendered form uses a nonce-only style policy, no script, same-origin form submission, no framing, no-referrer, and no-store. Desktop completion retains the single-use PKCE exchange; the Redis fallback consumes the exchange code atomically through Lua rather than separate GET/DEL operations.

Desktop email registration uses the same pattern in the browser (`/api/auth/desktop-registration`): a hashed, path-scoped HttpOnly cookie, constant-time CSRF check, current legal versions, server-side Turnstile Siteverify, email/IP rate limits and a locked transaction. Its page CSP allows scripts and frames only with a per-response nonce and the Cloudflare challenge origin. Only `voxpery://auth` is accepted as a return origin, re-rendered errors never echo passwords, and the app receives a 5-minute, single-use PKCE-bound code exchanged at `/api/auth/desktop-exchange`, never a JWT in a URL. The handoff page shows that code for manual entry when the browser cannot open the app; without the app's PKCE verifier it cannot be exchanged.

Newer desktop builds register inside the app. Turnstile runs in `/api/auth/captcha-frame`, an API-hosted page that only the desktop app origins may frame (`frame-ancestors` is the requested, allowlisted origin and `X-Frame-Options` is omitted only for such a page). It posts just the Turnstile token to that exact origin; the app accepts messages only from the frame's window and origin, and registration verifies the token with Siteverify.

## Vulnerability Disclosure

**If you find a security vulnerability**:

1. **Do not** open a public issue
2. Use GitHub Security Advisories (private report)
3. Email: voxpery@gmail.com
4. Allow time for patch before public disclosure

## Security Checklist

### Code Review

- [ ] No hardcoded secrets (JWT_SECRET, database password)
- [ ] All SQL queries parameterized
- [ ] No `dangerouslySetInnerHTML` in React
- [ ] Authorization checks on all protected endpoints
- [ ] Rate limits on auth and message endpoints
- [ ] CORS origins validated (no `*`)
- [ ] Secure cookie flag for non-local origins
- [ ] JWT expiration set (not infinite)

### Deployment

- [ ] TLS/SSL enabled (HTTPS)
- [ ] Firewall configured (only 80/443 open)
- [ ] If using LiveKit, allow only required RTC ports (`7881/tcp`, `7882/udp`)
- [ ] Database not exposed to internet
- [ ] `REDIS_PASSWORD` set in `.env` (no Redis password warning in the server log)
- [ ] Backend binds to localhost (if behind reverse proxy)
- [ ] Secrets rotated after initial setup
- [ ] Logs sanitized (no passwords/tokens)

### Monitoring

- [ ] Failed login attempt alerts
- [ ] Rate limit breach alerts
- [ ] Abnormal traffic patterns (DDoS)
- [ ] Dependency vulnerability scanning (Dependabot, cargo-audit)

## Audit Logging

Audit logging is implemented for core moderation/server actions (for example role updates, kick, ban, server settings updates, and server-enforced voice mute/deafen/disconnect/move) and exposed via permission-gated server audit endpoints. Voice moderation changes are rejected when their audit record cannot be persisted, and records include the actor, target member, channel context, and optional bounded reason.

Critical role replacement and channel deletion flows lock their server-scoped database state, re-check authorization on the transaction connection, and commit the mutation with its audit record. External WebSocket and voice reconciliation side effects run after commit so delivery failures do not create ambiguous rollback responses for already-persisted changes.

AutoMod rules are server-scoped and require `MANAGE_MESSAGES` to manage. Enabled rules can block server-channel sends/edits for blocked keywords, invite links, links, or mention spam before persistence/broadcast. AutoMod matching removes common invisible Unicode format/control characters before evaluation so zero-width and bidi override characters cannot be used to split blocked keywords or links. AutoMod blocks write audit entries with rule metadata and a truncated content preview.

User and message reports require server membership, are rate limited per reporter/server, and use partial unique database indexes so concurrent repeated open reports for the same target cannot duplicate moderation work. Report listing is capped to keep the safety panel responsive under abuse.

Server creation and server/DM message sends accept client request identifiers so a network retry returns the original resource without repeating child setup or WebSocket side effects. Reusing an identifier with different input is rejected with `409`. Pending friend requests use an unordered-pair partial unique index, while attachment uploads serialize equivalent content before storage and quota reservation.

Pin and reaction limits are enforced while holding row locks on their parent channel or message. Concurrent requests therefore cannot exceed the 50-pin or 20-distinct-reaction limits in server and direct-message conversations.

Temporary member timeouts require `MANAGE_MESSAGES`, respect role hierarchy, cannot target the server owner, and block server-channel sends/edits plus new reactions until expiration or manual clearing. Timeout create/clear actions are audit logged.

Raid protection records join bursts, new-account join bursts, message bursts, and invite spikes in `server_raid_events` and audit logs so moderators can review reports, bans, timeouts, and raid signals from the safety UI.

## Dependency Security

**Rust**:
```bash
cargo install cargo-audit
cargo audit
```

**Node.js**:
```bash
npm audit
npm audit fix
```

**Automated**: Dependabot + CI dependency audit workflow. Dependabot puts the version updates of the week (GitHub Actions, server and desktop crates, web packages, Docker and Compose images) in one pull request, and security updates in one per ecosystem. Major versions, the Tauri packages and `cef` are raised by hand. GitHub opens no security updates for Docker images.

Review development dependencies with the full `npm audit` too; CI audits only the production ones. Exceptions for the Rust audit, each with its reason, are in the `.cargo/audit.toml` of the crate it concerns.

## Compliance

- **GDPR/KVKK**: Implemented self-service account data export (`POST /api/auth/data-export`) and permanent account delete (`DELETE /api/auth/account`). Data exports are ZIP archives of at most 256 MB with a manifest in the `voxpery-user-data-v3` format and intentionally omit internal database IDs, tokens, password hashes, raw avatar URLs, signed attachment URLs, and storage identifiers.
- **COPPA**: No age verification (assume 13+)
- **Privacy**: No biometrics, no hidden telemetry

The official hosted-service legal documents are [PRIVACY_NOTICE.md](PRIVACY_NOTICE.md), [KVKK_AYDINLATMA_METNI.md](KVKK_AYDINLATMA_METNI.md), and [TERMS_OF_SERVICE.md](TERMS_OF_SERVICE.md). Authenticated accounts with missing or stale document versions are blocked server-side until all current versions are acknowledged and recorded atomically in the privacy audit log. They do not cover third-party self-hosted deployments.

Self-service exports require recent identity verification, are generated in memory without persistent temporary archives, use `Cache-Control: no-store`, and exclude credentials, tokens, internal IDs, storage keys, and signed URLs. The downloaded ZIP is not encrypted; the UI warns the user before generation.

Unsent message text is stored only in browser/desktop local storage, scoped by
user and channel/DM identity. Drafts are never sent to the backend, do not retain
file attachments, are limited to 4,000 characters and 80 entries, and expire
after 30 days.

---

Last verified against code on 2026-05-12.

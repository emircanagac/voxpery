# Deployment Guide

This repository now supports a **full Docker Compose deployment**:

- `postgres`
- `redis`
- `livekit`
- `server` (Rust backend)
- `web` (React static build served by Nginx)

## Prerequisites

- Docker Engine 25 or newer + Docker Compose v2.23.1 or newer (the health checks use `start_interval`; an older version refuses to start the stack)
- A copied `.env` file from `.env.example`
- A 64-bit Linux server, x86-64 (amd64) or ARM (arm64): release images are published for both. The optional ClamAV scanner (`security` profile) has no ARM image and runs only on x86-64.
- Memory, measured on voxpery.com with `docker stats`: the whole stack without ClamAV used about 350 MB with five people in voice (2026-11-21) and about 180 MB with four (2026-12-24, v1.0.0). ClamAV adds about 1 GB. Leave room for the operating system, so 1 GB of RAM is a comfortable minimum without ClamAV and 2 GB with it. The method and numbers per container are in [Resource Usage](RESOURCE_USAGE.md).

## Public server with HTTPS

The shortest path to a server other people can reach. It runs the published release images
behind a bundled reverse proxy (Caddy) that obtains and renews TLS certificates on its own.

You need:

- A Linux server with a public IPv4 address, Docker Engine 25 or newer and a current Docker
  Compose v2.
- Three DNS `A` records pointing at that server, for example `chat.example.com` (the address
  people open), `api.example.com` and `livekit.example.com`. Keep all three under the same
  domain, as in this example, so the sign-in cookie set by the API is sent from the web app.
- Open ports: `80/tcp` and `443/tcp` (web, API and certificates), `443/udp` (HTTP/3), and for
  voice `7881/tcp` and `7882/udp`.

```bash
git clone https://github.com/emircanagac/voxpery.git
cd voxpery
./scripts/ops/init_env.sh --web-domain chat.example.com --api-domain api.example.com \
  --livekit-domain livekit.example.com --node-ip <public IPv4 of this server>
docker compose -f docker-compose.yml -f docker-compose.proxy.yml up -d --no-build
```

Then open `https://chat.example.com` and create the first account. The first request to each
domain can take a few seconds while its certificate is issued.

What the two commands do:

- `init_env.sh` creates `.env` from `.env.example`: a separate random value for every
  `CHANGE_ME` secret, the public URLs for your three domains, `COOKIE_SECURE=1`,
  `APP_ENV=production`, your own `LIVEKIT_API_KEY` name and the release images matching this checkout (`--image-tag` selects
  another release). It never changes an existing `.env`; remove the file to start over.
- `docker-compose.proxy.yml` adds the `proxy` service on ports 80 and 443 and routes the three
  domains to `web`, `server` and `livekit`. The proxy has a fixed address on its own Docker
  network and the server trusts forwarded client addresses from that address only
  (`TRUSTED_PROXY_CIDRS` is set for you; a value in `.env` is ignored while this file is used).

Notes:

- Always pass both `-f` files to later `docker compose` commands (`ps`, `logs`, `pull`,
  `down`), or set `COMPOSE_FILE=docker-compose.yml:docker-compose.proxy.yml` in `.env`.
- `--node-ip` writes `LIVEKIT_NODE_IP`, the address LiveKit announces for voice. Set it on a
  public server; if you left it out, add `LIVEKIT_NODE_IP=<public IPv4>` to `.env` yourself.
- To update, check out the new release, set `VOXPERY_SERVER_IMAGE` and `VOXPERY_WEB_IMAGE` in
  `.env` to its tag, then run `docker compose ... pull` and `docker compose ... up -d --no-build`.
- If you already run your own reverse proxy, skip `docker-compose.proxy.yml` and follow the
  manual steps below; the two must not both listen on ports 80 and 443.
- Optional integrations (email, Google sign-in, CAPTCHA, malware scanning) and your own legal
  documents are configured in `.env` as described in the sections below.

## 1) Prepare Environment

```bash
git clone https://github.com/emircanagac/voxpery.git
cd voxpery
cp .env.example .env
```

Edit `.env` and set strong production values at minimum:

- `POSTGRES_PASSWORD`, `POSTGRES_APP_PASSWORD`, `JWT_SECRET` and `LIVEKIT_API_SECRET`: generate
  each separately, for
  example with `openssl rand -hex 32`. The server refuses to start while `JWT_SECRET`,
  `LIVEKIT_API_SECRET` or a configured `TURN_SHARED_SECRET` is a `CHANGE_ME` placeholder, empty
  or shorter than 32 characters, and the log names the variable to fix. It warns (but starts)
  when `DATABASE_URL` still contains the example database password, because the database keeps
  the password it was created with: change it with `ALTER ROLE <user> WITH PASSWORD '...'` inside
  the database container, then update `POSTGRES_PASSWORD` and restart.
- Database roles: `POSTGRES_USER`/`POSTGRES_PASSWORD` is the superuser created with the
  database volume; Compose uses it only to set up roles and for backups. The server connects
  as `POSTGRES_APP_USER` (default `voxpery_app`), a role without superuser, role-creation or
  database-creation rights that owns the application tables. The one-shot
  `postgres-app-role` service creates or updates that role and applies
  `POSTGRES_APP_PASSWORD` before every server start, and Compose does not start the server if
  it fails (placeholder or shorter than 16 characters).
- `LIVEKIT_API_KEY`: replace the `devkey` default with your own key name.
- `LIVEKIT_NODE_IP` (server public IPv4)
- Optional seed admin (`ADMIN_EMAIL`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`): created at startup
  only when all three are set and the password is not a placeholder or shorter than 12
  characters. If an existing seed admin still uses the example password, the server logs an
  error until it is changed. This account owns the official community server: without it no
  such server is created, and everyone uses the servers they create or join.
- `COOKIE_SECURE=1` (when using HTTPS)
- `CORS_ORIGINS` with your production origins only
- Keep every web origin that sends cookie-authenticated writes in `CORS_ORIGINS`; the
  same allowlist is used for server-side CSRF origin verification.
- If a reverse proxy supplies client IP headers, set `TRUSTED_PROXY_CIDRS` to that
  proxy's exact IP or dedicated network CIDR. Leave it empty for direct deployments.
- `VITE_API_URL` (public backend URL used by frontend build)
- `WEB_API_URL`, `WEB_LIVEKIT_URL`, `WEB_TURNSTILE_SITE_KEY`, `WEB_GIPHY_API_KEY` (optional: run the prebuilt web image on your own domain without rebuilding it. The container writes `runtime-config.js`, the desktop discovery file and the CSP sources to its in-memory `/tmp` when it starts; invalid values stop the container. The Turnstile and GIPHY keys may stay empty: with `WEB_API_URL` set, an empty key turns CAPTCHA or live GIF search off, whatever key the image was built with. When `WEB_API_URL` is a plain `http://` origin (LAN or local setups), that origin is also allowed in `img-src` so avatars and images load; HTTPS deployments keep the policy unchanged.)
- `VITE_GIPHY_API_KEY` (optional public client key for GIPHY search/trending; configure the same repository variable for web and desktop release builds)
- `FRONTEND_URL` (public web app URL used in password reset and email verification links)
- `LEGAL_TERMS_URL`, `LEGAL_PRIVACY_URL`, `LEGAL_KVKK_URL` and `LEGAL_DOCUMENTS_VERSION` (self-hosted servers: the operator's own documents and their version; see `docs/SELF_HOST_PRIVACY_TEMPLATE.md`)
- `ATTACHMENTS_PUBLIC_BASE_URL` (for uploaded file URLs; usually your API domain)

Reverse proxy note:

- Configure the proxy to replace `X-Real-IP` and append its observed client address
  to `X-Forwarded-For`. Never pass client-provided forwarding headers through unchanged.
- Strip `CF-Connecting-IP` unless the request came through a verified Cloudflare path;
  otherwise overwrite it with the value supplied by that trusted edge.
- For a host proxy connecting through Docker's bridge, inspect the gateway with
  `docker network inspect voxpery_default` and prefer its exact `/32` or `/128`
  address over trusting the entire bridge network.

- Let the proxy pass uploads of `ATTACHMENTS_MAX_FILE_BYTES` (default 50 MB) plus 1 MB to the API.
  nginx stops at 1 MB unless you set `client_max_body_size 51m;`. The bundled Caddy has no limit.

LiveKit note:

- Compose uses `use_external_ip: false` (deterministic mode).
- Set `LIVEKIT_NODE_IP` in production to avoid external IP discovery failures in containerized deployments.

Attachments note:

- Uploads are stored on the local disk by default, or in an S3 compatible bucket, and are always served via signed URLs under `/api/attachments/content/*`.
- Configure with:
  - `ATTACHMENTS_LOCAL_DIR`
  - `ATTACHMENTS_KEY_PREFIX`
  - `ATTACHMENTS_PUBLIC_BASE_URL`
  - `ATTACHMENTS_URL_TTL_SECS`
  - `ATTACHMENTS_USER_QUOTA_BYTES` — upload storage each account may use (default `1073741824`, 1 GB).
  - `ATTACHMENTS_TOTAL_QUOTA_BYTES` — upload storage all accounts may use together (unset by default: no shared limit). Set it below your free disk space so uploads cannot fill the disk the database also needs; when it is full, uploads are refused with a clear message and the server logs a warning. On a disk shared with the database and its backups, leave generous room for both.

Deleting a message frees the files only it used: their size returns to the account's quota and counts no longer against the shared limit.

`ATTACHMENTS_KEY_PREFIX` is part of the persisted storage-key layout. Keep it stable after uploads exist, or migrate existing attachment files and database keys together.

Profile pictures are stored the same way as attachments, so back up `attachments_data` or the bucket with the database. A background job moves pictures uploaded before v0.5.0 out of the database after the upgrade.

S3 compatible storage is optional:

- Set `ATTACHMENTS_S3_ENDPOINT`, `ATTACHMENTS_S3_BUCKET`, `ATTACHMENTS_S3_ACCESS_KEY` and `ATTACHMENTS_S3_SECRET_KEY`, plus `ATTACHMENTS_S3_REGION` where the provider needs one (default `auto`). `ATTACHMENTS_S3_VIRTUAL_HOST=true` selects `bucket.host` addresses for providers that do not offer `host/bucket`. Setting only one of the endpoint and the bucket stops the server at startup.
- Create the bucket first and keep it private. Browsers never reach it: the server reads each file, so signed links, viewer permissions, magic-byte checks and ClamAV work the same in both modes.
- New uploads go to the bucket. Each file's record names where it is, so existing local files keep working and the two modes can run side by side. Keep `attachments_data` until no record has `storage_backend = 'local'`.
- To move existing files, copy each one from `<ATTACHMENTS_LOCAL_DIR>/YYYY/MM/<id>` to the object `<ATTACHMENTS_KEY_PREFIX>/YYYY/MM/<id>`, then run `UPDATE uploaded_attachments SET storage_backend = 's3' WHERE storage_backend = 'local'` once the copy is complete.
- Removing files needs the provider's delete permission. A failed removal stays queued and is retried every 10 minutes.

Optional integrations note:

- Two-step sign-in needs no setup: every account can turn it on in Settings > Security. The key of the authenticator app is stored encrypted with `TWO_STEP_SECRET_KEY`, or with `JWT_SECRET` while that is unset (installations from before v1.4.0). With another key the codes of the app are refused and those accounts can only sign in with a recovery code, so:
  - keep `TWO_STEP_SECRET_KEY` together with your backups, and never change it on its own;
  - before you change `JWT_SECRET` on an installation without `TWO_STEP_SECRET_KEY`, set `TWO_STEP_SECRET_KEY` to the old `JWT_SECRET` value.
- Google OAuth is disabled unless `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are both set.
- Link previews are on unless `LINK_PREVIEWS_ENABLED=false` (or `0`). The server reads the `https` pages people link to in messages, so it needs outbound HTTPS and those sites see the server's address. When off, no linked page is read, cards stored earlier are not shown, and Settings does not offer the option.
- Notifications while Voxpery is closed (Web Push) are disabled unless `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` are all set; the server refuses to start when only some are set or the two keys do not belong together. Without them Settings does not offer the option. Generate the key pair once (on any machine with OpenSSL) and keep the private key as secret as `JWT_SECRET`:

  ```bash
  openssl ecparam -name prime256v1 -genkey -noout -out vapid.pem
  echo "VAPID_PUBLIC_KEY=$(openssl ec -in vapid.pem -outform DER 2>/dev/null | tail -c 65 | base64 -w0 | tr '/+' '_-' | tr -d '=')"
  echo "VAPID_PRIVATE_KEY=$(openssl ec -in vapid.pem -outform DER 2>/dev/null | head -c 39 | tail -c 32 | base64 -w0 | tr '/+' '_-' | tr -d '=')"
  rm vapid.pem
  ```

  `VAPID_SUBJECT` is a contact address for push services (`mailto:admin@example.com` or an `https://` URL). The server only sends to the push services of Chrome/Edge (`fcm.googleapis.com`), Firefox (`updates.push.services.mozilla.com`), Safari (`web.push.apple.com`) and Windows (`*.notify.windows.com`) over HTTPS, so it needs outbound HTTPS to those hosts. A notification carries the sender's name and the conversation or channel, never the message text. Changing the keys invalidates every browser's subscription; people turn the setting on again. iPhone and iPad receive these notifications only when Voxpery was added to the Home Screen (iOS 16.4 or later); the desktop app does not use Web Push.
- Cloudflare Turnstile: set `TURNSTILE_SECRET_KEY` on the server and the public site key for the web build (`VITE_TURNSTILE_SITE_KEY`, passed as `TURNSTILE_SITE_KEY_PUBLIC` to the web image). Desktop email registration renders its CAPTCHA from the API, so the server environment must also contain the public site key as `TURNSTILE_SITE_KEY` (or `VITE_TURNSTILE_SITE_KEY`). Prebuilt web images do not provide it to the server. With a secret key but no server-side site key, `/api/auth/desktop-registration` refuses to start registration and `/api/auth/captcha-frame` (in-app desktop registration) returns `404`. The Turnstile widget's hostname list must include the API host (for example `api.voxpery.com`), because the desktop CAPTCHA runs on that origin.
- Set `METRICS_BIND` to enable internal Prometheus metrics; see [OBSERVABILITY.md](OBSERVABILITY.md). Never publish that port.
- Privacy-safe operational observability is disabled by default. Set `OBSERVABILITY_ENABLED=true`
  only when the deployment needs aggregate reliability counters; see
  [OBSERVABILITY.md](OBSERVABILITY.md) for the fixed event schema and retention policy.
- `OBSERVABILITY_RATE_LIMIT_MAX` and `OBSERVABILITY_RATE_LIMIT_WINDOW_SECS` control the
  unauthenticated event endpoint's per-network-fingerprint limit. Defaults are `120` and `60`.
- Email delivery is disabled unless `SMTP_HOST`, `SMTP_USER`, and `SMTP_PASSWORD` are all set.
- Verification and password emails carry their picture inside the email and also go out as plain text; their links open `FRONTEND_URL` of your own server (the first `CORS_ORIGINS` address when it is not set). The texts are in `apps/server/src/services/email_content.rs`.
- SMTP delivery uses STARTTLS on submission port 587 and forces an IPv4 outbound connection, matching hosts that do not provide Docker IPv6 routing.
- Failed deliveries are logged by kind and reply code only (for example `permanent SMTP error (550)`); the mail server's reply text is not logged because it often contains the recipient address. Look it up in the mail provider's logs.
- Password reset and email verification depend on email delivery.
- Redis 8 reads the data of existing Redis 7.4 installations without a migration step. Data written by Redis 8 cannot be loaded by Redis 7.4, so back up the `redis_data` volume before upgrading if you may need to roll back. Sign-outs are stored there, so do not start with an empty volume.
- Set `FRONTEND_URL` to the public web origin, for example `https://voxpery.com`, so email links do not depend on `CORS_ORIGINS` ordering.
- The official server image prefers IPv4 for outbound SMTP resolution. This avoids IPv6-only DNS answers causing `Network is unreachable` on hosts or Docker networks without IPv6 routing.
- The backend publishes integration availability at `/api/system/features`; web and desktop clients hide unavailable flows.
- Desktop app: users of the official desktop app connect to your server through "Advanced: custom server" on the sign-in screen, or Settings > Desktop > Server, by entering your website address (for example `https://chat.example.com`) or your API address (for example `https://api.example.com`). The web image serves `/.well-known/voxpery/client` with the API origin from `VITE_API_URL`, so the website address works when the API is on another host; keep that path reachable at your public reverse proxy. The app checks `/api/system/features` and asks the user to confirm they trust the server; it stays on your server across updates.
  - Serve the API over HTTPS; `http` is accepted only for localhost and private networks.
  - Set `LIVEKIT_WS_URL` to your public LiveKit address, so desktop voice can reach it.
  - Add the API host to your Turnstile hostname list if you use CAPTCHA.
  - Building your own desktop app with `VITE_API_URL` and a changed release CSP also works, but the official updater replaces such a build with the official one.
- Direct calls to disabled integration endpoints return `FEATURE_DISABLED`.
- `EMAIL_VERIFICATION_REQUIRED=true` requires SMTP email delivery and fails startup if email delivery is not configured.
- `REGISTRATION_MODE` decides who may create an account: `open` (default, anyone), `invite` (only with the invite link of a server on this instance; the new account joins that server) or `closed` (nobody). It covers email sign-up, desktop sign-up and a first Google sign-in alike; existing accounts always sign in. For a private server, create your own account and server first, then set `REGISTRATION_MODE=invite` and share that server's invite link. An unknown value stops the server at startup.
- Keep disabled optional integrations commented out in `.env`; do not set optional variables to empty values.

## 2) Self-Host Smoke Test

Before production changes, validate the default self-host flow from a clean environment file:

```bash
cp .env.example .env
# Edit `.env` and replace every CHANGE_ME value.
docker compose config >/dev/null
docker compose up -d --build
docker compose ps
```

Basic service checks:

```bash
curl -f http://localhost:3001/health
curl -I http://localhost:${WEB_PORT:-5173}
curl -f http://localhost:${WEB_PORT:-5173}/healthz
curl -s http://localhost:3001/api/system/features
```

Expected default integration state:

- `google_oauth_enabled` is `false`.
- `email_delivery_enabled` is `false`.
- `email_verification_enabled` is `false`.
- `password_reset_enabled` is `false`.
- The web and desktop UI should hide Google sign-in, password reset, and email verification prompts until those integrations are configured.

Manual product checks:

- Register/login works with the seeded admin account or a new local account.
- Server, channel, and category navigation work.
- Voice join reaches LiveKit.
- Attachment upload and signed attachment viewing work.

## 3) Start Full Stack

```bash
docker compose up -d --build
docker compose ps
```

ClamAV is disabled by default in compose. Its image is x86-64 only, so the `security` profile cannot run on ARM servers.
To use malware scanning in production:

```bash
ATTACHMENTS_CLAMAV_ENABLED=1 docker compose --profile security up -d
```

Or set `ATTACHMENTS_CLAMAV_ENABLED=1` in `.env` and always deploy with `--profile security`.

Compose sets `ConcurrentDatabaseReload no` and `IdleTimeout 5` for ClamAV, so the daily signature update does not double its memory from about 1 GB to 2 GB. A file uploaded during the update (about 15 seconds) waits, up to `ATTACHMENTS_CLAMAV_TIMEOUT_MS` (default `90000`). Do the same if you run your own `clamd`.

The bundled GitHub Actions production deploy workflow expects your production `.env` to already contain the correct attachment scanning settings and deploys with `docker compose --profile security ...`.

Default ports:

- Web: `http://localhost:${WEB_PORT:-5173}`
- API: `http://localhost:3001`
- Postgres: `localhost:5432`
- Redis: `localhost:6379`
- LiveKit: `localhost:7880`

Security defaults in compose:

- `web`, `server`, `postgres`, `redis`, `livekit:7880` bind to `127.0.0.1` only
- Redis requires `REDIS_PASSWORD` from `.env` (`scripts/ops/init_env.sh` generates it); the server adds it to `REDIS_URL`, and LiveKit and the health checks use it too. Use letters and digits only, for example `openssl rand -hex 32`.
- The services share only the networks they need: PostgreSQL (`db`) with the server and `postgres-app-role`, Redis (`cache`) with the server and LiveKit, ClamAV (`scan`) with the server, the server and LiveKit (`app`) with each other. The web container serves static files on the default network.
- The server container does not get the database superuser's `POSTGRES_USER` and `POSTGRES_PASSWORD`; it connects as `POSTGRES_APP_USER`.
- Local compose passes `APP_ENV=development` and builds the web image with `apps/web/nginx.development.conf` so localhost API and LiveKit smoke tests work. Public production images pass `APP_ENV=production` in CI and use `apps/web/nginx.production.conf`, which omits browser loopback `connect-src` allowances.
- The web image uses unprivileged nginx and listens on container port `8080`; Compose maps it to `127.0.0.1:${WEB_PORT:-5173}`.
- Production web responses include HSTS, CSP, frame denial, MIME sniffing protection, a no-referrer policy, and media-aware Permissions Policy. API responses apply the corresponding API-safe policy in Axum, including error and CORS preflight responses.
- Do not override or remove these headers at the public reverse proxy. The release smoke workflow validates the deployed API `/health` and web `/healthz` responses and fails on policy drift.
- Public media ports stay open for LiveKit:
  - `7881/tcp` (fallback)
  - `7882/udp`: all voice, camera and screen-share traffic. To use another port, set `LIVEKIT_UDP_PORT` in `.env` and open that one. LiveKit recommends one port per CPU core on a busy server; set a range such as `LIVEKIT_UDP_PORT=7882-7885` and open all of it.
  - Many streams share that port, so give it a larger receive buffer than most Linux systems allow by default (about 200 KB); otherwise bursts can drop packets, and LiveKit logs `UDP receive buffer is too small`. On the host: `echo "net.core.rmem_max=5000000" | sudo tee /etc/sysctl.d/60-voxpery.conf && sudo sysctl --system`, then `docker compose restart livekit`.
- Container logs use rotation (`max-size=10m`, `max-file=5`) to avoid disk growth

Important:

- The default `docker-compose.yml` applies conservative LiveKit limits even if you do not customize `.env`.
- The bundled LiveKit config sends signed participant lifecycle webhooks to the internal server service. It reuses `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`; no extra public webhook URL or secret is required for Compose deployments.
- `LIVEKIT_WS_URL` remains the public WebSocket address returned to browsers and desktop clients. Compose automatically gives the server container the internal LiveKit API address `http://livekit:7880`; production `.env` files do not need another LiveKit URL. Moderation verification and participant removal therefore use the internal service network instead of container-local `localhost`.
- Server mute/deafen is stored on the server membership and applied to new LiveKit tokens. The server calls LiveKit `UpdateParticipant` for active participants and rechecks membership, channel access and moderation on signed `participant_joined` webhooks, including reconnects with a previously issued token; participants who no longer have access are removed. After permission changes the server also lists each voice room's participants through the LiveKit API and removes anyone without access, including clients that connected with a token but never reported the session to Voxpery. On a failed restrictive update it attempts to disconnect the participant. Keep the internal LiveKit API and webhooks reachable. Server deafen blocks all incoming LiveKit tracks, including video, because LiveKit's `canSubscribe` permission is room-wide. Self-hosted LiveKit does not revoke previously issued or in-session refreshed tokens when permissions change. Join tokens expire after five minutes, but refreshed tokens can remain valid longer; webhook rechecks reduce the stale-token window without eliminating it. Do not treat voice moderation as a hard security boundary while LiveKit or its webhooks are unavailable.
- Default values are:
  - `LIVEKIT_CPUS_LIMIT=2.0`
  - `LIVEKIT_MEM_LIMIT=1500m`
  - `LIVEKIT_PIDS_LIMIT=512`
- The other services have a memory and a process limit as well. They are ceilings far above normal use, not reservations:

  | Service | Memory | Processes |
  | --- | --- | --- |
  | `postgres` | `POSTGRES_MEM_LIMIT=1g` | `POSTGRES_PIDS_LIMIT=256` |
  | `redis` | `REDIS_MEM_LIMIT=1g` | `REDIS_PIDS_LIMIT=64` |
  | `server` | `SERVER_MEM_LIMIT=1500m` | `SERVER_PIDS_LIMIT=1024` |
  | `web` | `WEB_MEM_LIMIT=256m` | `WEB_PIDS_LIMIT=128` |
  | `clamav` (profile `security`) | `CLAMAV_MEM_LIMIT=3g` | `CLAMAV_PIDS_LIMIT=256` |
  | `proxy` (`docker-compose.proxy.yml`) | `PROXY_MEM_LIMIT=512m` | `PROXY_PIDS_LIMIT=256` |

- Raise `REDIS_MEM_LIMIT` together with `REDIS_MAXMEMORY` and keep it at twice that value: Redis needs the room to rewrite its append-only file. Raise `POSTGRES_MEM_LIMIT` when you give PostgreSQL larger buffers. A container that reaches its memory limit loses a process or is restarted; `journalctl -k | grep -i oom` on the host tells whether that happened.
- `server` and `web` run without Linux capabilities and with a read-only root filesystem. Only the attachment volume of the server and an in-memory `/tmp` are writable, so do not mount files over their program folders.
- You can override all of these values from `.env` on smaller or larger hosts.
- These limits reduce single-host blast radius (LiveKit cannot consume all CPU/RAM/PIDs).
- They do **not** protect against upstream bandwidth saturation from large volumetric UDP floods.

## 4) Horizontal Scaling Notes

The backend is ready for multiple instances for REST traffic and cross-instance WebSocket event delivery when all instances share the same Postgres, Redis, `JWT_SECRET`, and public configuration.

- Redis is required for JWT blacklist checks, distributed rate limits, and the WebSocket event bus.
- The bundled Redis runs with `--maxmemory ${REDIS_MAXMEMORY:-512mb}` and `--maxmemory-policy noeviction`: when full it rejects new writes instead of evicting keys, so revoked tokens and sessions are never dropped silently. An external Redis should use a memory cap and `noeviction` as well.
- The bundled Redis keeps an append-only file (`--appendonly yes --appendfsync everysec`), so a crash loses at most the last second of sign-outs and rate-limit state. `scripts/ops/redis_start.sh` starts it; on the first start after updating from 0.5.x it converts the existing snapshot once, which takes a few seconds, and Redis does not start if that conversion fails. An external Redis should enable the append-only file as well.
- `server` and `web` report their health to Docker (`/health` and `/healthz`), `docker compose ps` shows both as `healthy`, and `web` starts once `server` is healthy. While a container starts it is checked every 2 seconds, afterwards once a minute, so one that stops answering shows as `unhealthy` after about 3 minutes. `scripts/ops/stack_healthcheck.sh` asks the services directly and notices at once.
- WebSocket broadcast events are bridged through Redis Pub/Sub so clients connected to different backend instances receive message, server, channel, member, profile, presence, friend, and DM notifications.
- Active WebSocket socket handles remain process-local. This is expected; each instance only writes to the sockets it owns.
- Presence and voice state are shared between instances through Redis, so `/ws` needs no sticky routing. Each instance writes a snapshot every 10 seconds; one that stops writing for 35 seconds is treated as gone and its sessions are cleared.
- Local attachment storage is per-instance. For multiple backend instances, use S3 compatible storage or mount the same persistent shared volume for `ATTACHMENTS_LOCAL_DIR` before scaling writes.
- Prefer one LiveKit deployment endpoint shared by all backend instances.
- An instance that is stopped (`SIGTERM`) reports its users offline to the others right away; only an instance that crashed is noticed through the 35-second snapshot expiry.

## 5) Validation Checklist

```bash
curl -f http://localhost:3001/health
curl -f http://localhost:${WEB_PORT:-5173}/healthz
curl -I http://localhost:${WEB_PORT:-5173}
```

The public API health response intentionally stays minimal and should only report `status=ok`. Use `scripts/ops/stack_healthcheck.sh` for server-side dependency checks.

Manual checks:

- Register/login works
- Server/channel/category permissions work
- Voice join works
- Moderation actions (kick/ban) work

## 6) Updating

```bash
git pull
docker compose up -d --build
```

The server shuts down gracefully on `docker compose up`, `restart` and `stop`: it stops taking
new connections, lets running requests such as uploads finish (up to 20 seconds), and closes
WebSockets with code `1012` so clients reconnect on their own. Voice calls continue through
the restart because the media runs through LiveKit; clients rejoin when they reconnect, and
60 seconds after startup the server removes the participants that did not come back. The
bundled Compose file sets `stop_grace_period: 30s` for this. If you run the server another
way, give it at least 30 seconds between `SIGTERM` and `SIGKILL`.

Upgrading from 0.9.0 or earlier: voice no longer uses the ports `50000-50200/udp`. Check that
`7882/udp` is open before the update, and close `50000-50200/udp` in the firewall after a test
call.

Upgrading from 0.8 or earlier: add a Redis password to `.env`, then run the update above.

```bash
echo "REDIS_PASSWORD=$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

The update recreates the containers on their new networks and starts Redis with the
password; sessions and sign-outs stay in the `redis_data` volume. Without `REDIS_PASSWORD`
Redis keeps running without a password and the server logs
`Redis has no password; set REDIS_PASSWORD in .env`. If `REDIS_URL` in `.env` already
carries a password (`redis://:password@host:6379`), the server uses that one. The
`postgres` port published on `127.0.0.1` and backups through `docker compose exec` work as
before.

Upgrading an installation created before the separate database role: add
`POSTGRES_APP_PASSWORD` (and optionally `POSTGRES_APP_USER`) to `.env`, then run the update
above. `docker compose config` fails until it is set. On the first start the
`postgres-app-role` service creates the role and moves ownership of the existing tables from
the superuser to it; check it with `docker compose logs postgres-app-role`. Backups and
restores keep running as `POSTGRES_USER`.

## 7) Prebuilt Images (Optional, Recommended for Production)

You can prebuild and push images, then let Compose pull them during deploy instead of rebuilding on the server.

Release images (`voxpery/voxpery-server` and `voxpery/voxpery-web`) are multi-architecture: Docker pulls the linux/amd64 or linux/arm64 variant that matches the server. Each architecture is built natively; the release workflow then starts the arm64 images on an arm64 runner and fails if the stack does not report healthy (production, which runs x86-64, deploys once both architectures are merged under the tag).

Recommended tagging strategy:

- `vX.Y.Z` for release tag builds
- `sha-<commit>` for manually deployed main-candidate builds

Do not use `latest` for production deploys. Production should deploy an exact
image tag so the running image can be tied back to a commit or release tag and
rolled back safely.

Example:

```bash
docker build -t <dockerhub-user>/voxpery-server:<tag> ./apps/server
docker build --build-arg VITE_APP_VERSION=<tag> -t <dockerhub-user>/voxpery-web:<tag> ./apps/web
docker push <dockerhub-user>/voxpery-server:<tag>
docker push <dockerhub-user>/voxpery-web:<tag>
```

Then set these optional variables in `.env` (or directly on the server):

```bash
VOXPERY_SERVER_IMAGE=<dockerhub-user>/voxpery-server:<tag>
VOXPERY_WEB_IMAGE=<dockerhub-user>/voxpery-web:<tag>
```

Production deploys should pull the exact image tag selected for the release:

```bash
export VOXPERY_SERVER_IMAGE=voxpery/voxpery-server:<tag>
export VOXPERY_WEB_IMAGE=voxpery/voxpery-web:<tag>
docker compose pull server web
docker compose up -d --no-build --remove-orphans
```

The bundled production deploy workflow supports automatic stable-release deploys
and manual deploy channels. Pushing a `vX.Y.Z` tag starts CI validation and
publishes both immutable Docker images. A check that passed on exactly the same
files in the last 7 days, for example on the pull request, is not run again;
every other check runs. The images build beside the checks and get their tags
only after all checks passed. CI then waits up to an hour for the non-prerelease
GitHub Release of that tag to be published, so the draft can stay open until the
desktop installers are attached, and calls the production deploy workflow. When
the hour is over, publish the release and re-run the failed job.
The deploy verifies that both
the backend and frontend image tags exist before changing the server, then runs
health, deployed-version, and cache-policy smoke checks.

Docker Hub can briefly report a newly pushed tag as unavailable after the build
job succeeds. The deploy gate retries both backend and frontend immutable image
lookups before touching production and fails closed if either tag never becomes
visible. Manual and automatic deploys use this same registry guard.

The workflow deploys the repository checkout at `/opt/voxpery` on the deploy host
and stops when that directory is missing. A fork that keeps its checkout elsewhere
changes the path in `.github/workflows/deploy.yml`.

The deploy job runs in the GitHub environment `production`, which GitHub creates on the
first run. It needs these secrets, in the environment (recommended, so that only this job
can read them) or in the repository:

| Secret | Value |
| --- | --- |
| `REMOTE_HOST`, `REMOTE_USER`, `SSH_PRIVATE_KEY` | Address, account and key of the deploy host |
| `SSH_HOST_FINGERPRINT` | SHA-256 fingerprint of the ECDSA host key of the deploy host |

Read the fingerprint on the deploy host itself, not over a connection you have not verified:

```bash
ssh-keygen -l -f /etc/ssh/ssh_host_ecdsa_key.pub | cut -d ' ' -f2
```

It looks like `SHA256:` and 43 characters. The deploy stops before it connects when the
secret is missing, and refuses a host that shows another key. The fingerprint must be that of
the ECDSA key, which is the one the deploy step asks for; the RSA and Ed25519 ones do not
match. After reinstalling the host or changing its host keys, update the secret.

After the new images are downloaded and before the new version starts, the deploy
host runs `scripts/ops/db_backup.sh`, because the new server migrates the database
on startup. The file is named `..._pre_deploy_<image tag>.sql.gz` and expires with
the other backups. When the backup fails, for example because the database is not
running or the disk is full, the deploy stops and the running version stays as it is.

The deploy host runs `scripts/ops/stack_healthcheck.sh` until the stack passes
three consecutive rounds. This verifies that every required Compose service is
running, the API reports `status=ok`, PostgreSQL and Redis are ready, attachment
storage is writable, and the web health endpoint responds. A transient
`docker ps` running state is not accepted because a restart-looping backend can
briefly appear healthy between crashes.
Once the health checks pass, `scripts/ops/prune_release_images.sh` deletes old
`voxpery/voxpery-server` and `voxpery/voxpery-web` images and keeps the deployed
release and the one before it, so a rollback to the previous release needs no
download. Images of other applications on the host are not touched, and a failed
deletion does not fail the deploy.
The runner then checks out the current `main` deployment tooling before it
validates the public web health endpoint, security headers, `/version.json`
release metadata, and stable entry-point cache policy. This keeps smoke
guardrail fixes effective when an older immutable release tag is deployed.
Public API edge and security-header checks
remain part of the independent manual release smoke because Cloudflare may
intentionally reject requests from both GitHub-hosted runner networks and the
production host's datacenter address.

The public cache check verifies that the app shell, service worker, and
`/version.json` revalidate so normal reloads can pick up deployment changes.
Fingerprint asset caching remains an origin/CDN configuration concern rather
than a production availability gate.

Manual runs remain available for redeploys, release recovery, candidates, and
explicit rollback operations:

- `latest-release` (default): finds the newest `v*` tag, checks out that tag,
  and deploys the matching `vX.Y.Z` image tag.
- `main-candidate`: resolves `main` (or the optional `git_ref`) to an exact
  commit, builds and pushes the matching `sha-<commit>` server and web images,
  then deploys that same immutable image tag for pre-release verification.
- `custom`: requires both `git_ref` and `image_tag` for explicit rollback or
  advanced operations.

All channels refuse the Docker `latest` tag. The default `latest-release`
channel keeps manual redeploys close to one-click while still pinning production
to a concrete release version. Automatic and manual deploys share one production
concurrency lock, so they cannot modify production at the same time. Re-running
the same release deploy is safe and remains pinned to the same immutable images.

Docker images are published automatically only for `v*` tag pushes. Main-branch
pushes run validation but do not push Docker images, keeping Docker Hub focused
on stable releases. A tag push that is not backed by a published, non-prerelease
GitHub Release is refused by the automatic production deploy gate. When you need
a pre-release `main-candidate` deploy, run the
manual deploy workflow with the `main-candidate` channel; it publishes the
matching `sha-<commit>` server and web images before deploying them.

Set the optional repository variables `PRODUCTION_API_URL` and
`PRODUCTION_WEB_URL` when deploying a fork to different public endpoints. They
default to `https://api.voxpery.com` and `https://voxpery.com` for the hosted
service and are used by the post-deploy smoke check.

CI-built web images embed the resolved deploy tag as `VITE_APP_VERSION` and show
it beside the `Beta` badge in the top bar. This should match the selected server
and web image tag (`vX.Y.Z` for stable releases or `sha-<commit>` for manually
deployed main candidates). For manual image builds, pass
`--build-arg VITE_APP_VERSION=<tag>` to keep the visible badge aligned with the
image tag.

Without an explicit `VITE_APP_VERSION`, local web builds use the web package
version for both the top-bar badge and `/version.json`. Deployment tags take
precedence over this fallback.

The web container requires release entry points (`/`, `/index.html`, `/sw.js`,
and `/version.json`) to be revalidated on every normal reload. Fingerprinted `/assets/` files are cached for one year
because a new
build produces new URLs. Do not override the entry-point headers with a CDN
browser-cache rule: the release smoke workflow verifies that the app shell,
service worker, and release metadata return a revalidation policy, preventing
stale releases from requiring `Ctrl+F5`.

A new image does not keep the previous build's `/assets/` files, so a tab opened
before a deploy cannot load the code it has not loaded yet (a page or the emoji
list it opens later). The web app treats such a failed load as a new release
(`apps/web/src/staleBuild.ts`): outside a voice call the page reloads once
(guarded in `sessionStorage`, so a chunk that still fails after the reload shows
the error instead of reloading again); during a call it shows "A new version of
Voxpery is ready" with a Reload button and leaves the call running. The service
worker's cache is named after the build (`public/sw.js`, stamped by
`vite.config.ts`), so the new worker deletes the previous build's cached files
when it takes over. The desktop app carries its files and is not affected.

For Cloudflare, set Browser Cache TTL to `Respect existing headers` and do not
apply an Edge Cache TTL override to `/`, `/index.html`, `/sw.js`, or
`/version.json`. A broad four-hour Browser
Cache TTL rule, for
example, replaces the origin's revalidation header with `max-age=14400` and
causes the post-deploy cache smoke to fail. Fingerprinted `/assets/*` files may
keep a long-lived edge/browser cache rule.

## 8) Backups

```bash
./scripts/ops/db_backup.sh
```

Dry-run backup preflight:

```bash
BACKUP_DRY_RUN=1 ./scripts/ops/db_backup.sh
```

After each successful backup, backups older than `BACKUP_RETENTION_DAYS` (default `14`) are
deleted. Container logs are kept under 14 days with `scripts/ops/prune_container_logs.sh`; see
[OPERATIONS_RUNBOOK.md](OPERATIONS_RUNBOOK.md) for both cron lines.

Restore (explicit confirmation required):

```bash
RESTORE_CONFIRM=YES ./scripts/ops/db_restore.sh backups/postgres/<backup-file>.sql.gz
```

The backup is loaded into a new database that then replaces the live one, with the server stopped
for that moment. A backup from an older Voxpery version works too, and a broken backup leaves the
live database unchanged. A restore runs as `POSTGRES_USER` and then re-runs the `postgres-app-role` service so the
restored tables belong to the server's role again.

Dry-run restore validation:

```bash
RESTORE_DRY_RUN=1 ./scripts/ops/db_restore.sh backups/postgres/<backup-file>.sql.gz
```

Healthcheck:

```bash
./scripts/ops/stack_healthcheck.sh
./scripts/ops/critical_log_scan.sh
```

For production operations, alerting and restore drill checklist, see:

- `docs/OPERATIONS_RUNBOOK.md`

## 9) Disabling an Account

An operator can stop an abusive account. There is no admin screen yet; run the SQL in the
database container (`docker compose exec postgres psql -U "${POSTGRES_USER:-voxpery}" -d "${POSTGRES_DB:-voxpery}"`).
A disabled account cannot sign in with a password or Google, gets no password reset email
and no push notifications. Its sessions end at once for API requests, and an open
WebSocket (and with it any voice call) closes at the next session check, within 30
seconds. Its messages, memberships and profile stay as they are.

```sql
-- Disable (bumping token_version keeps old tokens invalid after a later re-enable)
UPDATE users SET disabled_at = NOW(), token_version = token_version + 1
 WHERE lower(username) = lower('USERNAME') AND NOT is_system
RETURNING id, username, disabled_at;

-- Enable again; the user signs in anew
UPDATE users SET disabled_at = NULL
 WHERE lower(username) = lower('USERNAME')
RETURNING id, username;

-- List disabled accounts
SELECT id, username, disabled_at FROM users
 WHERE disabled_at IS NOT NULL ORDER BY disabled_at DESC;
```

The deleted-account placeholder (`is_system`) cannot be disabled; the database refuses it.

## Notes

- LiveKit runs on bridge networking with explicit port mappings for cross-platform compatibility.
- Backend migrations run automatically on startup.
- Frontend is built at image build time, so changing `VITE_API_URL` or `VITE_GIPHY_API_KEY` requires rebuilding the `web` image.

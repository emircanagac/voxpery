# Development

Local setup, scripts, and CI behavior for current codebase.

## Repository Layout

| Directory | Responsibility |
| --- | --- |
| `apps/web`, `apps/server`, `apps/desktop` | Application sources and their tests. |
| `scripts/dev` | Shared local development launchers and optional build experiments. |
| `scripts/tests` | Standalone regression scripts that exercise application behavior. |
| `scripts/ops` | Deployment, backup and operational commands. |
| `.github/scripts` | CI and release validation helpers. |
| `docs` | Contributor, architecture and operational documentation. |

Keep platform-specific packaging with its owning component. Commit reusable
source, tests, manifests and lockfiles; keep local environments, machine-specific
workarounds, investigation notes and generated artifacts outside tracked files.

## Interaction Regression Coverage

- Message editing uses a multiline field. Enter saves, Shift+Enter inserts a line break, Escape cancels, and IME composition does not submit. Save and Cancel remain available as explicit actions.
- Member rows and message authors open profiles on normal activation. Friends avatars open profiles while the adjacent name/row action still opens a DM. Context menus remain available through right click and the context-menu key.
- The bottom-left avatar/name opens the current profile. Status has a separate control; Edit profile opens settings, including on mobile.
- The layout has three tiers, by the space a window has:
  - From 900px: four columns. The channel and member sidebars are 240px from 1024px and 200px below, with `clamp()` and without manual resizing. Half of a 1920px screen (about 958px) is in here.
  - 620px to 899px, at least 500px high: three columns, for half a screen at 125% and 150% scaling. The member list opens over the chat (`hooks/useMemberDrawer.ts`) and does not touch the choice for wide windows; Friend Activity and the Support corner are hidden, and search results and the chat of a voice channel cover the middle.
  - Below 620px, and phones on their side (up to 959px wide and less than 500px high): the compact layout: a list or a conversation, never both, and the member sheet.
  - `src/layout.ts` holds the two media queries for JavaScript, `styles/responsive.css` and a few others the same conditions for CSS; keep them aligned. The public pages (`about.css`, `compare.css`) have a boundary of their own at 960px. Smaller breakpoints (560, 430 and 360px) only fine-tune components.
  - The desktop app's minimum window width is 520px so a window snapped to half of a small screen (for example 1280px wide at 150% scaling) keeps its window buttons on screen.
- Custom themes preserve their Light/Dark mode. Custom Light tints the main surfaces instead of nearly white backgrounds; normal Light remains neutral. Text and automatic accents are contrast-adjusted across the generated palette. Independent accent overrides do not recolor surfaces.
- Run unit tests and both desktop/mobile Playwright smoke scripts after changing these shared surfaces. Coverage includes breakpoint transitions, inline photo frames, the shared expression picker, latest-message viewport stability, Settings focus/account dialogs, auth labels, and custom Light persistence.

## Prerequisites

- Rust (stable)
- Node.js `>=24.15.0`
- Docker (Postgres, Redis, LiveKit)

## Quick Start

```bash
git clone https://github.com/emircanagac/voxpery.git
cd voxpery
cp .env.example .env
docker compose --env-file .env up -d --build
```

Configure the root `.env` for local development before starting Compose. This
command builds and runs PostgreSQL, Redis, LiveKit, the Rust API, and the web app
from the same checkout. Open `http://localhost:5173` and check the API at
`http://localhost:3001/health` (unless `.env` sets another `WEB_PORT`). Rebuild
after source changes; do not run separate API/Vite processes on these ports.

ClamAV is optional in development. To run it locally, start it explicitly:

```bash
docker compose --profile security up -d clamav
```

For faster native development, start only the supporting containers instead:

```bash
docker compose --env-file .env up -d postgres redis livekit
```

Then start the backend and frontend from this checkout in separate terminals.
Backend:

```bash
cd apps/server
cargo run
```

Frontend:

```bash
cd apps/web
npm ci
npm run dev
```

## Environment

### Optional Split Mode (Windows + WSL)

Use the ignored root `.env` as the single configuration source. `node scripts/dev/local-qa.mjs init` checks it without printing credentials or creating another environment file. Use development credentials and, for automated CAPTCHA tests, official Turnstile test keys; never use test keys in production. The launcher rejects production mode.

Desktop registration loads Turnstile from the API (`/api/auth/captcha-frame`, and the older browser handoff); the server renders it with `TURNSTILE_SITE_KEY`; it falls back to `VITE_TURNSTILE_SITE_KEY` for the shared local `.env`. Keep `TURNSTILE_SECRET_KEY` server-only.

In a running WSL distribution with Docker Engine/Compose installed, start only
supporting services for the split mode:

```bash
cd /path/to/voxpery
docker compose --env-file .env -p voxpery-qa up -d postgres redis livekit
```

The fixed container names/ports in Compose must be free. PostgreSQL and Redis bind to loopback; LiveKit also exposes media ports. Keep WSL running while testing native Windows clients so localhost forwarding remains available. The Compose project isolates volumes from other project names.

In separate Windows terminals at the repository root:

```powershell
node scripts/dev/local-qa.mjs backend
node scripts/dev/local-qa.mjs frontend
```

Open `http://localhost:5173/register`. Backend health is `http://localhost:3001/health`. This is Docker infrastructure plus native development servers, not production containers. The launcher maps Compose database/Redis hostnames and `localhost` to `127.0.0.1` and derives a native database URL from `POSTGRES_USER/PASSWORD/DB` when `DATABASE_URL` is absent. This avoids Windows IPv6 fallback delays before WSL IPv4 forwarding, which can consume short WebSocket integration deadlines. An explicit `::1` remains explicit; frontend/cookie origins are unchanged. Existing PostgreSQL volumes retain their initialized password; changing `.env` alone does not change the database role. Register disposable local accounts. Email delivery follows the root SMTP configuration.

The S3 storage test runs when `TEST_S3_ENDPOINT`, `TEST_S3_ACCESS_KEY` and `TEST_S3_SECRET_KEY` point at an S3 compatible server, as they do in CI; otherwise it is skipped. `measure_broadcast_event_cost` is an ignored test that reports what one realtime event costs the database; its comment shows how to run it.

Backend tests default to a separate database named `<POSTGRES_DB>_tests` (create it before `node scripts/dev/local-qa.mjs backend-test -- --test-threads=1`) and Redis database 1, with `REDIS_PASSWORD` when `REDIS_URL` carries no password; explicit `TEST_DATABASE_URL/TEST_REDIS_URL` override these defaults. Never point tests at the application or production database. The Compose PostgreSQL bootstrap role is development-only; use separately provisioned, least-privilege database roles for deployment.

The voice moderation/move fixtures retain their two-second WebSocket deadlines. Loopback IPv4 forwarding avoids Windows + WSL IPv6 fallback delays without increasing those deadlines. Fake release-metadata HTTP clients bypass environment proxies, and a timeout reports only expected/observed event types, not event bodies or credentials. Run `node --test scripts/dev/local-qa-config.test.mjs` to validate the loopback-only mapping contract.

For real Google testing, configure development `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in root `.env`, authorize `http://localhost:3001/api/auth/google/callback` in Google Console, and restart the backend. Google remains disabled without credentials. Integration fixtures validate the pending-registration transaction and PKCE exchange without pretending to validate Google's upstream flow.

For desktop QA, keep the frontend running and use `node scripts/dev/local-qa.mjs desktop` from the repository root with the Tauri CLI installed. This loads root `.env` and runs `cargo tauri dev --config tauri.dev.conf.json` in `apps/desktop/src-tauri`. Use only the development config; never broaden release CSP/capabilities for local testing. A packaged production desktop app does not automatically connect to this local backend.

After auth/media changes, run the normal lint/unit/build checks, the CI core and mobile smoke scripts with `--workers=1`, and:

```bash
npx playwright test e2e/auth-core-regressions.spec.ts e2e/voice-media-regressions.spec.ts e2e/floating-stream-regressions.spec.ts --project=chromium --workers=1
```

Keep root `.env` local and untracked.

Test browser and installed Linux clients against the same backend revision;
follow the release checklist for each client pair. `LIVEKIT_WEBHOOK_URL` optionally
changes the Compose webhook destination; its default remains the `server` service.
For a backend running outside Compose, use an address reachable from the LiveKit
container and verify signed webhook delivery. VM forwarding and host addresses
depend on the development environment; retain loopback-only guest listeners.
TCP loopback testing does not validate release UDP/TURN connectivity.

CAPTCHA script failure/timeout is visible and retryable on both registration
surfaces. The retry path never supplies a token or skips server Siteverify.
Run `node --test scripts/tests/desktop-registration-captcha.test.mjs` after web `npm ci`
for the actual server-hosted script's timeout and stale-callback regressions.

Important keys:

- `DATABASE_URL`, `REDIS_URL`
- `JWT_SECRET`, `JWT_EXPIRATION`, `TWO_STEP_SECRET_KEY`
- `CORS_ORIGINS`
- `COOKIE_SECURE`, `AUTH_COOKIE_NAME`
- `TRUSTED_PROXY_CIDRS` (leave empty unless requests arrive through a known proxy)
- `LIVEKIT_WS_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`
- `LIVEKIT_NODE_IP` (set to server public IPv4 in production; optional in local dev)
- `VITE_API_URL`
- `VITE_GIPHY_API_KEY` (optional public client key; enables live GIF search and trending results)

## Common Commands

### Backend (`apps/server`)

```bash
cargo check
cargo test
cargo run
```

### Desktop (`apps/desktop/src-tauri`)

The desktop app is on Tauri 3 alpha: use the matching CLI (`cargo install tauri-cli --version 3.0.0-alpha.7 --locked`, or `npx @tauri-apps/cli@3.0.0-alpha.7`). Linux builds need GTK 4.14+, CMake and Ninja, and download the CEF distribution (~1 GB) on the first build.

Requires a built `apps/web/dist` (Tauri embeds it at compile time):

```bash
cargo check --locked
cargo test --locked
```

### Frontend (`apps/web`)

```bash
npm ci
npm run lint
npm run build
npm run check:initial-bundle
npm run dev
```

### E2E / custom scripts (`apps/web`)

```bash
npm run test:e2e
npm run test:e2e:ui-regressions
npm run test:e2e:live
npm run smoke:e2e
npm run chaos:reconnect
npm run regression:multi-user
npm run load:realtime
npm run rate-limit:check
```

The specs in `e2e/` use a mock API. Tests marked `@core` run on every change (`test:e2e:ui-smoke`); `test:e2e:ui-regressions` runs the rest. The specs in `e2e-live/` (`test:e2e:live`) mock nothing: they start the server and the web app and need `E2E_DATABASE_URL` and `E2E_REDIS_URL`, which must point to a throwaway PostgreSQL and Redis database because every run creates accounts and servers.

### Product picture

`apps/web/src/assets/voxpery.png` (sign-in page, Flatpak store entry, and the landing page where the demo does not play) and `apps/web/public/social-preview.png` (link previews) are the same picture of the real app. After a visible change to the voice screen, take it again:

```bash
npm run product-shot
```

The command starts the server and the web app, creates test accounts with drawn cameras and a drawn game, joins them to a voice channel and replaces both files; `npm run product-shot -- <file>` saves the picture there instead. It needs a running LiveKit on port 7880 with its key in `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`, an empty PostgreSQL database in `PRODUCT_SHOT_DATABASE_URL` (the account names are fixed, so create a new one for each run) and a throwaway Redis database in `PRODUCT_SHOT_REDIS_URL`. `VITE_APP_VERSION` sets the version shown next to the logo, `PRODUCT_SHOT_BROWSER` another Chromium. If a button or its name changed, adjust the steps in `scripts/product-shots/shoot.mjs`; the accounts and the server are in `stage.mjs`, the drawings in `art.mjs`.

The silent, looping demo film shows the same people chatting, joining a voice channel and watching a shared screen. With the same requirements, plus `ffmpeg` and the Inter font on the computer:

```bash
npm run product-demo -- <output folder>
```

It writes `voxpery-demo.mp4` and its first picture `voxpery-demo.jpg` (landing page, `apps/web/src/assets`) and `voxpery-demo.gif` (README, `docs/assets`); copy them there. The desktop release leaves the video out of the installers. The app in it is real; the shared game and the cameras are drawn over the videos picture by picture, so the film says nothing about stream quality. Its steps are in `demo-steps.mjs`; captions, zoom and timing in `demo-render.mjs`. To change only those, keep the pictures of one run with `PRODUCT_DEMO_FRAMES=<folder>` and run `node scripts/product-shots/demo-render.mjs <folder> <output folder>`.

Appearance changes must follow the semantic token and startup rules in [THEMING.md](THEMING.md).

Desktop bandwidth investigations must use the scenario controls and diagnostics
in [NETWORK_USAGE_BENCHMARK.md](NETWORK_USAGE_BENCHMARK.md).

## CI Workflows

### `.github/workflows/ci.yml`

Runs on `push` and `pull_request`:

- `Secret Scan (gitleaks)` (containerized CLI), on every run, together with the migration history and the WebSocket event contract check (`.github/scripts/check-ws-event-sync.mjs`: the web `WsEventDataMap` must list the same events and payload fields as the server's `WsEvent`)
- `Detect Changes` decides which build checks a change needs (`.github/scripts/ci-changes.mjs`, covered by `ci-changes.test.mjs`)
- `Backend` (`cargo fmt --check`, `cargo check`, `cargo clippy -- -D warnings`, then unit and integration tests against isolated PostgreSQL and Redis services)
- `Frontend` (`npm ci`, lint, tests, `scripts/tests` and `.github/scripts` regressions, Playwright smoke coverage, production build, and the initial JavaScript budget check)
- `Frontend (Firefox)` (the core Playwright smoke in Firefox)
- `Core Flows` (`npm run test:e2e:live`: sign-up and sign-in, friends and direct messages, invites, channel messages and permissions in Chromium against the real server, PostgreSQL and Redis)
- `Desktop` (Ubuntu 24.04 with GTK 4: Linux launcher validation, then `cargo fmt --check`, `cargo check --locked`, `cargo clippy --locked -- -D warnings` and `cargo test --locked` for the Tauri app against a placeholder frontend; the Linux build compiles the CEF runtime), so desktop compile errors fail the PR instead of the release build

Rust sources keep mixed CRLF/LF line endings, so the format checks run on a copy with LF endings: only formatting fails them. Run `cargo fmt` before pushing Rust changes and keep the original line endings of untouched lines.

Backend service containers pull pinned PostgreSQL and Redis versions of the Docker Official Images through Google's Docker Hub mirror (`mirror.gcr.io/library/`). Docker Hub and Amazon ECR Public both throttle anonymous pulls from shared GitHub runner addresses; the mirror needs no registry secrets, including for fork pull requests. Keep version tags pinned when updating these images.

Backend runs for `apps/server/` changes, Desktop for `apps/desktop/` and its launcher/QA-config scripts, and Frontend for everything else that is not documentation, plus the server and desktop files its validators read. Core Flows runs whenever Backend or Frontend does. Documentation-only changes (`*.md`, `docs/`, `LICENSE`, issue templates) skip all of them. Changes to `ci.yml`, manual runs and pushes without a known base run everything, and a failed detection also runs everything. A release tag runs everything except the checks that already passed on exactly the same files in the last 7 days: every CI run uploads a `ci-tree-<tree>` artifact named after the Git tree it tested, and `ci-changes.mjs` looks up the job results of the runs that tested the tag's tree. Checks that were skipped there (for example Frontend on a server-only pull request) run on the tag, and so does everything when the lookup fails or the results came from a fork. Skipped jobs report success, so required checks never block on an unaffected area.

### `.github/workflows/nightly-ui.yml`

Runs every night and on `workflow_dispatch`: the detailed layout, theme and media tests that are not marked `@core` (`npm run test:e2e:ui-regressions`), split over three runners.

### `.github/workflows/dependency-security.yml`

Runs every Monday at 04:00 UTC, on manual dispatch, and on every PR:

- Rust dependency audit (`cargo audit`)
- Web production dependency audit (`npm audit --omit=dev --audit-level=high`)

## Notes

- Permission changes should update: `docs/API.md`, `docs/DATABASE.md`, `docs/WEBSOCKET_EVENTS.md`, and `docs/SECURITY.md`.
- If behavior changes and docs are not updated in same PR, treat it as drift.

---

Last verified against code on 2026-08-08.

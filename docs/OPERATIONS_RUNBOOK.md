# Operations Runbook

Production operations checklist for Voxpery Docker Compose deployments.

Before first use:

```bash
chmod +x scripts/ops/*.sh
```

All scripts are intended to run from the repository root on the Docker Compose
host. They auto-detect the current compose service names, but every service can
be overridden when production uses a non-default compose layout:

```bash
POSTGRES_SERVICE=postgres
REDIS_SERVICE=redis
LIVEKIT_SERVICE=livekit
SERVER_SERVICE=server
WEB_SERVICE=web
```

## Runtime Image Pins

The production Compose stack uses explicit patch releases for its external
services. This keeps a repeatable deployment base while allowing upgrades to
be reviewed and smoke-tested deliberately:

| Service | Pinned image |
| --- | --- |
| LiveKit | `livekit/livekit-server:v1.14.1` |
| PostgreSQL | `postgres:16.16-alpine3.24` |
| Redis | `redis:8.12.2-alpine` |
| ClamAV | `clamav/clamav:1.5.5` |

Before changing a pin, test the candidate with `docker compose config`, the
local smoke flow, and the voice/screen-share regression checklist. Record the
resolved image digest in the release or deployment record after the verified
pull. Major PostgreSQL or Redis upgrades require a separate backup, restore,
and compatibility plan.

Linux `amd64` digests on Docker Hub for the current pins (2026-12-23):

| Service | Digest |
| --- | --- |
| LiveKit | `sha256:c706987d9ce8f8259cf715c26d1ae079e9b381546a1fb3b012d363bd44ec0e8f` |
| PostgreSQL | `sha256:a57ffd0e539298e6b2e911f39ca6346960ab643ab641953477396810638ff8bb` |
| Redis | `sha256:784c64a831a6005c2f37c2a3442beb9713360aa91f4c8c89e85af2a0e8428c1d` |
| ClamAV | `sha256:8681c5ff4167d092926bf9a677d55a52d495850b64284407292f75b81d79c78e` |

## 1) Backup Automation (PostgreSQL)

Backup script:

```bash
./scripts/ops/db_backup.sh
```

Validate backup prerequisites without writing a dump:

```bash
BACKUP_DRY_RUN=1 ./scripts/ops/db_backup.sh
```

Backups are written with owner/privilege metadata stripped, include `DROP IF
EXISTS` statements for repeatable restore drills, are compressed atomically, and
use restrictive file permissions by default. Optional knobs:

- `BACKUP_DIR=/secure/path`
- `BACKUP_LABEL=pre_release`
- `POSTGRES_SERVICE=postgres`

Restore script:

```bash
RESTORE_CONFIRM=YES ./scripts/ops/db_restore.sh backups/postgres/<file>.sql.gz
```

Validate a backup file and database connectivity without applying it:

```bash
RESTORE_DRY_RUN=1 ./scripts/ops/db_restore.sh backups/postgres/<file>.sql.gz
```

The script loads the backup into a new database, stops the `server` service, and only then puts
the new database in the place of the live one. So a backup from before an upgrade restores too,
and a backup that does not load leaves the live database as it was, with the server running.
Afterwards the server starts again and, if it is newer than the backup, upgrades the restored
database. To stay on the older version, deploy its images first. The restore needs free disk
space for a second copy of the database.

If it stops after the swap, the message names the database from before the restore
(`voxpery_replaced`): check it and drop it by hand.

Restores create a fresh pre-restore backup by default before the swap. Skip
that only when an external backup has already been captured:

```bash
RESTORE_CONFIRM=YES RESTORE_SKIP_PRE_BACKUP=YES ./scripts/ops/db_restore.sh backups/postgres/<file>.sql.gz
```

Recommended cron (daily backup at 02:15 UTC):

```cron
15 2 * * * cd /opt/voxpery && ./scripts/ops/db_backup.sh >> /var/log/voxpery-backup.log 2>&1
```

After each successful backup, `db_backup.sh` deletes backups in `BACKUP_DIR` older than
`BACKUP_RETENTION_DAYS` (default `14`, the period the hosted Privacy Notice states; `0`
keeps every backup). Manual exports or copies kept elsewhere, such as a one-off SQL dump
before a data fix, are not pruned: delete them as soon as they are no longer needed.

Docker rotates container logs by size only. On the hosted service, run the log pruning
script daily as root so no log line is kept longer than `LOG_RETENTION_DAYS` (default `14`):

```cron
30 3 * * * cd /opt/voxpery && ./scripts/ops/prune_container_logs.sh >> /var/log/voxpery-logs.log 2>&1
```

Check what it would remove first with `LOG_PRUNE_DRY_RUN=1 ./scripts/ops/prune_container_logs.sh`.

Each production deploy keeps the deployed Voxpery release images and the previous ones, and
deletes older ones. Hosts updated by hand can do the same after an update:

```bash
./scripts/ops/prune_release_images.sh <deployed-tag> [previous-tag]
```

## 2) Restore Drill (Mandatory Before Public Releases)

At least once per release cycle:

1. Take a fresh backup from production.
2. Restore into a non-production environment.
3. Start stack and verify:
   - login/register
   - at least one server/channel flow
   - voice token minting (`/api/webrtc/livekit-token`)
4. Record drill date and operator in release notes.

## 3) Health and Alerting

Healthcheck script:

```bash
./scripts/ops/stack_healthcheck.sh
./scripts/ops/critical_log_scan.sh
```

This script verifies:

- Compose services are running (`postgres`, `redis`, `livekit`, `server`, `web`)
- Public API health endpoint returns `status=ok`
- PostgreSQL responds through `pg_isready` inside the database container
- Redis responds through `redis-cli ping` inside the Redis container, and its memory stays below 90% of `maxmemory` (it warns from 80%; `REDIS_MEMORY_WARN_PERCENT` and `REDIS_MEMORY_CRITICAL_PERCENT` change the thresholds)
- Attachment storage exists and is writable inside the server container
- Web `/healthz` endpoint responds

Manual health check:

```bash
curl -fsS http://127.0.0.1:3001/health
curl -fsS http://127.0.0.1:${WEB_PORT:-5173}/healthz
```

Expected shape:

```json
{
  "status": "ok"
}
```

## Privacy Operations

### Data-subject requests

Follow [DATA_SUBJECT_REQUESTS.md](DATA_SUBJECT_REQUESTS.md). Keep request cases outside general application logs, verify identity with minimum necessary data, and never request passwords by email. The in-app ZIP does not replace this process.

### Suspected personal-data incident

1. Restrict access and preserve a minimal, access-controlled incident timeline.
2. Identify affected data, users, systems, processors, countries, and ongoing exposure.
3. Rotate compromised credentials and contain the technical cause without deleting necessary evidence.
4. Assess notification with qualified counsel as soon as the incident is confirmed. The clock starts when you become aware of it: GDPR Art. 33 expects notice to the supervisory authority within 72 hours unless the breach is unlikely to put people at risk, and the Turkish KVKK Board applies the same 72-hour window. A controller outside the EU notifies the authority of every Member State where affected people live, even with an Article 27 representative (EDPB Guidelines 9/2022). If facts are incomplete, notify in phases. Tell affected people without undue delay when the risk to them is high (GDPR Art. 34).
5. Record every incident in the access-restricted incident log, including those not notified: facts, effects, the decision and its reasons, corrective action, and post-incident retention/deletion date (GDPR Art. 33(5)).

### Subprocessor or transfer change

Before changing hosting, CDN/security, OAuth/email, GIF, storage, or media providers, review the DPA, processing location, transfer mechanism, retention, security controls, and legal-document wording. Version and announce material notice changes before the new processing begins where required.

### Legal-document version rollout

When Terms, Privacy Notice, or KVKK wording changes materially, update the matching server and web version constants in the same release as the published documents. Each document has its own version: raise only the one whose text changed, because every account is asked about it again. Run migrations before accepting traffic, then verify that a stale test account receives `LEGAL_CONSENT_REQUIRED`, can still read the legal pages and log out, and creates exactly one `legal_documents_acknowledged` audit event after accepting all current versions. Never backfill acceptance timestamps or versions for users who did not perform the acknowledgement action.

The public health endpoint intentionally does not expose dependency names, paths, hostnames, URLs, latency, or configuration state. Use the local ops scripts and server-side Docker commands below for detailed diagnostics.

Recommended alert cron (every 5 minutes):

```cron
*/5 * * * * cd /opt/voxpery && ./scripts/ops/stack_healthcheck.sh && ./scripts/ops/critical_log_scan.sh || echo "Voxpery healthcheck failed"
```

Connect this failure path to your alerting channel (PagerDuty, Opsgenie, Slack webhook, etc.).

`critical_log_scan.sh` redacts emails, tokens, secrets, and bearer values before
printing matching log lines. Authentication-abuse noise such as CAPTCHA failures
is not considered stack-critical by default; include it only when investigating
abuse:

```bash
LOG_SCAN_INCLUDE_AUTH_ABUSE=1 ./scripts/ops/critical_log_scan.sh
```

## 4) Auth Abuse Hardening Knobs

Environment variables:

- `AUTH_RATE_LIMIT_MAX` (default: `10`)
- `AUTH_RATE_LIMIT_WINDOW_SECS` (default: `60`)
- `LOGIN_FAILURE_MAX_ATTEMPTS` (default: `8`)
- `LOGIN_FAILURE_IP_MAX_ATTEMPTS` (default: `20`)
- `LOGIN_FAILURE_WINDOW_SECS` (default: `900`)
- `TRUSTED_PROXY_CIDRS` (default: empty; comma-separated proxy IPs/CIDRs)

Behavior:

- Sliding-window rate limit still applies.
- Failed logins are counted per account from one address (`LOGIN_FAILURE_MAX_ATTEMPTS`), per
  address (`LOGIN_FAILURE_IP_MAX_ATTEMPTS`), and per account from all addresses together (ten
  times `LOGIN_FAILURE_MAX_ATTEMPTS`). A counter that is full refuses logins until it expires.
  Failures from elsewhere therefore do not lock an owner out until that last, higher limit.
- A successful login clears the counter of that account and address only, and does not count
  towards the limit of the address.
- All logins of one address, right or wrong, have a separate limit of ten times
  `LOGIN_FAILURE_IP_MAX_ATTEMPTS` per `LOGIN_FAILURE_WINDOW_SECS`, because checking a password
  uses the CPU.
- IPv6 clients are counted by their /64 network.
- Failure counters expire `LOGIN_FAILURE_WINDOW_SECS` after the first failure in a window;
  further failures do not extend it.
- Forwarded client-IP headers are ignored unless the direct peer matches
  `TRUSTED_PROXY_CIDRS`. The resolver walks `X-Forwarded-For` from the trusted edge
  and uses the first untrusted address, preventing a client-supplied leftmost value
  from replacing the actual rate-limit identity.

## 5) Log Review

Basic commands:

```bash
docker compose logs --since 15m server
docker compose logs --since 15m livekit
docker compose logs --since 15m web
```

Focus on:

- auth failures and rate-limit spikes
- websocket disconnect surges
- DB/Redis connectivity failures
- LiveKit token/join errors

When `OBSERVABILITY_ENABLED=true`, review privacy-safe reliability counters separately:

```bash
docker compose logs --since 24h server | grep 'voxpery_observability'
```

These lines contain only an allowlisted `event_code` plus `client` or numeric HTTP
`status`. They must not contain paths, request bodies, account identifiers, message
content, IP addresses, error text, or stack traces. Hosted observability logs are kept for
at most 14 days by `prune_container_logs.sh` (see backups above); aggregate counts before
sharing reports. Self-hosted deployments may leave the feature disabled.

## 6) Production Triage Commands

Use these commands when the app is unreachable, the backend is restarting, or users report login, voice, or attachment failures.

Container state:

```bash
docker compose ps
docker inspect voxpery-server --format 'ExitCode={{.State.ExitCode}} OOMKilled={{.State.OOMKilled}} RestartCount={{.RestartCount}} StartedAt={{.State.StartedAt}} FinishedAt={{.State.FinishedAt}}'
```

Backend restart loop:

```bash
docker compose logs --tail 200 server
docker compose logs --since 15m server | grep -Ei 'panic|panicked|Failed to run migrations|VersionMismatch|ParseIntError|must be a number|Failed to connect'
```

Database and Redis connectivity:

```bash
docker compose exec -T postgres pg_isready -U "${POSTGRES_USER:-voxpery}" -d "${POSTGRES_DB:-voxpery}"
docker compose exec -T redis redis-cli ping
curl -fsS http://127.0.0.1:3001/health
```

Migration failures:

```bash
docker compose logs --since 30m server | grep -Ei 'Failed to run migrations|VersionMismatch'
docker exec voxpery-db psql -U "${POSTGRES_USER:-voxpery}" -d "${POSTGRES_DB:-voxpery}" -c 'select version, description, installed_on from _sqlx_migrations order by version desc limit 10;'
```

Environment parse failures:

```bash
docker compose logs --since 30m server | grep -Ei 'ParseIntError|must be a number|Invalid .* configuration'
docker compose config >/dev/null
```

LiveKit voice diagnostics:

```bash
docker compose logs --since 15m livekit
docker compose logs --since 15m server | grep -Ei 'LiveKit|Failed to sign LiveKit token|JoinVoice'
```

Attachment diagnostics:

```bash
docker compose logs --since 15m server | grep -Ei 'Attachment|upload|Failed to read attachment|Failed to write attachment|malware|clam'
docker volume inspect voxpery_attachments_data
```

With `ATTACHMENTS_S3_*` set, new files are in the bucket and not in this volume, so back the bucket up with the provider's tools. `Object storage refused` in the logs shows the HTTP status the bucket returned.

Redis outage or full memory:

Redis holds the token blacklist, rate limits and short-lived sign-in codes. All of them fail closed on purpose: with Redis unreachable, sign-in and every signed-in request are refused, and the server must not be changed to skip these checks. When Redis is full it rejects writes (`OOM command not allowed` in the logs), so sign-in, logout and rate-limited actions fail while reads may still work. Signed-in requests refused during the outage get `503`, not `401`, so clients stay signed in and recover on their own once Redis is back; each refused request waits a few seconds for Redis first.

```bash
docker compose ps redis
docker compose exec -T redis redis-cli ping
docker compose exec -T redis redis-cli info memory | grep -E '^(used_memory_human|maxmemory_human):'
docker compose logs --since 15m redis server | grep -Ei 'redis|OOM'
```

1. Redis is down: run `docker compose up -d redis` and wait until `docker compose ps redis` shows it healthy. The server reconnects on its own within a few seconds; it needs no restart. If it restarts in a loop, read `docker compose logs redis` first: a data file written by a newer Redis cannot be read by an older one. `converting the Redis snapshot failed` means the one-time conversion to the append-only file did not finish (usually a full disk); the snapshot is untouched and the next start tries again.
2. Redis is full: raise `REDIS_MAXMEMORY` in `.env`, then run `docker compose up -d redis`. Check the host has that memory free. `redis-cli --bigkeys` and `redis-cli dbsize` show what is using it.
3. Never run `FLUSHALL` or switch to an eviction policy to free memory: revoked tokens would become valid again until they expire.
4. Afterwards confirm `curl -fsS http://127.0.0.1:3001/health`, sign in once, and look for the cause of the growth.

Two-step sign-in, lost phone and lost recovery codes:

Someone who lost both cannot sign in, and a new password does not skip the code. Turn it off for the account only after you made sure the request comes from its owner (see [DATA_SUBJECT_REQUESTS.md](DATA_SUBJECT_REQUESTS.md) for how to verify identity): this removes a protection the owner chose. Their password or Google sign-in works alone afterwards, and they can turn it on again.

```bash
docker exec voxpery-db psql -U "${POSTGRES_USER:-voxpery}" -d "${POSTGRES_DB:-voxpery}" -c "delete from user_two_step using users where users.id = user_two_step.user_id and users.username = 'the_username';"
```

`A stored two-step secret cannot be decrypted` in the logs, and "This server cannot check codes from your app right now" at sign-in, mean that `TWO_STEP_SECRET_KEY` (or `JWT_SECRET`, when the first is unset) changed: put the earlier value back in `TWO_STEP_SECRET_KEY` and restart the server.

WebSocket disconnect surge:

```bash
docker compose logs --since 15m server | grep -Ei 'WebSocket connected|WebSocket disconnected|Broadcast receiver lagged|WebSocket receive error'
```

## 7) Alert Recommendations

Alert when any of these conditions persist for more than one check window:

- `stack_healthcheck.sh` exits non-zero.
- `critical_log_scan.sh` exits non-zero.
- `voxpery-server` restart count increases repeatedly.
- `/health` returns non-200 or any core dependency (`database`, `redis`, `attachments`) is not `ok`.
- Redis memory stays above 80% of `maxmemory` (critical from 90%), measured by `stack_healthcheck.sh` or the Prometheus rules in [OBSERVABILITY.md](OBSERVABILITY.md).
- Server logs contain `Failed to run migrations`, `VersionMismatch`, `ParseIntError`, or `must be a number`.
- Server logs show repeated `WebSocket disconnected` surges or `Broadcast receiver lagged` / `WebSocket queue overflowed` lines. Each such line closes one connection with code `1013`, and its client reloads its state, so a surge also means a burst of API reads.
- Attachment logs show repeated read/write, malware scanner, or upload failures.
- Uploads feel slow: every stored file logs one `attachment upload timing` line with its size and type and the milliseconds spent reading the request (`read_ms`), on content checks (`check_ms`), on image metadata removal (`metadata_ms`), in the ClamAV scan (`scan_ms`) and writing to storage (`store_ms`); `docker compose logs server | grep "attachment upload timing"` shows them. Time the browser spends sending the file before `read_ms` starts is network.
- Privacy-safe counters show falling OAuth/voice/reconnect success ratios or a sustained
  increase in `frontend_crash` or `backend_http_5xx`; metric formulas are documented in
  [OBSERVABILITY.md](OBSERVABILITY.md).

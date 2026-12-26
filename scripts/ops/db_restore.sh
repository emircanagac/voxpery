#!/usr/bin/env bash
set -Eeuo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <backup.sql|backup.sql.gz>"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/lib.sh"
cd_ops_root
require_ops_runtime

INPUT_FILE="$1"
if [[ ! -f "$INPUT_FILE" ]]; then
  die "Backup file not found: $INPUT_FILE"
fi

DB_NAME="${POSTGRES_DB:-voxpery}"
DB_USER="${POSTGRES_USER:-voxpery}"
POSTGRES_SERVICE="$(resolve_service POSTGRES_SERVICE postgres db)"

require_running_service "$POSTGRES_SERVICE"
compose_exec "$POSTGRES_SERVICE" pg_isready -U "$DB_USER" -d "$DB_NAME" >/dev/null

if [[ "$INPUT_FILE" == *.gz ]]; then
  gzip -t "$INPUT_FILE"
fi

if [[ "${RESTORE_DRY_RUN:-}" == "1" ]]; then
  info "Dry run passed. Restore source is readable and database is reachable: $INPUT_FILE -> $DB_NAME"
  exit 0
fi

if [[ "${RESTORE_CONFIRM:-}" != "YES" ]]; then
  echo "Refusing restore without explicit confirmation."
  echo "Run with: RESTORE_CONFIRM=YES $0 $INPUT_FILE"
  echo "Optional validation only: RESTORE_DRY_RUN=1 $0 $INPUT_FILE"
  exit 1
fi

# The backup goes into a new database that then takes the place of the live one. Loading it over the
# live database stops halfway when that has a newer schema than the backup: the DROP statements of
# the backup do not know the constraints that came later.
NEW_DB="${DB_NAME}_restore"
OLD_DB="${DB_NAME}_replaced"
SERVER_SERVICE="${SERVER_SERVICE:-server}"
APP_ROLE_SERVICE="postgres-app-role"

admin_psql() {
  compose_exec "$POSTGRES_SERVICE" psql -v ON_ERROR_STOP=1 -q -U "$DB_USER" -d "${ADMIN_DB:-postgres}" "$@"
}

server_was_running=0
swapped=0
finish() {
  local status=$?
  trap - EXIT
  if (( status != 0 && ! swapped )); then
    admin_psql -c "DROP DATABASE IF EXISTS \"$NEW_DB\" WITH (FORCE)" </dev/null || true
    echo "ERROR: Restore failed. The live database $DB_NAME was not changed." >&2
  elif (( status != 0 )); then
    echo "ERROR: The backup is in place as $DB_NAME, but the restore did not finish. The database from before the restore is $OLD_DB. $SERVER_SERVICE was not started." >&2
    exit "$status"
  fi
  if (( server_was_running )); then
    info "Starting $SERVER_SERVICE again"
    compose start "$SERVER_SERVICE" || status=1
  fi
  exit "$status"
}
trap finish EXIT

# A leftover "replaced" database means an earlier restore was cut off: it may hold the only copy.
if [[ -n "$(admin_psql -At -c "SELECT 1 FROM pg_database WHERE datname = '$OLD_DB'" </dev/null)" ]]; then
  trap - EXIT
  die "The database $OLD_DB from an earlier restore still exists. Check it, then drop it."
fi

info "Loading the backup into a new database, $NEW_DB"
admin_psql -c "DROP DATABASE IF EXISTS \"$NEW_DB\" WITH (FORCE)" -c "CREATE DATABASE \"$NEW_DB\" TEMPLATE template0" </dev/null
if [[ "$INPUT_FILE" == *.gz ]]; then
  gzip -dc "$INPUT_FILE" | ADMIN_DB="$NEW_DB" admin_psql --single-transaction >/dev/null
else
  ADMIN_DB="$NEW_DB" admin_psql --single-transaction >/dev/null < "$INPUT_FILE"
fi

# An empty file loads without an error.
tables="$(ADMIN_DB="$NEW_DB" admin_psql -At -c "SELECT count(*) FROM pg_class WHERE oid IN (to_regclass('public._sqlx_migrations'), to_regclass('public.users'), to_regclass('public.messages'))" </dev/null)"
[[ "$tables" == 3 ]] || die "The backup holds no Voxpery database"

if service_exists "$SERVER_SERVICE" && (require_running_service "$SERVER_SERVICE") 2>/dev/null; then
  info "Stopping $SERVER_SERVICE"
  server_was_running=1
  compose stop "$SERVER_SERVICE"
fi

if [[ "${RESTORE_SKIP_PRE_BACKUP:-}" != "YES" ]]; then
  info "Creating a pre-restore backup. Set RESTORE_SKIP_PRE_BACKUP=YES only if an external backup already exists."
  BACKUP_LABEL="pre_restore" "$SCRIPT_DIR/db_backup.sh"
fi

# Both names change together or not at all.
admin_psql --single-transaction \
  -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$DB_NAME', '$NEW_DB')" \
  -c "ALTER DATABASE \"$DB_NAME\" RENAME TO \"$OLD_DB\"" \
  -c "ALTER DATABASE \"$NEW_DB\" RENAME TO \"$DB_NAME\"" </dev/null >/dev/null
swapped=1

# The restore runs as the superuser, so hand the restored tables back to the server's role.
if service_exists "$APP_ROLE_SERVICE"; then
  compose run --rm --no-deps "$APP_ROLE_SERVICE" </dev/null
fi
admin_psql -c "DROP DATABASE \"$OLD_DB\" WITH (FORCE)" </dev/null

echo "Restore completed: $INPUT_FILE -> $DB_NAME"

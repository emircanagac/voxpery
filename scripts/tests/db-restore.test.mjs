// Runs db_restore.sh against a real PostgreSQL 16 server, named by PGHOST, PGPORT, PGUSER and
// PGPASSWORD. The user must be a superuser. Skipped unless DB_RESTORE_TEST=1.
// With POSTGRES_CONTAINER, the backup and the restore use the tools inside that container, as the
// scripts do on a server: the pg_dump of another major version writes what PostgreSQL 16 refuses.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const migrationsDir = path.join(rootDir, 'apps', 'server', 'migrations')
const DB = `restore_test_${process.pid}`
const APP_ROLE = `${DB}_app`
const OLD_VERSION = 69

// Stands in for Docker Compose: `exec` runs the command in POSTGRES_CONTAINER or else here, `stop` and `start` are recorded.
const DOCKER = `#!/usr/bin/env bash
shift
case "$1" in
  version) ;;
  config) printf 'postgres\\nserver\\npostgres-app-role\\n' ;;
  ps) printf 'postgres\\nserver\\n' ;;
  exec)
    shift 3
    args=()
    while (( $# )); do if [[ "$1" == -U ]]; then shift 2; else args+=("$1"); shift; fi; done
    if [[ -n "\${POSTGRES_CONTAINER:-}" ]]; then
      exec "$REAL_DOCKER" exec -i -e PGUSER -e PGPASSWORD "$POSTGRES_CONTAINER" "\${args[@]}"
    fi
    exec "\${args[@]}" ;;
  run) echo "$*" >> "$DOCKER_LOG"; PGDATABASE="$POSTGRES_DB" exec sh "$APP_ROLE_SCRIPT" ;;
  *) echo "$*" >> "$DOCKER_LOG" ;;
esac
`

function psql(database, args, options = {}) {
  const result = spawnSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', database, ...args], { encoding: 'utf8', ...options })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim()
}

function migrate(from, to) {
  for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith('.sql')).sort()) {
    const version = Number.parseInt(file, 10)
    if (version < from || version > to) continue
    psql(DB, ['--single-transaction', '-c', 'SET client_min_messages = error', '-f', path.join(migrationsDir, file), '-c', `INSERT INTO _sqlx_migrations VALUES (${version})`])
  }
}

function layout() {
  return psql(DB, ['-c', `SELECT (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'),
    (SELECT count(*) FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype = 'f'),
    (SELECT max(version) FROM _sqlx_migrations), (SELECT string_agg(username, ',') FROM users)`])
}

function run(script, dir, args, env = {}) {
  return spawnSync('bash', [path.join(rootDir, 'scripts', 'ops', script), ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      REAL_DOCKER: spawnSync('sh', ['-c', 'command -v docker'], { encoding: 'utf8' }).stdout.trim(),
      DOCKER_LOG: path.join(dir, 'log'),
      APP_ROLE_SCRIPT: path.join(rootDir, 'scripts', 'ops', 'db_app_role.sh'),
      APP_DB_USER: APP_ROLE,
      APP_DB_PASSWORD: 'restore-test-password',
      POSTGRES_USER: process.env.PGUSER,
      POSTGRES_DB: DB,
      BACKUP_DIR: path.join(dir, 'backups'),
      ...env,
    },
  })
}

test('restores the backup of an older version and leaves the live database alone when a backup is broken', { skip: process.env.DB_RESTORE_TEST !== '1' }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'voxpery-restore-'))
  const log = () => readFileSync(path.join(dir, 'log'), 'utf8')
  try {
    writeFileSync(path.join(dir, 'docker'), DOCKER)
    chmodSync(path.join(dir, 'docker'), 0o755)
    writeFileSync(path.join(dir, 'log'), '')
    psql('postgres', ['-c', `CREATE DATABASE ${DB}`])
    psql(DB, ['-c', 'CREATE TABLE _sqlx_migrations (version BIGINT PRIMARY KEY)'])
    migrate(1, OLD_VERSION)
    psql(DB, ['-c', "INSERT INTO users (username, email, password_hash) VALUES ('before', 'before@example.com', 'x')"])
    const old = layout()
    const backup = run('db_backup.sh', dir, [])
    assert.equal(backup.status, 0, backup.stderr)
    const [file] = readdirSync(path.join(dir, 'backups'))
    const backupFile = path.join(dir, 'backups', file)

    migrate(OLD_VERSION + 1, Infinity)
    psql(DB, ['-c', "UPDATE users SET username = 'after'"])
    const current = layout()
    assert.notEqual(current, old)

    const dump = spawnSync('gzip', ['-dc', backupFile], { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout
    for (const [name, content] of [
      ['halfway.sql', `${dump.slice(0, dump.lastIndexOf('ALTER TABLE ONLY'))}\nSELECT broken;`],
      ['empty.sql', ''],
    ]) {
      const broken = path.join(dir, name)
      writeFileSync(broken, content)
      const result = run('db_restore.sh', dir, [broken], { RESTORE_CONFIRM: 'YES' })
      assert.notEqual(result.status, 0, name)
      assert.match(result.stderr, /live database .* was not changed/)
      assert.equal(layout(), current, name)
      assert.equal(log(), '', 'the server keeps running')
    }

    const restored = run('db_restore.sh', dir, [backupFile], { RESTORE_CONFIRM: 'YES' })
    assert.equal(restored.status, 0, restored.stderr)
    assert.equal(layout(), old)
    assert.deepEqual(log().trim().split('\n'), ['stop server', 'run --rm --no-deps postgres-app-role', 'start server'])
    assert.equal(psql(DB, ['-c', "SELECT DISTINCT tableowner FROM pg_tables WHERE schemaname = 'public'"]), APP_ROLE)
    assert.equal(psql('postgres', ['-c', `SELECT string_agg(datname, ',') FROM pg_database WHERE datname LIKE '${DB}%'`]), DB)
    assert.equal(readdirSync(path.join(dir, 'backups')).filter((name) => name.includes('pre_restore')).length, 1)

    // Upgrading again works.
    migrate(OLD_VERSION + 1, Infinity)
    assert.equal(layout().replace('before', 'after'), current)
  } finally {
    for (const name of [DB, `${DB}_restore`, `${DB}_replaced`]) psql('postgres', ['-c', `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`], { stdio: ['ignore', 'pipe', 'ignore'] })
    psql('postgres', ['-c', `DROP ROLE IF EXISTS ${APP_ROLE}`], { stdio: ['ignore', 'pipe', 'ignore'] })
    rmSync(dir, { recursive: true, force: true })
  }
})

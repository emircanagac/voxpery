import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const lib = path.join(rootDir, 'scripts', 'ops', 'lib.sh').replaceAll('\\', '/')

// Runs a command against lib.sh with a stand-in `docker` that writes the wanted service first and
// then keeps writing, as compose does when the reader has already stopped.
function runLib(command) {
  const dir = mkdtempSync(path.join(tmpdir(), 'voxpery-ops-lib-'))
  try {
    writeFileSync(path.join(dir, 'docker'), `#!/usr/bin/env bash
echo redis
for i in $(seq 1 20000); do echo "service-$i" || exit 1; done
`)
    chmodSync(path.join(dir, 'docker'), 0o755)
    return spawnSync(
      'bash',
      ['-c', `cd "$1" && PATH="$PWD:$PATH" && set -Eeuo pipefail && source "$2" && ${command}`, 'bash', dir.replaceAll('\\', '/'), lib],
      { encoding: 'utf8' },
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('finds a service at the start of a long list', () => {
  const found = runLib('resolve_service REDIS_SERVICE redis')
  assert.equal(found.status, 0, found.stderr)
  assert.equal(found.stdout.trim(), 'redis')
  const running = runLib('require_running_service redis')
  assert.equal(running.status, 0, running.stderr)
})

test('still reports a service that is not there', () => {
  assert.match(runLib('resolve_service SERVER_SERVICE server').stderr, /Could not resolve compose service for SERVER_SERVICE/)
  assert.match(runLib('require_running_service server').stderr, /Service not running: server/)
})

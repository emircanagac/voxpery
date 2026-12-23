import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const script = path.join(rootDir, 'scripts', 'ops', 'prune_release_images.sh').replaceAll('\\', '/')

// A stand-in `docker` that lists the given tags for both repositories and records deletions.
function prune(tags, args, { refuse = '' } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'voxpery-prune-images-'))
  try {
    writeFileSync(path.join(dir, 'tags'), tags.map((tag) => `${tag}\n`).join(''))
    writeFileSync(path.join(dir, 'docker'), `#!/usr/bin/env bash
here="$(dirname "\${BASH_SOURCE[0]}")"
if [ "$1 $2" = "image ls" ]; then cat "$here/tags"; exit 0; fi
if [ "$1 $2" = "image rm" ] && [ "$#" -eq 3 ]; then
  [ "$3" = "${refuse}" ] && exit 1
  echo "$3" >> "$here/deleted"
  exit 0
fi
echo "unexpected: $*" >> "$here/deleted"
exit 1
`)
    chmodSync(path.join(dir, 'docker'), 0o755)
    const result = spawnSync(
      'bash',
      ['-c', 'cd "$1" && shift && PATH="$PWD:$PATH" && exec bash "$@"', 'bash', dir.replaceAll('\\', '/'), script, ...args],
      { encoding: 'utf8' },
    )
    const log = path.join(dir, 'deleted')
    return { result, deleted: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [] }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const both = (...tags) => ['server', 'web'].flatMap((name) => tags.map((tag) => `voxpery/voxpery-${name}:${tag}`))

test('keeps the deployed and the previous release', () => {
  const { result, deleted } = prune(['v0.9.1', 'v0.9.0', 'v0.8.0', 'sha-abc'], ['v0.9.1', 'v0.9.0'])
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(deleted, both('v0.8.0', 'sha-abc'))
})

test('a rollback keeps the release it rolled back from', () => {
  const { deleted } = prune(['v0.9.1', 'v0.9.0', 'v0.8.0'], ['v0.8.0', 'v0.9.1'])
  assert.deepEqual(deleted, both('v0.9.0'))
})

test('a redeploy keeps the newest other release', () => {
  assert.deepEqual(prune(['v0.9.1', 'v0.9.0', 'v0.8.0'], ['v0.9.1', 'v0.9.1']).deleted, both('v0.8.0'))
  assert.deepEqual(prune(['v0.9.1', '<none>', 'v0.9.0', 'v0.8.0'], ['v0.9.1']).deleted, both('v0.8.0'))
})

test('deletes nothing when the deployed image is missing or there is nothing old', () => {
  assert.deepEqual(prune(['v0.9.0', 'v0.8.0', 'v0.7.0'], ['v0.9.1', 'v0.9.0']).deleted, [])
  assert.deepEqual(prune(['v0.9.1'], ['v0.9.1', '']).deleted, [])
})

test('reports a refused deletion and still tries the others', () => {
  const { result, deleted } = prune(['v0.9.1', 'v0.9.0', 'v0.8.0', 'v0.7.0'], ['v0.9.1', 'v0.9.0'], {
    refuse: 'voxpery/voxpery-server:v0.8.0',
  })
  assert.equal(result.status, 1)
  assert.deepEqual(deleted, ['voxpery/voxpery-server:v0.7.0', ...both('v0.8.0', 'v0.7.0').slice(2)])
})

test('needs the deployed tag', () => {
  const { result, deleted } = prune(['v0.9.1', 'v0.9.0'], [])
  assert.equal(result.status, 1)
  assert.deepEqual(deleted, [])
})

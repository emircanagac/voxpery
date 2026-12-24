import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { JOBS, classify, diffBase, passedJobs, selectJobs } from './ci-changes.mjs'

const none = { backend: false, frontend: false, desktop: false }
const all = { backend: true, frontend: true, desktop: true }

test('documentation-only changes skip build checks', () => {
  assert.deepEqual(classify(['docs/API.md', 'README.md', '.github/PULL_REQUEST_TEMPLATE.md', 'LICENSE']), none)
})

test('the CI workflow runs every check', () => {
  assert.deepEqual(classify(['.github/workflows/ci.yml']), all)
})

test('server changes run backend only unless frontend scripts read the file', () => {
  assert.deepEqual(classify(['apps/server/src/routes/auth.rs']), { ...none, backend: true })
  assert.deepEqual(classify(['apps/server/src/services/privacy.rs']), { ...none, backend: true, frontend: true })
  assert.deepEqual(classify(['apps/server/src/routes/desktop_registration_captcha.js']), { ...none, backend: true, frontend: true })
})

test('desktop changes run desktop, plus frontend for validated config and launchers', () => {
  assert.deepEqual(classify(['apps/desktop/src-tauri/src/main.rs']), { ...none, desktop: true })
  assert.deepEqual(classify(['apps/desktop/src-tauri/tauri.conf.json']), { ...none, desktop: true, frontend: true })
  assert.deepEqual(classify(['apps/desktop/src-tauri/linux/com.voxpery.desktop']), { ...none, desktop: true, frontend: true })
  assert.deepEqual(classify(['.github/scripts/validate-linux-launchers.mjs']), { ...none, desktop: true, frontend: true })
  // The desktop job installs these packages, so changing the list must run it.
  assert.deepEqual(classify(['.github/desktop-apt-packages.txt']), { ...none, desktop: true, frontend: true })
})

test('web and unknown paths run frontend', () => {
  assert.deepEqual(classify(['apps/web/src/App.tsx']), { ...none, frontend: true })
  assert.deepEqual(classify(['docker-compose.yml']), { ...none, frontend: true })
  assert.deepEqual(classify(['.github/workflows/deploy.yml']), { ...none, frontend: true })
})

test('tags, manual runs and new branches have no base and run everything', () => {
  assert.equal(diffBase({ eventName: 'push', ref: 'refs/tags/v0.3.1', pushBefore: 'abc' }), null)
  assert.equal(diffBase({ eventName: 'workflow_dispatch', ref: 'refs/heads/main' }), null)
  assert.equal(diffBase({ eventName: 'push', ref: 'refs/heads/main', pushBefore: '0'.repeat(40) }), null)
  assert.equal(diffBase({ eventName: 'push', ref: 'refs/heads/main', pushBefore: 'abc' }), 'abc')
  assert.equal(diffBase({ eventName: 'pull_request', ref: 'refs/pull/1/merge', pullRequestBase: 'def' }), 'def')
})

const TREE = 'a'.repeat(40)
const job = (key, conclusion) => ({ name: JOBS[key], conclusion })

/** Answers like the GitHub API for the given runs: { id, fork, expired, jobs }. */
function api(runs) {
  return async path => {
    if (path.startsWith('actions/artifacts?')) {
      assert.match(path, new RegExp(`name=ci-tree-${TREE}&`))
      return {
        artifacts: runs.map(run => ({
          expired: run.expired ?? false,
          workflow_run: { id: run.id, repository_id: 1, head_repository_id: run.fork ? 2 : 1 },
        })),
      }
    }
    return { jobs: runs.find(run => path.startsWith(`actions/runs/${run.id}/jobs`)).jobs }
  }
}

test('job names match the CI workflow', () => {
  const workflow = readFileSync(new URL('../workflows/ci.yml', import.meta.url), 'utf8')
  for (const [key, name] of Object.entries(JOBS)) {
    assert.ok(workflow.includes(`\n  ${key}:\n`), key)
    assert.ok(workflow.includes(`\n    name: ${name}\n`), name)
    assert.ok(workflow.includes(`needs.changes.outputs.${key} == 'true'`), key)
    assert.ok(workflow.includes(`${key}: \${{ steps.detect.outputs.${key} }}`), key)
  }
})

test('areas select their jobs', () => {
  const off = { backend: false, frontend: false, frontend_firefox: false, core_flows: false, desktop: false }
  assert.deepEqual(selectJobs(none), off)
  assert.deepEqual(selectJobs({ ...none, backend: true }), { ...off, backend: true, core_flows: true })
  assert.deepEqual(selectJobs({ ...none, frontend: true }), { ...off, frontend: true, frontend_firefox: true, core_flows: true })
  assert.deepEqual(selectJobs({ ...none, desktop: true }), { ...off, desktop: true })
})

test('a release leaves out only the jobs that passed on the same files', async () => {
  const passed = await passedJobs({
    tree: TREE,
    get: api([
      { id: 1, jobs: [job('backend', 'success'), job('frontend', 'skipped'), job('desktop', 'failure')] },
      { id: 2, jobs: [job('core_flows', 'success'), job('frontend_firefox', null)] },
    ]),
  })
  assert.deepEqual(selectJobs(all, passed), {
    backend: false, frontend: true, frontend_firefox: true, core_flows: false, desktop: true,
  })
})

test('results from forks and expired artifacts do not count', async () => {
  const jobs = Object.keys(JOBS).map(key => job(key, 'success'))
  const passed = await passedJobs({ tree: TREE, get: api([{ id: 1, fork: true, jobs }, { id: 2, expired: true, jobs }]) })
  assert.equal(passed.size, 0)
})

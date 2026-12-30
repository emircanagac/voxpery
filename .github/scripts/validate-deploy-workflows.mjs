import { readdirSync, readFileSync } from 'node:fs'

const failures = []

function read(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    failures.push(`Unable to read ${path}: ${String(error)}`)
    return ''
  }
}

function requireText(label, text, expected) {
  if (!text.includes(expected)) failures.push(`${label} must include: ${expected}`)
}

const ci = read('.github/workflows/ci.yml')
const deploy = read('.github/workflows/deploy.yml')
const releaseSmoke = read('apps/web/scripts/release-deploy-smoke.mjs')

// The images build beside the checks, so the job that publishes their tags must wait for all of them.
const manifestJob = /\n {2}docker_manifest:\n[\s\S]*?\n {4}steps:/.exec(ci)?.[0] ?? ''
for (const job of ['docker_publish', 'backend', 'frontend', 'frontend_firefox', 'core_flows', 'desktop']) {
  requireText('CI docker_manifest', manifestJob, `      - ${job}\n`)
}
requireText('CI docker_manifest', manifestJob, "needs.docker_publish.result == 'success'")
requireText('CI docker_manifest', manifestJob, "!contains(needs.*.result, 'failure')")
requireText('CI docker_manifest', manifestJob, "!contains(needs.*.result, 'cancelled')")
// Release images are published for linux/amd64 and linux/arm64, and production deploys only
// once both architectures are merged under the release tag.
requireText('CI', ci, 'runs-on: ubuntu-24.04-arm')
requireText('CI', ci, 'push-by-digest=true')
requireText('CI', ci, 'docker buildx imagetools create')
requireText('CI', ci, 'needs: docker_manifest')
requireText('CI', ci, 'Publish / arm64 stack smoke')
requireText('CI', ci, 'Verify published stable GitHub Release')
requireText('CI', ci, "jq -r '.prerelease'")
requireText('CI', ci, 'uses: ./.github/workflows/deploy.yml')
requireText('CI', ci, 'image_tag: ${{ github.ref_name }}')
requireText('CI', ci, 'git_ref: ${{ github.ref_name }}')

requireText('production deploy', deploy, 'workflow_call:')
requireText('production deploy', deploy, 'workflow_dispatch:')
requireText('production deploy', deploy, 'group: deploy-production')
requireText('production deploy', deploy, 'cancel-in-progress: false')
requireText('production deploy', deploy, 'voxpery/voxpery-server:${IMAGE_TAG}')
requireText('production deploy', deploy, 'voxpery/voxpery-web:${IMAGE_TAG}')
requireText('production deploy', deploy, 'Release images are not visible yet; retrying in 10 seconds.')
requireText('production deploy', deploy, 'immutable server and web images were not both available')
requireText('production deploy', deploy, 'smoke:release-deploy')
// An empty fingerprint makes the SSH action accept any host, so the deploy must refuse one first.
requireText('production deploy', deploy, 'environment: production')
requireText('production deploy', deploy, 'fingerprint: ${{ secrets.SSH_HOST_FINGERPRINT }}')
const fingerprintCheckAt = deploy.indexOf("name: Require the server's SSH fingerprint")
if (fingerprintCheckAt < 0 || fingerprintCheckAt > deploy.indexOf('uses: appleboy/ssh-action@')) {
  failures.push('production deploy must require the SSH host fingerprint before it connects')
}
requireText('production deploy', deploy, 'SMOKE_EXPECTED_IMAGE_TAG:')
requireText('production deploy', deploy, "SMOKE_SKIP_API_HEALTH: 'true'")
requireText('production deploy', deploy, 'Checkout current smoke tooling')
requireText('production deploy', deploy, 'ref: main')
requireText('production deploy', deploy, './scripts/ops/stack_healthcheck.sh')
requireText('production deploy', deploy, 'three consecutive health checks')
requireText('production deploy', deploy, 'cd /opt/voxpery || exit 1')
requireText('production deploy', deploy, './scripts/ops/prune_release_images.sh "${IMAGE_TAG}"')
// The new server migrates the database when it starts, so the deploy must have a backup by then.
const backupAt = deploy.indexOf('if ! BACKUP_LABEL="pre_deploy_${IMAGE_TAG}" ./scripts/ops/db_backup.sh')
if (backupAt < 0 || backupAt > deploy.indexOf('docker compose --profile security up -d')) {
  failures.push('production deploy must back up the database, and stop when that fails, before it starts the new version')
}
// The production host also runs other applications: a deploy may only delete Voxpery images.
if (/docker (image|system) prune/.test(deploy)) failures.push('production deploy must not prune images of other applications')
if (deploy.indexOf('prune_release_images.sh') < deploy.indexOf('three consecutive health checks')) {
  failures.push('production deploy must delete old images only after the health checks passed')
}
requireText('release deploy smoke', releaseSmoke, "`${WEB_BASE}/sw.js`")
requireText('release deploy smoke', releaseSmoke, "`${WEB_BASE}/version.json`")
requireText('release deploy smoke', releaseSmoke, 'metadata.imageTag === EXPECTED_IMAGE_TAG')

// Workflow inputs are attacker-influenced text: interpolating them into a `run:` script lets
// them inject shell commands. They must be passed through `env:` instead.
const workflowDir = '.github/workflows'
let workflowFiles = []
try {
  workflowFiles = readdirSync(workflowDir).filter((name) => /\.ya?ml$/.test(name))
} catch (error) {
  failures.push(`Unable to list ${workflowDir}: ${String(error)}`)
}
for (const name of workflowFiles) {
  const lines = read(`${workflowDir}/${name}`).split(/\r?\n/)
  // Later steps run code from npm and other actions; the repository token must not lie on the disk.
  lines.forEach((line, index) => {
    if (!/uses:\s*actions\/checkout@/.test(line)) return
    const rest = lines.slice(index + 1)
    const end = rest.findIndex((next) => /^\s*- /.test(next) || /^ {2}\S/.test(next))
    const step = rest.slice(0, end < 0 ? undefined : end)
    if (!step.some((next) => /^\s*persist-credentials:\s*false\s*$/.test(next))) {
      failures.push(`${workflowDir}/${name}:${index + 1} must check out with persist-credentials: false`)
    }
  })
  let runIndent = null
  lines.forEach((line, index) => {
    const indent = line.length - line.trimStart().length
    if (runIndent !== null && line.trim() !== '' && indent <= runIndent) runIndent = null
    const runMatch = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(line)
    if (runMatch) {
      runIndent = runMatch[1].length
      if (/^[|>]/.test(runMatch[2])) return
    } else if (runIndent === null) {
      return
    }
    if (/\$\{\{\s*(github\.event\.)?inputs\./.test(line)) {
      failures.push(`${workflowDir}/${name}:${index + 1} interpolates a workflow input in a run script; pass it through env instead`)
    }
  })
}

if (failures.length > 0) {
  console.error('Deploy workflow validation failed:')
  for (const failure of failures) console.error(`- ${failure}`)
  process.exit(1)
}

console.log('Deploy workflow validation passed.')

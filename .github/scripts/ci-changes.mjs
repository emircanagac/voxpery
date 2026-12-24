import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const ALL = { backend: true, frontend: true, desktop: true }

// Documentation never affects builds or tests.
const DOCS = /^(docs\/|LICENSE$|\.github\/ISSUE_TEMPLATE\/)|\.md$/
// The CI definition itself can break any job.
const CI_WORKFLOW = /^\.github\/(workflows\/ci\.yml$|actions\/)/
const BACKEND = /^apps\/server\//
const DESKTOP = /^(apps\/desktop\/|\.github\/desktop-apt-packages\.txt$|\.github\/scripts\/validate-linux-launchers|scripts\/dev\/local-qa-config)/
// Files outside apps/web that frontend-job validators and regression scripts read.
const FRONTEND_CROSS_REFERENCES = /^(apps\/server\/src\/services\/privacy\.rs$|apps\/server\/src\/routes\/desktop_registration_captcha\.js$|apps\/desktop\/src-tauri\/(tauri\.conf\.json$|tauri\.dev\.conf\.json$|linux\/))/

/** Decide which checks a set of changed paths needs. Unknown paths run the frontend job. */
export function classify(files) {
  const code = files.filter(file => !DOCS.test(file))
  if (code.some(file => CI_WORKFLOW.test(file))) return { ...ALL }
  return {
    backend: code.some(file => BACKEND.test(file)),
    desktop: code.some(file => DESKTOP.test(file)),
    frontend: code.some(file => FRONTEND_CROSS_REFERENCES.test(file)
      || !(BACKEND.test(file) || /^apps\/desktop\//.test(file))),
  }
}

/** Base commit to diff against, or null when everything must run (tags, manual runs, new branches). */
export function diffBase({ eventName, ref, pullRequestBase, pushBefore }) {
  if (eventName === 'pull_request') return pullRequestBase || null
  if (eventName === 'push' && !ref.startsWith('refs/tags/')) {
    return pushBefore && !/^0+$/.test(pushBefore) ? pushBefore : null
  }
  return null
}

/** The CI jobs that each area needs; the names are the job names in ci.yml. */
export const JOBS = {
  backend: 'Checks / Backend',
  frontend: 'Checks / Frontend',
  frontend_firefox: 'Checks / Frontend (Firefox)',
  core_flows: 'Checks / Core Flows',
  desktop: 'Checks / Desktop',
}

/** Turn the affected areas into one yes/no per CI job, leaving out jobs that already passed. */
export function selectJobs(areas, passed = new Set()) {
  const wanted = {
    backend: areas.backend,
    frontend: areas.frontend,
    frontend_firefox: areas.frontend,
    core_flows: areas.backend || areas.frontend,
    desktop: areas.desktop,
  }
  return Object.fromEntries(Object.entries(wanted).map(([key, value]) => [key, value && !passed.has(JOBS[key])]))
}

/**
 * Names of the CI jobs that already passed on exactly these files. Every CI run uploads an
 * artifact named after the Git tree it tested, so a run is found by content, not by commit.
 * A job that was skipped or failed there does not count.
 */
export async function passedJobs({ tree, get }) {
  const { artifacts } = await get(`actions/artifacts?name=ci-tree-${tree}&per_page=100`)
  const runs = new Set(artifacts
    // A fork controls its own artifact names, so only runs from this repository count.
    .filter(({ expired, workflow_run: run }) => !expired && run && run.head_repository_id === run.repository_id)
    .map(({ workflow_run: run }) => run.id))
  const passed = new Set()
  for (const id of runs) {
    const { jobs } = await get(`actions/runs/${id}/jobs?per_page=100`)
    for (const job of jobs) if (job.conclusion === 'success') passed.add(job.name)
  }
  return passed
}

async function passedOnTag(env, tree) {
  if (env.EVENT_NAME !== 'push' || !env.GIT_REF?.startsWith('refs/tags/')) return new Set()
  try {
    return await passedJobs({
      tree,
      get: async path => {
        const response = await fetch(`${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}/${path}`, {
          headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json' },
          signal: AbortSignal.timeout(20_000),
        })
        if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}`)
        return response.json()
      },
    })
  } catch (error) {
    // Without a clear answer the release runs every check again.
    console.log(`Earlier results are not available: ${error.message}`)
    return new Set()
  }
}

function detect(env) {
  const base = diffBase({
    eventName: env.EVENT_NAME ?? '',
    ref: env.GIT_REF ?? '',
    pullRequestBase: env.PR_BASE ?? '',
    pushBefore: env.PUSH_BEFORE ?? '',
  })
  if (!base) return { ...ALL }
  try {
    const files = execFileSync('git', ['diff', '--name-only', base, 'HEAD'], { encoding: 'utf8' })
      .split('\n').map(line => line.trim()).filter(Boolean)
    return classify(files)
  } catch {
    // Missing history or an unknown base must never skip a check.
    return { ...ALL }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim()
  const result = selectJobs(detect(process.env), await passedOnTag(process.env, tree))
  const lines = [...Object.entries(result).map(([name, value]) => `${name}=${value}`), `tree=${tree}`]
  console.log(lines.join('\n'))
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`)
}

// Collects every English text the interface shows (t() and tRich() in src/, plus the
// server's error messages in ../server/src) into src/locales/en.json and lists the ones
// src/locales/tr.json does not translate yet. Run: node scripts/i18n-extract.mjs [--list]
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const root = path.join(web, 'src')
const server = path.resolve(web, '..', 'server', 'src')
// Keep in step with src/i18nKeys.ts.
const T_CALL = /(?<![\w.$])(?:t|tRich)\(\s*(['"])((?:\\.|(?!\1)[^\\\r\n])*)\1/g
const SERVER_ERROR = /AppError::(?:NotFound|Forbidden|Validation|Conflict|TooManyRequests|FeatureDisabled|ReauthenticationRequired)\(\s*"((?:[^"\\]|\\.)*)"|#\[error\("([^"{}]*)"\)\]/g
const unescape = (text) => text.replace(/\\(['"\\])/g, '$1')

function sources(dir, pattern) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return sources(full, pattern)
    return pattern.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : []
  })
}

const keys = new Set()
for (const file of sources(root, /\.(ts|tsx)$/)) {
  for (const match of readFileSync(file, 'utf8').matchAll(T_CALL)) keys.add(unescape(match[2]))
}
for (const file of sources(server, /\.rs$/)) {
  for (const match of readFileSync(file, 'utf8').matchAll(SERVER_ERROR)) keys.add(unescape(match[1] ?? match[2]))
}
const sorted = [...keys].sort((a, b) => a.localeCompare(b))
writeFileSync(path.join(root, 'locales', 'en.json'), `${JSON.stringify(Object.fromEntries(sorted.map((key) => [key, key])), null, 2)}\n`)
const tr = JSON.parse(readFileSync(path.join(root, 'locales', 'tr.json'), 'utf8'))
const missing = sorted.filter((key) => !(key in tr))
const stale = Object.keys(tr).filter((key) => !keys.has(key))
console.log(`${sorted.length} texts; ${missing.length} without Turkish; ${stale.length} Turkish entries no longer used`)
if (process.argv.includes('--list')) {
  for (const key of missing) console.log(`missing: ${key}`)
  for (const key of stale) console.log(`stale: ${key}`)
}

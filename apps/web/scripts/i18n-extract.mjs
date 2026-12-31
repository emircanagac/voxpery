// Collects every English text the interface shows (t() and tRich() in src/, plus the
// server's messages in ../server/src) into src/locales/en.json and lists the ones
// src/locales/tr.json does not translate yet. Run: node scripts/i18n-extract.mjs [--list]
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractServerMessages, extractTranslationKeys, extractVoiceErrors, VOICE_ERROR_SOURCE } from '../src/i18nKeys.ts'

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const root = path.join(web, 'src')
const server = path.resolve(web, '..', 'server', 'src')
function sources(dir, pattern) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return sources(full, pattern)
    return pattern.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : []
  })
}

const keys = new Set()
for (const file of sources(root, /\.(ts|tsx)$/)) {
  const source = readFileSync(file, 'utf8')
  for (const key of extractTranslationKeys(source)) keys.add(key)
  if (VOICE_ERROR_SOURCE.test(file.replaceAll(path.sep, '/'))) for (const key of extractVoiceErrors(source)) keys.add(key)
}
for (const file of sources(server, /\.rs$/)) {
  for (const key of extractServerMessages(readFileSync(file, 'utf8'))) keys.add(key)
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

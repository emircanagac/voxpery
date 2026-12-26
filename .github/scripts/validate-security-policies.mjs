import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { securityHeaderFailures } from '../../apps/web/scripts/security-headers.mjs'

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

function locationBlock(config, location) {
  const marker = `location ${location} {`
  const start = config.indexOf(marker)
  if (start < 0) return ''
  const bodyStart = start + marker.length
  const bodyEnd = config.indexOf('}', bodyStart)
  return bodyEnd < 0 ? '' : config.slice(bodyStart, bodyEnd)
}

function requireLocationText(label, config, location, expected) {
  const block = locationBlock(config, location)
  if (!block) {
    failures.push(`${label} must include location ${location}`)
    return
  }
  requireText(`${label} location ${location}`, block, expected)
}

function includesLocalBackendTarget(value) {
  return /(^|[^a-z0-9.-])(localhost|127\.0\.0\.1)(?::|\/|\\|\*|"|$)/i.test(value)
}

function validateNginx(path, { production }) {
  const config = read(path)
  const label = path
  requireText(label, config, 'add_header X-Frame-Options "DENY" always;')
  requireText(label, config, 'add_header X-Content-Type-Options "nosniff" always;')
  requireText(label, config, 'add_header Referrer-Policy "no-referrer" always;')
  requireText(label, config, 'camera=(self), microphone=(self), display-capture=(self)')
  requireText(label, config, "object-src 'none'")
  requireText(label, config, "base-uri 'self'")
  // Videos and sounds of messages are played from the API's address.
  requireText(label, config, "media-src 'self' blob: ")
  requireText(label, config, "form-action 'self'")
  requireText(label, config, "frame-ancestors 'none'")
  requireText(label, config, "script-src 'self' 'wasm-unsafe-eval'")
  requireText(label, config, 'location = /healthz {')
  requireText(label, config, 'default_type text/plain;')
  requireLocationText(label, config, '= /index.html', 'expires -1;')
  requireLocationText(label, config, '= /index.html', 'try_files $uri =404;')
  requireLocationText(label, config, '= /sw.js', 'expires -1;')
  requireLocationText(label, config, '= /sw.js', 'try_files $uri =404;')
  requireLocationText(label, config, '= /assets/rnnoise-worklet.js', 'expires -1;')
  requireLocationText(label, config, '= /assets/rnnoise-worklet.js', 'try_files $uri =404;')
  requireLocationText(label, config, '^~ /assets/', 'expires 1y;')
  requireLocationText(label, config, '^~ /assets/', 'try_files $uri =404;')
  requireLocationText(label, config, '/', 'expires -1;')
  requireLocationText(label, config, '/', 'try_files $uri $uri/ /index.html;')

  if (production) {
    requireText(label, config, 'add_header Strict-Transport-Security "max-age=31536000" always;')
    if (includesLocalBackendTarget(config)) {
      failures.push(`${label} must not include loopback CSP targets`)
    }
  }

  const healthBlock = config.match(/location\s*=\s*\/healthz\s*\{([\s\S]*?)\}/)?.[1] || ''
  if (/\badd_header\b/.test(healthBlock)) {
    failures.push(`${label} /healthz must inherit server security headers instead of declaring add_header`)
  }
}

function validateTauri(path, { production }) {
  let config
  try {
    config = JSON.parse(read(path))
  } catch (error) {
    failures.push(`Invalid JSON in ${path}: ${String(error)}`)
    return
  }
  const csp = config?.app?.security?.csp || {}
  const requirements = {
    'media-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  }
  for (const [directive, sources] of Object.entries(requirements)) {
    const value = typeof csp[directive] === 'string' ? csp[directive].split(/\s+/) : []
    for (const source of sources) {
      if (!value.includes(source)) failures.push(`${path} ${directive} must include ${source}`)
    }
  }
  if (production && includesLocalBackendTarget(JSON.stringify(csp))) {
    failures.push(`${path} release CSP must not include loopback targets`)
  }
  // Without an explicit list Tauri enables every file in capabilities/, so releases name it.
  const capabilities = config?.app?.security?.capabilities
  if (production && JSON.stringify(capabilities) !== JSON.stringify(['default', 'share-bar'])) {
    failures.push(`${path} must enable only the "default" and "share-bar" capabilities`)
  }
}

// The bar shown while sharing a screen has its own window and may do nothing but its two buttons,
// showing itself and being dragged.
function validateShareBarCapability(path) {
  const { windows, permissions } = JSON.parse(readFileSync(path, 'utf8'))
  if (JSON.stringify(windows) !== JSON.stringify(['share-bar'])) {
    failures.push(`${path} must cover only the share bar's window`)
  }
  const allowed = new Set([
    'core:window:allow-start-dragging',
    'allow-desktop-share-bar-ready',
    'allow-desktop-share-bar-stop',
    'allow-desktop-close-share-bar',
  ])
  const extra = permissions.filter((permission) => !allowed.has(permission))
  if (extra.length > 0) failures.push(`${path} grants more than the share bar needs: ${JSON.stringify(extra)}`)
}

// Capability files ship in every build; development access belongs in tauri.dev.conf.json.
function validateTauriCapabilityFiles(dir) {
  let names = []
  try {
    names = readdirSync(dir).filter((name) => name.endsWith('.json'))
  } catch (error) {
    failures.push(`Unable to list ${dir}: ${String(error)}`)
  }
  for (const name of names) {
    const text = read(join(dir, name))
    if (includesLocalBackendTarget(text)) failures.push(`${dir}/${name} must not grant loopback targets`)
    if (/"remote"\s*:/.test(text)) failures.push(`${dir}/${name} must not grant capabilities to remote origins`)
    // Menus, the tray and images are built in Rust and the page opens no webviews: least privilege.
    for (const unused of ['core:menu:', 'core:tray:', 'core:image:', 'core:resources:', 'core:webview:']) {
      if (text.includes(`"${unused}`)) failures.push(`${dir}/${name} must not grant ${unused}* permissions; the page does not use them`)
    }
  }
}

validateNginx('apps/web/nginx.production.conf', { production: true })
validateNginx('apps/web/nginx.development.conf', { production: false })
validateTauri('apps/desktop/src-tauri/tauri.conf.json', { production: true })
validateTauri('apps/desktop/src-tauri/tauri.dev.conf.json', { production: false })
validateTauriCapabilityFiles('apps/desktop/src-tauri/capabilities')
validateShareBarCapability('apps/desktop/src-tauri/capabilities/share-bar.json')

// A tag can be moved to other code; a full commit SHA cannot. Workflows hold deploy and
// signing secrets, so every remote action is pinned to a commit (Dependabot keeps it current).
function workflowFiles(dir) {
  let entries = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return workflowFiles(path)
    return /\.ya?ml$/.test(entry.name) ? [path] : []
  })
}

function unpinnedActionUses(text) {
  return [...text.matchAll(/^\s*-?\s*uses:\s*['"]?([^\s'"#]+)/gm)]
    .map((match) => match[1])
    .filter((ref) => !ref.startsWith('./') && !ref.startsWith('docker://'))
    .filter((ref) => !/@[0-9a-f]{40}$/.test(ref))
}

for (const path of [...workflowFiles('.github/workflows'), ...workflowFiles('.github/actions')]) {
  for (const ref of unpinnedActionUses(read(path))) {
    failures.push(`${path} must pin ${ref} to a full commit SHA (with the version as a comment)`)
  }
}

const pwaRegistration = read('apps/web/src/pwa.ts')
requireText('apps/web/src/pwa.ts', pwaRegistration, "register('/sw.js', { updateViaCache: 'none' })")
requireText('apps/web/src/pwa.ts', pwaRegistration, 'registration.update()')

const apiFixture = new Response(null, {
  headers: {
    'content-security-policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'",
    'strict-transport-security': 'max-age=31536000',
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), display-capture=(), geolocation=(), payment=()',
  },
})
for (const failure of securityHeaderFailures(apiFixture, {
  surface: 'api',
  url: 'https://api.voxpery.com/health',
})) {
  failures.push(`API runtime smoke contract rejected the expected policy: ${failure}`)
}

const webFixture = new Response(null, {
  headers: {
    'content-security-policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' https://api.voxpery.com; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
    'strict-transport-security': 'max-age=31536000',
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=()',
  },
})
for (const failure of securityHeaderFailures(webFixture, {
  surface: 'web',
  url: 'https://voxpery.com/healthz',
})) {
  failures.push(`Web runtime smoke contract rejected the expected policy: ${failure}`)
}

if (failures.length > 0) {
  console.error('Security policy validation failed:')
  for (const failure of failures) console.error(`- ${failure}`)
  process.exit(1)
}

console.log('Security policy validation passed.')

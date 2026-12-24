import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { applySharedHtml } from './src/seo/sharedHtml.ts'
import { serviceWorkerBuildId, stampServiceWorker } from './src/serviceWorkerBuild.ts'

const packageVersion: string = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version

function releaseMetadataPlugin(imageTag: string): Plugin {
  return {
    name: 'release-metadata',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: `${JSON.stringify({ imageTag })}\n`,
      })
    },
  }
}

// Desktop apps accept this site's address for a custom server: the file names the API origin
// (Matrix `.well-known` style), so users need not know the API host.
function serverDiscoveryPlugin(apiUrl: string | undefined): Plugin | null {
  let apiOrigin: string
  try {
    const url = new URL(apiUrl ?? '')
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    apiOrigin = url.origin
  } catch {
    return null
  }
  return {
    name: 'server-discovery',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: '.well-known/voxpery/client',
        source: `${JSON.stringify({ api_base_url: apiOrigin })}
`,
      })
    },
  }
}

// The HTML entry points share their <head> basics and the schema.org block (src/seo).
function sharedHtmlPlugin(): Plugin {
  const read = (name: string) => readFileSync(new URL(`./src/seo/${name}`, import.meta.url), 'utf8')
  return {
    name: 'shared-html',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => applySharedHtml(html, { commonHead: read('common-head.html'), appSchema: read('app-schema.json') }),
    },
  }
}

// In production, remove worklet path so main bundle has no dependency on it (no extra 5 kB chunk).
function rnnoiseProdStripPlugin() {
  return {
    name: 'rnnoise-prod-strip',
    transform(code: string, id: string) {
      const normId = id.replace(/\\/g, '/')
      if (!normId.includes('webrtc/rnnoise.ts') || normId.includes('worklet')) return null
      if (!code.includes('rnnoise-worklet-processor')) return null
      const newCode = code.replace(
        /new URL\s*\(\s*['"]\.\/rnnoise-worklet-processor\.ts['"]\s*,\s*import\.meta\.url\s*\)\.href/g,
        '__RNNOISE_PROCESSOR_URL__'
      )
      if (newCode === code) return null
      return { code: newCode, map: null }
    },
  }
}

// The service worker's cache is named after the build (public/sw.js), so a new build's worker
// deletes the files of the previous one instead of keeping every build's files.
function serviceWorkerBuildPlugin(): Plugin {
  let buildId = ''
  return {
    name: 'service-worker-build',
    apply: 'build',
    generateBundle(_options, bundle) {
      buildId = serviceWorkerBuildId(Object.keys(bundle), (text) => createHash('sha256').update(text).digest('hex'))
    },
    writeBundle(options) {
      const file = path.join(options.dir ?? 'dist', 'sw.js')
      writeFileSync(file, stampServiceWorker(readFileSync(file, 'utf8'), buildId))
    },
  }
}

// https://vite.dev/config/
const RNNOISE_WORKLET_URL = `/assets/rnnoise-worklet.js?v=${Date.now().toString(36)}`

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '../../', 'VITE_')
  const appVersion = process.env.VITE_APP_VERSION?.trim() || env.VITE_APP_VERSION?.trim() || packageVersion

  return {
    envDir: '../../',
    plugins: [
      react(),
      sharedHtmlPlugin(),
      releaseMetadataPlugin(appVersion),
      serverDiscoveryPlugin(env.VITE_API_URL),
      serviceWorkerBuildPlugin(),
      mode === 'production' ? rnnoiseProdStripPlugin() : null,
    ].filter(Boolean),
    define: {
      'import.meta.env.VITE_APP_VERSION': JSON.stringify(appVersion),
      ...(mode === 'production' ? { __RNNOISE_PROCESSOR_URL__: JSON.stringify(RNNOISE_WORKLET_URL) } : {}),
    },
    build: {
      // Strip console in production to avoid leaking room/user IDs (e.g. from LiveKit SDK) and other debug output
      minify: 'esbuild',
      esbuild: {
        drop: mode === 'production' ? ['console', 'debugger'] : [],
      },
      rollupOptions: {
        // Worklet as separate entry -> one self-contained file. Main app uses fixed URL (no ?url = no extra chunk).
        input: {
          main: 'index.html',
          landing: 'landing.html',
          compare: 'compare.html',
          'share-bar': 'share-bar.html',
          worklet: 'src/webrtc/rnnoise-worklet-processor.ts',
        },
        output: {
          entryFileNames: (entryInfo) =>
            entryInfo.name === 'worklet' ? 'assets/rnnoise-worklet.js' : 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: (assetInfo) => {
            const name = assetInfo.name ?? ''
            if (name.endsWith('.ts')) return 'assets/[name]-[hash].js'
            return 'assets/[name]-[hash][extname]'
          },
          manualChunks: (id) => {
            if (id.includes('node_modules')) {
              // Keep in worklet entry chunk (do not split into vendor)
              if (id.includes('rnnoise-wasm')) return undefined
              // Icons go with the chunks that use them, so the first screen loads only its own.
              if (id.includes('lucide-react')) return undefined
              // The emoji list loads when a picker first opens, as its own chunk.
              if (id.includes('emojibase-data')) return 'emoji-data'
              if (id.includes('@tauri-apps')) return 'tauri'
              // Precise matching for core React libraries to avoid circular dependencies
              if (
                id.includes('/node_modules/react/') ||
                id.includes('/node_modules/react-dom/') ||
                id.includes('/node_modules/scheduler/') ||
                id.includes('/node_modules/zustand/')
              ) {
                return 'react'
              }
              if (id.includes('react-router')) return 'router'
              if (id.includes('livekit-client')) return 'livekit'
              if (id.includes('@tanstack')) return 'tanstack'
              return 'vendor'
            }
          },
        },
      },
      // Worklet chunk embeds rnnoise-wasm (~4.8 MB); warn above 5 MB
      chunkSizeWarningLimit: 5120,
    },
  }
})

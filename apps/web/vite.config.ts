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
    ],
    define: {
      'import.meta.env.VITE_APP_VERSION': JSON.stringify(appVersion),
    },
    // Audio worklets are loaded as modules; the classic format has them look for `self`, which they lack.
    worker: { format: 'es' },
    build: {
      // Strip console in production to avoid leaking room/user IDs (e.g. from LiveKit SDK) and other debug output
      minify: 'esbuild',
      esbuild: {
        drop: mode === 'production' ? ['console', 'debugger'] : [],
      },
      rollupOptions: {
        input: {
          main: 'index.html',
          landing: 'landing.html',
          compare: 'compare.html',
          'share-bar': 'share-bar.html',
        },
        output: {
          entryFileNames: 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: (assetInfo) => {
            const name = assetInfo.name ?? ''
            if (name.endsWith('.ts')) return 'assets/[name]-[hash].js'
            return 'assets/[name]-[hash][extname]'
          },
          manualChunks: (id) => {
            if (id.includes('node_modules')) {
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
      // The worklet for browsers without SIMD embeds rnnoise-wasm (~4.8 MB); warn above 5 MB
      chunkSizeWarningLimit: 5120,
    },
  }
})

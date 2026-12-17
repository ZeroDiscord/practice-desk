import { createReadStream, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

const dirname = path.dirname(fileURLToPath(import.meta.url))

/**
 * Serves MSW's worker script from node_modules during `vite` (serve) only.
 * The script is never placed in public/, so it can never be copied into a
 * production build.
 */
function mswWorkerDevOnly(): Plugin {
  const workerPath = path.join(dirname, 'node_modules', 'msw', 'lib', 'mockServiceWorker.js')
  return {
    name: 'practice-desk:msw-worker-dev-only',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/mockServiceWorker.js', (_req, res) => {
        if (!existsSync(workerPath)) {
          res.statusCode = 404
          res.end('msw is not installed')
          return
        }
        res.setHeader('Content-Type', 'text/javascript')
        res.setHeader('Cache-Control', 'no-store')
        createReadStream(workerPath).pipe(res)
      })
    },
  }
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, dirname, '')

  if (command === 'build' && env.VITE_ENABLE_MOCKS === 'true') {
    throw new Error(
      'VITE_ENABLE_MOCKS=true is not allowed in a production build. Mock mode is development-only.',
    )
  }

  return {
    plugins: [react(), tailwindcss(), mswWorkerDevOnly()],
    resolve: {
      alias: {
        '@': path.resolve(dirname, './src'),
      },
    },
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        // Used only when VITE_API_BASE_URL is relative (e.g. /api/v1).
        '/api': {
          target: env.VITE_PROXY_TARGET || 'http://localhost:8000',
          changeOrigin: true,
        },
      },
    },
    preview: {
      port: 4173,
      strictPort: true,
    },
    build: {
      target: 'es2022',
      sourcemap: false,
      chunkSizeWarningLimit: 900,
    },
  }
})

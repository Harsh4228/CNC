import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

/**
 * Each build gets a version; the build writes it to /version.json too. An open page compares the two
 * (lib/appUpdate.ts) and moves to the new build at the next screen change — no Ctrl+F5 after a deploy.
 */
const APP_VERSION = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
const versionFile = (): Plugin => ({
  name: 'spindleiq-version-file',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: APP_VERSION }) })
  },
})

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiTarget = env.VITE_API_URL?.replace('/api/v1', '') || 'http://localhost:4000'

  return {
    plugins: [react(), versionFile()],
    define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      port: 3000,
      // Fail loudly instead of silently moving to 3001+ (the API's CORS_ORIGIN expects 3000)
      strictPort: true,
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
          secure: false,
        },
        '/socket.io': {
          target: apiTarget,
          changeOrigin: true,
          ws: true,
        },
      },
    },
    build: {
      target: 'esnext',
      sourcemap: mode !== 'production',
      chunkSizeWarningLimit: 1000,
      rollupOptions: {
        output: {
          // A function, not a list: a list also pulls the libraries' small shared helpers (clsx…) into that chunk,
          // and then every screen has to load the whole chunk (that made the 400 kB chart library load on every
          // first visit). Here only the library's own files go in; shared helpers stay with the code that uses them.
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined
            const pkg = id.split('node_modules/').pop()!.split('/')
            const name = pkg[0].startsWith('@') ? `${pkg[0]}/${pkg[1]}` : pkg[0]
            // Small helpers the charts share with every screen (clsx in every button): named here, or Rollup would put
            // them in the charts chunk with recharts and every screen would load it
            if (['react', 'react-dom', 'react-router', 'react-router-dom', 'scheduler', 'clsx', 'react-is', 'prop-types', 'tiny-invariant', 'eventemitter3'].includes(name)) return 'react-vendor'
            if (name === '@tanstack/react-query' || name === '@tanstack/query-core' || name === '@tanstack/react-table' || name === '@tanstack/table-core') return 'query-vendor'
            // Only the chart pages (dashboards, reports) load it
            if (name === 'recharts' || name.startsWith('d3-') || name === 'victory-vendor' || name === 'internmap' || name === 'decimal.js-light') return 'charts-vendor'
            if (name.startsWith('@radix-ui/')) return 'radix-vendor'
            return undefined
          },
        },
      },
    },
    preview: {
      port: 4173,
    },
  }
})

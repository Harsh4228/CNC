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

/**
 * While the API is still starting (migrations run first) or restarting after a code change, the proxy cannot reach
 * it. Instead of Vite's full ECONNREFUSED stack for every request and socket retry, one calm line is printed and the
 * request is answered 503 / the socket closed — the app retries by itself. Any other proxy error still prints in full.
 */
type Listener = (...args: never[]) => void
type ProxyLike = { on: (event: string, listener: Listener) => unknown }
type ClientSocket = { on: (event: string, listener: (err: NodeJS.ErrnoException) => void) => unknown }
type ClientResponse = { headersSent?: boolean; writeHead?: (status: number, headers: Record<string, string>) => void; end?: (body: string) => void; destroy?: () => void }
let lastNotice = 0 // shared by both proxies (/api and /socket.io): one notice, not one each
/** A live-updates socket closed by the browser (reload, tab closed, sleep): normal, not worth a stack trace */
const BROWSER_CLOSED = new Set(['ECONNABORTED', 'ECONNRESET', 'EPIPE'])
const quietWhileApiStarts = (target: string) => (proxy: ProxyLike) => {
  const on = proxy.on.bind(proxy)
  proxy.on = (event, listener) => on(event, event === 'proxyReqWs'
    // Vite adds a "ws proxy socket error" logger to each socket here; let it see only real errors
    ? (proxyReq: never, req: never, socket: ClientSocket, ...rest: never[]) => {
        const socketOn = socket.on
        socket.on = (ev, fn) => socketOn.call(socket, ev,
          ev !== 'error' ? fn : (err: NodeJS.ErrnoException) => { if (!BROWSER_CLOSED.has(err?.code ?? '')) fn(err) })
        try { (listener as (...args: unknown[]) => void)(proxyReq, req, socket, ...rest) } finally { socket.on = socketOn }
      }
    : event !== 'error' ? listener : (err: NodeJS.ErrnoException, req: never, res: ClientResponse) => {
    if (err?.code !== 'ECONNREFUSED') return (listener as (...args: unknown[]) => void)(err, req, res)
    if (Date.now() - lastNotice > 10_000) {
      lastNotice = Date.now()
      console.warn(`[proxy] API at ${target} is not ready yet (starting or restarting) - the app reconnects by itself`)
    }
    if (res?.writeHead && res.end) {
      if (!res.headersSent) res.writeHead(503, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ success: false, error: { message: 'The server is starting, try again in a moment.' } }))
    } else res?.destroy?.()
  })
}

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
          configure: quietWhileApiStarts(apiTarget),
        },
        // Uploaded files (photos, drawings) are served by the API; without this the dev server answers with index.html
        '/uploads': {
          target: apiTarget,
          changeOrigin: true,
          configure: quietWhileApiStarts(apiTarget),
        },
        '/socket.io': {
          target: apiTarget,
          changeOrigin: true,
          ws: true,
          configure: quietWhileApiStarts(apiTarget),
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

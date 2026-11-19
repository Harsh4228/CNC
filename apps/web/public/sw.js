// SpindleIQ service worker: keeps the app itself on the device, so a shop-floor tablet that reloads while the
// network is down still opens (its actions wait in the outbox, lib/outbox.ts). Only the app's own files are kept:
//   • page loads: network first (always the newest version when online), the saved copy when offline
//   • /assets/* (fingerprinted file names, never change): from the device once saved
// The API, live updates (socket.io) and uploaded files are never cached here.
const CACHE = 'spindleiq-app-v1'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name)
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io') || url.pathname.startsWith('/uploads')) return

  // A page (the app shell): network first, the saved copy when offline
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req)
        if (fresh.ok) { const c = await caches.open(CACHE); await c.put('/index.html', fresh.clone()) }
        return fresh
      } catch {
        const saved = await caches.match('/index.html')
        return saved ?? new Response('<h1>No network</h1><p>Connect the tablet to the shop network and reload.</p>', { headers: { 'Content-Type': 'text/html' }, status: 503 })
      }
    })())
    return
  }

  // App files: from the device when saved, else from the network (and saved)
  if (url.pathname.startsWith('/assets/') || /\.(?:svg|png|woff2?)$/.test(url.pathname)) {
    event.respondWith((async () => {
      const saved = await caches.match(req)
      if (saved) return saved
      const fresh = await fetch(req)
      if (fresh.ok) { const c = await caches.open(CACHE); await c.put(req, fresh.clone()) }
      return fresh
    })())
  }
})

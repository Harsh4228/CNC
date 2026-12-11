// Live shop-floor updates: one socket per browser tab, joined to the shop-floor and dashboard channels.
// Screens subscribe to the events they show (a timer started, a piece finished, a lot created…) and refresh
// at once — operator tablets, the job card page and the batch page all stay in step.
import { useEffect, useRef } from 'react'
import { io, type Socket } from 'socket.io-client'
import { useAuthStore } from '@/stores/auth.store'
import { getAccessToken } from '@/lib/session'
import { queryClient } from '@/lib/queryClient'

/** Events the API sends for shop-floor work (modules/shopfloor) */
export type LiveEvent =
  | 'job-activity' | 'piece-completed' | 'lot-created' | 'job-started' | 'job-completed' | 'machine-status-changed'
  // Task-based production (docs/production-tasks.md)
  | 'task-updated' | 'task-started' | 'task-completed' | 'task-pieces' | 'task-activity' | 'tasks-changed'
  | 'first-off-requested' | 'first-off-decided' | 'machine-queue-changed' | 'work-order-changed'
  // A piece opened / released on a tablet (live "in use by …")
  | 'piece-claims'
  // Machine connection: the machine's own state changed; a stop needs the operator's reason; the reason was given
  | 'machine-signal' | 'stop-reason-needed' | 'stop-reason-given'
  // Someone signs in as this user on another tablet: this screen is asked Allow / Deny
  | 'login-takeover-request'

export interface LivePayload {
  taskId?: string
  jobCardId?: string
  woId?: string
  machineId?: string
  pieceId?: string | null
  pieceNo?: number
  activity?: string | null
  result?: string
  /** The browser tab whose action it was (LIVE_CLIENT_ID) — that tab already shows it */
  clientId?: string | null
  /** Machine connection: the stop waiting for a reason */
  downtimeId?: string
  /** Sign-in on another screen waiting for this one's answer */
  requestId?: string
  machineName?: string
  expiresInSec?: number
}

export { LIVE_CLIENT_ID } from './liveClientId'
import { LIVE_CLIENT_ID } from './liveClientId'

/**
 * Where the sockets connect: VITE_SOCKET_URL; else the API's host when VITE_API_URL is a full URL; else this
 * page's own host (the dev server forwards /socket.io to the API — vite.config.ts).
 */
export const socketUrl = (): string => {
  const explicit = import.meta.env.VITE_SOCKET_URL
  if (explicit) return explicit
  const apiUrl = import.meta.env.VITE_API_URL
  if (apiUrl && /^https?:\/\//i.test(apiUrl)) {
    try { return new URL(apiUrl).origin } catch { /* not a URL: fall through */ }
  }
  return window.location.origin
}

let socket: Socket | null = null
let wasConnected = false
let catchUpTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Back after a drop: events sent meanwhile were missed, so reload what the screens show — once. Waits for the
 * link to stay up ~2 s (a flapping socket does not storm the API) plus 0–3 s, so tablets do not all reload together.
 */
const catchUp = () => {
  clearTimeout(catchUpTimer)
  catchUpTimer = setTimeout(() => { void queryClient.invalidateQueries() }, 2_000 + Math.random() * 3_000)
}

const connect = () => {
  if (socket) return socket
  socket = io(socketUrl(), {
    // Asked on every (re)connect, so it is always the current access token
    auth: (cb) => { getAccessToken().then((token) => cb({ token }), () => cb({})) },
    transports: ['websocket'],
    reconnection: true,
  })
  socket.on('connect', () => {
    socket?.emit('join-shopfloor')
    socket?.emit('join-dashboard')
    // Production / quality screens (batches, first-off requests); a server without these rooms ignores them
    socket?.emit('join-production')
    socket?.emit('join-quality')
    // Every screen: "data of an area changed" after any save, edit or delete in the company
    socket?.emit('join-company')
    if (wasConnected) catchUp()
    wasConnected = true
  })
  // A drop shorter than the wait above: no reload yet — it comes after the next connect
  socket.on('disconnect', () => clearTimeout(catchUpTimer))
  socket.on('data-changed', onDataChanged)
  return socket
}

/**
 * Everything live: someone in the company saved, edited or deleted something (middleware/liveChanges on the API).
 * The screen on display reads its data again ~1 s later; screens in the background are marked old and read when
 * opened. A burst of changes gives one re-read. This tab's own changes are already on its screen.
 */
let changeTimer: ReturnType<typeof setTimeout> | undefined
const onDataChanged = (data: { clientId?: string | null; area?: string } | undefined) => {
  if (data?.clientId && data.clientId === LIVE_CLIENT_ID) return
  // The operator's taps change what the office sees (stock, batches, reports); a tablet on the operator screens has its own
  // live events and must not re-read under the operator's finger
  if (data?.area?.startsWith('shopfloor') && window.location.pathname.startsWith('/shopfloor')) return
  clearTimeout(changeTimer)
  changeTimer = setTimeout(() => { void queryClient.invalidateQueries() }, 800)
}

/** Opens the live connection as soon as someone is signed in, on every screen (main.tsx) */
export const startLiveData = () => {
  if (useAuthStore.getState().isAuthenticated) connect()
  useAuthStore.subscribe((s, prev) => { if (s.isAuthenticated && !prev.isAuthenticated) connect() })
}

// Signing out closes the connection; the next screen that needs it opens a fresh one
useAuthStore.subscribe((s, prev) => {
  if (prev.isAuthenticated && !s.isAuthenticated && socket) {
    socket.disconnect()
    socket = null
    wasConnected = false
    clearTimeout(catchUpTimer)
  }
})

/**
 * Calls `onEvent` for each listed event while the component is mounted. Keep `onEvent` cheap — typically
 * invalidating a query. The latest `onEvent` is used without re-subscribing.
 */
export function useLiveEvents(events: LiveEvent[], onEvent: (event: LiveEvent, data: LivePayload) => void) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const handler = useRef(onEvent)
  handler.current = onEvent
  const key = events.join(',')
  useEffect(() => {
    if (!isAuthenticated) return
    const s = connect()
    const listeners = key.split(',').map((ev) => {
      const fn = (data: LivePayload) => handler.current(ev as LiveEvent, data ?? {})
      s.on(ev, fn)
      return [ev, fn] as const
    })
    return () => { listeners.forEach(([ev, fn]) => s.off(ev, fn)) }
  }, [isAuthenticated, key])
}

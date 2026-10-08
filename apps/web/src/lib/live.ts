// Live shop-floor updates: one socket per browser tab, joined to the shop-floor and dashboard channels.
// Screens subscribe to the events they show (a timer started, a piece finished, a lot created…) and refresh
// at once — operator tablets, the job card page and the work order page all stay in step.
import { useEffect, useRef } from 'react'
import { io, type Socket } from 'socket.io-client'
import { useAuthStore } from '@/stores/auth.store'
import { getAccessToken } from '@/lib/session'

/** Events the API sends for shop-floor work (modules/shopfloor) */
export type LiveEvent =
  | 'job-activity' | 'piece-completed' | 'lot-created' | 'job-started' | 'job-completed' | 'machine-status-changed'
  // Task-based production (docs/production-tasks.md)
  | 'task-updated' | 'task-started' | 'task-completed' | 'task-pieces' | 'task-activity' | 'tasks-changed'
  | 'first-off-requested' | 'first-off-decided' | 'machine-queue-changed' | 'work-order-changed'

export interface LivePayload {
  taskId?: string
  jobCardId?: string
  woId?: string
  machineId?: string
  pieceId?: string | null
  pieceNo?: number
  activity?: string | null
  result?: string
}

let socket: Socket | null = null

const connect = () => {
  if (socket) return socket
  const url = import.meta.env.VITE_SOCKET_URL || 'http://localhost:4000'
  socket = io(url, {
    // Asked on every (re)connect, so it is always the current access token
    auth: (cb) => { getAccessToken().then((token) => cb({ token }), () => cb({})) },
    transports: ['websocket'],
    reconnection: true,
  })
  socket.on('connect', () => {
    socket?.emit('join-shopfloor')
    socket?.emit('join-dashboard')
  })
  return socket
}

// Signing out closes the connection; the next screen that needs it opens a fresh one
useAuthStore.subscribe((s, prev) => {
  if (prev.isAuthenticated && !s.isAuthenticated && socket) {
    socket.disconnect()
    socket = null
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

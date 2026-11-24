import { useEffect, useRef } from 'react'
import { io, Socket } from 'socket.io-client'
import { useAuthStore } from '@/stores/auth.store'
import { getAccessToken } from '@/lib/session'
import { authApi } from '@/lib/api'
import { socketUrl } from '@/lib/live'
import { useNotificationsStore } from '@/stores/notifications.store'
import type { Notification, User } from '@/types'

export function useSocket() {
  const socketRef = useRef<Socket | null>(null)
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const userId = useAuthStore((s) => s.user?.id)
  const { addNotification, setUnreadCount } = useNotificationsStore()

  useEffect(() => {
    if (!isAuthenticated || !userId) return

    socketRef.current = io(socketUrl(), {
      // Asked on every (re)connect, so it is always the current access token — renewals need no reconnect
      auth: (cb) => { getAccessToken().then((token) => cb({ token }), () => cb({})) },
      transports: ['websocket'],
      // No attempt limit: after a long outage (server restart, Wi-Fi gone for a while) it must still come back.
      // socket.io backs off (1 s up to 5 s, randomised) between attempts.
      reconnection: true,
    })

    const socket = socketRef.current

    // Console traces in development only (an office PC / tablet runs for days)
    // eslint-disable-next-line no-console -- development-only trace
    const debug = import.meta.env.DEV ? (...args: unknown[]) => console.log('[Socket]', ...args) : null

    if (debug) {
      socket.on('connect', () => debug('Connected:', socket.id))
      socket.on('disconnect', () => debug('Disconnected'))
    }

    socket.on('notification', (notification: Notification) => {
      addNotification(notification)
    })

    // An admin changed what this role may do: reload the permission list (menus / buttons follow at once;
    // the API already enforces the new permissions)
    socket.on('permissions-changed', () => {
      authApi.me().then((me: User) => {
        const current = useAuthStore.getState().user
        if (current && me?.id === current.id) useAuthStore.getState().setUser({ ...current, ...me })
      }).catch(() => { /* next sign-in / renewal brings them */ })
    })

    socket.on('unread-count', (count: number) => {
      setUnreadCount(count)
    })

    if (debug) {
      socket.on('machine-status-changed', (data: { machineId: string; status: string }) => debug('Machine status changed:', data))
      socket.on('job-started', (data: { jobCardId: string; operatorId: string }) => debug('Job started:', data))
      socket.on('job-completed', (data: { jobCardId: string }) => debug('Job completed:', data))
      socket.on('maintenance-ticket-created', (data: { ticketId: string }) => debug('Maintenance ticket created:', data))
    }

    return () => {
      socket.disconnect()
    }
  }, [isAuthenticated, userId, addNotification, setUnreadCount])

  return socketRef.current
}

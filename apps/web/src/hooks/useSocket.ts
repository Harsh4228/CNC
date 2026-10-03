import { useEffect, useRef } from 'react'
import { io, Socket } from 'socket.io-client'
import { useAuthStore } from '@/stores/auth.store'
import { getAccessToken } from '@/lib/session'
import { authApi } from '@/lib/api'
import { useNotificationsStore } from '@/stores/notifications.store'
import type { Notification, User } from '@/types'

export function useSocket() {
  const socketRef = useRef<Socket | null>(null)
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const userId = useAuthStore((s) => s.user?.id)
  const { addNotification, setUnreadCount } = useNotificationsStore()

  useEffect(() => {
    if (!isAuthenticated || !userId) return

    const socketUrl = import.meta.env.VITE_SOCKET_URL || 'http://localhost:4000'

    socketRef.current = io(socketUrl, {
      // Asked on every (re)connect, so it is always the current access token — renewals need no reconnect
      auth: (cb) => { getAccessToken().then((token) => cb({ token }), () => cb({})) },
      transports: ['websocket'],
      reconnection: true,
      reconnectionAttempts: 5,
    })

    const socket = socketRef.current

    socket.on('connect', () => {
      console.log('[Socket] Connected:', socket.id)
    })

    socket.on('disconnect', () => {
      console.log('[Socket] Disconnected')
    })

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

    socket.on('machine-status-changed', (data: { machineId: string; status: string }) => {
      console.log('[Socket] Machine status changed:', data)
    })

    socket.on('job-started', (data: { jobCardId: string; operatorId: string }) => {
      console.log('[Socket] Job started:', data)
    })

    socket.on('job-completed', (data: { jobCardId: string }) => {
      console.log('[Socket] Job completed:', data)
    })

    socket.on('maintenance-ticket-created', (data: { ticketId: string }) => {
      console.log('[Socket] Maintenance ticket created:', data)
    })

    return () => {
      socket.disconnect()
    }
  }, [isAuthenticated, userId, addNotification, setUnreadCount])

  return socketRef.current
}

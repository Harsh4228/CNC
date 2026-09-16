import { useEffect, useRef } from 'react'
import { io, Socket } from 'socket.io-client'
import { useAuthStore } from '@/stores/auth.store'
import { useNotificationsStore } from '@/stores/notifications.store'
import type { Notification } from '@/types'

export function useSocket() {
  const socketRef = useRef<Socket | null>(null)
  const { token, isAuthenticated } = useAuthStore()
  const { addNotification, setUnreadCount } = useNotificationsStore()

  useEffect(() => {
    if (!isAuthenticated || !token) return

    const socketUrl = import.meta.env.VITE_SOCKET_URL || 'http://localhost:4000'

    socketRef.current = io(socketUrl, {
      auth: { token },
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
  }, [isAuthenticated, token, addNotification, setUnreadCount])

  return socketRef.current
}

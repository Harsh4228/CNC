import { Server, Socket } from 'socket.io'
import { verifyAccessToken } from '../utils/jwt'

let ioInstance: Server | null = null

export const initializeSockets = (io: Server): void => {
  ioInstance = io

  io.on('connection', (socket: Socket) => {
    console.log(`[Socket] Client connected: ${socket.id}`)

    // The web client sends its access token in the handshake (and again on every reconnect); the rooms stay
    // joined for the life of the connection, however often the access token is renewed meanwhile
    const authenticate = (token: unknown) => {
      if (typeof token !== 'string' || !token) return
      try {
        const payload = verifyAccessToken(token)
        socket.join(`user:${payload.userId}`)
        socket.join(`role:${payload.role}`)
        socket.emit('authenticated', { userId: payload.userId, role: payload.role })
        console.log(`[Socket] User ${payload.userId} authenticated (${payload.role})`)
      } catch {
        socket.emit('auth-error', { message: 'Invalid token' })
      }
    }
    authenticate((socket.handshake.auth as { token?: unknown } | undefined)?.token)
    socket.on('authenticate', authenticate)

    socket.on('join-dashboard', () => {
      socket.join('dashboard')
      console.log(`[Socket] ${socket.id} joined dashboard room`)
    })

    socket.on('join-shopfloor', () => {
      socket.join('shopfloor')
      console.log(`[Socket] ${socket.id} joined shopfloor room`)
    })

    socket.on('join-maintenance', () => socket.join('maintenance'))

    socket.on('leave-shopfloor', () => socket.leave('shopfloor'))

    socket.on('disconnect', () => console.log(`[Socket] Client disconnected: ${socket.id}`))
  })
}

export const emitToRoom = (room: string, event: string, data: unknown): void => {
  ioInstance?.to(room).emit(event, data)
}

export const emitToUser = (userId: string, event: string, data: unknown): void => {
  ioInstance?.to(`user:${userId}`).emit(event, data)
}

export const emitToRole = (role: string, event: string, data: unknown): void => {
  ioInstance?.to(`role:${role}`).emit(event, data)
}

export const getIO = (): Server | null => ioInstance

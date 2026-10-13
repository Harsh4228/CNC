import { Server, Socket } from 'socket.io'
import type { IncomingMessage } from 'http'
import { verifyAccessToken } from '../utils/jwt'
import { env } from '../config/env'
import { checkAccessToken, type AccessTokenClaims } from '../middleware/auth'
import { onSessionsRevoked } from '../modules/auth/session.service'

let ioInstance: Server | null = null

/** Who the connection belongs to (checked once in the handshake, like an HTTP request). */
interface SocketUser {
  userId: string
  role: string
  /** Login session of a staff token (absent on customer-portal tokens) */
  sid?: string
  portal: boolean
}

/** Live channels for staff screens — refresh signals only; customer-portal logins never join them. */
const STAFF_ROOMS: Record<string, string> = {
  'join-dashboard': 'dashboard',
  'join-shopfloor': 'shopfloor',
  'join-maintenance': 'maintenance',
  'join-production': 'production',
  'join-quality': 'quality',
}

const userOf = (socket: Socket) => (socket.data as { user?: SocketUser }).user

/** The access token of a handshake → its user, or the reason it is refused. */
const identify = async (token: unknown): Promise<SocketUser | string> => {
  if (typeof token !== 'string' || !token) return 'Authentication required'
  let decoded: AccessTokenClaims
  try {
    decoded = verifyAccessToken(token)
  } catch {
    return 'Invalid token'
  }
  const fromToken: SocketUser = { userId: decoded.userId, role: decoded.role, sid: decoded.sid, portal: !decoded.sid }
  try {
    const check = await checkAccessToken(decoded)
    if (!check.ok) return check.message
    // A role change since the token was issued: the session's current role decides the rooms (no TOKEN_STALE
    // round trip here — a refused handshake is not retried by the browser)
    return { ...fromToken, role: check.role }
  } catch (err) {
    // Database unreachable: the token itself is valid and short-lived, and these are only live refresh signals —
    // refusing would leave the tab without live updates until it is reloaded
    console.error('[Socket] Session check failed, accepting the verified token:', err)
    return fromToken
  }
}

/**
 * Browsers always send Origin with a WebSocket upgrade, and CORS does not apply to WebSockets: accept only the
 * web app's origin (CORS_ORIGIN) or the API's own host (same-origin behind a proxy). No Origin = not a browser.
 */
export const socketRequestAllowed = (req: IncomingMessage, cb: (err: string | null | undefined, success: boolean) => void): void => {
  const origin = req.headers.origin
  if (!origin) return cb(null, true)
  const allowed = env.CORS_ORIGIN.split(',').map(o => o.trim())
  let sameHost = false
  try { sameHost = new URL(origin).host === req.headers.host } catch { /* malformed Origin */ }
  cb(null, allowed.includes('*') || allowed.includes(origin) || sameHost)
}

/** Ends the live connections of signed-out sessions (logout elsewhere, deactivation, password reset…). */
const disconnectRevoked = async (e: { userId?: string; sessionId?: string; exceptSessionId?: string }) => {
  if (!ioInstance) return
  if (e.sessionId) {
    ioInstance.in(`session:${e.sessionId}`).disconnectSockets(true)
    return
  }
  if (!e.userId) return
  if (!e.exceptSessionId) {
    disconnectUser(e.userId)
    return
  }
  // "Sign out other devices" / own password change: this device keeps its connection
  const sockets = await ioInstance.in(`user:${e.userId}`).fetchSockets()
  for (const s of sockets) {
    if ((s.data as { user?: SocketUser }).user?.sid !== e.exceptSessionId) s.disconnect(true)
  }
}

export const initializeSockets = (io: Server): void => {
  ioInstance = io

  // The web client sends its access token in the handshake (and again on every reconnect)
  io.use(async (socket, next) => {
    const result = await identify((socket.handshake.auth as { token?: unknown } | undefined)?.token)
    if (typeof result === 'string') {
      next(new Error(result))
      return
    }
    socket.data.user = result
    next()
  })

  onSessionsRevoked((e) => { disconnectRevoked(e).catch(err => console.error('[Socket] Disconnect failed:', err)) })

  io.on('connection', (socket: Socket) => {
    const user = userOf(socket)!
    console.log(`[Socket] Client connected: ${socket.id}`)

    // The rooms stay joined for the life of the connection, however often the access token is renewed meanwhile
    socket.join(`user:${user.userId}`)
    socket.join(`role:${user.role}`)
    if (user.sid) socket.join(`session:${user.sid}`)
    socket.emit('authenticated', { userId: user.userId, role: user.role })
    console.log(`[Socket] User ${user.userId} authenticated (${user.role})`)

    // Older clients re-send their token: accepted only for the same user (the handshake decided who this is)
    socket.on('authenticate', async (token: unknown) => {
      const again = await identify(token)
      if (typeof again === 'string' || again.userId !== user.userId) {
        socket.emit('auth-error', { message: 'Invalid token' })
        return
      }
      socket.emit('authenticated', { userId: user.userId, role: user.role })
    })

    for (const [event, room] of Object.entries(STAFF_ROOMS)) {
      socket.on(event, () => {
        if (user.portal || user.role === 'CUSTOMER') return
        socket.join(room)
        console.log(`[Socket] ${socket.id} joined ${room} room`)
      })
    }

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

/** Closes every live connection of the user (they reconnect only after signing in again). */
export const disconnectUser = (userId: string): void => {
  ioInstance?.in(`user:${userId}`).disconnectSockets(true)
}

export const getIO = (): Server | null => ioInstance

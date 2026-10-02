import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import rateLimit, { ipKeyGenerator } from 'express-rate-limit'
import { createServer } from 'http'
import { Server as SocketIOServer } from 'socket.io'
import path from 'path'
import fs from 'fs'

import { env } from '@/config/env'
import { errorHandler } from '@/middleware/errorHandler'
import routes from '@/modules/router'
import { initializeSockets } from '@/sockets'
import { secretReplacer } from '@/utils/visibility'

const app = express()
const httpServer = createServer(app)

// Last line of defence: password / token hashes are dropped from every JSON response
app.set('json replacer', secretReplacer)

// Socket.io setup
const io = new SocketIOServer(httpServer, {
  cors: {
    origin: env.CORS_ORIGIN,
    methods: ['GET', 'POST'],
  },
})

initializeSockets(io)

// Middleware
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}))

app.use(cors({
  origin: env.CORS_ORIGIN,
  credentials: true,
}))

app.use(morgan(env.NODE_ENV === 'development' ? 'dev' : 'combined'))

app.use(express.json({ limit: '5mb' }))
app.use(express.urlencoded({ extended: true, limit: '5mb' }))

// Rate limiting — login brute-force protection.
// Only FAILED sign-ins count, per username + IP: a successful login never adds up, and one person's typos on a
// shared shop-floor network (many tablets, one IP) do not lock out everyone else.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 10,                 // 10 wrong passwords per username per window
  skipSuccessfulRequests: true,
  keyGenerator: (req) => {
    const login = String(req.body?.username ?? req.body?.email ?? '').trim().toLowerCase()
    return `${ipKeyGenerator(req.ip ?? '')}|${login}`
  },
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many wrong passwords for this username — try again in 15 minutes, or ask HR to set a new password' },
})
// Token refresh runs silently in the background (every tab, about once an hour) and needs a valid refresh
// token anyway — a loose limit only stops floods
const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests, please try again shortly' },
})
app.use('/api/v1/auth/login', loginLimiter)
app.use('/api/v1/auth/refresh', refreshLimiter)

// Static file serving for uploads (multer does not create the folder itself)
fs.mkdirSync(path.resolve(env.UPLOAD_DIR), { recursive: true })
app.use('/uploads', express.static(path.resolve(env.UPLOAD_DIR)))

// API Routes
app.use('/api/v1', routes)

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ success: false, message: 'Route not found' })
})

// Global error handler (must be last)
app.use(errorHandler)

export { app, httpServer, io }

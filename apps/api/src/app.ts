import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import rateLimit from 'express-rate-limit'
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

// Rate limiting — auth endpoints only (login brute-force protection)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,                   // 20 attempts per window
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many attempts, please try again in 15 minutes' },
})
app.use('/api/v1/auth/login', authLimiter)
app.use('/api/v1/auth/refresh', authLimiter)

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

import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import rateLimit from 'express-rate-limit'
import { createServer } from 'http'
import { Server as SocketIOServer } from 'socket.io'
import path from 'path'

import { env } from './config/env'
import { errorHandler } from './middleware/errorHandler'
import routes from './routes'
import { initializeSockets } from './sockets'

const app = express()
const httpServer = createServer(app)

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

// Static file serving for uploads
app.use('/uploads', express.static(path.resolve(env.UPLOAD_DIR)))

// API Routes
app.use('/api/v1', routes)

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ success: false, message: 'Route not found' })
})

// Global error handler (must be last)
app.use(errorHandler)

// Start server
const PORT = env.PORT

httpServer.listen(PORT, () => {
  console.log(`\n CNC MES API Server`)
  console.log(`==================================`)
  console.log(` Environment : ${env.NODE_ENV}`)
  console.log(` Port        : ${PORT}`)
  console.log(` CORS Origin : ${env.CORS_ORIGIN}`)
  console.log(`==================================`)
  console.log(` API Base: http://localhost:${PORT}/api/v1`)
  console.log(` Health  : http://localhost:${PORT}/api/v1/health`)
  console.log(`==================================\n`)
})

// Graceful shutdown
const gracefulShutdown = async (signal: string) => {
  console.log(`\n${signal} received. Shutting down gracefully...`)
  httpServer.close(() => {
    console.log('HTTP server closed.')
    process.exit(0)
  })
  setTimeout(() => {
    console.error('Forced shutdown after timeout')
    process.exit(1)
  }, 10000)
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'))
process.on('SIGINT', () => gracefulShutdown('SIGINT'))

export { app, io }

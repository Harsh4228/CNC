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
import { requireFileAccess } from '@/middleware/auth'
import routes from '@/modules/router'
import { initializeSockets, socketRequestAllowed } from '@/sockets'
import { INLINE_EXTENSIONS } from '@/middleware/upload'
import { loginLookupKey } from '@/modules/auth/accounts'
import { secretReplacer } from '@/utils/visibility'
import { TENANT_HEADER } from '@/platform/tenantMiddleware'
import { normalizeSlug } from '@/platform/registry'

const app = express()
const httpServer = createServer(app)

// Behind a reverse proxy (TRUST_PROXY set): req.ip is the client from X-Forwarded-For — rate limits and the
// session list see real addresses. Unset = as before (the direct peer).
if (env.TRUST_PROXY !== undefined) {
  const v = env.TRUST_PROXY.trim()
  app.set('trust proxy', v === 'true' ? true : v === 'false' ? false : /^\d+$/.test(v) ? Number(v) : v)
}

// Last line of defence: password / token hashes are dropped from every JSON response
app.set('json replacer', secretReplacer)

// CORS_ORIGIN may list several web addresses, comma separated (the socket check reads it the same way)
const origins = env.CORS_ORIGIN.split(',').map(o => o.trim()).filter(Boolean)
const corsOrigin = origins.includes('*') ? '*' : origins.length === 1 ? origins[0] : origins

// Socket.io setup
const io = new SocketIOServer(httpServer, {
  cors: {
    origin: corsOrigin,
    methods: ['GET', 'POST'],
  },
  // CORS does not cover WebSockets: the Origin is checked here (sockets/index.ts)
  allowRequest: socketRequestAllowed,
})

initializeSockets(io)

// Middleware
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}))

app.use(cors({
  origin: corsOrigin,
  credentials: true,
  exposedHeaders: ['X-Server-Time'],
}))

// The server clock on every answer, stamped as the headers go out (after the DB work): tablets count running
// timers on it, not on their own clock (web lib/serverClock.ts)
app.use((_req, res, next) => {
  const writeHead = res.writeHead
  res.writeHead = function (this: typeof res, ...args: unknown[]) {
    if (!res.headersSent) res.setHeader('X-Server-Time', String(Date.now()))
    return (writeHead as (...a: unknown[]) => typeof res).apply(this, args)
  } as typeof res.writeHead
  next()
})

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
  // Same normalisation as the account lookup (auth.service): every spelling that reaches one account shares a key
  keyGenerator: (req) => {
    const login = loginLookupKey(String(req.body?.username || req.body?.email || ''))
    return `${ipKeyGenerator(req.ip ?? '')}|${normalizeSlug(req.headers[TENANT_HEADER])}|${login}`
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
// Many usernames tried from one address: a generous cap (a shop floor of tablets behind one IP stays well under it)
const loginIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,                // 100 wrong passwords per IP per window, whatever the usernames
  skipSuccessfulRequests: true,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ''),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many failed sign-ins from this network — try again in 15 minutes' },
})
app.use('/api/v1/auth/login', loginIpLimiter, loginLimiter)
// A PIN is short: wrong tries are limited per operator + address, and per address whatever the operator
const tabletLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}|${normalizeSlug(req.headers[TENANT_HEADER])}|${String(req.body?.employeeId ?? '')}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many wrong PINs — try again in 15 minutes, or ask HR to set a new PIN' },
})
app.use('/api/v1/auth/tablet/login', loginIpLimiter, tabletLoginLimiter)
// Machine connectors report on every change and as a heartbeat: plenty for a shop of machines behind one address,
// and wrong keys are cut off quickly
const connectorLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}|${normalizeSlug(req.headers[TENANT_HEADER])}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many machine reports from this address — slow the connector down' },
})
const connectorKeyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}|${normalizeSlug(req.headers[TENANT_HEADER])}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many wrong connector keys — check the key on the machine page and try again in 15 minutes' },
})
app.use('/api/v1/machine-connect/signals', connectorLimiter, connectorKeyLimiter)
app.use('/api/v1/auth/refresh', refreshLimiter)
// Forgot / reset password: a few requests per address and login — enough for a person, useless for guessing or
// for flooding someone's inbox
const forgotLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}|${normalizeSlug(req.headers[TENANT_HEADER])}|${loginLookupKey(String(req.body?.login ?? ''))}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests — wait 15 minutes and try again' },
})
const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ''),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many attempts — wait 15 minutes and try again' },
})
app.use('/api/v1/auth/forgot-password', forgotLimiter)
// Codes are 6 digits: few wrong tries per address (the 5-minute sign-in token limits them further)
const mfaLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}|${normalizeSlug(req.headers[TENANT_HEADER])}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many wrong codes — wait 15 minutes and sign in again' },
})
app.use('/api/v1/auth/login/mfa', mfaLimiter)
app.use('/api/v1/auth/mfa', mfaLimiter)
app.use('/api/v1/auth/reset-password', resetLimiter)

// Static file serving for uploads (multer does not create the folder itself)
fs.mkdirSync(path.resolve(env.UPLOAD_DIR), { recursive: true })
// Links stay plain URLs (img / a href / PDF viewer send no token): the files cookie set with every access token
// proves a live staff session (middleware/auth.ts requireFileAccess). Files are only ever data: never sniffed into
// another type, run with no script / no requests (sandbox), and anything but an image or PDF downloads instead of
// opening on the API origin. PDFs keep the default policy — Chrome's PDF viewer refuses sandboxed documents.
app.use('/uploads', requireFileAccess, express.static(path.resolve(env.UPLOAD_DIR), {
  setHeaders: (res, filePath) => {
    const ext = path.extname(filePath).toLowerCase()
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (ext !== '.pdf') res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
    if (!INLINE_EXTENSIONS.includes(ext)) res.setHeader('Content-Disposition', 'attachment')
  },
}))

// API Routes
app.use('/api/v1', routes)

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ success: false, message: 'Route not found' })
})

// Global error handler (must be last)
app.use(errorHandler)

export { app, httpServer, io }

import { env } from '@/config/env'
import { httpServer, io } from '@/app'
import { client } from '@/config/database'
import { syncCatalog } from '@/modules/access/rolePermissions'
import { startTimerJanitor } from '@/modules/production/timerJanitor'

// Start server
const PORT = env.PORT

// Role permissions must be in memory before the first request (new permissions get their defaults here)
await syncCatalog().catch((e) => {
  console.error('Could not load role permissions:', e)
  process.exit(1)
})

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

// Forgotten shop-floor timers are closed at the cap (TIMER_MAX_HOURS) every 5 minutes
const stopTimerJanitor = startTimerJanitor()

// Graceful shutdown
let shuttingDown = false
const gracefulShutdown = async (signal: string) => {
  // A second Ctrl+C / signal while closing must not start a second shutdown
  if (shuttingDown) return
  shuttingDown = true
  console.log(`\n${signal} received. Shutting down gracefully...`)
  setTimeout(() => {
    console.error('Forced shutdown after timeout')
    process.exit(1)
  }, 10000)

  // Background jobs stop before the pool closes under them
  stopTimerJanitor()

  try {
    // Disconnects the sockets and closes the HTTP server it is attached to (waits for open requests)
    await io.close((err) => { if (err) console.error('HTTP server close:', err.message) })
    console.log('HTTP server closed.')
    await client.end({ timeout: 5 })
    console.log('Database pool closed.')
  } catch (e) {
    console.error('Error during shutdown:', e)
    process.exit(1)
  }
  process.exit(0)
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'))
process.on('SIGINT', () => gracefulShutdown('SIGINT'))

// A promise nobody awaited failed: log it and keep serving (one bad request must not take the API down)
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason)
})
// A synchronous throw nobody caught leaves the process in an unknown state: log it and exit (the supervisor restarts)
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err)
  process.exit(1)
})

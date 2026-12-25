import { env } from '@/config/env'
import { httpServer, io } from '@/app'
import { closeDatabases } from '@/config/database'
import '@/modules/access/rolePermissions'   // registers the per-company permission boot step
import { startTimerJanitor } from '@/modules/production/timerJanitor'
import { startSignalSweep } from '@/modules/machineState/sweep'
import { startWhatsAppJobs } from '@/services/whatsappAlerts'
import { startChatQuoteOutbox } from '@/modules/chatQuotes/chatQuotes.service'
import { startChatQuoteCleanup } from '@/modules/chatQuotes/maintenance'
import { startChatQuoteResume } from '@/modules/chatQuotes/resume'
import { migratePlatform, migrateAllTenants } from '@/platform/migrate'
import { recoverInterruptedProvisioning } from '@/platform/tenants.service'
import { recountAllStorage } from '@/platform/storage'

// Start server
const PORT = env.PORT

// Schema first: the platform database, then every company database (a broken one is reported, not fatal).
// Each company loads its roles & permissions on its first request (platform/registry.ts boot).
try {
  await migratePlatform()
  const { total, failed } = await migrateAllTenants()
  console.log(` Migrated platform + ${total} company database(s)${failed.length ? ` — FAILED: ${failed.join(', ')}` : ''}`)
  await recoverInterruptedProvisioning()
} catch (e) {
  console.error('Could not migrate the platform database:', e)
  process.exit(1)
}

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

// Storage used per company, counted again from disk (files from before the running counter, or changed by hand)
recountAllStorage().catch(e => console.error('[storage] recount at start failed:', e))

// Forgotten shop-floor timers are closed at the cap (TIMER_MAX_HOURS) every 5 minutes
const stopTimerJanitor = startTimerJanitor()
// Machine connection: stops without a reason → downtime + operator asked; long alarms → breakdown ticket (every minute)
const stopSignalSweep = startSignalSweep()
// WhatsApp payment reminders and daily summaries (companies with the "whatsapp" module) every 15 minutes
const stopWhatsAppJobs = startWhatsAppJobs()
// Chat quotations: status changes and quotations not yet delivered to the CellMate server are retried every 30 s
const stopChatQuoteOutbox = startChatQuoteOutbox()
const stopChatQuoteCleanup = startChatQuoteCleanup()
// Chat quotations that stopped before they were sent go on by themselves, once, a minute after start
const stopChatQuoteResume = startChatQuoteResume()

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
  stopSignalSweep()
  stopWhatsAppJobs()
  stopChatQuoteOutbox()
  stopChatQuoteCleanup()
  stopChatQuoteResume()

  try {
    // Disconnects the sockets and closes the HTTP server it is attached to (waits for open requests)
    await io.close((err) => { if (err) console.error('HTTP server close:', err.message) })
    console.log('HTTP server closed.')
    await closeDatabases()
    console.log('Database pools closed.')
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

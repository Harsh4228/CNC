import { env } from '@/config/env'
import { httpServer } from '@/app'
import { syncCatalog } from '@/modules/access/access.service'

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

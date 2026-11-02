import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from '../db/schema'
import { env } from './env'
import { withSsl } from './dbSsl'

/** The raw pool — exported so shutdown can close it (client.end). */
export const client = postgres(env.DATABASE_URL, withSsl({
  // Over the server's limit, new connections are refused ("remaining connection slots are reserved") and requests
  // fail; a smaller pool makes them wait a few ms for a free connection instead.
  max: env.DB_POOL_MAX,
  idle_timeout: 30,
  connect_timeout: 10,
  connection: {
    // A runaway query, a lock wait or a transaction left open must not hold a pool connection for ever
    statement_timeout: 60_000,
    lock_timeout: 10_000,
    idle_in_transaction_session_timeout: 60_000,
    // Timestamps are read and written in UTC whatever the server's own zone is (a local IST Postgres included)
    TimeZone: 'UTC',
  },
}))

export const db = drizzle(client, { schema })

export type DB = typeof db

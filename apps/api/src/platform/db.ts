// Connections: one pool for the platform database (DATABASE_URL) and a small pool per company database, opened
// on first use and closed after a while without requests (so many companies do not hold many idle connections).
//
// Company databases live on the same Postgres server as the platform database (TENANT_DATABASE_URL can point
// elsewhere): the URL is the same with the database name replaced by tenants.db_name.
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as tenantSchema from '@/db/schema'
import * as platformSchema from './schema'
import { env } from '@/config/env'
import { withSsl } from '@/config/dbSsl'

const connection = {
  statement_timeout: 60_000,
  lock_timeout: 10_000,
  idle_in_transaction_session_timeout: 60_000,
  // Timestamps are read and written in UTC whatever the server's own zone is
  TimeZone: 'UTC',
}

export const platformClient = postgres(env.DATABASE_URL, withSsl({
  max: env.PLATFORM_DB_POOL_MAX, idle_timeout: 30, connect_timeout: 10, connection,
}))
export const platformDb = drizzle(platformClient, { schema: platformSchema })
export type PlatformDb = typeof platformDb

/** Connection URL of a company database (or of the server's maintenance database "postgres"). */
export const databaseUrl = (dbName: string) => {
  const u = new URL(env.TENANT_DATABASE_URL || env.DATABASE_URL)
  u.pathname = `/${dbName}`
  return u.toString()
}

const makeTenantDb = (client: postgres.Sql) => drizzle(client, { schema: tenantSchema })
export type TenantDb = ReturnType<typeof makeTenantDb>

interface Pool { client: postgres.Sql; db: TenantDb; lastUsed: number }
const pools = new Map<string, Pool>()

/** The drizzle instance of a company database (pool opened on first use). */
export const tenantDbFor = (dbName: string): TenantDb => {
  let pool = pools.get(dbName)
  if (!pool) {
    const client = postgres(databaseUrl(dbName), withSsl({
      max: env.DB_POOL_MAX, idle_timeout: 30, connect_timeout: 10, connection,
    }))
    pool = { client, db: makeTenantDb(client), lastUsed: Date.now() }
    pools.set(dbName, pool)
  }
  pool.lastUsed = Date.now()
  return pool.db
}

/** Closes the pool of one company database (before dropping it, or when it was idle). */
export const closeTenantPool = async (dbName: string) => {
  const pool = pools.get(dbName)
  if (!pool) return
  pools.delete(dbName)
  await pool.client.end({ timeout: 5 }).catch(() => { /* already closed */ })
}

const IDLE_MS = 15 * 60_000
const sweeper = setInterval(() => {
  const now = Date.now()
  for (const [name, pool] of pools) if (now - pool.lastUsed > IDLE_MS) void closeTenantPool(name)
}, 60_000)
sweeper.unref?.()

/** Shutdown: every pool. */
export const closeAllPools = async () => {
  clearInterval(sweeper)
  await Promise.all([...pools.keys()].map(closeTenantPool))
  await platformClient.end({ timeout: 5 })
}

/** A one-off connection (CREATE / DROP DATABASE, migrations) closed by the caller. */
export const singleConnection = (dbName: string) =>
  postgres(databaseUrl(dbName), withSsl({ max: 1, connect_timeout: 10, onnotice: () => { /* quiet */ } }))

/**
 * A connection to a database that is always there, for CREATE / DROP DATABASE: "postgres" on a plain server,
 * "defaultdb" on hosted ones that have no "postgres" (Aiven), else template1. Closed by the caller.
 */
export const maintenanceConnection = async () => {
  for (const name of ['postgres', 'defaultdb', 'template1']) {
    const sql = singleConnection(name)
    try {
      await sql`select 1`
      return sql
    } catch (err) {
      await sql.end({ timeout: 5 }).catch(() => { /* closed */ })
      if ((err as { code?: string }).code !== '3D000') throw err   // only "database does not exist" moves on
    }
  }
  throw new Error('No maintenance database (postgres / defaultdb / template1) on the database server')
}

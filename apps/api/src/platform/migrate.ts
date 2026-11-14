// Schema migrations of the platform database (drizzle-platform/) and of every company database (drizzle/).
// Run at API start-up, when a company is approved, and by `bun run db:migrate`. A Postgres advisory lock per
// database keeps two API processes starting at once from migrating the same database twice.
import * as path from 'path'
import { fileURLToPath } from 'url'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { inArray } from 'drizzle-orm'
import { singleConnection, platformDb } from './db'
import { tenants } from './schema'
import { env } from '@/config/env'

const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const TENANT_MIGRATIONS = path.join(API_ROOT, 'drizzle')
export const PLATFORM_MIGRATIONS = path.join(API_ROOT, 'drizzle-platform')

const platformDbName = () => decodeURIComponent(new URL(env.DATABASE_URL).pathname.replace(/^\//, ''))

/** The platform keeps its history in its own table, so it can never be confused with a company's. */
const PLATFORM_HISTORY = '__platform_migrations'

export const migrateDatabase = async (dbName: string, folder: string, migrationsTable?: string) => {
  const sql = singleConnection(dbName)
  try {
    await sql`select pg_advisory_lock(hashtext(${`cnc-migrate:${dbName}`}))`
    if (migrationsTable === PLATFORM_HISTORY) {
      // DATABASE_URL still pointing at a company database (the single-company setup): stop before adding
      // platform tables to it
      const [r] = await sql`select to_regclass('public.users') is not null as company, to_regclass('public.tenants') is not null as platform`
      if (r.company && !r.platform) {
        throw new Error(
          `DATABASE_URL points to "${dbName}", which holds a company's data. DATABASE_URL must now be the PLATFORM database ` +
          '(e.g. .../cnc_platform). Point it there, run `bun run platform setup`, then register this database with ' +
          `\`bun run platform adopt <code> ${dbName} "<company name>" <e-mail>\`.`,
        )
      }
    }
    await migrate(drizzle(sql), { migrationsFolder: folder, ...(migrationsTable ? { migrationsTable } : {}) })
  } finally {
    await sql.end({ timeout: 5 }).catch(() => { /* closed */ })
  }
}

export const migratePlatform = () => migrateDatabase(platformDbName(), PLATFORM_MIGRATIONS, PLATFORM_HISTORY)

export const migrateTenant = (dbName: string) => migrateDatabase(dbName, TENANT_MIGRATIONS)

/** Every company that has a database (active or suspended — a suspended one may come back). */
export const migrateAllTenants = async () => {
  const rows = await platformDb.select({ slug: tenants.slug, dbName: tenants.dbName }).from(tenants)
    .where(inArray(tenants.status, ['ACTIVE', 'SUSPENDED']))
  const failed: string[] = []
  for (const t of rows) {
    if (!t.dbName) continue
    try {
      await migrateTenant(t.dbName)
    } catch (err) {
      // One broken company database must not keep the others offline: it is reported and its requests fail
      console.error(`[migrate] company ${t.slug} (${t.dbName}) failed:`, err)
      failed.push(t.slug)
    }
  }
  return { total: rows.length, failed }
}

// `db` = the database of the company this request belongs to (platform/context.ts).
//
// Every company has its own Postgres database. Code everywhere keeps importing `db` as before; each access is
// forwarded to the current company's pool (platform/db.ts), so one company's request can never read or write
// another company's data, even through a query that forgets a filter. Outside a company (platform routes,
// start-up) using `db` throws.
import { currentTenant } from '@/platform/context'
import { tenantDbFor, closeAllPools, type TenantDb } from '@/platform/db'

const resolve = (): TenantDb => tenantDbFor(currentTenant().dbName)

export const db: TenantDb = new Proxy({} as TenantDb, {
  get(_target, prop) {
    const real = resolve()
    const value = Reflect.get(real, prop, real)
    return typeof value === 'function' ? value.bind(real) : value
  },
  has(_target, prop) {
    return prop in resolve()
  },
})

export type DB = TenantDb

/** Shutdown: closes the platform pool and every company pool. */
export const closeDatabases = closeAllPools

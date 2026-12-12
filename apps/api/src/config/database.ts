// `db` = the database of the company this request belongs to (platform/context.ts).
//
// Every company has its own Postgres database. Code everywhere keeps importing `db` as before; each access is
// forwarded to the current company's pool (platform/db.ts), so one company's request can never read or write
// another company's data, even through a query that forgets a filter. Outside a company (platform routes,
// start-up) using `db` throws.
import { AsyncLocalStorage } from 'async_hooks'
import { currentTenant } from '@/platform/context'
import { tenantDbFor, closeAllPools, type TenantDb } from '@/platform/db'

// The open transaction of inTransaction(), with the database it belongs to
const scope = new AsyncLocalStorage<{ dbName: string; tx: TenantDb }>()

const resolve = (): TenantDb => {
  const { dbName } = currentTenant()
  const open = scope.getStore()
  // Only ever a transaction of this same company
  return open?.dbName === dbName ? open.tx : tenantDbFor(dbName)
}

/**
 * One transaction around services that use `db` themselves: everything `work` awaits joins it, and an error
 * undoes all of it. Only for awaited work — nothing inside may carry on after it returns.
 */
export const inTransaction = <T>(work: () => Promise<T>): Promise<T> => {
  const { dbName } = currentTenant()
  return resolve().transaction(tx => scope.run({ dbName, tx: tx as unknown as TenantDb }, work))
}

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

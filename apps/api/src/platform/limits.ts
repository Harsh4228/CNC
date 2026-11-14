// Plan limits set by the super admin (Company → Plan): active logins and machines. Checked where they are added
// (and where a login is re-activated), inside the same transaction, so two people adding at once cannot both slip
// past the last free place.
import { and, count, eq, ne, sql } from 'drizzle-orm'
import { users, machines } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import type { Db } from '@/modules/engineering/drawingLinks'
import { currentTenant } from './context'

export const LIMIT_REACHED = 'LIMIT_REACHED'

/** One more active staff login allowed? (customer-portal logins do not count) */
export const assertUserSeat = async (tx: Db) => {
  const max = currentTenant().maxUsers
  if (max == null) return
  // Serialises concurrent additions in this company database for the rest of the transaction
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('limit:users'))`)
  const [{ n }] = await tx.select({ n: count() }).from(users).where(and(eq(users.isActive, true), ne(users.role, 'CUSTOMER')))
  if (Number(n) >= max) {
    throw new AppError(`Your plan allows ${max} active logins and all are in use. Deactivate one, or contact us to add more.`, 402, LIMIT_REACHED)
  }
}

/** One more active machine allowed? */
export const assertMachineSlot = async (tx: Db) => {
  const max = currentTenant().maxMachines
  if (max == null) return
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('limit:machines'))`)
  const [{ n }] = await tx.select({ n: count() }).from(machines).where(eq(machines.isActive, true))
  if (Number(n) >= max) {
    throw new AppError(`Your plan allows ${max} machines and all are in use. Contact us to add more machines.`, 402, LIMIT_REACHED)
  }
}

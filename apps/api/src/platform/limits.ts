// Plan limits set by the super admin (Company → Plan): active logins and machines. Checked where they are added
// (and where a login is re-activated), inside the same transaction, so two people adding at once cannot both slip
// past the last free place.
import { and, count, eq, ne, sql } from 'drizzle-orm'
import { users, machines } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import type { Db } from '@/modules/engineering/drawingLinks'
import { currentTenant } from './context'
import { platformDb } from './db'
import { tenants } from './schema'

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

/**
 * Would uploading `fileSizeBytes` more bytes exceed this company's storage quota?
 * Throws 402 if it would. No-op when no limit is set.
 */
export const assertStorageQuota = (fileSizeBytes: number) => {
  const t = currentTenant()
  if (t.storageLimitGb == null) return
  const limitBytes = t.storageLimitGb * 1024 * 1024 * 1024
  if (t.storageUsedBytes + fileSizeBytes > limitBytes) {
    const usedGb = (t.storageUsedBytes / (1024 * 1024 * 1024)).toFixed(2)
    throw new AppError(
      `Storage limit reached (${usedGb} GB used of ${t.storageLimitGb} GB). Delete files or contact us to upgrade.`,
      402, LIMIT_REACHED,
    )
  }
}

/**
 * Updates the company's running storage total in the platform database.
 * Pass a positive delta when a file is added, negative when deleted.
 * Fire-and-forget: a failed update is logged but never throws — the file operation already happened.
 * `tenantId` is passed by callers that run after the request (a response 'finish' listener), where the request's
 * company context is not guaranteed.
 */
export const trackStorageDelta = async (deltaBytes: number, tenantId: string = currentTenant().id): Promise<void> => {
  if (deltaBytes === 0) return
  try {
    await platformDb
      .update(tenants)
      .set({ storageUsedBytes: sql`greatest(0, storage_used_bytes + ${deltaBytes})` })
      .where(eq(tenants.id, tenantId))
  } catch (e) {
    console.error('[storage] failed to update storage counter', e)
  }
}

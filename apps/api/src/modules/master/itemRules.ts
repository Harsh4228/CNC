// Rules that follow from an item's type (IN_HOUSE vs JOB_WORK), shared by item create / update and quote costing.
import { inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { materials } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import type { ItemType } from './itemCode'

/** Owner a material must have for an item of this type: the shop's own, or the customer's. */
export const OWNER_FOR: Record<ItemType, 'OWN' | 'CUSTOMER'> = { IN_HOUSE: 'OWN', JOB_WORK: 'CUSTOMER' }

/**
 * Every material on the item (raw material and BOM lines) must belong to the right owner: in-house items use the
 * shop's own materials (MI…), job-work items the customer's (MJ…). Mixing would put customer material into the
 * shop's stock value, or charge the customer for steel that is theirs.
 */
export const assertMaterialOwners = async (type: ItemType, materialIds: string[]) => {
  const ids = [...new Set(materialIds)]
  if (!ids.length) return
  const rows = await db.select({ id: materials.id, code: materials.code, ownerType: materials.ownerType })
    .from(materials).where(inArray(materials.id, ids))
  const wrong = rows.filter(m => m.ownerType !== OWNER_FOR[type])
  if (wrong.length) {
    const codes = wrong.map(m => m.code).join(', ')
    throw new AppError(
      type === 'JOB_WORK'
        ? `Job-work items use the customer's material (MJ…) — ${codes} is the shop's own`
        : `In-house items use the shop's own material (MI…) — ${codes} belongs to a customer`,
      422,
    )
  }
}

/** A job-work item is priced on machining + handling only; an in-house item has no handling charge. */
export const normaliseHandling = (type: ItemType, handlingCharge: string | null | undefined) =>
  type === 'JOB_WORK' ? (handlingCharge ?? null) : null

/** Checks and derived fields for a NEW item, shared by "create item" and "create item from drawing". */
export const prepareNewItem = async (
  fields: { itemType: ItemType; customerId?: string | null; handlingCharge?: string | null; rawMaterialId?: string | null },
  bomMaterialIds: string[] = [],
) => {
  if (fields.itemType === 'JOB_WORK' && !fields.customerId) throw new AppError('A job-work item needs its customer', 422)
  const materialIds = [...bomMaterialIds, ...(fields.rawMaterialId ? [fields.rawMaterialId] : [])]
  await assertMaterialOwners(fields.itemType, materialIds)
  return { handlingCharge: normaliseHandling(fields.itemType, fields.handlingCharge) }
}

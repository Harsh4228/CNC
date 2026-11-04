// Rules that follow from an item's type (IN_HOUSE vs JOB_WORK), shared by item create / update and quote costing.
// Materials are a separate master and are NOT tied to the item type: the incoming item itself (bought from a vendor, or
// sent by the customer) is what differs, and it is tracked in item stock (item_lots) with its owner.
import { inArray, and, eq, ne } from 'drizzle-orm'
import { db } from '@/config/database'
import { items } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import type { ItemType } from './itemCode'
import { normaliseStartFrom, type ItemStartFrom } from './itemStart'

/** A job-work item is priced on machining + handling only; an in-house item has no handling charge. */
export const normaliseHandling = (type: ItemType, handlingCharge: string | null | undefined) =>
  type === 'JOB_WORK' ? (handlingCharge ?? null) : null

/** Checks and derived fields for a NEW item, shared by "create item" and "create item from drawing". */
export const prepareNewItem = async (
  fields: { itemType: ItemType; customerId?: string | null; handlingCharge?: string | null; startFrom?: ItemStartFrom | null; boughtPricePerPiece?: string | null },
) => {
  if (fields.itemType === 'JOB_WORK' && !fields.customerId) throw new AppError('A job-work item needs its customer', 422)
  return {
    handlingCharge: normaliseHandling(fields.itemType, fields.handlingCharge),
    ...normaliseStartFrom(fields.itemType, fields.startFrom, fields.boughtPricePerPiece),
  }
}

/**
 * A job-work item belongs to ONE customer: it cannot be quoted or ordered for another. In-house items are not tied to a
 * customer, so any number of customers can buy them.
 */
export const assertItemsForCustomer = async (itemIds: string[], customerId: string) => {
  const ids = [...new Set(itemIds)]
  if (!ids.length) return
  const wrong = await db.select({ code: items.code }).from(items)
    .where(and(inArray(items.id, ids), eq(items.itemType, 'JOB_WORK'), ne(items.customerId, customerId)))
  if (wrong.length) {
    throw new AppError(`${wrong.map(w => w.code).join(', ')} is a job-work item of another customer — it cannot be used for this customer`, 422)
  }
}

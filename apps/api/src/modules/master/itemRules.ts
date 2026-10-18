// Rules that follow from an item's type (IN_HOUSE vs JOB_WORK), shared by item create / update and quote costing.
// Materials are a separate master and are NOT tied to the item type: the incoming item itself (bought from a vendor, or
// sent by the customer) is what differs, and it is tracked in item stock (item_lots) with its owner.
import { AppError } from '@/middleware/errorHandler'
import type { ItemType } from './itemCode'

/** A job-work item is priced on machining + handling only; an in-house item has no handling charge. */
export const normaliseHandling = (type: ItemType, handlingCharge: string | null | undefined) =>
  type === 'JOB_WORK' ? (handlingCharge ?? null) : null

/** Checks and derived fields for a NEW item, shared by "create item" and "create item from drawing". */
export const prepareNewItem = async (
  fields: { itemType: ItemType; customerId?: string | null; handlingCharge?: string | null },
) => {
  if (fields.itemType === 'JOB_WORK' && !fields.customerId) throw new AppError('A job-work item needs its customer', 422)
  return { handlingCharge: normaliseHandling(fields.itemType, fields.handlingCharge) }
}

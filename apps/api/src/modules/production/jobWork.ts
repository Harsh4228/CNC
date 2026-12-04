// Job-work challans for outsourced steps (GST s.143, rules 45 and 55). Called from the task send / receive actions
// inside their transaction, so a challan exists exactly when pieces really left, and receipts follow the pieces.
//
// - Send: one challan per send. Our number (typed, or the next JW-… when left blank) must be unique.
//   Value per piece = the sales order rate of the work order's line, else the item's latest invoiced rate, else 0
//   (shown as "set the value" on the challan screen; it can be corrected while the challan is open).
// - Receive: OK and rejected pieces are booked on the task's open challans, oldest first. A challan whose pieces
//   are all back closes. Pieces sent before challans were recorded have no challan and are skipped.
// - Inputs not back within 1 year count as supplied (s.143(3)): the pending list warns from 300 days.
import { and, asc, desc, eq } from 'drizzle-orm'
import { jobWorkChallans, jobWorkReceipts, items, workOrders, soItems, invoiceItems, invoices } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { generateNumber } from '@/utils/numberSequence'
import type { Db } from '@/modules/engineering/drawingLinks'

const round3 = (v: number) => Math.round(v * 1000) / 1000
export const DEEMED_SUPPLY_DAYS = 365
export const WARN_AFTER_DAYS = 300

export interface OpenChallan { id: string; open: number }

/** Spread received pieces over open challans, oldest first. `unbooked` = pieces no challan was waiting for. */
export const allocateReceipt = (challans: OpenChallan[], ok: number, rejected: number) => {
  const out: { challanId: string; ok: number; rejected: number }[] = []
  let okLeft = ok
  let rejLeft = rejected
  for (const c of challans) {
    let room = c.open
    if (room <= 0) continue
    const takeOk = Math.min(room, okLeft)
    room = round3(room - takeOk)
    const takeRej = Math.min(room, rejLeft)
    okLeft = round3(okLeft - takeOk)
    rejLeft = round3(rejLeft - takeRej)
    if (takeOk > 0 || takeRej > 0) out.push({ challanId: c.id, ok: takeOk, rejected: takeRej })
    if (okLeft <= 0 && rejLeft <= 0) break
  }
  return { bookings: out, unbooked: round3(okLeft + rejLeft) }
}

/** Days the goods have been with the job worker, and whether the 1-year limit is near or passed */
export const ageAtVendor = (challanDate: Date, now: Date) => {
  const days = Math.floor((now.getTime() - challanDate.getTime()) / 86_400_000)
  return { days, warning: days >= WARN_AFTER_DAYS, overdue: days >= DEEMED_SUPPLY_DAYS }
}

/** Taxable value per piece for the challan: the order's rate, else the last invoiced rate, else 0 */
export const valuePerPiece = async (tx: Db, woId: string, itemId: string) => {
  const [wo] = await tx.select({ price: soItems.unitPrice }).from(workOrders)
    .leftJoin(soItems, eq(workOrders.soItemId, soItems.id)).where(eq(workOrders.id, woId)).limit(1)
  if (wo?.price && Number(wo.price) > 0) return Number(wo.price)
  const [last] = await tx.select({ price: invoiceItems.unitPrice }).from(invoiceItems)
    .innerJoin(invoices, eq(invoiceItems.invoiceId, invoices.id))
    .where(and(eq(invoiceItems.itemId, itemId)))
    .orderBy(desc(invoices.invoiceDate)).limit(1)
  return last?.price ? Number(last.price) : 0
}

export interface SendChallanInput {
  taskId: string
  woId: string
  jobCardId: string
  vendorId: string
  process: string | null
  qty: number
  challanNo?: string | null
  expectedReturn: Date | null
  userId: string | null
  at: Date
}

/** Records the delivery challan of one send. Returns its number. */
export const createChallanOnSend = async (tx: Db, s: SendChallanInput) => {
  const [wo] = await tx.select({ itemId: workOrders.itemId, hsnCode: items.hsnCode, unit: items.unit })
    .from(workOrders).innerJoin(items, eq(workOrders.itemId, items.id)).where(eq(workOrders.id, s.woId)).limit(1)
  if (!wo) throw new AppError('Work order not found', 404)
  const typed = s.challanNo?.trim()
  if (typed) {
    const [used] = await tx.select({ id: jobWorkChallans.id }).from(jobWorkChallans).where(eq(jobWorkChallans.challanNo, typed)).limit(1)
    if (used) throw new AppError(`Challan no. ${typed} is already used — leave it blank to get the next number`, 409)
  }
  const challanNo = typed || await generateNumber('JOB_WORK_CHALLAN', tx)
  await tx.insert(jobWorkChallans).values({
    challanNo, challanDate: s.at, vendorId: s.vendorId, taskId: s.taskId, woId: s.woId, jobCardId: s.jobCardId,
    itemId: wo.itemId, process: s.process, hsnCode: wo.hsnCode, unit: /^pcs?$/i.test(wo.unit ?? '') ? 'NOS' : (wo.unit ?? 'NOS').toUpperCase(),
    qtySent: String(s.qty), valuePerPiece: (await valuePerPiece(tx, s.woId, wo.itemId)).toFixed(2),
    expectedReturn: s.expectedReturn, createdBy: s.userId,
  })
  return challanNo
}

/** Books pieces back from the vendor on the task's open challans (oldest first); closes the ones that are complete. */
export const bookReceiptOnChallans = async (tx: Db, r: { taskId: string; ok: number; rejected: number; at: Date; userId: string | null }) => {
  const open = await tx.select({ id: jobWorkChallans.id, sent: jobWorkChallans.qtySent, received: jobWorkChallans.qtyReceived, rejected: jobWorkChallans.qtyRejected })
    .from(jobWorkChallans)
    .where(and(eq(jobWorkChallans.taskId, r.taskId), eq(jobWorkChallans.status, 'OPEN')))
    .orderBy(asc(jobWorkChallans.challanDate), asc(jobWorkChallans.createdAt))
    .for('update')
  const { bookings, unbooked } = allocateReceipt(
    open.map(c => ({ id: c.id, open: round3(Number(c.sent) - Number(c.received) - Number(c.rejected)) })), r.ok, r.rejected)
  for (const b of bookings) {
    const c = open.find(x => x.id === b.challanId)!
    const received = round3(Number(c.received) + b.ok)
    const rejected = round3(Number(c.rejected) + b.rejected)
    const done = received + rejected >= Number(c.sent) - 1e-9
    await tx.update(jobWorkChallans).set({
      qtyReceived: String(received), qtyRejected: String(rejected),
      ...(done ? { status: 'CLOSED' as const, closedAt: r.at } : {}),
    }).where(eq(jobWorkChallans.id, c.id))
    await tx.insert(jobWorkReceipts).values({ challanId: c.id, receivedAt: r.at, okQty: String(b.ok), rejectedQty: String(b.rejected), createdBy: r.userId })
  }
  return { unbooked }
}

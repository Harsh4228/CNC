// A sales order's status follows what happened to it: work started → everything dispatched → everything invoiced.
// A person only ever cancels or closes it. Called in the same transaction as the event that moves it.
import { and, eq, inArray, ne } from 'drizzle-orm'
import { db } from '@/config/database'
import { dispatchNotes, invoices, salesOrders, soItems, workOrders } from '@/db/schema'

type Db = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]
export type SoStatus = typeof salesOrders.$inferSelect['status']

/** Pure rule. Cancelled and closed are final. A dispatch moves the order back if it is not fully invoiced any more. */
export const nextSoStatus = (s: {
  current: SoStatus
  lines: { qty: number; dispatched: number }[]
  workStarted: boolean
  anyDispatchNotInvoiced: boolean
}): SoStatus => {
  if (s.current === 'CANCELLED' || s.current === 'CLOSED') return s.current
  const allDispatched = s.lines.length > 0 && s.lines.every(l => l.dispatched + 1e-9 >= l.qty)
  if (allDispatched) return s.anyDispatchNotInvoiced ? 'DISPATCHED' : 'INVOICED'
  const anyDispatched = s.lines.some(l => l.dispatched > 0)
  return s.workStarted || anyDispatched ? 'IN_PROGRESS' : 'OPEN'
}

export const syncSalesOrderStatus = async (tx: Db, soId: string | null | undefined) => {
  if (!soId) return
  const [so] = await tx.select({ status: salesOrders.status }).from(salesOrders).where(eq(salesOrders.id, soId)).limit(1)
  if (!so) return
  const lines = await tx.select({ qty: soItems.qty, dispatched: soItems.qtyDispatched }).from(soItems).where(eq(soItems.soId, soId))
  const started = await tx.select({ id: workOrders.id }).from(workOrders)
    .where(and(eq(workOrders.soId, soId), inArray(workOrders.status, ['RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED']))).limit(1)
  const notes = await tx.select({ id: dispatchNotes.id }).from(dispatchNotes)
    .where(and(eq(dispatchNotes.soId, soId), inArray(dispatchNotes.status, ['DISPATCHED', 'DELIVERED'])))
  const billed = notes.length
    ? await tx.select({ dnId: invoices.dnId }).from(invoices)
      .where(and(inArray(invoices.dnId, notes.map(n => n.id)), ne(invoices.status, 'CANCELLED')))
    : []
  const billedIds = new Set(billed.map(b => b.dnId))
  const next = nextSoStatus({
    current: so.status,
    lines: lines.map(l => ({ qty: Number(l.qty), dispatched: Number(l.dispatched ?? 0) })),
    workStarted: started.length > 0,
    anyDispatchNotInvoiced: notes.some(n => !billedIds.has(n.id)),
  })
  if (next !== so.status) await tx.update(salesOrders).set({ status: next }).where(eq(salesOrders.id, soId))
}

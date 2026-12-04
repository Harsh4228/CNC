// What happens to a purchase order after it is sent:
//   - part deliveries: each receipt adds to the line's received quantity; the rest stays pending;
//   - the vendor will not send the rest / it is not needed any more: the line (or the whole PO) is CLOSED SHORT with a
//     reason — the quantity not supplied is kept on the line, pending becomes 0;
//   - more is needed, or a rate changes: the PO is AMENDED (Rev 1, 2 …): quantity, rate, GST of a line, or new lines,
//     each change kept with its reason (po_amendments);
//   - the vendor sends more than is pending: up to the company's tolerance it is accepted; above it only with
//     approval (procurement.approve) — otherwise receive the pending quantity, or amend the PO first.
// Pending of a line = ordered − received − closed short (never below 0). Status: every line done (received + closed
// short ≥ ordered) → RECEIVED, or CLOSED when anything was closed short; something received → PARTIAL; else SENT.
import { Request, Response, NextFunction } from 'express'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/config/database'
import { poAmendments, poItems, purchaseOrders } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { auditSafely } from '@/modules/auth/audit'
import { rulesOf } from '@/services/companySettings'
import { hasPermission } from '@/modules/access/rolePermissions'
import { getPoHeader, recalcPoTotal, toItemRow, assertPoLinesWhole, round3, type Tx } from './procurement.helpers'
import { poItemSchema } from './procurement.validation'

const n = (v: unknown) => Number(v ?? 0) || 0

/** What still has to come on a line */
export const pendingOf = (l: { qty: unknown; qtyReceived: unknown; qtyShortClosed: unknown }) =>
  round3(Math.max(n(l.qty) - n(l.qtyReceived) - n(l.qtyShortClosed), 0))

/** A line is done when everything ordered was received or closed short */
const lineDone = (l: { qty: unknown; qtyReceived: unknown; qtyShortClosed: unknown }) => n(l.qtyReceived) + n(l.qtyShortClosed) >= n(l.qty) - 1e-9

/** The status a PO's lines put it in (see the header) */
export const statusOfLines = (lines: { qty: unknown; qtyReceived: unknown; qtyShortClosed: unknown }[]) => {
  if (lines.length && lines.every(lineDone)) return lines.some(l => n(l.qtyShortClosed) > 0) ? 'CLOSED' as const : 'RECEIVED' as const
  return lines.some(l => n(l.qtyReceived) > 0) ? 'PARTIAL' as const : 'SENT' as const
}

/** Sets the PO's status from its lines (after a receipt, a short close or an amendment) */
export const refreshPoStatus = async (tx: Tx, poId: string) => {
  const lines = await tx.select({ qty: poItems.qty, qtyReceived: poItems.qtyReceived, qtyShortClosed: poItems.qtyShortClosed })
    .from(poItems).where(eq(poItems.poId, poId))
  const status = statusOfLines(lines)
  await tx.update(purchaseOrders).set({ status }).where(eq(purchaseOrders.id, poId))
  return status
}

/**
 * Quantity received above what is pending: the part within the tolerance (% of the ordered quantity) is fine, more
 * needs approval. Returns the excess and whether it is over the tolerance.
 */
export const excessOf = (received: number, pending: number, ordered: number, tolerancePct: number) => {
  const excess = round3(Math.max(received - pending, 0))
  const allowed = round3(ordered * tolerancePct / 100)
  return { excess, allowed, overTolerance: excess > allowed + 1e-9 }
}

export const overReceiptTolerance = async (exec: Tx | typeof db = db) => (await rulesOf('purchase', exec)).overReceiptTolerancePct ?? 0

/** May this role accept more than the tolerance? */
export const mayAcceptExcess = (role?: string | null) => hasPermission(role, 'procurement.approve')

// ── Close short ──────────────────────────────────────────────────────────────

export const closePoSchema = z.object({
  /** Why the rest will not come — required when anything is still pending */
  reason: z.preprocess(v => (v === '' ? undefined : v), z.string().trim().max(500).optional()),
  /** Only these lines; none = every line of the PO */
  poItemIds: z.array(z.string().uuid()).max(500).optional(),
}).strict()

// ── Amend ────────────────────────────────────────────────────────────────────

export const amendPoSchema = z.object({
  reason: z.string().trim().min(1, 'Say why the PO is changed').max(500),
  lines: z.array(z.object({
    poItemId: z.string().uuid(),
    qty: z.coerce.number().positive('Quantity must be more than 0').max(1e9).optional(),
    unitPrice: z.coerce.number().min(0).max(1e9).optional(),
    taxPct: z.coerce.number().min(0).max(100).optional(),
  }).strict()).max(500).default([]),
  /** New lines, as on a new PO */
  add: z.array(poItemSchema).max(100).default([]),
}).strict().refine(a => a.lines.length > 0 || a.add.length > 0, 'Change a line or add one')

type AmendInput = z.infer<typeof amendPoSchema>

const lineLabel = (i: number) => `Line ${i + 1}`

export const poChangesController = {
  /** POST /purchase-orders/:id/close — close the whole PO, or some lines, short (the rest will not come) */
  close: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const poId = req.params.id
      const { reason, poItemIds } = req.body as z.infer<typeof closePoSchema>
      const result = await db.transaction(async (tx) => {
        const [po] = await tx.select({ id: purchaseOrders.id, poNo: purchaseOrders.poNo, status: purchaseOrders.status })
          .from(purchaseOrders).where(eq(purchaseOrders.id, poId)).for('update').limit(1)
        if (!po) throw new AppError('Purchase order not found', 404)
        if (po.status === 'DRAFT') throw new AppError('A draft PO is not sent yet — cancel it instead', 400)
        if (po.status === 'CANCELLED' || po.status === 'CLOSED') throw new AppError(`This PO is already ${po.status.toLowerCase()}`, 400)
        const lines = await tx.select().from(poItems).where(eq(poItems.poId, poId))
        const targets = poItemIds?.length ? lines.filter(l => poItemIds.includes(l.id)) : lines
        if (poItemIds?.length && targets.length !== new Set(poItemIds).size) throw new AppError('A line does not belong to this PO', 400)
        const open = targets.filter(l => pendingOf(l) > 0)
        if (open.length && !reason) throw new AppError('Say why the rest will not come (e.g. vendor cannot supply, no longer needed)', 422)
        for (const l of open) {
          await tx.update(poItems).set({
            qtyShortClosed: String(round3(n(l.qtyShortClosed) + pendingOf(l))), shortCloseReason: reason ?? null,
          }).where(eq(poItems.id, l.id))
        }
        let status = await refreshPoStatus(tx, poId)
        // The whole PO closed with nothing short (all received): it is closed as finished
        if (!poItemIds?.length && status === 'RECEIVED') {
          await tx.update(purchaseOrders).set({ status: 'CLOSED' }).where(eq(purchaseOrders.id, poId))
          status = 'CLOSED'
        }
        if (status === 'CLOSED' && reason) await tx.update(purchaseOrders).set({ closeReason: reason }).where(eq(purchaseOrders.id, poId))
        return { poNo: po.poNo, status, closedLines: open.length, shortQty: round3(open.reduce((s, l) => s + pendingOf(l), 0)) }
      })
      await auditSafely({
        userId: req.user?.userId, action: 'PO_CLOSED_SHORT', entityType: 'purchase_order', entityId: poId,
        newValues: { ...result, reason, poItemIds }, ipAddress: req.ip ?? null,
      })
      success(res, result, result.closedLines
        ? `${result.closedLines} line${result.closedLines === 1 ? '' : 's'} closed short (${result.shortQty} not to come) — PO is ${result.status}`
        : `PO is ${result.status}`)
    } catch (err) { next(err) }
  },

  /** POST /purchase-orders/:id/amend — change a sent PO: quantity / rate / GST of lines, new lines (Rev 1, 2 …) */
  amend: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const poId = req.params.id
      const data = req.body as AmendInput
      await assertPoLinesWhole(data.add)
      const result = await db.transaction(async (tx) => {
        const [po] = await tx.select({ id: purchaseOrders.id, poNo: purchaseOrders.poNo, status: purchaseOrders.status, amendmentNo: purchaseOrders.amendmentNo })
          .from(purchaseOrders).where(eq(purchaseOrders.id, poId)).for('update').limit(1)
        if (!po) throw new AppError('Purchase order not found', 404)
        if (po.status === 'DRAFT') throw new AppError('A draft PO is edited directly — amend it after sending', 400)
        if (po.status === 'CANCELLED' || po.status === 'CLOSED') throw new AppError(`A ${po.status.toLowerCase()} PO cannot be amended`, 400)
        const all = await tx.select().from(poItems).where(eq(poItems.poId, poId))
        // Pieces stay whole numbers (bought items, materials counted in pcs)
        await assertPoLinesWhole(data.lines.filter(c => c.qty !== undefined).map(c => {
          const l = all.find(x => x.id === c.poItemId)
          return { materialId: l?.materialId ?? null, itemId: l?.itemId ?? null, qty: c.qty! }
        }))
        const changes: { line: string; field: string; before: unknown; after: unknown }[] = []
        for (const c of data.lines) {
          const idx = all.findIndex(l => l.id === c.poItemId)
          if (idx < 0) throw new AppError('A line does not belong to this PO', 400)
          const l = all[idx]
          const set: Partial<typeof poItems.$inferInsert> = {}
          if (c.qty !== undefined && round3(c.qty) !== round3(n(l.qty))) {
            const floor = round3(n(l.qtyReceived) + n(l.qtyShortClosed))
            if (c.qty < floor - 1e-9) throw new AppError(`${lineLabel(idx)}: ${floor} already received / closed — the quantity cannot be less`, 422)
            set.qty = String(c.qty)
            changes.push({ line: lineLabel(idx), field: 'qty', before: n(l.qty), after: c.qty })
          }
          if (c.unitPrice !== undefined && c.unitPrice !== n(l.unitPrice)) {
            set.unitPrice = String(c.unitPrice)
            changes.push({ line: lineLabel(idx), field: 'rate', before: n(l.unitPrice), after: c.unitPrice })
          }
          if (c.taxPct !== undefined && c.taxPct !== n(l.taxPct)) {
            set.taxPct = String(c.taxPct)
            changes.push({ line: lineLabel(idx), field: 'GST %', before: n(l.taxPct), after: c.taxPct })
          }
          if (Object.keys(set).length) await tx.update(poItems).set(set).where(eq(poItems.id, l.id))
        }
        if (data.add.length) {
          await tx.insert(poItems).values(data.add.map(i => toItemRow(poId, i)))
          data.add.forEach((i, k) => changes.push({ line: lineLabel(all.length + k), field: 'added', before: null, after: { qty: Number(i.qty), rate: Number(i.unitPrice) } }))
        }
        if (!changes.length) throw new AppError('Nothing changed', 422)
        const amendmentNo = po.amendmentNo + 1
        await tx.insert(poAmendments).values({ poId, amendmentNo, reason: data.reason, changes, createdBy: req.user?.userId ?? null })
        await tx.update(purchaseOrders).set({ amendmentNo }).where(eq(purchaseOrders.id, poId))
        await recalcPoTotal(tx, poId)
        const status = await refreshPoStatus(tx, poId)
        return { poNo: po.poNo, amendmentNo, status, changes: changes.length }
      })
      await auditSafely({
        userId: req.user?.userId, action: 'PO_AMENDED', entityType: 'purchase_order', entityId: poId,
        newValues: { ...result, reason: data.reason }, ipAddress: req.ip ?? null,
      })
      success(res, result, `PO ${result.poNo} amended — Rev ${result.amendmentNo}. Print it again for the vendor.`)
    } catch (err) { next(err) }
  },
}

/** The amendments of a PO, newest first (PO page) */
export const amendmentsOf = (poId: string) =>
  db.select().from(poAmendments).where(eq(poAmendments.poId, poId)).orderBy(sql`${poAmendments.amendmentNo} desc`)

/** Lines of a PO by id, locked for a receipt (pending and ordered quantity) */
export const linesForReceipt = (tx: Tx, poId: string, ids: string[]) =>
  tx.select({ id: poItems.id, qty: poItems.qty, qtyReceived: poItems.qtyReceived, qtyShortClosed: poItems.qtyShortClosed })
    .from(poItems).where(and(eq(poItems.poId, poId), inArray(poItems.id, ids))).for('update')

/** At a receipt: more came than was pending and the PO is raised to cover it — one amendment (Rev n) for the lines */
export const raisePoForExcess = async (tx: Tx, poId: string, extra: [string, number][], grnNo: string, userId: string | null) => {
  const [po] = await tx.select({ amendmentNo: purchaseOrders.amendmentNo }).from(purchaseOrders).where(eq(purchaseOrders.id, poId)).for('update').limit(1)
  const all = await tx.select({ id: poItems.id, qty: poItems.qty }).from(poItems).where(eq(poItems.poId, poId)).orderBy(poItems.id)
  const changes: { line: string; field: string; before: unknown; after: unknown }[] = []
  for (const [id, e] of extra) {
    const l = all.find(x => x.id === id)
    if (!l) continue
    const after = round3(n(l.qty) + e)
    await tx.update(poItems).set({ qty: String(after) }).where(eq(poItems.id, id))
    changes.push({ line: `Line ${all.indexOf(l) + 1}`, field: 'qty', before: n(l.qty), after })
  }
  if (!changes.length) return
  const amendmentNo = (po?.amendmentNo ?? 0) + 1
  await tx.insert(poAmendments).values({ poId, amendmentNo, reason: `Vendor sent more — received on ${grnNo}`, changes, createdBy: userId })
  await tx.update(purchaseOrders).set({ amendmentNo }).where(eq(purchaseOrders.id, poId))
  await recalcPoTotal(tx, poId)
}

/** At a receipt: these lines' pending quantity will not come — closed short with the reason. Returns lines closed. */
export const closeLinesShort = async (tx: Tx, poId: string, ids: string[], reason: string) => {
  const lines = await tx.select().from(poItems).where(and(eq(poItems.poId, poId), inArray(poItems.id, ids))).for('update')
  if (lines.length !== new Set(ids).size) throw new AppError('A line to close does not belong to this PO', 400)
  let closed = 0
  for (const l of lines) {
    const p = pendingOf(l)
    if (p <= 0) continue
    await tx.update(poItems).set({ qtyShortClosed: String(round3(n(l.qtyShortClosed) + p)), shortCloseReason: reason }).where(eq(poItems.id, l.id))
    closed++
  }
  if (closed) {
    const [left] = await tx.select({ n: sql<number>`count(*)::int` }).from(poItems)
      .where(and(eq(poItems.poId, poId), sql`${poItems.qty} - ${poItems.qtyReceived} - ${poItems.qtyShortClosed} > 0`))
    if (!left?.n) await tx.update(purchaseOrders).set({ closeReason: reason }).where(eq(purchaseOrders.id, poId))
  }
  return closed
}

// Job work without a sales order: the customer sent their material on a challan, we machined it, and there is no
// order in the software to dispatch or bill against.
//
// - Dispatch: the finished goods of the customer's job-work items whose batches have no order become a job-work
//   sales order in one step (quantity and rate per item, the customer's challans as the reference). Its batches
//   are linked to it, and the normal dispatch note → invoice → e-way bill flow follows.
// - Billing pieces returned part-way (return challan): one invoice for the work done, a rate per stage. The work
//   order's own order line is used when there is one; otherwise a job-work order is made for the bill only (the
//   pieces already left on the return challan, so its quantity counts as delivered).
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { items, invoiceItems, invoices, materialReturnLines, materialReturns, materials, salesOrders, soItems, vendors, workOrders } from '@/db/schema'
import { workOrderTimeAnalysis } from '@/modules/shopfloor/pieceTracking'
import { getCostingSettings } from '@/services/costingSettings'
import { AppError } from '@/middleware/errorHandler'
import { generateNumber } from '@/utils/numberSequence'
import { getHsnDefaults, hsnFor } from '@/services/hsnDefaults'
import { rulesOf } from '@/services/companySettings'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import { syncSalesOrderStatus } from '@/modules/sales/salesOrderStatus'
import type { Db } from '@/modules/engineering/drawingLinks'
import { computeInvoiceTotals } from './invoiceTotals'
import { gstColumns } from './controllers/invoice.controller'
import { money, round } from './dispatch.helpers'

const DAY_MS = 86_400_000

/** Batches of this customer's material with no order: the item is theirs, or their lots were issued to it */
const customerWoSql = (customerId: string) => sql`(
  ${items.customerId} = ${customerId}
  or exists (select 1 from item_issues ii join item_lots l on l.id = ii.lot_id where ii.wo_id = ${workOrders.id} and l.customer_id = ${customerId}))`

/** Last invoiced rate of an item (not cancelled), as the suggested job-work rate */
const lastRateSql = sql<number | null>`(select ii.unit_price::float from invoice_items ii join invoices inv on inv.id = ii.invoice_id
  where ii.item_id = ${items.id} and inv.status <> 'CANCELLED' order by inv.invoice_date desc, inv.created_at desc limit 1)`

/** GET /dispatch/job-work/ready?customerId= — the customer's finished goods with no order, per item */
export const jobWorkReady = async (customerId: string) => {
  const rows = await db.select({
    itemId: items.id, code: items.code, name: items.name, unit: items.unit,
    qty: sql<number>`sum(fg.qty)::float`,
    lastRate: lastRateSql,
    inwardChallans: sql<string | null>`(select string_agg(distinct r.challan_no, ', ') from item_issues ii join item_lots l on l.id = ii.lot_id
      join item_receipts r on r.id = l.receipt_id join work_orders w2 on w2.id = ii.wo_id
      where w2.item_id = ${items.id} and w2.so_id is null and l.customer_id = ${customerId})`,
  })
    .from(sql`finished_goods fg`)
    .innerJoin(workOrders, sql`${workOrders.id} = fg.wo_id`)
    .innerJoin(items, eq(workOrders.itemId, items.id))
    .where(and(sql`fg.status = 'AVAILABLE'`, isNull(workOrders.soId), eq(items.itemType, 'JOB_WORK'), customerWoSql(customerId)))
    .groupBy(items.id)
    .orderBy(items.code)
  return rows
}

/** A job-work sales order for a customer: lines, status, and the open batches of those items linked to it */
export const makeOrder = async (tx: Db, o: { customerId: string; customerPoNo: string | null; notes: string; lines: { itemId: string; qty: number; unitPrice: number; delivered?: boolean }[]; userId: string | null }) => {
  const soNo = await generateNumber('SALES_ORDER', tx)
  const [so] = await tx.insert(salesOrders).values({
    soNo, customerId: o.customerId, customerPoNo: o.customerPoNo, soDate: new Date(), status: 'OPEN', notes: o.notes, createdBy: o.userId,
  }).returning({ id: salesOrders.id, soNo: salesOrders.soNo })
  const lines = []
  for (const l of o.lines) {
    const [line] = await tx.insert(soItems).values({
      soId: so.id, itemId: l.itemId, qty: String(l.qty), unitPrice: String(l.unitPrice), qtyDispatched: l.delivered ? String(l.qty) : '0',
    }).returning({ id: soItems.id, itemId: soItems.itemId })
    lines.push(line)
  }
  return { so, lines }
}

/** POST /dispatch/job-work/orders — the order the customer's finished goods go out on */
export const createJobWorkOrder = async (input: { customerId: string; customerPoNo?: string | null; lines: { itemId: string; qty: number; unitPrice: number }[] }, userId: string | null) => {
  const ready = await jobWorkReady(input.customerId)
  for (const l of input.lines) {
    const r = ready.find(x => x.itemId === l.itemId)
    if (!r) throw new AppError('That item has no finished goods of this customer waiting without an order', 422)
    if (l.qty > r.qty + 1e-9) throw new AppError(`${r.code}: only ${r.qty} are in finished goods without an order`, 422)
  }
  const [cust] = await db.select({ id: vendors.id }).from(vendors).where(eq(vendors.id, input.customerId)).limit(1)
  if (!cust) throw new AppError('Customer not found', 404)
  const challans = [...new Set(ready.filter(r => input.lines.some(l => l.itemId === r.itemId)).flatMap(r => (r.inwardChallans ?? '').split(', ').filter(Boolean)))]
  return db.transaction(async (tx) => {
    const { so, lines } = await makeOrder(tx, {
      customerId: input.customerId, userId, lines: input.lines,
      customerPoNo: input.customerPoNo?.trim() || (challans.length ? `Challan ${challans.join(', ')}`.slice(0, 100) : null),
      notes: 'Job work — order made at dispatch from the customer\'s finished goods (no order was entered)',
    })
    // The batches that made these goods now belong to the order (their finished goods dispatch against it)
    for (const line of lines) {
      const wos = await tx.select({ id: workOrders.id }).from(workOrders).innerJoin(items, eq(workOrders.itemId, items.id))
        .where(and(eq(workOrders.itemId, line.itemId), isNull(workOrders.soId), customerWoSql(input.customerId)))
      if (wos.length) await tx.update(workOrders).set({ soId: so.id, soItemId: line.id }).where(inArray(workOrders.id, wos.map(w => w.id)))
    }
    await syncSalesOrderStatus(tx, so.id)
    return so
  })
}

/** POST /dispatch/invoices/from-return/:id — the bill for the work done on pieces returned part-way */
export interface BillInput { rates: { stage: string; unitPrice: number }[]; taxPct?: number | null; invoiceDate?: Date | null; notes?: string | null }
export const billReturn = (returnId: string, input: BillInput, userId: string | null) =>
  db.transaction(tx => billReturnTx(tx, returnId, input, userId))

/** The bill inside a running transaction (Send as it is makes it in the same step for our own goods) */
export const billReturnTx = async (tx: Db, returnId: string, input: BillInput, userId: string | null) => {
  {
    const [r] = await tx.select({
      id: materialReturns.id, returnNo: materialReturns.returnNo, customerId: materialReturns.customerId, itemId: materialReturns.itemId,
      woId: materialReturns.woId, invoiceId: materialReturns.invoiceId, itemType: items.itemType, hsnCode: items.hsnCode,
      soId: workOrders.soId, soItemId: workOrders.soItemId,
    }).from(materialReturns).innerJoin(items, eq(materialReturns.itemId, items.id)).leftJoin(workOrders, eq(materialReturns.woId, workOrders.id))
      .where(eq(materialReturns.id, returnId)).for('update', { of: materialReturns }).limit(1)
    if (!r) throw new AppError('Return challan not found', 404)
    if (!r.woId) throw new AppError(`${r.returnNo} sent back material we never worked on — there is nothing to bill`, 422)
    const itemId = r.itemId
    if (!itemId) throw new AppError(`${r.returnNo} has no item to bill`, 422)
    if (r.invoiceId) {
      const [inv] = await tx.select({ invNo: invoices.invNo, status: invoices.status }).from(invoices).where(eq(invoices.id, r.invoiceId)).limit(1)
      if (inv && inv.status !== 'CANCELLED') throw new AppError(`${r.returnNo} is already billed on ${inv.invNo}`, 409)
    }
    const lines = await tx.select().from(materialReturnLines).where(eq(materialReturnLines.returnId, returnId))
    const billed = input.rates.filter(x => x.unitPrice > 0).map(x => {
      const l = lines.find(y => y.stage === x.stage)
      if (!l) throw new AppError('Line not found on the challan', 422)
      return { stage: l.stage, qty: Number(l.qty), unitPrice: x.unitPrice }
    })
    if (!billed.length) throw new AppError('Give a rate for at least one line', 422)

    // The order the bill goes on: the batch's own line, else a job-work order for this bill (already delivered)
    let soId = r.soId
    let soItemId = r.soItemId
    if (!soId) {
      const qty = billed.reduce((s, b) => s + b.qty, 0)
      const { so, lines: made } = await makeOrder(tx, {
        customerId: r.customerId, userId, customerPoNo: `Return challan ${r.returnNo}`,
        notes: `Job work billed on return challan ${r.returnNo} (pieces returned part-way)`,
        lines: [{ itemId, qty, unitPrice: round(billed.reduce((s, b) => s + b.qty * b.unitPrice, 0) / qty, 4), delivered: true }],
      })
      soId = so.id
      soItemId = made[0].id
    }

    const hsn = hsnFor({ hsnCode: r.hsnCode, itemType: r.itemType }, await getHsnDefaults())
    const taxPct = input.taxPct ?? (await rulesOf('invoicing')).defaultGstRate
    const invLines = billed.map(b => ({ ...b, taxPct, amount: round(b.qty * b.unitPrice) }))
    const totals = computeInvoiceTotals(invLines, 0)
    const [customer] = await tx.select({ creditTermsDays: vendors.creditTermsDays, gstNumber: vendors.gstNumber, state: vendors.state }).from(vendors).where(eq(vendors.id, r.customerId)).limit(1)
    const invoiceDate = input.invoiceDate ?? new Date()
    const [invoice] = await tx.insert(invoices).values({
      invNo: await generateNumber('INVOICE', tx), soId: soId!, dnId: null, customerId: r.customerId, invoiceDate,
      dueDate: new Date(invoiceDate.getTime() + (customer?.creditTermsDays ?? 30) * DAY_MS),
      subtotal: money(totals.subtotal), taxAmount: money(totals.taxAmount),
      ...gstColumns(totals.taxAmount, (await companyDetails()).gstNumber, customer?.gstNumber, customer?.state),
      placeOfSupply: customer?.state ?? null, discountAmount: money(totals.discountAmount), totalAmount: money(totals.totalAmount),
      notes: input.notes ?? `Work done on pieces returned part-way — return challan ${r.returnNo}`, status: 'DRAFT', createdBy: userId,
    }).returning({ id: invoices.id, invNo: invoices.invNo, totalAmount: invoices.totalAmount })
    await tx.insert(invoiceItems).values(invLines.map(l => ({
      invoiceId: invoice.id, soItemId, itemId, hsnCode: hsn, description: `${l.stage} (returned on ${r.returnNo})`,
      qty: String(l.qty), unitPrice: String(l.unitPrice), taxPct: String(l.taxPct), amount: money(l.amount),
    })))
    await tx.update(materialReturns).set({ invoiceId: invoice.id }).where(eq(materialReturns.id, r.id))
    // The billed pieces left with the challan: they count as dispatched on the batch's own order line
    if (r.soItemId) {
      const billedQty = billed.reduce((t, b) => t + b.qty, 0)
      await tx.update(soItems).set({ qtyDispatched: sql`least(${soItems.qty}, ${soItems.qtyDispatched} + ${billedQty})` }).where(eq(soItems.id, r.soItemId))
    }
    await syncSalesOrderStatus(tx, soId)
    return invoice
  }
}

/**
 * What pieces of a batch really cost so far, per operation reached: the actual cost per piece of every operation
 * done up to it (time booked on the shop floor × the machine type's hourly rate, setup spread over the pieces done
 * there) plus, for our own material, the raw material per piece. byJobCard[op] = a piece done up to that operation;
 * notStarted = a piece nothing was done on. The company's default margin comes along (cost + margin = the rate).
 */
export const stageCosts = async (woId: string) => {
  const [w] = await db.select({ itemType: items.itemType, inputKg: items.stockWeightKg, materialRate: materials.unitCost, materialCode: materials.code })
    .from(workOrders).innerJoin(items, eq(workOrders.itemId, items.id)).leftJoin(materials, eq(items.rawMaterialId, materials.id))
    .where(eq(workOrders.id, woId)).limit(1)
  if (!w) throw new AppError('Batch not found', 404)
  const analysis = await workOrderTimeAnalysis(woId)
  const ops = analysis.operations as { id: string; sequence: number; operationName: string | null; jcNo: string; external?: boolean; actualCostPerPiece?: number | null; piecesDone?: number }[]
  // Our own material is part of what the pieces cost; the customer's is not
  const own = w.itemType !== 'JOB_WORK'
  const materialPerPiece = own && Number(w.inputKg) > 0 && Number(w.materialRate) > 0 ? round(Number(w.inputKg) * Number(w.materialRate)) : 0
  const costTo = (seq: number) => {
    // Operations up to it that pieces really went through (a skipped one has none)
    const breakdown = ops.filter(o => o.sequence <= seq && (o.external || (o.piecesDone ?? 0) > 0)).map(o => ({
      seq: o.sequence, name: o.operationName ?? o.jcNo, perPiece: o.external ? null : o.actualCostPerPiece ?? null, outside: !!o.external,
    }))
    const machining = round(breakdown.reduce((t, b) => t + (b.perPiece ?? 0), 0))
    return {
      breakdown, machiningPerPiece: machining, materialPerPiece, costPerPiece: round(machining + materialPerPiece),
      // Operations with no time booked, or done outside, are not in the cost — said on the screen
      missing: breakdown.filter(b => !b.perPiece).map(b => b.outside ? `${b.name} (outside work)` : `${b.name} (no time booked)`),
    }
  }
  const settings = await getCostingSettings()
  return {
    own, marginPct: settings.defaultMarginPercent,
    material: own ? { code: w.materialCode, kgPerPiece: Number(w.inputKg) || 0, ratePerKg: Number(w.materialRate) || 0, perPiece: materialPerPiece } : null,
    notStarted: { breakdown: [], machiningPerPiece: 0, materialPerPiece, costPerPiece: materialPerPiece, missing: [] as string[] },
    byJobCard: Object.fromEntries(ops.map(o => [o.id, costTo(o.sequence)])),
  }
}

/** GET /dispatch/invoices/from-return/:id/cost — the same, for the stages of one return challan */
export const returnCost = async (returnId: string) => {
  const [r] = await db.select({ returnNo: materialReturns.returnNo, woId: materialReturns.woId }).from(materialReturns).where(eq(materialReturns.id, returnId)).limit(1)
  if (!r) throw new AppError('Return challan not found', 404)
  if (!r.woId) throw new AppError(`${r.returnNo} sent back material we never worked on — there is no cost to bill`, 422)
  const lines = await db.select({ stage: materialReturnLines.stage, qty: materialReturnLines.qty, jobCardId: materialReturnLines.jobCardId })
    .from(materialReturnLines).where(eq(materialReturnLines.returnId, returnId))
  const c = await stageCosts(r.woId)
  return {
    returnNo: r.returnNo, marginPct: c.marginPct, material: c.material,
    lines: lines.map(l => ({ stage: l.stage, qty: Number(l.qty), ...(l.jobCardId ? c.byJobCard[l.jobCardId] ?? c.notStarted : c.notStarted) })),
  }
}

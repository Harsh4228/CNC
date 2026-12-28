// Selling scrap is an outward movement like any other: the scrap leaves stock AND a tax invoice is made for it, in one
// transaction. Scrap is taxable goods, so the sale needs an invoice (GST, HSN, e-invoice, e-way bill) — the same invoice
// engine the dispatch notes use, so numbering, receivables, payments and Tally stay one flow.
//
//   sellScrap                      scrap off the ledger (SOLD, locked, never below zero) + a DRAFT invoice with one line per type
//   cancelScrapSalesOfInvoice      the invoice was cancelled: the scrap goes back on the ledger (a SOLD row with + kg)
//
// Who may do what: selling needs scrap.sell (the store keeper); issuing the invoice (send, IRN, e-way bill, payments) stays
// with finance.edit, as for every invoice.
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { invoices, invoiceItems, scrapSales, scrapTypes, vendors } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { auditInTx } from '@/modules/auth/audit'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import { recordScrap, scrapOnHand } from '@/modules/scrap/scrapLedger'
import { getHsnDefaults } from '@/services/hsnDefaults'
import { rulesOf } from '@/services/companySettings'
import { generateNumber } from '@/utils/numberSequence'
import { gstColumns } from './gst'
import { round, money } from './dispatch.helpers'
import { computeInvoiceTotals } from './invoiceTotals'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

const DAY_MS = 24 * 60 * 60 * 1000

export interface ScrapLineInput { scrapTypeId: string; qtyKg: number; ratePerKg: number }
export interface ScrapSaleInput {
  customerId: string
  saleDate?: Date | null
  vehicleNo?: string | null
  transporter?: string | null
  transporterId?: string | null
  lrNo?: string | null
  distanceKm?: number | null
  notes?: string | null
  lines: ScrapLineInput[]
}
export interface ScrapTypeTax { name: string; hsnCode: string | null; gstRate: number | null }

/** What the invoice prints for each line: its amount, its GST rate (the type's own, else the company's default) and its HSN. */
export const priceScrapLines = (
  lines: ScrapLineInput[], types: Map<string, ScrapTypeTax>, defaults: { gstRate: number; hsn: string | null },
) => {
  const priced = lines.map(l => {
    const t = types.get(l.scrapTypeId)
    if (!t) throw new AppError('Scrap type not found', 404)
    return {
      ...l, name: t.name, hsnCode: t.hsnCode?.trim() || defaults.hsn, taxPct: t.gstRate ?? defaults.gstRate,
      amount: round(l.qtyKg * l.ratePerKg),
    }
  })
  return { lines: priced, totals: computeInvoiceTotals(priced, 0) }
}

/** Sells the scrap and makes the (draft) tax invoice. The caller's transaction holds both. */
export const sellScrap = async (tx: Tx, input: ScrapSaleInput, actor: { userId: string | null; ip?: string | null }) => {
  if (!input.lines.length) throw new AppError('Add at least one scrap type to sell', 422)
  if (new Set(input.lines.map(l => l.scrapTypeId)).size !== input.lines.length) throw new AppError('A scrap type appears twice: put its weight on one line', 422)

  const [buyer] = await tx.select({
    id: vendors.id, name: vendors.name, gstNumber: vendors.gstNumber, state: vendors.state, creditTermsDays: vendors.creditTermsDays,
    phone: vendors.phone, address: vendors.address,
  }).from(vendors).where(eq(vendors.id, input.customerId)).limit(1)
  if (!buyer) throw new AppError('Buyer not found: pick a customer (or add the buyer as a customer first)', 404)

  const typeRows = await tx.select({ id: scrapTypes.id, name: scrapTypes.name, isActive: scrapTypes.isActive, hsnCode: scrapTypes.hsnCode, gstRate: scrapTypes.gstRate })
    .from(scrapTypes).where(inArray(scrapTypes.id, input.lines.map(l => l.scrapTypeId)))
  const types = new Map(typeRows.map(t => [t.id, { name: t.name, hsnCode: t.hsnCode, gstRate: t.gstRate == null ? null : Number(t.gstRate) }]))
  for (const l of input.lines) {
    const t = typeRows.find(x => x.id === l.scrapTypeId)
    if (!t) throw new AppError('Scrap type not found', 404)
    if (!t.isActive) throw new AppError(`${t.name} is inactive`, 400)
  }

  // Lock every type (always in the same order, so two sales of several types cannot wait on each other), then check the stock
  const onHand = new Map<string, number>()
  for (const id of [...types.keys()].sort()) onHand.set(id, await scrapOnHand(tx, id, true))
  for (const l of input.lines) {
    const have = onHand.get(l.scrapTypeId) ?? 0
    if (l.qtyKg > have + 0.0005) throw new AppError(`Only ${have} kg of ${types.get(l.scrapTypeId)!.name} in stock — you are selling ${l.qtyKg} kg`, 400)
  }

  const defaults = { gstRate: (await rulesOf('invoicing')).defaultGstRate, hsn: (await getHsnDefaults()).goods }
  const { lines, totals } = priceScrapLines(input.lines, types, defaults)
  const saleDate = input.saleDate ?? new Date()
  const invNo = await generateNumber('INVOICE', tx)
  const [invoice] = await tx.insert(invoices).values({
    invNo, soId: null, dnId: null, customerId: buyer.id, invoiceDate: saleDate,
    dueDate: new Date(saleDate.getTime() + (buyer.creditTermsDays ?? 30) * DAY_MS),
    subtotal: money(totals.subtotal), taxAmount: money(totals.taxAmount),
    ...gstColumns(totals.taxAmount, (await companyDetails()).gstNumber, buyer.gstNumber, buyer.state),
    placeOfSupply: buyer.state ?? null, discountAmount: money(totals.discountAmount), totalAmount: money(totals.totalAmount),
    notes: input.notes ?? null, status: 'DRAFT', createdBy: actor.userId,
  }).returning({ id: invoices.id, invNo: invoices.invNo, totalAmount: invoices.totalAmount })

  await tx.insert(invoiceItems).values(lines.map(l => ({
    invoiceId: invoice.id, itemId: null, scrapTypeId: l.scrapTypeId, hsnCode: l.hsnCode, description: `${l.name} scrap`,
    qty: String(l.qtyKg), unitPrice: String(l.ratePerKg), taxPct: String(l.taxPct), amount: money(l.amount),
  })))

  const sales: { id: string; saleNo: string; scrapTypeId: string; qtyKg: number; amount: string; balanceAfter: number }[] = []
  for (const l of lines) {
    const saleNo = await generateNumber('SCRAP_SALE', tx)
    const [sale] = await tx.insert(scrapSales).values({
      saleNo, scrapTypeId: l.scrapTypeId, customerId: buyer.id, buyerName: buyer.name, buyerPhone: buyer.phone ?? null, buyerAddress: buyer.address ?? null,
      invoiceId: invoice.id, vehicleNo: input.vehicleNo ?? null, transporter: input.transporter ?? null, transporterId: input.transporterId ?? null,
      lrNo: input.lrNo ?? null, distanceKm: input.distanceKm ?? null,
      qtyKg: String(l.qtyKg), ratePerKg: String(l.ratePerKg), amount: money(l.amount), saleDate, notes: input.notes ?? null, createdBy: actor.userId,
    }).returning({ id: scrapSales.id, saleNo: scrapSales.saleNo, amount: scrapSales.amount })
    const { balanceAfter } = await recordScrap(tx, {
      scrapTypeId: l.scrapTypeId, txnType: 'SOLD', qtyKg: -l.qtyKg, saleId: sale.id, notes: `Sold to ${buyer.name} on ${invNo}`, userId: actor.userId,
    })
    sales.push({ ...sale, scrapTypeId: l.scrapTypeId, qtyKg: l.qtyKg, balanceAfter })
  }

  await auditInTx(tx, {
    userId: actor.userId, action: 'SCRAP_INVOICE_CREATED', entityType: 'invoice', entityId: invoice.id, ipAddress: actor.ip ?? null,
    newValues: { invNo, customer: buyer.name, kg: lines.reduce((s, l) => s + l.qtyKg, 0), totalAmount: invoice.totalAmount, sales: sales.map(s => s.saleNo) },
  })
  return { invoice, sales }
}

/**
 * The invoice of scrap sales was cancelled: every sale on it puts its scrap back. One ledger row each (SOLD, + kg), so the
 * history shows the sale and its cancellation, and the sale row is marked. Does nothing for an invoice that sold no scrap.
 */
export const cancelScrapSalesOfInvoice = async (tx: Tx, invoice: { id: string; invNo: string }, actor: { userId: string | null }, reason?: string | null) => {
  const open = await tx.select({ id: scrapSales.id, saleNo: scrapSales.saleNo, scrapTypeId: scrapSales.scrapTypeId, qtyKg: scrapSales.qtyKg })
    .from(scrapSales).where(and(eq(scrapSales.invoiceId, invoice.id), isNull(scrapSales.cancelledAt))).orderBy(scrapSales.scrapTypeId).for('update')
  for (const s of open) {
    await tx.execute(sql`select id from scrap_types where id = ${s.scrapTypeId} for update`)
    await recordScrap(tx, {
      scrapTypeId: s.scrapTypeId, txnType: 'SOLD', qtyKg: Number(s.qtyKg), saleId: s.id,
      notes: `Sale ${s.saleNo} cancelled with invoice ${invoice.invNo}${reason ? `: ${reason}` : ''}`, userId: actor.userId,
    })
    await tx.update(scrapSales).set({ cancelledAt: new Date() }).where(eq(scrapSales.id, s.id))
  }
  return open.length
}

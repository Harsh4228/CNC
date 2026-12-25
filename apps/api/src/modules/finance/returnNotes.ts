// Credit and debit notes made from our return challans (material_returns), so goods and money stay linked:
// - to the vendor (returnType SUPPLIER: rejected at the gate, or a purchase return from stock) → a DEBIT note,
//   filled with the returned pieces at the PO price and tied to the goods receipt line (its own limits apply too);
// - to the customer from a batch (returnType CUSTOMER with a batch: their material, often the pieces we rejected in
//   machining) → a CREDIT note against one of that customer's invoices for the item.
// A return can never be debited / credited for more pieces than it sent back; drafts count, cancelled notes do not.
// The notes themselves keep every other rule (docs/billing.md): this only adds the link and the piece limit.
import { and, desc, eq, inArray, ne, notInArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  materialReturns, grItems, poItems, materials, items, vendorBills, debitNotes, debitNoteItems,
  creditNotes, creditNoteItems, invoices, invoiceItems, goodsReceipts, itemReceiptLines, itemReceipts,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import type { Db } from '@/modules/engineering/drawingLinks'
import { customerFaultSql } from '@/modules/production/customerFault'

const round3 = (v: number) => Math.round(v * 1000) / 1000

/** Message when a note would take more pieces from a return than it sent back (drafts count), else null */
export const returnRoomProblem = (returnNo: string, returned: number, already: number, asked: number, kind: 'debit' | 'credit', unit = ''): string | null => {
  const left = round3(returned - already)
  if (asked <= left + 1e-9) return null
  return left > 0 ? `${returnNo}: only ${left}${unit} of the ${returned}${unit} returned are left to ${kind}` : `${returnNo} is fully ${kind}ed already`
}
const GOODS_DEBIT = ['GOODS_RETURNED', 'QUALITY_REJECTION', 'SHORT_SUPPLY']

const returnRow = async (tx: Db, returnId: string, lock = false) => {
  const q = tx.select({
    id: materialReturns.id, returnNo: materialReturns.returnNo, returnType: materialReturns.returnType,
    partyId: materialReturns.customerId, qty: materialReturns.qty, valuePerPiece: materialReturns.valuePerPiece,
    itemId: materialReturns.itemId, materialId: materialReturns.materialId, materialLotId: materialReturns.materialLotId,
    grItemId: materialReturns.grItemId, woId: materialReturns.woId, reason: materialReturns.reason,
  }).from(materialReturns).where(eq(materialReturns.id, returnId)).limit(1)
  const [ret] = lock ? await q.for('update') : await q
  if (!ret) throw new AppError('Return challan not found', 404)
  return ret
}

/** What other debit notes that are not cancelled already take from these goods receipt lines */
export const debitedOnGrLines = async (tx: Db, grItemIds: string[]) => {
  if (!grItemIds.length) return new Map<string, { qty: number; amount: number }>()
  const rows = await tx.select({
    grItemId: debitNoteItems.grItemId,
    goodsQty: sql<string>`coalesce(sum(${debitNoteItems.qty}) filter (where ${debitNotes.reason} in ('GOODS_RETURNED', 'QUALITY_REJECTION', 'SHORT_SUPPLY')), 0)`,
    amount: sql<string>`coalesce(sum(${debitNoteItems.amount}), 0)`,
  }).from(debitNoteItems).innerJoin(debitNotes, eq(debitNoteItems.debitNoteId, debitNotes.id))
    .where(and(inArray(debitNoteItems.grItemId, grItemIds), ne(debitNotes.status, 'CANCELLED')))
    .groupBy(debitNoteItems.grItemId)
  return new Map(rows.map(r => [r.grItemId as string, { qty: Number(r.goodsQty), amount: Number(r.amount) }]))
}

/** Pieces of a return already on debit notes (drafts count) */
const debitedOnReturn = async (tx: Db, returnId: string) => {
  const [r] = await tx.select({ qty: sql<string>`coalesce(sum(${debitNoteItems.qty}), 0)` }).from(debitNoteItems)
    .innerJoin(debitNotes, eq(debitNoteItems.debitNoteId, debitNotes.id))
    .where(and(eq(debitNotes.materialReturnId, returnId), ne(debitNotes.status, 'CANCELLED')))
  return Number(r?.qty ?? 0)
}

/** Pieces of a return already on credit notes (drafts count) */
const creditedOnMaterialReturn = async (tx: Db, returnId: string) => {
  const [r] = await tx.select({ qty: sql<string>`coalesce(sum(${creditNoteItems.qty}), 0)` }).from(creditNoteItems)
    .innerJoin(creditNotes, eq(creditNoteItems.creditNoteId, creditNotes.id))
    .where(and(eq(creditNotes.materialReturnId, returnId), ne(creditNotes.status, 'CANCELLED')))
  return Number(r?.qty ?? 0)
}

/** The goods receipt line behind a return to the vendor: the rejected line itself, or the line that made the lot */
const grLineOfReturn = async (tx: Db, ret: { grItemId: string | null; materialLotId: string | null }) => {
  const where = ret.grItemId ? eq(grItems.id, ret.grItemId) : ret.materialLotId ? eq(grItems.lotId, ret.materialLotId) : null
  if (!where) return null
  const [line] = await tx.select({
    id: grItems.id, grId: grItems.grId, unit: grItems.unit, unitPrice: poItems.unitPrice, taxPct: poItems.taxPct,
  }).from(grItems).leftJoin(poItems, eq(grItems.poItemId, poItems.id)).where(where).limit(1)
  return line ?? null
}

/** Debit note form, made from a return to the vendor: what to fill in, and how much is left to debit */
export async function debitDraftForReturn(returnId: string) {
  const ret = await returnRow(db, returnId)
  if (ret.returnType !== 'SUPPLIER') throw new AppError(`${ret.returnNo} went to a customer — make a credit note for it instead`, 400)
  const left = round3(Number(ret.qty) - await debitedOnReturn(db, ret.id))
  const gr = await grLineOfReturn(db, ret)
  const [mat] = ret.materialId ? await db.select({ code: materials.code, name: materials.name, unit: materials.unit }).from(materials).where(eq(materials.id, ret.materialId)).limit(1) : []
  const [item] = ret.itemId ? await db.select({ code: items.code, name: items.name, unit: items.unit, hsnCode: items.hsnCode }).from(items).where(eq(items.id, ret.itemId)).limit(1) : []
  // The vendor's bill for that receipt, when it is in Payables and still open — the note then lowers it once issued
  const [bill] = gr ? await db.select({ id: vendorBills.id, vendorBillNo: vendorBills.vendorBillNo }).from(vendorBills)
    .where(and(eq(vendorBills.grId, gr.grId), ne(vendorBills.status, 'CANCELLED'))).orderBy(desc(vendorBills.createdAt)).limit(1) : []
  return {
    returnId: ret.id, returnNo: ret.returnNo, vendorId: ret.partyId, returned: Number(ret.qty), left,
    grId: gr?.grId ?? null, vendorBillId: bill?.id ?? null, vendorBillNo: bill?.vendorBillNo ?? null,
    reason: ret.grItemId ? 'QUALITY_REJECTION' : 'GOODS_RETURNED',
    line: {
      grItemId: gr?.id ?? null, materialId: ret.materialId, itemId: ret.itemId,
      description: [mat?.code ?? item?.code, mat?.name ?? item?.name].filter(Boolean).join(' ') || 'Returned goods',
      hsnCode: item?.hsnCode ?? null, unit: gr?.unit ?? mat?.unit ?? item?.unit ?? null,
      qty: left, unitPrice: gr?.unitPrice != null ? Number(gr.unitPrice) : Number(ret.valuePerPiece),
      taxPct: gr?.taxPct != null ? Number(gr.taxPct) : 18,
    },
  }
}

/** Server check when a debit note names a return: the vendor's, a goods reason, and within what it sent back */
export async function assertReturnDebit(tx: Db, input: { returnId: string; vendorId: string; reason: string; qty: number }) {
  const ret = await returnRow(tx, input.returnId, true)
  if (ret.returnType !== 'SUPPLIER') throw new AppError(`${ret.returnNo} went to a customer — make a credit note for it instead`, 400)
  if (ret.partyId !== input.vendorId) throw new AppError(`${ret.returnNo} went to another vendor`, 400)
  if (!GOODS_DEBIT.includes(input.reason)) throw new AppError('A note made from a return is for the goods sent back: pick Goods returned or Quality rejection', 400)
  const problem = returnRoomProblem(ret.returnNo, Number(ret.qty), await debitedOnReturn(tx, ret.id), input.qty, 'debit')
  if (problem) throw new AppError(problem, 400)
}

/** Credit note form, made from a batch's return to the customer: the invoices that can carry it and what is left */
export async function creditDraftForReturn(returnId: string) {
  const ret = await returnRow(db, returnId)
  if (ret.returnType !== 'CUSTOMER' || !ret.itemId) throw new AppError(`${ret.returnNo} is not pieces back to a customer — nothing to credit on it`, 400)
  const left = round3(Number(ret.qty) - await creditedOnMaterialReturn(db, ret.id))
  // That customer's sent invoices with this item on them, newest first (the job-work bill of the order)
  const rows = await db.selectDistinct({ id: invoices.id, invNo: invoices.invNo, createdAt: invoices.createdAt }).from(invoices)
    .innerJoin(invoiceItems, eq(invoiceItems.invoiceId, invoices.id))
    .where(and(eq(invoices.customerId, ret.partyId), eq(invoiceItems.itemId, ret.itemId), notInArray(invoices.status, ['DRAFT', 'CANCELLED'])))
    .orderBy(desc(invoices.createdAt)).limit(50)
  return { returnId: ret.id, returnNo: ret.returnNo, customerId: ret.partyId, itemId: ret.itemId, returned: Number(ret.qty), left, reason: ret.reason, invoices: rows.map(r => ({ id: r.id, invNo: r.invNo })) }
}

/** Server check when a credit note names a batch return: same customer, only that item, within what went back */
export async function assertReturnCredit(tx: Db, input: { returnId: string; customerId: string; lines: { itemId: string; qty: number }[] }) {
  const ret = await returnRow(tx, input.returnId, true)
  if (ret.returnType !== 'CUSTOMER' || !ret.itemId) throw new AppError(`${ret.returnNo} is not pieces back to a customer — nothing to credit on it`, 400)
  if (ret.partyId !== input.customerId) throw new AppError(`${ret.returnNo} went to another customer than this invoice's`, 400)
  if (input.lines.some(l => l.itemId !== ret.itemId)) throw new AppError(`${ret.returnNo} is for one item only: credit just that item's line`, 400)
  const asked = input.lines.reduce((s, l) => s + l.qty, 0)
  const problem = returnRoomProblem(ret.returnNo, Number(ret.qty), await creditedOnMaterialReturn(tx, ret.id), asked, 'credit')
  if (problem) throw new AppError(problem, 400)
}

/** Notes made from these returns: shown on the return challans (what was debited / credited for each) */
export async function notesOfReturns(returnIds: string[]) {
  if (!returnIds.length) return new Map<string, { noteNo: string; kind: 'DEBIT' | 'CREDIT'; status: string; qty: number }[]>()
  const debit = await db.select({ returnId: debitNotes.materialReturnId, noteNo: debitNotes.noteNo, status: debitNotes.status, qty: sql<string>`coalesce(sum(${debitNoteItems.qty}), 0)` })
    .from(debitNotes).leftJoin(debitNoteItems, eq(debitNoteItems.debitNoteId, debitNotes.id))
    .where(inArray(debitNotes.materialReturnId, returnIds)).groupBy(debitNotes.id)
  const credit = await db.select({ returnId: creditNotes.materialReturnId, noteNo: creditNotes.noteNo, status: creditNotes.status, qty: sql<string>`coalesce(sum(${creditNoteItems.qty}), 0)` })
    .from(creditNotes).leftJoin(creditNoteItems, eq(creditNoteItems.creditNoteId, creditNotes.id))
    .where(inArray(creditNotes.materialReturnId, returnIds)).groupBy(creditNotes.id)
  const out = new Map<string, { noteNo: string; kind: 'DEBIT' | 'CREDIT'; status: string; qty: number }[]>()
  for (const r of debit) if (r.returnId) out.set(r.returnId, [...(out.get(r.returnId) ?? []), { noteNo: r.noteNo, kind: 'DEBIT', status: r.status, qty: Number(r.qty) }])
  for (const r of credit) if (r.returnId) out.set(r.returnId, [...(out.get(r.returnId) ?? []), { noteNo: r.noteNo, kind: 'CREDIT', status: r.status, qty: Number(r.qty) }])
  return out
}

/**
 * Case 1, "the vendor pays us back": a debit note for bought goods rejected at receipt and kept as our scrap (no goods
 * go back). Filled from the GRN line — raw material directly, a bought item through its receipt (the receipt carries the
 * GRN number) — at the PO price, with the vendor's open bill. The usual debit note limits apply when it is saved.
 */
export async function debitDraftForReject(kind: 'MATERIAL' | 'ITEM', lineId: string, qty: number) {
  let grItemId: string | null = lineId
  if (kind === 'ITEM') {
    const [l] = await db.select({ itemId: itemReceiptLines.itemId, challanNo: itemReceipts.challanNo }).from(itemReceiptLines)
      .innerJoin(itemReceipts, eq(itemReceipts.id, itemReceiptLines.receiptId)).where(eq(itemReceiptLines.id, lineId)).limit(1)
    if (!l) throw new AppError('Receipt line not found', 404)
    const [g] = await db.select({ id: grItems.id }).from(grItems).innerJoin(goodsReceipts, eq(goodsReceipts.id, grItems.grId))
      .where(and(eq(goodsReceipts.grnNo, l.challanNo), eq(grItems.itemId, l.itemId))).limit(1)
    grItemId = g?.id ?? null
    if (!grItemId) throw new AppError('This item did not come on a goods receipt (GRN) against a PO — make the debit note by hand', 400)
  }
  const [line] = await db.select({
    id: grItems.id, grId: grItems.grId, unit: grItems.unit, materialId: sql<string | null>`coalesce(${grItems.materialId}, ${poItems.materialId})`, itemId: grItems.itemId,
    unitPrice: poItems.unitPrice, taxPct: poItems.taxPct, vendorId: goodsReceipts.vendorId, grnNo: goodsReceipts.grnNo,
  }).from(grItems).innerJoin(goodsReceipts, eq(goodsReceipts.id, grItems.grId)).leftJoin(poItems, eq(grItems.poItemId, poItems.id))
    .where(eq(grItems.id, grItemId)).limit(1)
  if (!line) throw new AppError('Goods receipt line not found', 404)
  const [mat] = line.materialId ? await db.select({ code: materials.code, name: materials.name }).from(materials).where(eq(materials.id, line.materialId)).limit(1) : []
  const [item] = line.itemId ? await db.select({ code: items.code, name: items.name, hsnCode: items.hsnCode }).from(items).where(eq(items.id, line.itemId)).limit(1) : []
  const [bill] = await db.select({ id: vendorBills.id, vendorBillNo: vendorBills.vendorBillNo }).from(vendorBills)
    .where(and(eq(vendorBills.grId, line.grId), ne(vendorBills.status, 'CANCELLED'))).orderBy(desc(vendorBills.createdAt)).limit(1)
  return {
    vendorId: line.vendorId, grId: line.grId, grnNo: line.grnNo, vendorBillId: bill?.id ?? null, vendorBillNo: bill?.vendorBillNo ?? null,
    reason: 'QUALITY_REJECTION' as const,
    line: {
      grItemId: line.id, materialId: line.materialId, itemId: line.itemId,
      description: [mat?.code ?? item?.code, mat?.name ?? item?.name].filter(Boolean).join(' ') || 'Rejected goods',
      hsnCode: item?.hsnCode ?? null, unit: line.unit ?? null, qty,
      unitPrice: line.unitPrice != null ? Number(line.unitPrice) : 0, taxPct: line.taxPct != null ? Number(line.taxPct) : 18,
    },
  }
}

// ── Case 3: the customer's material that OUR process spoilt (job work) — we pay them back with a credit note ─────────
// Pieces of a batch made from the customer's own material, rejected for a reason that is not the customer's material
// defect (Master → Reject reasons category ≠ MATERIAL). Each such credit note names the batch (loss_for_wo_id) and can
// never pay for more pieces than were spoilt; drafts count, cancelled notes do not.

/** Batches of the customer's material with pieces we spoilt, and how many are already paid for */
const lossRows = async (tx: Db, where: ReturnType<typeof sql>) => tx.execute(sql`
  select w.id as "woId", w.wo_no as "woNo", w.item_id as "itemId", i.code as "itemCode", i.name as "itemName",
         cl.customer_id as "customerId", c.name as "customerName",
         (select count(*) from production_pieces pp join production_lots pl on pl.id = pp.lot_id
           where pl.wo_id = w.id and pp.status in ('REJECTED', 'SCRAPPED') and not ${customerFaultSql('pp.reject_reason')})::int as spoiled,
         coalesce((select sum(ci.qty) from credit_note_items ci join credit_notes cn on cn.id = ci.credit_note_id
           where cn.loss_for_wo_id = w.id and cn.status <> 'CANCELLED'), 0)::float as paid
  from work_orders w
  join items i on i.id = w.item_id
  join lateral (select l.customer_id from item_issues ii join item_lots l on l.id = ii.lot_id
                where ii.wo_id = w.id and l.owner_type = 'CUSTOMER' and l.customer_id is not null limit 1) cl on true
  left join vendors c on c.id = cl.customer_id
  where w.status <> 'CANCELLED' and ${where}
  order by w.created_at desc limit 200`) as unknown as Promise<{ woId: string; woNo: string; itemId: string; itemCode: string; itemName: string; customerId: string; customerName: string | null; spoiled: number; paid: number }[]>

/** Batches with spoilt customer material not fully paid for yet (Credit note → reason "Customer material we spoilt") */
export async function lossBatches(customerId?: string) {
  const rows = await lossRows(db, customerId ? sql`cl.customer_id = ${customerId}` : sql`true`)
  return rows.map(r => ({ ...r, spoiled: Number(r.spoiled), paid: Number(r.paid), left: round3(Number(r.spoiled) - Number(r.paid)) })).filter(r => r.left > 0)
}

/** The credit note form for one batch's spoilt material: the customer's invoices with that item, and pieces left */
export async function lossDraftForBatch(woId: string) {
  const [r] = await lossRows(db, sql`w.id = ${woId}`)
  if (!r) throw new AppError('This batch was not made from the customer\'s own material — nothing of theirs to pay back', 400)
  const left = round3(Number(r.spoiled) - Number(r.paid))
  const invs = await db.selectDistinct({ id: invoices.id, invNo: invoices.invNo, createdAt: invoices.createdAt }).from(invoices)
    .innerJoin(invoiceItems, eq(invoiceItems.invoiceId, invoices.id))
    .where(and(eq(invoices.customerId, r.customerId), eq(invoiceItems.itemId, r.itemId), notInArray(invoices.status, ['DRAFT', 'CANCELLED'])))
    .orderBy(desc(invoices.createdAt)).limit(50)
  return { woId: r.woId, woNo: r.woNo, customerId: r.customerId, customerName: r.customerName, itemId: r.itemId, itemCode: r.itemCode,
    spoiled: Number(r.spoiled), paid: Number(r.paid), left, invoices: invs.map(i => ({ id: i.id, invNo: i.invNo })) }
}

/** Server check for a MATERIAL_LOSS credit note: that batch, same customer, only its item, within the spoilt pieces */
export async function assertLossCredit(tx: Db, input: { woId: string; customerId: string; lines: { itemId: string; qty: number }[] }) {
  await tx.execute(sql`select id from work_orders where id = ${input.woId} for update`)
  const [r] = await lossRows(tx, sql`w.id = ${input.woId}`)
  if (!r) throw new AppError('This batch was not made from the customer\'s own material — nothing of theirs to pay back', 400)
  if (r.customerId !== input.customerId) throw new AppError(`${r.woNo} used another customer's material than this invoice's`, 400)
  if (input.lines.some(l => l.itemId !== r.itemId)) throw new AppError(`${r.woNo} is for ${r.itemCode} only: credit just that item's line`, 400)
  const asked = input.lines.reduce((s, l) => s + l.qty, 0)
  const left = round3(Number(r.spoiled) - Number(r.paid))
  if (asked > left + 1e-9) throw new AppError(left > 0 ? `${r.woNo}: only ${left} of the ${r.spoiled} pieces we spoilt are left to pay for` : `${r.woNo}: every spoilt piece is paid for already`, 400)
}

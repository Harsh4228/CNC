// E-invoice and e-way bill for invoices and credit notes (Dispatch → Invoices / Credit notes).
// 1. "E-invoice JSON" / "E-way bill JSON" downloads the document in the government's format (or lists what is missing).
// 2. The user uploads it on the portal and pastes the answer back ("Save IRN"): IRN, acknowledgement, signed QR and,
//    when generated with it, the e-way bill number go on the document; the invoice print then shows the QR.
// 3. An IRN cancelled on the portal (within 24 h) is marked here; only then can the invoice itself be cancelled.
// Formats and checks: ../einvoice.ts.
import { Request, Response, NextFunction } from 'express'
import { getHsnDefaults, hsnFor } from '@/services/hsnDefaults'
import { and, eq } from 'drizzle-orm'
import QRCode from 'qrcode'
import { db } from '@/config/database'
import { invoices, invoiceItems, vendors, items, dispatchNotes, creditNotes, creditNoteItems, materialReturns, jobWorkChallans, scrapSales, scrapTypes } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { auditInTx } from '@/modules/auth/audit'
import { getTenantSettings } from '@/modules/admin/tenantSettings'
import { currentTenant } from '@/platform/context'
import { plantTimeZone } from '@/modules/reports/shiftReports'
import { rulesOf } from '@/services/companySettings'
import { dateInZone } from '@/modules/reports/shiftTime'
import {
  buildEinvoice, buildEwayBill, einvoiceProblems, ewayBillProblems, parseIrpResponse, type GstDoc, type Party, type IrpResult,
} from '../einvoice'
import type { SaveIrn } from '../dispatch.validation'

const num = (v: unknown) => Number(v ?? 0) || 0
const plantDay = (d: Date) => dateInZone(d.getTime(), plantTimeZone())

const sellerParty = async (): Promise<Party> => {
  const t = await getTenantSettings()
  return {
    gstin: t.gst_number || null, legalName: t.company_name || currentTenant().name, address: t.address || null,
    city: t.city || null, pincode: t.pincode || null, phone: t.phone || null, email: t.email || null,
  }
}

/** An invoice as a GST document (lines, parties, transport of its dispatch note) */
const invoiceDoc = async (invoiceId: string) => {
  const [inv] = await db.select({
    id: invoices.id, invNo: invoices.invNo, invoiceDate: invoices.invoiceDate, status: invoices.status,
    subtotal: invoices.subtotal, discountAmount: invoices.discountAmount, taxAmount: invoices.taxAmount,
    cgst: invoices.cgstAmount, sgst: invoices.sgstAmount, igst: invoices.igstAmount, total: invoices.totalAmount,
    irn: invoices.irn, irnCancelledAt: invoices.irnCancelledAt,
    cName: vendors.name, cGstin: vendors.gstNumber, cAddress: vendors.address, cCity: vendors.city,
    cPin: vendors.pincode, cState: vendors.state, cPhone: vendors.phone, cEmail: vendors.email,
    vehicleNo: dispatchNotes.vehicleNo, transporter: dispatchNotes.transporter, transporterId: dispatchNotes.transporterId,
    lrNo: dispatchNotes.lrNo, dispatchDate: dispatchNotes.dispatchDate, distanceKm: dispatchNotes.distanceKm, dnId: dispatchNotes.id,
  }).from(invoices)
    .innerJoin(vendors, eq(invoices.customerId, vendors.id))
    .leftJoin(dispatchNotes, eq(invoices.dnId, dispatchNotes.id))
    .where(eq(invoices.id, invoiceId)).limit(1)
  if (!inv) throw new AppError('Invoice not found', 404)
  if (inv.status === 'DRAFT') throw new AppError('Send the invoice first: a draft can still change', 400)
  if (inv.status === 'CANCELLED') throw new AppError('This invoice is cancelled', 400)
  const lines = await db.select({
    qty: invoiceItems.qty, unitPrice: invoiceItems.unitPrice, amount: invoiceItems.amount, taxPct: invoiceItems.taxPct,
    hsn: invoiceItems.hsnCode, description: invoiceItems.description, code: items.code, name: items.name, unit: items.unit, itemHsn: items.hsnCode, itemType: items.itemType,
    scrapTypeId: invoiceItems.scrapTypeId, scrapName: scrapTypes.name,
  }).from(invoiceItems).leftJoin(items, eq(invoiceItems.itemId, items.id)).leftJoin(scrapTypes, eq(invoiceItems.scrapTypeId, scrapTypes.id))
    .where(eq(invoiceItems.invoiceId, invoiceId))
  const hsnDefaults = await getHsnDefaults()
  // No dispatch note: the goods went on a challan (sent as they are) — its transport is the invoice's
  const [viaChallan] = inv.dnId ? [] : await db.select({
    vehicleNo: materialReturns.vehicleNo, transporter: materialReturns.transporter, transporterId: materialReturns.transporterId,
    lrNo: materialReturns.lrNo, distanceKm: materialReturns.distanceKm, date: materialReturns.returnDate,
  }).from(materialReturns).where(eq(materialReturns.invoiceId, inv.id)).limit(1)
  // A scrap sale: the load is kept on the sale itself
  const [viaScrap] = inv.dnId || viaChallan ? [] : await db.select({
    vehicleNo: scrapSales.vehicleNo, transporter: scrapSales.transporter, transporterId: scrapSales.transporterId,
    lrNo: scrapSales.lrNo, distanceKm: scrapSales.distanceKm, date: scrapSales.saleDate,
  }).from(scrapSales).where(eq(scrapSales.invoiceId, inv.id)).limit(1)
  const tr = viaChallan ?? viaScrap ?? { vehicleNo: inv.vehicleNo, transporter: inv.transporter, transporterId: inv.transporterId, lrNo: inv.lrNo, distanceKm: inv.distanceKm, date: inv.dispatchDate }
  const doc: GstDoc = {
    kind: 'INV', no: inv.invNo, date: plantDay(inv.invoiceDate), seller: await sellerParty(),
    buyer: { gstin: inv.cGstin, legalName: inv.cName, address: inv.cAddress, city: inv.cCity, pincode: inv.cPin, stateName: inv.cState, phone: inv.cPhone, email: inv.cEmail },
    interState: num(inv.igst) > 0,
    lines: lines.map(l => ({
      // A scrap line is the scrap type, sold by the kg
      description: l.scrapTypeId ? `${l.scrapName ?? 'Scrap'} scrap` : [l.code, l.name, l.description].filter(Boolean).join(' '),
      hsn: l.hsn ?? hsnFor({ hsnCode: l.itemHsn, itemType: l.itemType }, hsnDefaults), qty: num(l.qty), unit: l.scrapTypeId ? 'KG' : l.unit,
      unitPrice: num(l.unitPrice), amount: num(l.amount), taxPct: l.taxPct == null ? 18 : num(l.taxPct),
    })),
    discount: num(inv.discountAmount),
    totals: { subtotal: num(inv.subtotal), taxAmount: num(inv.taxAmount), cgst: num(inv.cgst), sgst: num(inv.sgst), igst: num(inv.igst), total: num(inv.total) },
    transport: {
      transporterId: tr.transporterId, transporterName: tr.transporter, distanceKm: tr.distanceKm, vehicleNo: tr.vehicleNo,
      lrNo: tr.lrNo, lrDate: tr.lrNo && tr.date ? plantDay(tr.date) : null,
    },
  }
  return { inv, doc }
}

const creditNoteDoc = async (noteId: string) => {
  const [n] = await db.select({
    id: creditNotes.id, noteNo: creditNotes.noteNo, noteDate: creditNotes.noteDate, status: creditNotes.status,
    subtotal: creditNotes.subtotal, taxAmount: creditNotes.taxAmount, cgst: creditNotes.cgstAmount, sgst: creditNotes.sgstAmount,
    igst: creditNotes.igstAmount, total: creditNotes.totalAmount, invNo: invoices.invNo, invoiceDate: invoices.invoiceDate,
    cName: vendors.name, cGstin: vendors.gstNumber, cAddress: vendors.address, cCity: vendors.city,
    cPin: vendors.pincode, cState: vendors.state, cPhone: vendors.phone, cEmail: vendors.email,
  }).from(creditNotes)
    .innerJoin(invoices, eq(creditNotes.invoiceId, invoices.id))
    .innerJoin(vendors, eq(creditNotes.customerId, vendors.id))
    .where(eq(creditNotes.id, noteId)).limit(1)
  if (!n) throw new AppError('Credit note not found', 404)
  if (n.status !== 'ISSUED') throw new AppError('Only an issued credit note can be e-invoiced', 400)
  const lines = await db.select({
    qty: creditNoteItems.qty, unitPrice: creditNoteItems.unitPrice, amount: creditNoteItems.amount, taxPct: creditNoteItems.taxPct,
    hsn: creditNoteItems.hsnCode, code: items.code, name: items.name, unit: items.unit, itemHsn: items.hsnCode, itemType: items.itemType,
  }).from(creditNoteItems).innerJoin(items, eq(creditNoteItems.itemId, items.id)).where(eq(creditNoteItems.creditNoteId, noteId))
  const hsnDefaults = await getHsnDefaults()
  const doc: GstDoc = {
    kind: 'CRN', no: n.noteNo, date: plantDay(n.noteDate), seller: await sellerParty(),
    buyer: { gstin: n.cGstin, legalName: n.cName, address: n.cAddress, city: n.cCity, pincode: n.cPin, stateName: n.cState, phone: n.cPhone, email: n.cEmail },
    interState: num(n.igst) > 0,
    lines: lines.map(l => ({
      description: [l.code, l.name].filter(Boolean).join(' '), hsn: l.hsn ?? hsnFor({ hsnCode: l.itemHsn, itemType: l.itemType }, hsnDefaults), qty: num(l.qty), unit: l.unit,
      unitPrice: num(l.unitPrice), amount: num(l.amount), taxPct: num(l.taxPct),
    })),
    discount: 0,
    totals: { subtotal: num(n.subtotal), taxAmount: num(n.taxAmount), cgst: num(n.cgst), sgst: num(n.sgst), igst: num(n.igst), total: num(n.total) },
    refInvoice: { no: n.invNo, date: plantDay(n.invoiceDate) },
  }
  return { note: n, doc }
}

/**
 * A delivery challan as a GST document for its e-way bill — no tax is charged, the value is what the rules ask for:
 * the customer's own material going back (job-work returns), or goods sent to a job worker (job work).
 */
const challanDoc = async (kind: 'return' | 'jobwork', id: string): Promise<{ no: string; doc: GstDoc }> => {
  const hsnDefaults = await getHsnDefaults()
  const party = (v: { name: string; gstin: string | null; address: string | null; city: string | null; pin: string | null; state: string | null; phone: string | null; email: string | null }) =>
    ({ gstin: v.gstin, legalName: v.name, address: v.address, city: v.city, pincode: v.pin, stateName: v.state, phone: v.phone, email: v.email })
  const pcols = { name: vendors.name, gstin: vendors.gstNumber, address: vendors.address, city: vendors.city, pin: vendors.pincode, state: vendors.state, phone: vendors.phone, email: vendors.email }
  const seller = await sellerParty()
  if (kind === 'return') {
    const [r] = await db.select({
      ...pcols, no: materialReturns.returnNo, date: materialReturns.returnDate, qty: materialReturns.qty, value: materialReturns.valuePerPiece,
      vehicleNo: materialReturns.vehicleNo, transporter: materialReturns.transporter, transporterId: materialReturns.transporterId,
      lrNo: materialReturns.lrNo, distanceKm: materialReturns.distanceKm, invoiceId: materialReturns.invoiceId,
      code: items.code, itemName: items.name, unit: items.unit, itemHsn: items.hsnCode, itemType: items.itemType,
    }).from(materialReturns).innerJoin(vendors, eq(materialReturns.customerId, vendors.id)).innerJoin(items, eq(materialReturns.itemId, items.id))
      .where(eq(materialReturns.id, id)).limit(1)
    if (!r) throw new AppError('Challan not found', 404)
    if (r.itemType !== 'JOB_WORK') throw new AppError(`${r.no} sent our own goods — their e-way bill is made from the tax invoice that went with them`, 409)
    const qty = num(r.qty), rate = num(r.value)
    return { no: r.no, doc: {
      kind: 'CHL', subSupplyType: 6, no: r.no, date: plantDay(r.date), seller, buyer: party(r), interState: false,
      lines: [{ description: `${r.code} ${r.itemName} (returned)`, hsn: hsnFor({ hsnCode: r.itemHsn, itemType: 'IN_HOUSE' }, hsnDefaults), qty, unit: r.unit, unitPrice: rate, amount: Math.round(qty * rate * 100) / 100, taxPct: 0 }],
      discount: 0, totals: { subtotal: qty * rate, taxAmount: 0, cgst: 0, sgst: 0, igst: 0, total: Math.round(qty * rate * 100) / 100 },
      transport: { transporterId: r.transporterId, transporterName: r.transporter, distanceKm: r.distanceKm, vehicleNo: r.vehicleNo, lrNo: r.lrNo, lrDate: r.lrNo ? plantDay(r.date) : null },
    } }
  }
  const [j] = await db.select({
    ...pcols, no: jobWorkChallans.challanNo, date: jobWorkChallans.challanDate, qty: jobWorkChallans.qtySent, value: jobWorkChallans.valuePerPiece,
    hsn: jobWorkChallans.hsnCode, process: jobWorkChallans.process, unit: jobWorkChallans.unit,
    vehicleNo: jobWorkChallans.vehicleNo, transporter: jobWorkChallans.transporter, transporterId: jobWorkChallans.transporterId,
    lrNo: jobWorkChallans.lrNo, distanceKm: jobWorkChallans.distanceKm, code: items.code, itemName: items.name, itemHsn: items.hsnCode,
  }).from(jobWorkChallans).innerJoin(vendors, eq(jobWorkChallans.vendorId, vendors.id)).innerJoin(items, eq(jobWorkChallans.itemId, items.id))
    .where(eq(jobWorkChallans.id, id)).limit(1)
  if (!j) throw new AppError('Challan not found', 404)
  const qty = num(j.qty), rate = num(j.value)
  return { no: j.no, doc: {
    kind: 'CHL', subSupplyType: 4, no: j.no, date: plantDay(j.date), seller, buyer: party(j), interState: false,
    lines: [{ description: `${j.code} ${j.itemName}${j.process ? ` for ${j.process}` : ''}`, hsn: j.hsn ?? hsnFor({ hsnCode: j.itemHsn, itemType: 'IN_HOUSE' }, hsnDefaults), qty, unit: j.unit, unitPrice: rate, amount: Math.round(qty * rate * 100) / 100, taxPct: 0 }],
    discount: 0, totals: { subtotal: qty * rate, taxAmount: 0, cgst: 0, sgst: 0, igst: 0, total: Math.round(qty * rate * 100) / 100 },
    transport: { transporterId: j.transporterId, transporterName: j.transporter, distanceKm: j.distanceKm, vehicleNo: j.vehicleNo, lrNo: j.lrNo, lrDate: j.lrNo ? plantDay(j.date) : null },
  } }
}

/** The portal's answer, pasted as JSON, or the fields typed in */
const irpResultOf = (body: SaveIrn): IrpResult => {
  if (body.response) {
    const parsed = parseIrpResponse(body.response)
    if (!parsed) throw new AppError('Could not find an IRN in what you pasted. Paste the whole answer from the e-invoice portal.', 400)
    return parsed
  }
  if (!body.irn) throw new AppError('Paste the portal answer or enter the IRN', 400)
  return {
    irn: body.irn.toLowerCase(), ackNo: body.ackNo ?? null, ackDate: body.ackDate ?? null, signedQrCode: body.signedQrCode ?? null,
    ewbNo: body.ewbNo ?? null, ewbDate: body.ewbDate ?? null, ewbValidUntil: body.ewbValidUntil ?? null,
  }
}

/** QR image (data URL) of the signed QR the portal returned, for the printed invoice */
export const qrImageOf = async (signedQr: string | null) =>
  signedQr ? QRCode.toDataURL(signedQr, { errorCorrectionLevel: 'M', margin: 1, width: 220 }) : null

/** E-invoice switched off for the company (Company rules → Invoicing): no files */
const assertEinvoiceOn = async () => {
  if ((await rulesOf('invoicing')).einvoiceMode === 'OFF') {
    throw new AppError('E-invoice is switched off for your company. An admin can switch it on in Admin → Settings → Company rules.', 409)
  }
}

export const einvoiceController = {
  invoiceJson: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await assertEinvoiceOn()
      const { inv, doc } = await invoiceDoc(req.params.id)
      const problems = einvoiceProblems(doc)
      success(res, { problems, fileName: `einvoice-${inv.invNo}.json`, json: problems.length ? null : buildEinvoice(doc), irn: inv.irn })
    } catch (err) { next(err) }
  },

  /** GET …/eway-bill of a return challan (customer's material) or a job-work challan */
  challanEwayJson: (kind: 'return' | 'jobwork') => async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { no, doc } = await challanDoc(kind, req.params.id)
      const problems = ewayBillProblems(doc)
      success(res, { problems, fileName: `ewaybill-${no}.json`, json: problems.length ? null : buildEwayBill(doc) })
    } catch (err) { next(err) }
  },

  invoiceEwayJson: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { inv, doc } = await invoiceDoc(req.params.id)
      const problems = ewayBillProblems(doc)
      success(res, { problems, fileName: `ewaybill-${inv.invNo}.json`, json: problems.length ? null : buildEwayBill(doc) })
    } catch (err) { next(err) }
  },

  saveInvoiceIrn: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const r = irpResultOf(req.body as SaveIrn)
      const invNo = await db.transaction(async (tx) => {
        const [inv] = await tx.select({ id: invoices.id, invNo: invoices.invNo, status: invoices.status, irn: invoices.irn, irnCancelledAt: invoices.irnCancelledAt, dnId: invoices.dnId })
          .from(invoices).where(eq(invoices.id, req.params.id)).for('update').limit(1)
        if (!inv) throw new AppError('Invoice not found', 404)
        if (inv.status === 'CANCELLED') throw new AppError('This invoice is cancelled', 400)
        if (inv.irn && !inv.irnCancelledAt && inv.irn !== r.irn) throw new AppError('This invoice already has another IRN. Cancel that one on the portal and mark it cancelled here first.', 409)
        await tx.update(invoices).set({ irn: r.irn, ackNo: r.ackNo, ackDate: r.ackDate, signedQrCode: r.signedQrCode, irnCancelledAt: null }).where(eq(invoices.id, inv.id))
        // An e-way bill generated together with the IRN belongs to the dispatch note
        if (r.ewbNo && inv.dnId) {
          await tx.update(dispatchNotes).set({ ewayBillNo: r.ewbNo, ewayBillDate: r.ewbDate, ewayBillValidUntil: r.ewbValidUntil }).where(eq(dispatchNotes.id, inv.dnId))
        } else if (r.ewbNo) {
          // A scrap sale has no dispatch note: the e-way bill is kept on the sale(s) of this invoice
          await tx.update(scrapSales).set({ ewayBillNo: r.ewbNo, ewayBillDate: r.ewbDate, ewayBillValidUntil: r.ewbValidUntil }).where(eq(scrapSales.invoiceId, inv.id))
        }
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'EINVOICE_IRN_SAVED', entityType: 'invoice', entityId: inv.id,
          oldValues: { irn: inv.irn }, newValues: { invNo: inv.invNo, irn: r.irn, ackNo: r.ackNo, ewbNo: r.ewbNo }, ipAddress: req.ip ?? null,
        })
        return inv.invNo
      })
      success(res, { invNo, irn: r.irn, ackNo: r.ackNo, ewbNo: r.ewbNo }, 'IRN saved')
    } catch (err) { next(err) }
  },

  /** POST /invoices/:id/irn/cancel — the IRN was cancelled on the portal (allowed there within 24 hours) */
  cancelInvoiceIrn: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const invNo = await db.transaction(async (tx) => {
        const [inv] = await tx.select({ id: invoices.id, invNo: invoices.invNo, irn: invoices.irn, irnCancelledAt: invoices.irnCancelledAt })
          .from(invoices).where(eq(invoices.id, req.params.id)).for('update').limit(1)
        if (!inv) throw new AppError('Invoice not found', 404)
        if (!inv.irn || inv.irnCancelledAt) throw new AppError('This invoice has no live IRN', 409)
        await tx.update(invoices).set({ irnCancelledAt: new Date() }).where(eq(invoices.id, inv.id))
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'EINVOICE_IRN_CANCELLED', entityType: 'invoice', entityId: inv.id,
          newValues: { invNo: inv.invNo, irn: inv.irn, reason: (req.body as { reason?: string }).reason ?? null }, ipAddress: req.ip ?? null,
        })
        return inv.invNo
      })
      success(res, { invNo }, 'IRN marked as cancelled')
    } catch (err) { next(err) }
  },

  creditNoteJson: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await assertEinvoiceOn()
      const { note, doc } = await creditNoteDoc(req.params.id)
      const problems = einvoiceProblems(doc)
      success(res, { problems, fileName: `einvoice-${note.noteNo}.json`, json: problems.length ? null : buildEinvoice(doc) })
    } catch (err) { next(err) }
  },

  saveCreditNoteIrn: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const r = irpResultOf(req.body as SaveIrn)
      const noteNo = await db.transaction(async (tx) => {
        const [n] = await tx.select({ id: creditNotes.id, noteNo: creditNotes.noteNo, status: creditNotes.status, irn: creditNotes.irn })
          .from(creditNotes).where(and(eq(creditNotes.id, req.params.id))).for('update').limit(1)
        if (!n) throw new AppError('Credit note not found', 404)
        if (n.status !== 'ISSUED') throw new AppError('Only an issued credit note can carry an IRN', 400)
        await tx.update(creditNotes).set({ irn: r.irn, ackNo: r.ackNo, ackDate: r.ackDate, signedQrCode: r.signedQrCode }).where(eq(creditNotes.id, n.id))
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'EINVOICE_IRN_SAVED', entityType: 'credit_note', entityId: n.id,
          oldValues: { irn: n.irn }, newValues: { noteNo: n.noteNo, irn: r.irn, ackNo: r.ackNo }, ipAddress: req.ip ?? null,
        })
        return n.noteNo
      })
      success(res, { noteNo, irn: r.irn, ackNo: r.ackNo }, 'IRN saved')
    } catch (err) { next(err) }
  },
}

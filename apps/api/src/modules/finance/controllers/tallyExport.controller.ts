// Finance → Tally export: sales invoices, credit notes, payments received, debit notes, vendor bills (purchases) and
// money paid out (to vendors, credit refunded to customers; vendors paying back credit comes in as a receipt) of a
// period as one Tally import file (XML), with the customer / vendor ledgers when asked. Cancelled and draft documents
// and undone refunds are left out. Credit moved from one invoice / bill to another is not exported: in Tally both
// sit in the same party ledger, so nothing changes there.
// The ledger names the company uses in Tally are remembered (system_configs TALLY_LEDGERS). XML: ../tallyXml.ts.
import { Request, Response, NextFunction } from 'express'
import { and, eq, gte, inArray, isNull, lt, ne, notInArray } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  invoices, creditNotes, payments, debitNotes, vendors, systemConfigs, vendorBills, vendorPayments, customerCreditMoves, vendorCreditMoves,
} from '@/db/schema'
import { currentTenant } from '@/platform/context'
import { getTenantSettings } from '@/modules/admin/tenantSettings'
import { upsertConfig } from '@/modules/admin/admin.helpers'
import { writeAudit } from '@/services/auditLog'
import { success } from '@/utils/response'
import { plantTimeZone } from '@/modules/reports/shiftReports'
import { dateInZone } from '@/modules/reports/shiftTime'
import { GST_STATE_CODES } from '@/utils/gstin'
import { gstStateCode } from '@/modules/dispatch/gst'
import { buildTallyXml, DEFAULT_LEDGERS, DEFAULT_VOUCHER_TYPES, type TallyVoucherTypes, type TallyLedgers, type PartyLedger, type GstVoucher, type ReceiptVoucher, type PaymentVoucher } from '../tallyXml'
import type { TallyExportInput } from '../finance.validation'

const LEDGERS_KEY = 'TALLY_LEDGERS'
const VOUCHER_TYPES_KEY = 'TALLY_VOUCHER_TYPES'
const num = (v: unknown) => Number(v ?? 0) || 0
const day = (d: Date) => dateInZone(d.getTime(), plantTimeZone())

/** The company's Tally ledger names: remembered ones over the defaults */
export const savedLedgers = async (): Promise<TallyLedgers> => {
  const [row] = await db.select({ v: systemConfigs.configValue }).from(systemConfigs).where(eq(systemConfigs.configKey, LEDGERS_KEY)).limit(1)
  try {
    const saved = row?.v ? JSON.parse(row.v) as Partial<TallyLedgers> : {}
    return { ...DEFAULT_LEDGERS, ...Object.fromEntries(Object.entries(saved).filter(([k, v]) => k in DEFAULT_LEDGERS && typeof v === 'string' && v.trim())) }
  } catch {
    return DEFAULT_LEDGERS
  }
}

const stateOf = (gstin: string | null, stateName: string | null) => {
  const code = gstStateCode(gstin)
  return (code ? GST_STATE_CODES[code] : null) ?? stateName ?? null
}

/** The company's Tally voucher type names: remembered ones over the defaults */
export const savedVoucherTypes = async (): Promise<TallyVoucherTypes> => {
  const [row] = await db.select({ v: systemConfigs.configValue }).from(systemConfigs).where(eq(systemConfigs.configKey, VOUCHER_TYPES_KEY)).limit(1)
  try {
    const saved = row?.v ? JSON.parse(row.v) as Partial<TallyVoucherTypes> : {}
    return { ...DEFAULT_VOUCHER_TYPES, ...Object.fromEntries(Object.entries(saved).filter(([k, v]) => k in DEFAULT_VOUCHER_TYPES && typeof v === 'string' && v.trim())) }
  } catch {
    return DEFAULT_VOUCHER_TYPES
  }
}

export const tallyExportController = {
  /** Ledger names (the response shape older screens read) with the voucher type names alongside */
  ledgers: async (_req: Request, res: Response, next: NextFunction) => {
    try { success(res, { ...(await savedLedgers()), voucherTypes: await savedVoucherTypes() }) } catch (err) { next(err) }
  },

  exportXml: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as TallyExportInput
      // Older screens send only the dates: then sales vouchers only, as before
      const include = body.include ?? { sales: true, creditNotes: false, receipts: false, debitNotes: false, parties: false, purchases: false, payments: false }
      const ledgers = { ...(await savedLedgers()), ...(body.ledgers ?? {}) }
      if (body.ledgers) await upsertConfig(LEDGERS_KEY, JSON.stringify(ledgers), 'finance', req.user?.userId)
      const voucherTypes = { ...(await savedVoucherTypes()), ...(body.voucherTypes ?? {}) }
      if (body.voucherTypes) await upsertConfig(VOUCHER_TYPES_KEY, JSON.stringify(voucherTypes), 'finance', req.user?.userId)
      const from = body.fromDate
      const end = new Date(body.toDate.getTime() + 86_400_000)

      const gst: GstVoucher[] = []
      const receipts: ReceiptVoucher[] = []
      const paid: PaymentVoucher[] = []
      const customerIds = new Set<string>()
      const vendorIds = new Set<string>()

      if (include.sales) {
        const rows = await db.select({
          invNo: invoices.invNo, date: invoices.invoiceDate, customerId: invoices.customerId, party: vendors.name,
          subtotal: invoices.subtotal, discount: invoices.discountAmount, cgst: invoices.cgstAmount, sgst: invoices.sgstAmount,
          igst: invoices.igstAmount, total: invoices.totalAmount, notes: invoices.notes,
        }).from(invoices).innerJoin(vendors, eq(invoices.customerId, vendors.id))
          .where(and(gte(invoices.invoiceDate, from), lt(invoices.invoiceDate, end), notInArray(invoices.status, ['DRAFT', 'CANCELLED'])))
          .orderBy(invoices.invoiceDate).limit(20_000)
        for (const r of rows) {
          customerIds.add(r.customerId)
          gst.push({ kind: 'SALES', no: r.invNo, date: day(r.date), party: r.party, taxable: num(r.subtotal) - num(r.discount),
            cgst: num(r.cgst), sgst: num(r.sgst), igst: num(r.igst), total: num(r.total), narration: r.notes })
        }
      }
      if (include.creditNotes) {
        const rows = await db.select({
          noteNo: creditNotes.noteNo, date: creditNotes.noteDate, customerId: creditNotes.customerId, party: vendors.name,
          subtotal: creditNotes.subtotal, cgst: creditNotes.cgstAmount, sgst: creditNotes.sgstAmount, igst: creditNotes.igstAmount,
          total: creditNotes.totalAmount, invNo: invoices.invNo, reason: creditNotes.reason,
        }).from(creditNotes).innerJoin(vendors, eq(creditNotes.customerId, vendors.id))
          .innerJoin(invoices, eq(creditNotes.invoiceId, invoices.id))
          .where(and(gte(creditNotes.noteDate, from), lt(creditNotes.noteDate, end), eq(creditNotes.status, 'ISSUED')))
          .orderBy(creditNotes.noteDate).limit(20_000)
        for (const r of rows) {
          customerIds.add(r.customerId)
          gst.push({ kind: 'CREDIT_NOTE', no: r.noteNo, date: day(r.date), party: r.party, taxable: num(r.subtotal),
            cgst: num(r.cgst), sgst: num(r.sgst), igst: num(r.igst), total: num(r.total), reference: r.invNo, narration: r.reason.replace(/_/g, ' ').toLowerCase() })
        }
      }
      if (include.receipts) {
        const rows = await db.select({
          id: payments.id, date: payments.paymentDate, amount: payments.amount, mode: payments.paymentMode, ref: payments.referenceNo,
          invNo: invoices.invNo, customerId: invoices.customerId, party: vendors.name,
        }).from(payments).innerJoin(invoices, eq(payments.invoiceId, invoices.id))
          .innerJoin(vendors, eq(invoices.customerId, vendors.id))
          .where(and(gte(payments.paymentDate, from), lt(payments.paymentDate, end)))
          .orderBy(payments.paymentDate).limit(20_000)
        for (const r of rows) {
          customerIds.add(r.customerId)
          receipts.push({ id: r.id, date: day(r.date), party: r.party, amount: num(r.amount), mode: r.mode, reference: r.ref, invoiceNo: r.invNo })
        }
      }
      if (include.debitNotes) {
        const rows = await db.select({
          noteNo: debitNotes.noteNo, date: debitNotes.noteDate, vendorId: debitNotes.vendorId, party: vendors.name,
          subtotal: debitNotes.subtotal, cgst: debitNotes.cgstAmount, sgst: debitNotes.sgstAmount, igst: debitNotes.igstAmount,
          total: debitNotes.totalAmount, bill: debitNotes.vendorBillNo, reason: debitNotes.reason,
        }).from(debitNotes).innerJoin(vendors, eq(debitNotes.vendorId, vendors.id))
          .where(and(gte(debitNotes.noteDate, from), lt(debitNotes.noteDate, end), eq(debitNotes.status, 'ISSUED')))
          .orderBy(debitNotes.noteDate).limit(20_000)
        for (const r of rows) {
          vendorIds.add(r.vendorId)
          gst.push({ kind: 'DEBIT_NOTE', no: r.noteNo, date: day(r.date), party: r.party, taxable: num(r.subtotal),
            cgst: num(r.cgst), sgst: num(r.sgst), igst: num(r.igst), total: num(r.total), reference: r.bill, narration: r.reason.replace(/_/g, ' ').toLowerCase() })
        }
      }

      if (include.purchases) {
        const rows = await db.select({
          billNo: vendorBills.billNo, vendorBillNo: vendorBills.vendorBillNo, date: vendorBills.billDate, vendorId: vendorBills.vendorId,
          party: vendors.name, subtotal: vendorBills.subtotal, cgst: vendorBills.cgstAmount, sgst: vendorBills.sgstAmount,
          igst: vendorBills.igstAmount, roundOff: vendorBills.roundOff, total: vendorBills.totalAmount,
        }).from(vendorBills).innerJoin(vendors, eq(vendorBills.vendorId, vendors.id))
          .where(and(gte(vendorBills.billDate, from), lt(vendorBills.billDate, end), ne(vendorBills.status, 'CANCELLED')))
          .orderBy(vendorBills.billDate).limit(20_000)
        for (const r of rows) {
          vendorIds.add(r.vendorId)
          gst.push({ kind: 'PURCHASE', no: r.billNo, date: day(r.date), party: r.party, taxable: num(r.subtotal), cgst: num(r.cgst),
            sgst: num(r.sgst), igst: num(r.igst), roundOff: num(r.roundOff), total: num(r.total), narration: `Vendor bill ${r.vendorBillNo}` })
        }
      }
      if (include.payments) {
        const toVendors = await db.select({
          id: vendorPayments.id, date: vendorPayments.paymentDate, amount: vendorPayments.amount, mode: vendorPayments.paymentMode,
          ref: vendorPayments.referenceNo, vendorBillNo: vendorBills.vendorBillNo, vendorId: vendorBills.vendorId, party: vendors.name,
        }).from(vendorPayments).innerJoin(vendorBills, eq(vendorPayments.billId, vendorBills.id))
          .innerJoin(vendors, eq(vendorBills.vendorId, vendors.id))
          .where(and(gte(vendorPayments.paymentDate, from), lt(vendorPayments.paymentDate, end)))
          .orderBy(vendorPayments.paymentDate).limit(20_000)
        for (const r of toVendors) {
          vendorIds.add(r.vendorId)
          paid.push({ id: r.id, date: day(r.date), party: r.party, amount: num(r.amount), mode: r.mode, reference: r.ref, against: `bill ${r.vendorBillNo}` })
        }
        // Credit paid back to customers (a refund is money out of the bank, into the customer's ledger)
        const refunds = await db.select({
          id: customerCreditMoves.id, date: customerCreditMoves.moveDate, amount: customerCreditMoves.amount, mode: customerCreditMoves.paymentMode,
          ref: customerCreditMoves.referenceNo, customerId: customerCreditMoves.customerId, party: vendors.name, invNo: invoices.invNo,
        }).from(customerCreditMoves).innerJoin(vendors, eq(customerCreditMoves.customerId, vendors.id))
          .innerJoin(invoices, eq(customerCreditMoves.fromInvoiceId, invoices.id))
          .where(and(eq(customerCreditMoves.kind, 'REFUNDED'), isNull(customerCreditMoves.cancelledAt), gte(customerCreditMoves.moveDate, from), lt(customerCreditMoves.moveDate, end)))
          .orderBy(customerCreditMoves.moveDate).limit(20_000)
        for (const r of refunds) {
          customerIds.add(r.customerId)
          paid.push({ id: r.id, date: day(r.date), party: r.party, amount: num(r.amount), mode: r.mode ?? 'NEFT', reference: r.ref, against: `credit refund (${r.invNo})` })
        }
        // Vendors paying back what a debit note left them owing
        const back = await db.select({
          id: vendorCreditMoves.id, date: vendorCreditMoves.moveDate, amount: vendorCreditMoves.amount, mode: vendorCreditMoves.paymentMode,
          ref: vendorCreditMoves.referenceNo, vendorId: vendorCreditMoves.vendorId, party: vendors.name, vendorBillNo: vendorBills.vendorBillNo,
        }).from(vendorCreditMoves).innerJoin(vendors, eq(vendorCreditMoves.vendorId, vendors.id))
          .innerJoin(vendorBills, eq(vendorCreditMoves.fromBillId, vendorBills.id))
          .where(and(eq(vendorCreditMoves.kind, 'REFUNDED'), isNull(vendorCreditMoves.cancelledAt), gte(vendorCreditMoves.moveDate, from), lt(vendorCreditMoves.moveDate, end)))
          .orderBy(vendorCreditMoves.moveDate).limit(20_000)
        for (const r of back) {
          vendorIds.add(r.vendorId)
          receipts.push({ id: r.id, date: day(r.date), party: r.party, amount: num(r.amount), mode: r.mode ?? 'NEFT', reference: r.ref, invoiceNo: `debit note credit (bill ${r.vendorBillNo})` })
        }
      }

      const parties: PartyLedger[] = []
      if (include.parties) {
        if (customerIds.size) {
          const cs = await db.select({ name: vendors.name, gstin: vendors.gstNumber, state: vendors.state, address: vendors.address })
            .from(vendors).where(inArray(vendors.id, [...customerIds]))
          parties.push(...cs.map(c => ({ name: c.name, group: 'Sundry Debtors' as const, gstin: c.gstin, state: stateOf(c.gstin, c.state), address: c.address })))
        }
        if (vendorIds.size) {
          const vs = await db.select({ name: vendors.name, gstin: vendors.gstNumber, address: vendors.address })
            .from(vendors).where(inArray(vendors.id, [...vendorIds]))
          parties.push(...vs.map(v => ({ name: v.name, group: 'Sundry Creditors' as const, gstin: v.gstin, state: stateOf(v.gstin, null), address: v.address })))
        }
      }

      const company = (await getTenantSettings()).company_name || currentTenant().name
      const xml = buildTallyXml({ company, ledgers, voucherTypes, parties, gst, receipts, payments: paid })
      const voucherCount = gst.length + receipts.length + paid.length
      // Exports of money data are traceable (who took which period)
      await writeAudit(db, {
        userId: req.user?.userId, action: 'TALLY_EXPORT', entityType: 'finance', entityId: null,
        newValues: { from: day(from), to: day(body.toDate), vouchers: voucherCount, include }, ipAddress: req.ip ?? null,
      })
      res.setHeader('Content-Type', 'application/xml; charset=utf-8')
      res.setHeader('Content-Disposition', `attachment; filename="tally-${day(from)}-to-${day(body.toDate)}.xml"`)
      res.setHeader('X-Voucher-Count', String(voucherCount))
      res.send(xml)
    } catch (err) { next(err) }
  },
}

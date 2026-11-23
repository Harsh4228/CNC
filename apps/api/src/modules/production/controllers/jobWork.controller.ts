// Production → Job work: the delivery challans of outsourced steps (made when pieces are sent), what came back, the
// pieces still at vendors (1-year limit) and the ITC-04 return (goods sent in the period: table 4; received back:
// table 5A). Logic in ../jobWork.ts.
import { Request, Response, NextFunction } from 'express'
import { and, count, desc, eq, gte, ilike, lt, or, asc } from 'drizzle-orm'
import { db } from '@/config/database'
import { jobWorkChallans, jobWorkReceipts, vendors, items, workOrders } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { tableQueryFor } from '@/utils/tableQuery'
import { auditInTx } from '@/modules/auth/audit'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import { GST_STATE_CODES } from '@/utils/gstin'
import { gstStateCode } from '@/modules/dispatch/gst'
import { ageAtVendor } from '../jobWork'
import type { JobWorkListQuery, UpdateChallan, Itc04Query } from '../production.validation'

const num = (v: unknown) => Number(v ?? 0) || 0
const round2 = (v: number) => Math.round(v * 100) / 100
const stateOf = (gstin: string | null) => {
  const code = gstStateCode(gstin)
  return code ? `${code}-${GST_STATE_CODES[code] ?? ''}` : ''
}

const columns = {
  id: jobWorkChallans.id, challanNo: jobWorkChallans.challanNo, challanDate: jobWorkChallans.challanDate,
  vendorId: jobWorkChallans.vendorId, vendorName: vendors.name, vendorGstin: vendors.gstNumber,
  itemCode: items.code, itemName: items.name, process: jobWorkChallans.process, hsnCode: jobWorkChallans.hsnCode,
  unit: jobWorkChallans.unit, qtySent: jobWorkChallans.qtySent, qtyReceived: jobWorkChallans.qtyReceived,
  qtyRejected: jobWorkChallans.qtyRejected, valuePerPiece: jobWorkChallans.valuePerPiece, taxPct: jobWorkChallans.taxPct,
  expectedReturn: jobWorkChallans.expectedReturn, status: jobWorkChallans.status, closedAt: jobWorkChallans.closedAt,
  woNo: workOrders.woNo, vehicleNo: jobWorkChallans.vehicleNo, notes: jobWorkChallans.notes,
}

const shape = <T extends { qtySent: string; qtyReceived: string; qtyRejected: string; valuePerPiece: string; challanDate: Date; status: string }>(r: T, now = new Date()) => {
  const atVendor = Math.max(0, num(r.qtySent) - num(r.qtyReceived) - num(r.qtyRejected))
  const age = ageAtVendor(r.challanDate, now)
  return {
    ...r,
    atVendor,
    value: round2(num(r.qtySent) * num(r.valuePerPiece)),
    daysOut: r.status === 'OPEN' ? age.days : null,
    nearLimit: r.status === 'OPEN' && age.warning,
    pastLimit: r.status === 'OPEN' && age.overdue,
  }
}

export const jobWorkController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        id: jobWorkChallans.id, challanNo: jobWorkChallans.challanNo, challanDate: jobWorkChallans.challanDate,
        vendorName: vendors.name, itemCode: items.code, status: jobWorkChallans.status, qtySent: jobWorkChallans.qtySent,
      }, jobWorkChallans.id)
      const q = req.query as unknown as JobWorkListQuery
      const page = q.page ?? 1
      const pageSize = q.pageSize ?? 20
      const where = tq.whereWith(and(
        q.status ? eq(jobWorkChallans.status, q.status) : undefined,
        q.vendorId ? eq(jobWorkChallans.vendorId, q.vendorId) : undefined,
        q.search ? or(ilike(jobWorkChallans.challanNo, `%${q.search}%`), ilike(vendors.name, `%${q.search}%`), ilike(items.code, `%${q.search}%`)) : undefined,
      ))
      const base = () => db.select(columns).from(jobWorkChallans)
        .innerJoin(vendors, eq(jobWorkChallans.vendorId, vendors.id))
        .innerJoin(items, eq(jobWorkChallans.itemId, items.id))
        .leftJoin(workOrders, eq(jobWorkChallans.woId, workOrders.id))
      const rows = await base().where(where).orderBy(...tq.orderBy(desc(jobWorkChallans.challanDate))).limit(pageSize).offset((page - 1) * pageSize)
      const [{ total }] = await db.select({ total: count() }).from(jobWorkChallans)
        .innerJoin(vendors, eq(jobWorkChallans.vendorId, vendors.id))
        .innerJoin(items, eq(jobWorkChallans.itemId, items.id))
        .where(where)
      // Banner: how many open challans are close to / past the 1-year limit (whole list, not this page)
      const open = await db.select({ challanDate: jobWorkChallans.challanDate }).from(jobWorkChallans).where(eq(jobWorkChallans.status, 'OPEN'))
      const now = new Date()
      const summary = {
        open: open.length,
        nearLimit: open.filter(o => ageAtVendor(o.challanDate, now).warning && !ageAtVendor(o.challanDate, now).overdue).length,
        pastLimit: open.filter(o => ageAtVendor(o.challanDate, now).overdue).length,
      }
      const t = Number(total)
      success(res, { items: rows.map(r => shape(r, now)), total: t, page, pageSize, limit: pageSize, totalPages: Math.ceil(t / pageSize), summary })
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [row] = await db.select({ ...columns, vendorAddress: vendors.address, itemUnit: items.unit })
        .from(jobWorkChallans)
        .innerJoin(vendors, eq(jobWorkChallans.vendorId, vendors.id))
        .innerJoin(items, eq(jobWorkChallans.itemId, items.id))
        .leftJoin(workOrders, eq(jobWorkChallans.woId, workOrders.id))
        .where(eq(jobWorkChallans.id, req.params.id)).limit(1)
      if (!row) throw new AppError('Challan not found', 404)
      const receipts = await db.select().from(jobWorkReceipts).where(eq(jobWorkReceipts.challanId, row.id)).orderBy(asc(jobWorkReceipts.receivedAt))
      success(res, { ...shape(row), receipts, company: await companyDetails() })
    } catch (err) { next(err) }
  },

  /** PUT /job-work/challans/:id — correct value, GST rate, HSN, vehicle or notes (open challans only) */
  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as UpdateChallan
      await db.transaction(async (tx) => {
        const [c] = await tx.select({ id: jobWorkChallans.id, status: jobWorkChallans.status, valuePerPiece: jobWorkChallans.valuePerPiece, taxPct: jobWorkChallans.taxPct, hsnCode: jobWorkChallans.hsnCode })
          .from(jobWorkChallans).where(eq(jobWorkChallans.id, req.params.id)).for('update').limit(1)
        if (!c) throw new AppError('Challan not found', 404)
        if (c.status !== 'OPEN') throw new AppError('This challan is closed: its goods are all back', 409)
        const set = {
          ...(data.valuePerPiece !== undefined ? { valuePerPiece: data.valuePerPiece.toFixed(2) } : {}),
          ...(data.taxPct !== undefined ? { taxPct: String(data.taxPct) } : {}),
          ...(data.hsnCode !== undefined ? { hsnCode: data.hsnCode } : {}),
          ...(data.vehicleNo !== undefined ? { vehicleNo: data.vehicleNo } : {}),
          ...(data.notes !== undefined ? { notes: data.notes } : {}),
        }
        if (!Object.keys(set).length) throw new AppError('Nothing to change', 400)
        await tx.update(jobWorkChallans).set(set).where(eq(jobWorkChallans.id, c.id))
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'JOB_WORK_CHALLAN_CHANGED', entityType: 'job_work_challan', entityId: c.id,
          oldValues: { valuePerPiece: c.valuePerPiece, taxPct: c.taxPct, hsnCode: c.hsnCode }, newValues: set, ipAddress: req.ip ?? null,
        })
      })
      success(res, { id: req.params.id }, 'Challan updated')
    } catch (err) { next(err) }
  },

  /** GET /job-work/itc04?from&to — the ITC-04 tables for the period (dates inclusive) */
  itc04: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { from, to } = req.query as unknown as Itc04Query
      const end = new Date(to.getTime() + 86_400_000)
      const sent = await db.select({
        challanNo: jobWorkChallans.challanNo, challanDate: jobWorkChallans.challanDate, vendorName: vendors.name, vendorGstin: vendors.gstNumber,
        itemCode: items.code, itemName: items.name, process: jobWorkChallans.process, hsnCode: jobWorkChallans.hsnCode,
        unit: jobWorkChallans.unit, qtySent: jobWorkChallans.qtySent, valuePerPiece: jobWorkChallans.valuePerPiece, taxPct: jobWorkChallans.taxPct,
      }).from(jobWorkChallans)
        .innerJoin(vendors, eq(jobWorkChallans.vendorId, vendors.id))
        .innerJoin(items, eq(jobWorkChallans.itemId, items.id))
        .where(and(gte(jobWorkChallans.challanDate, from), lt(jobWorkChallans.challanDate, end)))
        .orderBy(asc(jobWorkChallans.challanDate))
        .limit(10_000)
      const back = await db.select({
        receivedAt: jobWorkReceipts.receivedAt, okQty: jobWorkReceipts.okQty, rejectedQty: jobWorkReceipts.rejectedQty, vendorChallanNo: jobWorkReceipts.vendorChallanNo,
        challanNo: jobWorkChallans.challanNo, challanDate: jobWorkChallans.challanDate, vendorName: vendors.name, vendorGstin: vendors.gstNumber,
        itemCode: items.code, itemName: items.name, process: jobWorkChallans.process, unit: jobWorkChallans.unit,
      }).from(jobWorkReceipts)
        .innerJoin(jobWorkChallans, eq(jobWorkReceipts.challanId, jobWorkChallans.id))
        .innerJoin(vendors, eq(jobWorkChallans.vendorId, vendors.id))
        .innerJoin(items, eq(jobWorkChallans.itemId, items.id))
        .where(and(gte(jobWorkReceipts.receivedAt, from), lt(jobWorkReceipts.receivedAt, end)))
        .orderBy(asc(jobWorkReceipts.receivedAt))
        .limit(10_000)
      const ours = gstStateCode((await companyDetails()).gstNumber)
      const table4 = sent.map(s => {
        const inter = !!ours && !!gstStateCode(s.vendorGstin) && gstStateCode(s.vendorGstin) !== ours
        const rate = num(s.taxPct)
        return {
          jobWorkerGstin: s.vendorGstin ?? '', jobWorkerState: s.vendorGstin ? stateOf(s.vendorGstin) : '', jobWorkerName: s.vendorName,
          challanNo: s.challanNo, challanDate: s.challanDate, typeOfGoods: 'Inputs',
          description: `${s.itemCode} ${s.itemName}${s.process ? ` — for ${s.process}` : ''}`, hsnCode: s.hsnCode ?? '',
          uqc: s.unit, qty: num(s.qtySent), taxableValue: round2(num(s.qtySent) * num(s.valuePerPiece)),
          igstRate: inter ? rate : 0, cgstRate: inter ? 0 : rate / 2, sgstRate: inter ? 0 : rate / 2, cessRate: 0,
        }
      })
      const table5A = back.map(b => ({
        jobWorkerGstin: b.vendorGstin ?? '', jobWorkerState: b.vendorGstin ? stateOf(b.vendorGstin) : '', jobWorkerName: b.vendorName,
        originalChallanNo: b.challanNo, originalChallanDate: b.challanDate,
        jobWorkerChallanNo: b.vendorChallanNo ?? '', receivedOn: b.receivedAt,
        natureOfJobWork: b.process ?? '', description: `${b.itemCode} ${b.itemName}`, uqc: b.unit,
        qty: round2(num(b.okQty) + num(b.rejectedQty)), rejectedQty: num(b.rejectedQty),
      }))
      success(res, { from, to, table4, table5A, missingValue: table4.filter(r => r.taxableValue <= 0).length, missingGstin: table4.filter(r => !r.jobWorkerGstin).length })
    } catch (err) { next(err) }
  },
}

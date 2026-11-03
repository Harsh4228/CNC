import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, count, desc, ilike, or } from 'drizzle-orm'
import { db } from '@/config/database'
import { salesOrders, customerComplaints, customers } from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import type { CreateComplaint, UpdateComplaint, ListParams } from '../sales.validation'
import { pageOf, whereOf, nonEmpty, customerRef, assertActiveCustomer } from '../sales.helpers'

type ComplaintStatus = typeof customerComplaints.$inferSelect['status']
type ComplaintSeverity = typeof customerComplaints.$inferSelect['severity']

export const complaintController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        ...tableColumns(customerComplaints, ['id', 'complaintNo', 'customerId', 'soId', 'complaintDate', 'description', 'severity', 'status']),
        'customer.name': customers.name, 'customer.code': customers.code,
      }, customerComplaints.id)
      const params = req.query as unknown as ListParams
      const { page, pageSize, offset } = pageOf(params)
      const where = tq.whereWith(whereOf([
        params.status ? eq(customerComplaints.status, params.status as ComplaintStatus) : undefined,
        params.severity ? eq(customerComplaints.severity, params.severity as ComplaintSeverity) : undefined,
        params.customerId ? eq(customerComplaints.customerId, params.customerId) : undefined,
        params.search
          ? or(
            ilike(customerComplaints.complaintNo, `%${params.search}%`),
            ilike(customerComplaints.description, `%${params.search}%`),
            ilike(customers.name, `%${params.search}%`),
          )
          : undefined,
      ]))

      const rows = await db
        .select({
          id: customerComplaints.id,
          complaintNo: customerComplaints.complaintNo,
          customerId: customerComplaints.customerId,
          soId: customerComplaints.soId,
          complaintDate: customerComplaints.complaintDate,
          description: customerComplaints.description,
          severity: customerComplaints.severity,
          status: customerComplaints.status,
          customerName: customers.name,
          customerCode: customers.code,
        })
        .from(customerComplaints)
        .leftJoin(customers, eq(customerComplaints.customerId, customers.id))
        .where(where)
        .limit(pageSize)
        .offset(offset)
        .orderBy(...tq.orderBy(desc(customerComplaints.createdAt)))

      const [{ total }] = await db
        .select({ total: count() })
        .from(customerComplaints)
        .leftJoin(customers, eq(customerComplaints.customerId, customers.id))
        .where(where)

      const itemsOut = rows.map(({ customerName, customerCode, ...c }) => ({
        ...c,
        customer: customerRef(c.customerId, customerName, customerCode),
      }))
      paginated(res, itemsOut, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [row] = await db
        .select({
          id: customerComplaints.id,
          complaintNo: customerComplaints.complaintNo,
          customerId: customerComplaints.customerId,
          soId: customerComplaints.soId,
          dispatchNoteId: customerComplaints.dispatchNoteId,
          complaintDate: customerComplaints.complaintDate,
          description: customerComplaints.description,
          severity: customerComplaints.severity,
          status: customerComplaints.status,
          rootCause: customerComplaints.rootCause,
          correctiveAction: customerComplaints.correctiveAction,
          closedAt: customerComplaints.closedAt,
          createdAt: customerComplaints.createdAt,
          customerName: customers.name,
          customerCode: customers.code,
        })
        .from(customerComplaints)
        .leftJoin(customers, eq(customerComplaints.customerId, customers.id))
        .where(eq(customerComplaints.id, id))
        .limit(1)
      if (!row) throw new AppError('Complaint not found', 404)
      const { customerName, customerCode, ...rest } = row
      success(res, { ...rest, customer: customerRef(row.customerId, customerName, customerCode) })
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreateComplaint
      await assertActiveCustomer(data.customerId)
      if (data.soId) {
        const [so] = await db.select({ customerId: salesOrders.customerId }).from(salesOrders).where(eq(salesOrders.id, data.soId)).limit(1)
        if (!so) throw new AppError('Sales order not found', 404)
        if (so.customerId !== data.customerId) throw new AppError('Sales order belongs to a different customer', 400)
      }
      const complaintNo = await generateNumber('COMPLAINT')
      const [complaint] = await db.insert(customerComplaints).values({
        ...data,
        complaintNo,
        complaintDate: data.complaintDate ?? new Date(),
      }).returning({ id: customerComplaints.id, complaintNo: customerComplaints.complaintNo, status: customerComplaints.status })
      success(res, complaint, 'Complaint created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data = req.body as UpdateComplaint
      const [complaint] = await db.update(customerComplaints).set(nonEmpty(data)).where(eq(customerComplaints.id, id))
        .returning({ id: customerComplaints.id, complaintNo: customerComplaints.complaintNo, status: customerComplaints.status })
      if (!complaint) throw new AppError('Complaint not found', 404)
      success(res, complaint, 'Complaint updated')
    } catch (err) { next(err) }
  },

  close: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [complaint] = await db.update(customerComplaints)
        .set({ status: 'CLOSED', closedAt: new Date() })
        .where(eq(customerComplaints.id, id))
        .returning({ id: customerComplaints.id, complaintNo: customerComplaints.complaintNo, status: customerComplaints.status })
      if (!complaint) throw new AppError('Complaint not found', 404)
      success(res, complaint, 'Complaint closed')
    } catch (err) { next(err) }
  },
}

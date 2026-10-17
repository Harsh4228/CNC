import { Request, Response, NextFunction } from 'express'
import { db } from '@/config/database'
import { customerComplaints } from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { success } from '@/utils/response'
import type { PortalComplaint } from '../portal.validation'
import { customerOf, findOwnOrder } from '../portal.helpers'

export const complaintController = {
  raiseComplaint: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerId = await customerOf(req)
      const data = req.body as PortalComplaint
      if (data.soId) await findOwnOrder(customerId, data.soId)
      const complaintNo = await generateNumber('COMPLAINT')
      const [complaint] = await db.insert(customerComplaints).values({
        customerId,
        soId: data.soId ?? null,
        complaintDate: new Date(),
        description: data.description,
        severity: data.severity ?? 'LOW',
        complaintNo,
      }).returning({
        id: customerComplaints.id,
        complaintNo: customerComplaints.complaintNo,
        status: customerComplaints.status,
        complaintDate: customerComplaints.complaintDate,
      })
      success(res, complaint, 'Complaint raised', 201)
    } catch (err) { next(err) }
  },
}

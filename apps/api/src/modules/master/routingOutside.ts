// Item → Outside tab: any setup of the routing sent to a vendor, with the vendor's cost per piece (the quote and the
// piece cost charge it as outsourcing). How long the vendor takes depends on the lot size: it is set when the lot is
// made, not here. Sending a setup out keeps its kind, shop times and machine in the routing (the ideal item).
import { Request, Response, NextFunction } from 'express'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/config/database'
import { operations, routingOperations, vendors } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { uuid } from '@/utils/validation'
import { markRoutingEdited } from './itemRouting'
import { workTypeOf } from './stepWork'

export const outsideParams = z.object({ id: uuid, opId: uuid })
export const outsideBody = z.object({
  outside: z.boolean(),
  vendorId: uuid.nullable().optional(),
  /** ₹ per piece */
  costPerPiece: z.coerce.number().min(0).max(10_000_000).nullable().optional(),
}).strict()

export const setStepOutside = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id: routingId, opId } = req.params
    const body = req.body as z.infer<typeof outsideBody>
    const out = await db.transaction(async tx => {
      const [step] = await tx.select({ id: routingOperations.id, sequence: routingOperations.sequence, workType: routingOperations.workType, operationType: operations.operationType })
        .from(routingOperations).leftJoin(operations, eq(operations.id, routingOperations.operationId))
        .where(and(eq(routingOperations.id, opId), eq(routingOperations.routingId, routingId))).limit(1)
      if (!step) throw new AppError('That setup is not in this routing — reload the item', 404)
      if (body.vendorId) {
        const [v] = await tx.select({ id: vendors.id }).from(vendors).where(eq(vendors.id, body.vendorId)).limit(1)
        if (!v) throw new AppError('Vendor not found', 404)
      }
      // The step keeps its kind in the routing (machine / in-house): the ideal way the item is made. Only a step marked
      // "Outside" as its kind before this tab existed gets its usual kind back.
      const idealKind = step.workType === 'OUTSIDE' && step.operationType !== 'EXTERNAL'
        ? (workTypeOf({}, step.operationType) === 'MANUAL' ? 'MANUAL' : 'MACHINE')
        : step.workType
      const values = body.outside
        ? {
            workType: idealKind, isExternal: true, vendorId: body.vendorId ?? null,
            externalRate: body.costPerPiece == null ? null : String(body.costPerPiece), externalRateUnit: 'PIECE', vendorDays: null,
          }
        : { workType: idealKind, isExternal: false, vendorId: null, externalRate: null, externalRateUnit: null, vendorDays: null }
      await tx.update(routingOperations).set(values).where(eq(routingOperations.id, opId))
      await markRoutingEdited(tx, routingId)
      return { id: opId, sequence: step.sequence, ...values }
    })
    success(res, out)
  } catch (err) { next(err) }
}

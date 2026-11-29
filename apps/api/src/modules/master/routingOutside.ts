// Item → Outside tab: any setup of the routing sent to a vendor, with the vendor's cost per piece (the quote and the
// piece cost charge it as outsourcing). How long the vendor takes depends on the lot size: it is set when the lot is
// made, not here. Sending a setup out keeps its shop times and machine, so it can come back in-house as it was.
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
      const [step] = await tx.select({ id: routingOperations.id, sequence: routingOperations.sequence, operationType: operations.operationType })
        .from(routingOperations).leftJoin(operations, eq(operations.id, routingOperations.operationId))
        .where(and(eq(routingOperations.id, opId), eq(routingOperations.routingId, routingId))).limit(1)
      if (!step) throw new AppError('That setup is not in this routing — reload the item', 404)
      if (body.vendorId) {
        const [v] = await tx.select({ id: vendors.id }).from(vendors).where(eq(vendors.id, body.vendorId)).limit(1)
        if (!v) throw new AppError('Vendor not found', 404)
      }
      const values = body.outside
        ? {
            workType: 'OUTSIDE', isExternal: true, vendorId: body.vendorId ?? null,
            externalRate: body.costPerPiece == null ? null : String(body.costPerPiece), externalRateUnit: 'PIECE', vendorDays: null,
          }
        : {
            // Back in the shop: the kind its operation usually has (machine, or in-house hand work)
            workType: workTypeOf({}, step.operationType) === 'MANUAL' ? 'MANUAL' : 'MACHINE', isExternal: false,
            vendorId: null, externalRate: null, externalRateUnit: null, vendorDays: null,
          }
      await tx.update(routingOperations).set(values).where(eq(routingOperations.id, opId))
      await markRoutingEdited(tx, routingId)
      return { id: opId, sequence: step.sequence, ...values }
    })
    success(res, out)
  } catch (err) { next(err) }
}

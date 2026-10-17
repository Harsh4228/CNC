// Production lots of a work order: pieces numbered 1…n (serial = lot no. + piece no.). Planners, and operators at
// the machine; only planners may make more pieces than the work order (allowExcess).
import { Request, Response, NextFunction } from 'express'
import type { z } from 'zod'
import { success } from '@/utils/response'
import { hasPermission } from '@/modules/access/rolePermissions'
import { createLot, listLots } from '@/modules/shopfloor/pieceTracking'
import type { createLotBody } from '../production.validation'

export const lotController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await listLots(req.params.id)) } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof createLotBody>
      const allowExcess = !!body.allowExcess && hasPermission(req.user?.role, 'production.edit')
      success(res, await createLot(req.params.id, { ...body, allowExcess }, req.user?.userId ?? null), 'Lot created', 201)
    } catch (err) { next(err) }
  },
}

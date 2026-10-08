import { Router } from 'express'
import { z } from 'zod'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { reportsService } from './reports.service'

const router = Router()

const blankToUndef = (v: unknown) => (v === '' || v === null || v === 'ALL' ? undefined : v)
const optUuid = z.preprocess(blankToUndef, z.string().uuid('Invalid id').optional())
const optDate = z.preprocess(blankToUndef, z.coerce.date().optional())

// Reports and their drill-downs: report viewers, and quality / production staff who read the same numbers
const viewer = requirePermission('reports.view', 'quality.view', 'production.view')

const oeeQuery = z.object({ machineId: optUuid, dateFrom: optDate, dateTo: optDate })

router.get('/oee', viewer, validate({ query: oeeQuery }), async (req, res, next) => {
  try {
    const q = req.query as unknown as z.infer<typeof oeeQuery>
    success(res, await reportsService.oeeReport(q.machineId, q.dateFrom, q.dateTo))
  } catch (err) { next(err) }
})

// GET /reports/detail?from=<ISO>&to=<ISO>&machineId&operatorId&jobCardId&woId&rejectsOnly&reason&downtimeReason&include
const detailQuery = z.object({
  from: z.coerce.date(),
  to: z.coerce.date(),
  machineId: optUuid,
  operatorId: optUuid,
  jobCardId: optUuid,
  woId: optUuid,
  rejectsOnly: z.preprocess(v => v === 'true' || v === true, z.boolean()).optional(),
  reason: z.preprocess(blankToUndef, z.string().max(200).optional()),
  downtimeReason: z.preprocess(blankToUndef, z.string().max(50).optional()),
  include: z.enum(['all', 'production', 'downtime']).optional(),
}).refine(q => q.from <= q.to, { message: 'from must be before to', path: ['from'] })
  .refine(q => q.to.getTime() - q.from.getTime() <= 400 * 86_400_000, { message: 'Choose a period of at most 400 days', path: ['to'] })

router.get('/detail', viewer, validate({ query: detailQuery }), async (req, res, next) => {
  try {
    success(res, await reportsService.reportDetail(req.query as unknown as z.infer<typeof detailQuery>))
  } catch (err) { next(err) }
})

export default router

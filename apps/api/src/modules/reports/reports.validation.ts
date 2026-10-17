// reports request validation schemas — wired in reports.routes.ts via validate({ query }).
import { z } from 'zod'

const blankToUndef = (v: unknown) => (v === '' || v === null || v === 'ALL' ? undefined : v)
const optUuid = z.preprocess(blankToUndef, z.string().uuid('Invalid id').optional())
const optDate = z.preprocess(blankToUndef, z.coerce.date().optional())

export const oeeQuery = z.object({ machineId: optUuid, dateFrom: optDate, dateTo: optDate })

// GET /reports/detail?from=<ISO>&to=<ISO>&machineId&operatorId&jobCardId&woId&rejectsOnly&reason&downtimeReason&include
export const detailQuery = z.object({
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

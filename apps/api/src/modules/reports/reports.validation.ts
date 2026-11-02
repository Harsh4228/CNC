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

// GET /reports/operator-shift?operatorId&date=YYYY-MM-DD&shiftId[&format=xlsx]   (date = the day the shift STARTS)
const reportDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine(d => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), 'Not a real date')
const reportFormat = z.enum(['json', 'xlsx']).optional()
export const operatorShiftQuery = z.object({ operatorId: z.string().uuid('Choose an operator'), date: reportDay, shiftId: z.string().uuid('Choose a shift'), format: reportFormat })
/** The signed-in operator's own shift report (no operatorId: always themselves) */
export const myShiftQuery = z.object({ date: reportDay, shiftId: z.string().uuid('Choose a shift'), format: reportFormat })
export const machineHourlyQuery = z.object({ machineId: z.string().uuid('Choose a machine'), date: reportDay, shiftId: z.string().uuid('Choose a shift'), format: reportFormat })

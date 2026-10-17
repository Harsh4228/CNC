// dashboard request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { uuidParams, emptyObject } from '@/utils/validation'

const blankToUndef = (v: unknown) => (v === '' || v === null || v === 'ALL' ? undefined : v)
const optQueryUuid = z.preprocess(blankToUndef, z.string().uuid('Invalid id').optional())
const optQueryDate = z.preprocess(blankToUndef, z.coerce.date().optional())

export const emptyQuery = emptyObject

// GET /dashboard/oee?machineId=&dateFrom=&dateTo=
export const oeeReportQuery = z.object({
  machineId: optQueryUuid,
  dateFrom: optQueryDate,
  dateTo: optQueryDate,
}).refine(q => !q.dateFrom || !q.dateTo || q.dateFrom <= q.dateTo, {
  message: 'dateFrom must be before dateTo',
  path: ['dateFrom'],
})

// GET /dashboard/oee/:machineId?fromDate=&toDate=
export const machineOeeParams = uuidParams('machineId')
export const machineOeeQuery = z.object({
  fromDate: optQueryDate,
  toDate: optQueryDate,
})

// GET /dashboard/order-pipeline?customerId=&risk=
export const orderPipelineQuery = z.object({
  customerId: optQueryUuid,
  risk: z.preprocess(blankToUndef, z.enum(['LOW', 'MEDIUM', 'HIGH']).optional()),
})

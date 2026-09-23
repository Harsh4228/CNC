// portal request validation schemas — wired in portal.routes.ts via validate({ params, query, body }).
// The customer is NEVER taken from the request for CUSTOMER users: it is resolved from the signed token.
import { z } from 'zod'
import { complaintSeverityEnum } from '@/db/schema/sales.schema'
import { uuid, optUuid, uuidParams } from '@/utils/validation'

export const portalAuthSchema = z.object({
  customerCode: z.string().trim().min(1, 'Required').max(50),
  accessToken: z.string().min(6, 'Required').max(500),
})

export const soParams = uuidParams('soId')

/** customerId is honoured only for ADMIN (preview); ignored for CUSTOMER users. */
export const portalQuery = z.object({
  customerId: uuid.optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
}).transform(({ limit, pageSize, ...rest }) => ({ ...rest, pageSize: pageSize ?? limit }))

export const portalComplaintSchema = z.object({
  description: z.string().trim().min(5, 'Please describe the issue').max(5000),
  soId: optUuid,
  severity: z.enum(complaintSeverityEnum.enumValues).optional(),
})

export type PortalAuth = z.infer<typeof portalAuthSchema>
export type PortalQuery = z.infer<typeof portalQuery>
export type PortalComplaint = z.infer<typeof portalComplaintSchema>

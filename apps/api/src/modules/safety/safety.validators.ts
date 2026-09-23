// safety request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { incidentTypeEnum, incidentSeverityEnum, incidentStatusEnum } from '@/db/schema'
import { reqText, optText, optUuid, reqDate, optDate, idParams, listQueryWith, emptyObject } from '@/utils/validation'

const blankToUndef = (v: unknown) => (v === '' || v === null || v === 'ALL' ? undefined : v)

const incidentType = z.enum(incidentTypeEnum.enumValues)
const severity = z.enum(incidentSeverityEnum.enumValues)
const incidentStatus = z.enum(incidentStatusEnum.enumValues)

export const emptyQuery = emptyObject
export const incidentIdParams = idParams
export const documentIdParams = idParams

// ── Incidents ─────────────────────────────────────────────────────────────────
export const listIncidentsQuery = listQueryWith({
  status: z.preprocess(blankToUndef, incidentStatus.optional()),
  type: z.preprocess(blankToUndef, incidentType.optional()),
  severity: z.preprocess(blankToUndef, severity.optional()),
})

const incidentFields = {
  incidentType,
  severity,
  description: reqText(5000),
  occurredAt: reqDate,
  machineId: optUuid,
  employeeId: optUuid,
  correctiveAction: optText(5000),
}

// reportedBy is derived from the logged-in user, never taken from the client
export const createIncidentSchema = z.object(incidentFields)
export const updateIncidentSchema = z.object({ ...incidentFields, status: incidentStatus }).partial()
export const closeIncidentSchema = z.object({ correctiveAction: optText(5000).optional() })

// ── Documents ─────────────────────────────────────────────────────────────────
export const listDocumentsQuery = listQueryWith({
  type: z.preprocess(blankToUndef, z.string().trim().max(100).optional()),
})

export const expiringDocumentsQuery = z.object({
  days: z.preprocess(blankToUndef, z.coerce.number().int().min(1).max(365).optional()),
})

const validRange = (d: { validFrom?: Date | null; validUntil?: Date | null }) =>
  !d.validFrom || !d.validUntil || d.validFrom <= d.validUntil
const rangeError = { message: 'Valid until must be on or after valid from', path: ['validUntil'] }

const documentFields = {
  docType: reqText(100),
  docNo: optText(100),
  title: reqText(255),
  issuedBy: optText(255),
  validFrom: optDate,
  validUntil: optDate,
  notes: optText(5000),
}

export const createDocumentSchema = z.object(documentFields).refine(validRange, rangeError)
export const updateDocumentSchema = z.object(documentFields).partial().refine(validRange, rangeError)

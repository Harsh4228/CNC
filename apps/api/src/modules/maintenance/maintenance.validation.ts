// maintenance request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { ticketTypeEnum, ticketPriorityEnum, ticketStatusEnum } from '@/db/schema'
import {
  uuid, optUuid, reqText, optText, optNum, amount, optDate, bool, idParams, listQueryWith, emptyObject,
} from '@/utils/validation'

// ── Local primitives ─────────────────────────────────────────────────────────
/** Stock quantity moved in one transaction: > 0, numeric column → number (service converts). */
const moveQty = z.coerce.number().positive('Quantity must be greater than 0').max(1_000_000)

// ── Params ───────────────────────────────────────────────────────────────────
export const ticketParams = idParams
export const pmParams = idParams
export const sparePartParams = idParams
export const machineParams = idParams

// ── Tickets ──────────────────────────────────────────────────────────────────
export const listTicketsQuery = listQueryWith({
  status: z.enum(ticketStatusEnum.enumValues).optional(),
  priority: z.enum(ticketPriorityEnum.enumValues).optional(),
  ticketType: z.enum(ticketTypeEnum.enumValues).optional(),
  machineId: uuid.optional(),
  reportedBy: uuid.optional(),
  /** Only tickets reported by the caller (always forced for OPERATOR). */
  mine: bool.optional(),
})

// reportedBy is never taken from the client — the service records the caller's employee
export const createTicketBody = z.object({
  machineId: uuid,
  ticketType: z.enum(ticketTypeEnum.enumValues),
  priority: z.enum(ticketPriorityEnum.enumValues).optional(),
  description: reqText(5000),
  assignedTo: optUuid.optional(),
})

export const updateTicketBody = z.object({
  ticketType: z.enum(ticketTypeEnum.enumValues).optional(),
  priority: z.enum(ticketPriorityEnum.enumValues).optional(),
  status: z.enum(ticketStatusEnum.enumValues).optional(),
  description: reqText(5000).optional(),
  assignedTo: optUuid.optional(),
  resolution: optText(5000).optional(),
})

export const workLogBody = z
  .object({
    technicianId: uuid,
    workDone: reqText(5000),
    notes: optText(2000).optional(),
    startTime: optDate.optional(),
    endTime: optDate.optional(),
    sparePartsUsedJson: z.array(z.object({ sparePartId: uuid, qty: moveQty })).max(50).optional(),
  })
  .refine(d => !d.startTime || !d.endTime || d.endTime >= d.startTime, { message: 'End time must be after start time', path: ['endTime'] })

export const resolveTicketBody = z.object({ resolution: reqText(5000) })

// ── PM schedules ─────────────────────────────────────────────────────────────
// DAYS: every frequencyDays days · RUNNING_HOURS: every frequencyHours hours the machine ran (pmHours.ts).
// A running-hours schedule still keeps frequencyDays as a fallback limit ("at least once a year").
const pmShape = {
  machineId: uuid,
  pmType: reqText(100),
  basis: z.enum(['DAYS', 'RUNNING_HOURS']).optional().default('DAYS'),
  frequencyDays: z.coerce.number().int().min(1, 'Must be >= 1').max(3650),
  frequencyHours: z.coerce.number().int().min(1, 'Must be >= 1').max(100_000).optional().nullable(),
  nextDueAt: optDate.optional(),
}
const hoursNeeded = (d: { basis?: string; frequencyHours?: number | null }) => d.basis !== 'RUNNING_HOURS' || !!d.frequencyHours

export const listPmQuery = listQueryWith({ machineId: uuid.optional() })
export const createPmBody = z.object(pmShape).refine(hoursNeeded, { message: 'Enter the running hours between PMs', path: ['frequencyHours'] })
export const updatePmBody = z.object({ ...pmShape, isActive: bool }).partial()
  .refine(d => d.basis === undefined || hoursNeeded(d), { message: 'Enter the running hours between PMs', path: ['frequencyHours'] })

// ── Spare parts ──────────────────────────────────────────────────────────────
const sparePartShape = {
  code: z.string().trim().max(50).optional(),
  partNo: optText(100).optional(),
  name: reqText(255),
  machineId: optUuid.optional(),
  unit: z.preprocess(v => (v === '' || v == null ? 'PCS' : v), reqText(20)),
  minQuantity: optNum.optional(),
  storageLocation: optText(255).optional(),
  unitCost: optNum.optional(),
  supplier: optText(255).optional(),
}

// The web form sends partNo only — code (unique, required) falls back to it
export const createSparePartBody = z
  .object({ ...sparePartShape, quantity: amount })
  .transform(({ code, ...rest }) => ({ ...rest, code: code || rest.partNo || '' }))
  .refine(d => d.code.length > 0, { message: 'Part number / code is required', path: ['partNo'] })

// Stock quantity changes only through /adjust and /issue (they write the transaction trail)
export const updateSparePartBody = z.object(sparePartShape).partial()

export const listSparePartsQuery = listQueryWith({
  machineId: uuid.optional(),
  lowStock: bool.optional(),
})

export const adjustSparePartBody = z.object({
  quantity: moveQty,
  type: z.enum(['ADD', 'CONSUME']),
  reason: optText(500).optional(),
})

export const issueSparePartBody = z.object({
  ticketId: uuid,
  qty: moveQty,
})

export const emptyBody = emptyObject

export type ListTicketsQuery = z.infer<typeof listTicketsQuery>
export type CreateTicketBody = z.infer<typeof createTicketBody>
export type UpdateTicketBody = z.infer<typeof updateTicketBody>
export type WorkLogBody = z.infer<typeof workLogBody>
export type CreatePmBody = z.infer<typeof createPmBody>
export type UpdatePmBody = z.infer<typeof updatePmBody>
export type ListPmQuery = z.infer<typeof listPmQuery>
export type CreateSparePartBody = z.infer<typeof createSparePartBody>
export type UpdateSparePartBody = z.infer<typeof updateSparePartBody>
export type ListSparePartsQuery = z.infer<typeof listSparePartsQuery>

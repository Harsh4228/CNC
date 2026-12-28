// quality request validation schemas.
// Wire with validate({ params, query, body }) from @/middleware/validate
import { z } from 'zod'
import {
  inspectionTypeEnum, inspectionStatusEnum, dispositionEnum, capaStatusEnum,
  fpaStatusEnum, settingApprovalStatusEnum,
} from '@/db/schema/quality.schema'
import {
  uuid, optUuid, reqText, optText, optDate, idParams, uuidParams, listQueryWith, emptyObject,
} from '@/utils/validation'

const isBlank = (v: unknown) => v === '' || v === undefined || v === null

// Measurements can be negative (offsets, bounds) — the shared optNum is min(0).
const optSignedNum = z.preprocess(
  v => (isBlank(v) ? null : v),
  z.coerce.number().finite().nullable().transform(v => (v === null ? null : String(v))),
)
// Tolerance bands are magnitudes (nominal ± tol).
const optTol = z.preprocess(
  v => (isBlank(v) ? null : v),
  z.coerce.number().finite().nullable().transform(v => (v === null ? null : String(Math.abs(v)))),
)
const optQueryDate = z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.date().optional())
const optQueryUuid = z.preprocess(v => (isBlank(v) ? undefined : v), uuid.optional())
const optEnum = <T extends [string, ...string[]]>(values: T) =>
  z.preprocess(v => (isBlank(v) ? undefined : v), z.enum(values).optional())

// ── Params ───────────────────────────────────────────────────────────────────
export { idParams }
export const jobCardParams = uuidParams('jobCardId')

// ── Inspections ──────────────────────────────────────────────────────────────
const reading = z.object({
  pieceNo: z.coerce.number().int().min(1).max(1000),
  actualValue: z.coerce.number().finite(),
})

/** One measured characteristic. `result` is never accepted from the client — the server decides. */
export const inspectionParameter = z.object({
  parameterName: reqText(255),
  nominalValue: optSignedNum.optional(),
  tolerancePlus: optTol.optional(),
  toleranceMinus: optTol.optional(),
  actualValue: optSignedNum.optional(),
  notes: optText(1000).optional(),
  readings: z.array(reading).max(200).optional(),
})
export type InspectionParameterInput = z.infer<typeof inspectionParameter>

const inspectionHeader = {
  jobCardId: uuid,
  inspectionType: z.enum(inspectionTypeEnum.enumValues),
  inspectorId: optUuid.optional(),
  status: z.enum(inspectionStatusEnum.enumValues).optional(),
  inspectedAt: optDate.optional(),
  notes: optText(5000).optional(),
}

export const listInspectionsQuery = listQueryWith({
  type: optEnum(inspectionTypeEnum.enumValues),
  status: optEnum(inspectionStatusEnum.enumValues),
  jobCardId: optQueryUuid,
})

export const createInspectionBody = z.object({
  ...inspectionHeader,
  parameters: z.array(inspectionParameter).max(100).optional(),
})

export const updateInspectionBody = z.object({
  ...inspectionHeader,
  /** When present, replaces every parameter row of the inspection. */
  parameters: z.array(inspectionParameter).max(100).optional(),
}).partial()

export const addParametersBody = z.array(inspectionParameter).min(1).max(100)

export const evaluateInspectionBody = z.object({
  parameters: z.array(inspectionParameter.extend({ parameterName: z.string().max(255).optional() })).max(100),
})

// ── First piece approvals ────────────────────────────────────────────────────
export const listFpaQuery = z.object({ status: optEnum(fpaStatusEnum.enumValues) })
export const rejectFpaBody = z.object({ rejectionReason: reqText(2000) })

// ── NCR ──────────────────────────────────────────────────────────────────────
export const listNcrQuery = listQueryWith({
  jobCardId: optQueryUuid,
  disposition: optEnum(dispositionEnum.enumValues),
})

const ncrFields = {
  jobCardId: optUuid.optional(),
  inspectionId: optUuid.optional(),
  rejectReasonId: optUuid.optional(),
  qty: z.coerce.number().positive('Must be greater than 0').transform(String),
  description: optText(5000).optional(),
  capaId: optUuid.optional(),
}
export const createNcrBody = z.object(ncrFields)
export const updateNcrBody = z.object(ncrFields).partial()
export const disposeNcrBody = z.object({ disposition: z.enum(dispositionEnum.enumValues) })
export const closeNcrBody = z.object({ disposition: z.enum(dispositionEnum.enumValues).optional() })

// ── CAPA ─────────────────────────────────────────────────────────────────────
export const listCapaQuery = listQueryWith({
  status: optEnum(capaStatusEnum.enumValues),
  ncrId: optQueryUuid,
})

const capaFields = {
  ncrId: optUuid.optional(),
  complaintId: optUuid.optional(),
  rootCause: reqText(5000),
  correctiveAction: reqText(5000),
  preventiveAction: optText(5000).optional(),
  responsiblePersonId: optUuid.optional(),
  dueDate: optDate.optional(),
  status: z.enum(capaStatusEnum.enumValues).optional(),
}
export const createCapaBody = z.object(capaFields)
export const updateCapaBody = z.object(capaFields).partial()
export const closeCapaBody = emptyObject

// ── Reports ──────────────────────────────────────────────────────────────────
export const qualityReportQuery = z.object({
  dateFrom: optQueryDate,
  dateTo: optQueryDate,
  machineId: optQueryUuid,
})

export const traceabilityQuery = z.object({
  search: reqText(100),
  type: z.enum(['jc', 'so', 'lot']).default('jc'),
})

// ── Setting approvals (F-QA-11) ──────────────────────────────────────────────
export const listSettingApprovalsQuery = listQueryWith({
  status: optEnum(settingApprovalStatusEnum.enumValues),
  machineId: optQueryUuid,
  /** Reports of one batch (its job cards or its tasks) */
  woId: optQueryUuid,
  dateFrom: optQueryDate,
  dateTo: optQueryDate,
})

const machineParam = z.object({
  seqNo: z.coerce.number().int().min(1),
  tooling: optText(255).optional(),
  rpm: optText(50).optional(),
  feed: optText(50).optional(),
  coolantRatio: optText(50).optional(),
  checkPressure: optText(50).optional(),
  remarks: optText(1000).optional(),
})
export type MachineParamInput = z.infer<typeof machineParam>

const productParam = z.object({
  seqNo: z.coerce.number().int().min(1),
  productCharacteristic: optText(255).optional(),
  productSpecification: optText(255).optional(),
  toleranceUpperMm: optSignedNum.optional(),
  toleranceLowerMm: optSignedNum.optional(),
  instrument: optText(255).optional(),
  observations: z.array(z.preprocess(v => (isBlank(v) ? null : v), z.coerce.number().finite().nullable())).max(20).optional(),
})
export type ProductParamInput = z.infer<typeof productParam>

const settingApprovalFields = {
  jobCardId: optUuid.optional(),
  itemId: optUuid.optional(),
  routingOperationId: optUuid.optional(),
  itemCode: optText(100).optional(),
  itemName: optText(255).optional(),
  partNo: optText(100).optional(),
  material: optText(255).optional(),
  heatNo: optText(100).optional(),
  lotNo: optText(100).optional(),
  machineId: optUuid.optional(),
  operationId: optUuid.optional(),
  operatorId: optUuid.optional(),
  shiftId: optUuid.optional(),
  date: optDate.optional(),
  remarks: optText(5000).optional(),
  machineParams: z.array(machineParam).max(100).optional(),
  productParams: z.array(productParam).max(100).optional(),
}
export const createSettingApprovalBody = z.object(settingApprovalFields)
/** Prefill a new report from a routing step, or from a job card (its step, machine, operator, lot) */
export const settingApprovalPrefillQuery = z.object({ routingOperationId: optQueryUuid, jobCardId: optQueryUuid })
  .refine(q => q.routingOperationId || q.jobCardId, { message: 'Give a routing step or a job card' })
export const updateSettingApprovalBody = z.object(settingApprovalFields).partial()
export type SettingApprovalInput = z.infer<typeof createSettingApprovalBody>

export const inspectorApproveBody = z.object({ inspectorId: optUuid.optional() })
export const qualityApproveBody = z.object({ qualityId: optUuid.optional() })
export const rejectSettingApprovalBody = z.object({ rejectionReason: reqText(2000) })

// ── Piece inspection (pieceInspection.routes.ts) ─────────────────────────────
export const pieceSearchQuery = z.object({ search: z.string().trim().max(100).optional() })
const pieceInspectionType = z.enum(['FIRST_PIECE', 'PATROL', 'FINAL'])
export const measurementUploadBody = z.object({
  lotId: optUuid.optional(),
  jobCardId: optUuid.optional(),
  inspectionType: pieceInspectionType.optional(),
})
export type MeasurementUploadInput = z.infer<typeof measurementUploadBody>
export const pieceMeasurementsBody = z.object({
  jobCardId: optUuid.optional(),
  inspectionType: pieceInspectionType.optional(),
  rows: z.array(z.object({
    dimensionId: optUuid.optional(),
    characteristic: z.string().trim().max(200).optional(),
    measured: z.coerce.number().optional().nullable(),
    measuredText: z.string().trim().max(50).optional().nullable(),
    instrument: z.string().trim().max(100).optional().nullable(),
  }).refine(r => r.dimensionId || r.characteristic, { message: 'Pick the dimension' })).min(1).max(500),
})
export type PieceMeasurementsInput = z.infer<typeof pieceMeasurementsBody>
export const pieceIdParams = z.object({ id: uuid })
export const pieceSerialParams = z.object({ serial: z.string().trim().min(3).max(70) })

// ── Piece decisions: quality's OK / rework / reject (pieceDecision.routes.ts) ─
export const decideBody = z.object({
  pieceIds: z.array(uuid).min(1, 'Pick at least one piece').max(200),
  decision: z.enum(['ACCEPT', 'REWORK', 'REJECT']),
  reason: optText(200),
  notes: optText(1000),
  reworkJobCardId: optUuid.optional(),
}).superRefine((v, ctx) => {
  if (v.decision === 'REWORK' && !v.reworkJobCardId) ctx.addIssue({ code: 'custom', path: ['reworkJobCardId'], message: 'Pick the operation the pieces are sent back to' })
  if (v.decision !== 'ACCEPT' && !v.reason) ctx.addIssue({ code: 'custom', path: ['reason'], message: 'Give the reason: what is wrong with the piece' })
})
export type DecideInput = z.infer<typeof decideBody>

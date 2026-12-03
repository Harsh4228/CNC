// toolroom request validation schemas.
// Wire with validate({ params, query, body }) from @/middleware/validate
import { z } from 'zod'
import {
  fixtureAssetTypeEnum, fixtureOwnershipEnum, fixtureStatusEnum, calibrationResultEnum,
} from '@/db/schema/toolroom.schema'
import {
  uuid, optUuid, reqText, optText, optNum, reqDate, optDate, bool, idParams, listQueryWith, emptyObject,
} from '@/utils/validation'

const isBlank = (v: unknown) => v === '' || v === undefined || v === null
const optQueryUuid = z.preprocess(v => (isBlank(v) ? undefined : v), uuid.optional())
const optEnum = <T extends [string, ...string[]]>(values: T) =>
  z.preprocess(v => (isBlank(v) ? undefined : v), z.enum(values).optional())
const qty = (min: number) => z.coerce.number().int().min(min).max(100_000)

export { idParams, emptyObject }

// ── Tools ────────────────────────────────────────────────────────────────────
export const listToolsQuery = z.object({
  search: z.string().trim().max(200).optional(),
  lowLife: bool.optional(),
})

export const issueToolBody = z.object({
  jobCardId: optUuid.optional(),
  issuedTo: uuid,
  issuedQty: qty(1).default(1),
})

export const createToolIssueBody = issueToolBody.extend({ toolId: uuid })

/** returnedQty defaults to the full outstanding qty on the server. */
export const returnToolIssueBody = z.object({
  returnedQty: qty(0).optional(),
  conditionOnReturn: optText(100).optional(),
})

export const returnToolBody = returnToolIssueBody.extend({ issueId: uuid })

// ── Tooling stock ──
export const toolingParams = z.object({ kind: z.enum(['tool', 'insert']), id: uuid })
export const receiveToolingBody = z.object({
  qty: qty(1),
  /** The person who received / bought it */
  receivedBy: optUuid.optional(),
  date: optDate.optional(),
  vendorId: optUuid.optional(),
  challanNo: optText(100).optional(),
  unitPrice: optNum.optional(),
  notes: optText(1000).optional(),
})
export const issueToolingBody = z.object({
  qty: qty(1),
  date: optDate.optional(),
  issuedTo: uuid,
  jobCardId: optUuid.optional(),
  notes: optText(1000).optional(),
})
export const countToolingBody = z.object({ countedQty: qty(0), reason: reqText(500) })
/** Spares found bad on the shelf (never fitted): written off the stock */
export const scrapToolingBody = z.object({ qty: qty(1), reason: reqText(500) })
export const toolingSettingsBody = z.object({
  minQty: qty(0),
  maxQty: z.preprocess(v => (isBlank(v) ? null : v), z.coerce.number().int().min(0).nullable()),
  location: optText(100),
}).refine(s => s.maxQty === null || s.maxQty >= s.minQty, { path: ['maxQty'], message: 'The maximum cannot be below the minimum' })

export const listToolIssuesQuery = listQueryWith({
  status: optEnum(['open', 'returned']),
  toolId: optQueryUuid,
})

// ── Gauges ───────────────────────────────────────────────────────────────────
export const listGaugesQuery = z.object({ search: z.string().trim().max(200).optional() })

export const issueGaugeBody = z.object({
  jobCardId: optUuid.optional(),
  inspectionId: optUuid.optional(),
  issuedTo: uuid,
  purpose: optText(1000).optional(),
})

export const returnGaugeBody = z.object({ issueId: uuid })
export const sendCalibrationBody = z.object({ sentTo: optText(255).optional(), date: optDate.optional() })

/** validUntil defaults to calibrationDate + the gauge's calibration frequency on the server. */
export const calibrateGaugeBody = z.object({
  calibrationDate: z.preprocess(v => (isBlank(v) ? new Date() : v), reqDate),
  doneBy: optText(255).optional(),
  certificateNo: optText(100).optional(),
  validUntil: optDate.optional(),
  result: z.enum(calibrationResultEnum.enumValues),
  notes: optText(5000).optional(),
})
export type CalibrateGaugeInput = z.infer<typeof calibrateGaugeBody>

export const listGaugeIssuesQuery = listQueryWith({
  status: optEnum(['open', 'returned']),
  gaugeId: optQueryUuid,
})

export const listCalibrationLogsQuery = listQueryWith({ gaugeId: optQueryUuid })

// ── Insert issue register ────────────────────────────────────────────────────
export const listInsertIssuesQuery = z.object({
  status: optEnum(['open', 'closed']),
  from: z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.date().optional()),
  to: z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.date().optional()),
})
/** Back from the person: good ones go back on the shelf, used ones are handed in for scrap */
export const returnInsertIssueBody = z.object({
  goodQty: z.coerce.number().int().min(0).max(100_000),
  scrapQty: z.coerce.number().int().min(0).max(100_000),
  receivedBy: optUuid.optional(),
  date: optDate.optional(),
  notes: optText(1000).optional(),
}).refine(b => b.goodQty + b.scrapQty > 0, { message: 'Enter how many came back', path: ['goodQty'] })

// ── Fixture assets ───────────────────────────────────────────────────────────
export const listFixturesQuery = listQueryWith({
  status: optEnum(fixtureStatusEnum.enumValues),
  assetType: optEnum(fixtureAssetTypeEnum.enumValues),
})

const fixtureFields = {
  code: reqText(50),
  name: reqText(255),
  assetType: z.enum(fixtureAssetTypeEnum.enumValues),
  ownership: z.enum(fixtureOwnershipEnum.enumValues).optional(),
  customerId: optUuid.optional(),
  currentLocation: optText(255).optional(),
  status: z.enum(fixtureStatusEnum.enumValues).optional(),
  lastUsedAt: optDate.optional(),
  nextMaintenanceDue: optDate.optional(),
  notes: optText(5000).optional(),
}
export const createFixtureBody = z.object(fixtureFields)
export const updateFixtureBody = z.object(fixtureFields).partial()

export const fixtureMaintenanceBody = z.object({
  maintenanceType: optText(100).optional(),
  doneBy: optUuid.optional(),
  doneAt: z.preprocess(v => (isBlank(v) ? new Date() : v), reqDate),
  nextDue: optDate.optional(),
  notes: optText(5000).optional(),
  cost: optNum.optional(),
})
export type FixtureMaintenanceInput = z.infer<typeof fixtureMaintenanceBody>

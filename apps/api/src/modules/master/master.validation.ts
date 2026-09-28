// master request validation schemas — wired in master.routes.ts via validate({ params, query, body }).
// Numerics go to the DB as strings (Drizzle numeric); blanks become null (or "0" for money).
import { z } from 'zod'
import {
  vendorTypeEnum, machineTypeEnum, machineControlTypeEnum, machineStatusEnum, costHeadCategoryEnum,
  costBasisEnum, operationTypeEnum, materialTypeEnum, toolLifeUnitEnum, calibrationStatusEnum,
} from '@/db/schema/master.schema'
import {
  uuid, optUuid, reqText, optText, optPosInt, optNum, amount, reqDate, optDate, bool,
  idParams, uuidParams, listQuery, listQueryWith, emptyObject,
} from '@/utils/validation'

// ── Local primitives ─────────────────────────────────────────────────────────
const isBlank = (v: unknown) => v === '' || v === undefined || v === null
/** Signed numeric (tolerances can be negative). */
const optSignedNum = z.preprocess(
  v => (isBlank(v) ? null : v),
  z.coerce.number().nullable().transform(v => (v === null ? null : String(v))),
)
const optEmail = z.preprocess(v => (isBlank(v) ? null : v), z.string().trim().email('Invalid email').max(255).nullable())
/** 'HH:MM' or 'HH:MM:SS' */
const timeOfDay = z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Use HH:MM')

export { idParams }
export const certParams = uuidParams('id', 'certId')
export { listQuery, emptyObject }

// Routings list can filter by item
export const routingListQuery = listQueryWith({ itemId: uuid.optional() })

// ── CUSTOMERS ────────────────────────────────────────────────────────────────
const customerFields = {
  code: reqText(50),
  name: reqText(255),
  contactPerson: optText(255),
  phone: optText(20),
  email: optEmail,
  address: optText(2000),
  city: optText(100),
  state: optText(100),
  gstNumber: optText(20),
  creditTermsDays: z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().int().min(0).max(365).optional()),
  notes: optText(5000),
  isActive: bool.optional(),
}
export const createCustomerSchema = z.object(customerFields)
export const updateCustomerSchema = z.object(customerFields).partial()

// ── VENDORS ──────────────────────────────────────────────────────────────────
const vendorFields = {
  code: reqText(50),
  name: reqText(255),
  contactPerson: optText(255),
  phone: optText(20),
  email: optEmail,
  address: optText(2000),
  gstNumber: optText(20),
  vendorType: z.enum(vendorTypeEnum.enumValues),
  rating: z.preprocess(v => (isBlank(v) ? null : v), z.coerce.number().int().min(1).max(5).nullable()),
  leadTimeDays: optPosInt,
  paymentTerms: optText(100),
  isActive: bool.optional(),
}
export const createVendorSchema = z.object(vendorFields)
export const updateVendorSchema = z.object(vendorFields).partial()

// ── EMPLOYEES ────────────────────────────────────────────────────────────────
const employeeFields = {
  code: reqText(50),
  name: reqText(255),
  userId: optUuid,
  department: optText(100),
  designation: optText(100),
  shiftId: optUuid,
  dateOfJoining: optDate,
  phone: optText(20),
  email: optEmail,
  aadharNo: z.preprocess(v => (isBlank(v) ? null : v), z.string().trim().regex(/^\d{4} ?\d{4} ?\d{4}$/,'Aadhaar must be 12 digits').nullable()),
  bankAccount: optText(50),
  ifsc: z.preprocess(v => (isBlank(v) ? null : v), z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Invalid IFSC').nullable()),
  isActive: bool.optional(),
}
export const createEmployeeSchema = z.object(employeeFields)
export const updateEmployeeSchema = z.object(employeeFields).partial()

export const createCertificationSchema = z.object({
  machineId: optUuid,
  operationId: optUuid,
  certifiedAt: reqDate,
  expiryDate: optDate,
  notes: optText(2000),
})

// ── MACHINES ─────────────────────────────────────────────────────────────────
const machineCostLine = z.object({
  costHeadId: uuid,
  amount,
  notes: optText(1000),
})

const uniqueCostHeads = (costs?: { costHeadId: string }[]) =>
  !costs || new Set(costs.map(c => c.costHeadId)).size === costs.length
const uniqueCostHeadsRule = { message: 'Each cost head can be added only once', path: ['costs'] }

/** Inputs of the machine hour rate — shared by create/update and calculate-rate. */
const machineRateFields = {
  shiftCapacityHours: optNum,
  shiftsPerDay: optPosInt,
  workingDaysPerMonth: optPosInt,
  energyRatingKw: optNum,
  avgLoadPercent: optNum,
  purchaseCost: amount,
  installationCost: amount,
  salvageValue: amount,
  usefulLifeYears: optPosInt,
  depreciationRate: optNum,
  // Productive share of available hours; blank = shop default
  utilizationPercent: z.preprocess(v => (isBlank(v) ? null : v), z.coerce.number().min(1).max(100).nullable().transform(v => (v === null ? null : String(v)))),
}

const machineFields = {
  code: reqText(50),
  name: reqText(255),
  machineType: z.enum(machineTypeEnum.enumValues),
  controlType: z.enum(machineControlTypeEnum.enumValues).default('CNC'),
  controllerMake: optText(100),
  manufacturer: optText(255),
  model: optText(255),
  serialNo: optText(100),
  yearOfManufacture: optPosInt,
  location: optText(255),
  currentStatus: z.enum(machineStatusEnum.enumValues).optional(),
  purchaseDate: optDate,
  installationDate: optDate,
  warrantyExpiry: optDate,
  amcExpiry: optDate,

  numberOfAxes: optPosInt,
  spindleMaxRpm: optPosInt,
  spindlePowerKw: optNum,
  toolMagazineCapacity: optPosInt,
  xTravelMm: optNum,
  yTravelMm: optNum,
  zTravelMm: optNum,
  tableSize: optText(100),
  maxJobWeightKg: optNum,
  maxTurningDiaMm: optNum,

  ...machineRateFields,
  hourlyRate: optNum,

  notes: optText(5000),
  isActive: bool.optional(),
}

// `costs` replaces the machine's cost lines when present; omit it to leave them untouched.
export const createMachineSchema = z.object({ ...machineFields, costs: z.array(machineCostLine).max(100).optional() })
  .refine(d => uniqueCostHeads(d.costs), uniqueCostHeadsRule)
export const updateMachineSchema = z.object(machineFields).partial()
  .extend({ costs: z.array(machineCostLine).max(100).optional() })
  .refine(d => uniqueCostHeads(d.costs), uniqueCostHeadsRule)

/** Live preview on the machine form — nothing is saved. */
export const calculateMachineRateSchema = z.object({
  ...machineRateFields,
  costs: z.array(machineCostLine.pick({ costHeadId: true, amount: true })).max(100).default([]),
})

export const createPmScheduleSchema = z.object({
  pmType: reqText(100),
  frequencyDays: z.coerce.number().int().min(1),
  lastDoneAt: optDate,
  nextDueAt: optDate,
  checklistJson: z.array(z.unknown()).or(z.record(z.unknown())).nullable().optional(),
  isActive: bool.optional(),
})

// ── ITEMS ────────────────────────────────────────────────────────────────────
const itemFields = {
  code: reqText(50),
  name: reqText(255),
  description: optText(5000),
  category: optText(100),
  drawingNo: optText(100),
  materialSpec: optText(255),
  weightKg: optNum,
  unit: z.preprocess(v => (isBlank(v) ? undefined : v), z.string().trim().max(20).optional()),
  customerId: optUuid,
  isActive: bool.optional(),
}
// createItemSchema / updateItemSchema are defined after bomLine (they carry the BOM + drawing links)

const toolLine = z.object({
  toolId: uuid,
  quantity: z.preprocess(v => (isBlank(v) ? 1 : v), z.coerce.number().int().min(1)),
  expectedLifePieces: optPosInt,
  toolPosition: optText(20),
  insertGrade: optText(100),
  cuttingSpeedMmin: optNum,
  feedMmRev: optNum,
})

const gaugeLine = z.object({
  gaugeId: optUuid,
  parameter: reqText(255),
  nominalMm: optSignedNum,
  tolerancePlusMm: optSignedNum,
  toleranceMinusMm: optSignedNum,
  unit: z.preprocess(v => (isBlank(v) ? 'mm' : v), z.string().trim().max(20)),
  checkFrequency: optText(50),
  notes: optText(1000),
})

export const routingOperationLine = z.object({
  // Present when editing an existing operation — keeps its id so drawing dimensions, NC programs and job cards stay linked
  id: uuid.optional(),
  sequence: z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().int().min(0).optional()),
  operationId: uuid,
  // A machine TYPE (the job runs on whichever machine of the type is free); its rate prices the quote
  machineType: z.preprocess(
    v => (isBlank(v) ? null : typeof v === 'string' ? v.trim().toUpperCase().replace(/[\s-]+/g, '_') : v),
    z.enum(machineTypeEnum.enumValues, { errorMap: () => ({ message: 'Pick a machine type from the list' }) }).nullable(),
  ).optional(),
  setupTimeMin: optNum,
  cycleTimeMin: optNum,
  isExternal: bool.optional(),
  vendorId: optUuid,
  // Outsourced step price: per piece, or per kg of the item's weight
  externalRate: optNum,
  externalRateUnit: z.preprocess(v => (isBlank(v) ? null : v), z.enum(['PIECE', 'KG']).nullable()).optional(),
  notes: optText(2000),
  cuttingSpeedMmin: optNum,
  feedMmRev: optNum,
  depthOfCutMm: optNum,
  spindleRpm: optPosInt,
  coolantType: optText(50),
  fixtureCode: optText(100),
  surfaceFinishRa: optNum,
  workInstructions: optText(10_000),
  qualityCheckType: optText(50),
  inspectionFrequency: optPosInt,
  ncProgramRef: optText(100),
  tools: z.array(toolLine).max(50).default([]),
  gauges: z.array(gaugeLine).max(50).default([]),
})

/**
 * New routing revision for an item (becomes the active one). It may start empty — steps are then added in
 * the routing editor — or copy every step (with tools / gauges) from the item's current routing.
 */
export const createItemRoutingSchema = z.object({
  revision: z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().int().min(1).optional()),
  operations: z.array(routingOperationLine.omit({ id: true, tools: true, gauges: true })).max(100).default([]),
  copyFromCurrent: bool.optional(),
}).refine(d => !(d.copyFromCurrent && d.operations.length), {
  message: 'Send either operations or copyFromCurrent, not both', path: ['operations'],
})

/** Client sends the array directly; `{ operations: [...] }` is accepted too. */
export const updateRoutingOperationsSchema = z.preprocess(
  v => (Array.isArray(v) ? v : (v as { operations?: unknown } | undefined)?.operations),
  z.array(routingOperationLine).max(100),
)

const bomLine = z.object({
  materialId: uuid,
  quantityPerPiece: z.coerce.number().positive().transform(String),
  unit: reqText(20),
  notes: optText(1000),
})
/** Client may send the array directly or `{ items: [...] }`. */
export const upsertItemBomSchema = z.preprocess(
  v => (Array.isArray(v) ? v : (v as { items?: unknown } | undefined)?.items),
  z.array(bomLine).max(200),
)

// ── ITEMS (with BOM + drawing links, from the item page) ─────────────────────
// `bom` / `drawingIds` replace the item's lines / drawings when present; omit (update only) to leave them untouched.
// Every item needs at least one drawing; `primaryDrawingId` picks the primary one (default: current / oldest).
// items.drawing_no is not accepted here: it mirrors the primary drawing's number.
const itemBom = z.array(bomLine).max(200)
  .refine(lines => new Set(lines.map(l => l.materialId)).size === lines.length, 'Each material can be added only once')
const itemDrawingIds = z.array(uuid).min(1, 'Add at least one drawing').max(50)
  .refine(ids => new Set(ids).size === ids.length, 'Each drawing can be added only once')
const { drawingNo: _drawingNo, ...itemFieldsNoDrawingNo } = itemFields
export const createItemSchema = z.object({
  ...itemFieldsNoDrawingNo, bom: itemBom.optional(), drawingIds: itemDrawingIds, primaryDrawingId: optUuid.optional(),
})
export const updateItemSchema = z.object(itemFieldsNoDrawingNo).partial().extend({
  bom: itemBom.optional(), drawingIds: itemDrawingIds.optional(), primaryDrawingId: optUuid.optional(),
})

// ── OPERATIONS ───────────────────────────────────────────────────────────────
const operationFields = {
  code: reqText(50),
  name: reqText(255),
  description: optText(5000),
  operationType: z.enum(operationTypeEnum.enumValues),
  isActive: bool.optional(),
}
export const createOperationSchema = z.object(operationFields)
export const updateOperationSchema = z.object(operationFields).partial()

// ── COST HEADS ───────────────────────────────────────────────────────────────
const costHeadFields = {
  code: reqText(50),
  name: reqText(255),
  category: z.enum(costHeadCategoryEnum.enumValues),
  basis: z.enum(costBasisEnum.enumValues),
  defaultAmount: amount,
  description: optText(5000),
  isActive: bool.optional(),
}
export const createCostHeadSchema = z.object(costHeadFields)
export const updateCostHeadSchema = z.object(costHeadFields).partial()

// ── MATERIALS ────────────────────────────────────────────────────────────────
const materialFields = {
  code: reqText(50),
  name: reqText(255),
  materialType: z.enum(materialTypeEnum.enumValues),
  unit: reqText(20),
  minStockQty: optNum,
  reorderQty: optNum,
  unitCost: optNum,
  isActive: bool.optional(),
}
export const createMaterialSchema = z.object(materialFields)
export const updateMaterialSchema = z.object(materialFields).partial()

// ── TOOLS ────────────────────────────────────────────────────────────────────
const toolFields = {
  code: reqText(50),
  name: reqText(255),
  toolType: optText(100),
  specification: optText(255),
  lifeUnit: z.enum(toolLifeUnitEnum.enumValues),
  totalLife: optNum,
  currentLifeRemaining: optNum,
  costPerUnit: optNum,
  isActive: bool.optional(),
}
export const createToolSchema = z.object(toolFields)
export const updateToolSchema = z.object(toolFields).partial()

// ── GAUGES ───────────────────────────────────────────────────────────────────
const gaugeFields = {
  code: reqText(50),
  name: reqText(255),
  gaugeType: optText(100),
  rangeMin: optSignedNum,
  rangeMax: optSignedNum,
  leastCount: optNum,
  storageLocation: optText(255),
  calibrationFrequencyDays: optPosInt,
  lastCalibratedAt: optDate,
  nextCalibrationDue: optDate,
  certificateNo: optText(100),
  calibrationStatus: z.enum(calibrationStatusEnum.enumValues).optional(),
  isActive: bool.optional(),
}
export const createGaugeSchema = z.object(gaugeFields)
export const updateGaugeSchema = z.object(gaugeFields).partial()

// ── SHIFTS ───────────────────────────────────────────────────────────────────
const shiftFields = {
  name: reqText(100),
  startTime: timeOfDay,
  endTime: timeOfDay,
  breakMinutes: z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().int().min(0).max(600).optional()),
  isActive: bool.optional(),
}
export const createShiftSchema = z.object(shiftFields)
export const updateShiftSchema = z.object(shiftFields).partial()

// ── REJECT REASONS ───────────────────────────────────────────────────────────
export const createRejectReasonSchema = z.object({
  code: reqText(50),
  description: reqText(2000),
  category: reqText(50),
  isActive: bool.optional(),
})

// ── MACHINE TYPE RATES (quoting rate per machine type) ───────────────────────
export const machineTypeParams = z.object({ machineType: z.enum(machineTypeEnum.enumValues) })
/** null / blank = no fixed rate → the average of the type's machines is used */
export const setMachineTypeRateSchema = z.object({
  hourlyRate: z.preprocess(v => (isBlank(v) ? null : v), z.coerce.number().min(0).nullable()),
})

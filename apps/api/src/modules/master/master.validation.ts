// master request validation schemas — wired in master.routes.ts via validate({ params, query, body }).
// Numerics go to the DB as strings (Drizzle numeric); blanks become null (or "0" for money).
import { z } from 'zod'
import { optGstin } from '@/utils/gstin'
import {
  vendorTypeEnum, machineControlTypeEnum, machineStatusEnum, costHeadCategoryEnum,
  costBasisEnum, operationTypeEnum, materialTypeEnum, materialOwnerEnum, itemTypeEnum, toolLifeUnitEnum, calibrationStatusEnum,
} from '@/db/schema/master.schema'
import {
  uuid, optUuid, reqText, optText, optPosInt, optNum, amount, reqDate, optDate, bool,
  idParams, listQuery, listQueryWith, emptyObject,
} from '@/utils/validation'

import { ROUTING_FILE_KINDS } from './routingFileKinds'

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
export { listQuery, emptyObject }

// Routings list can filter by item
export const routingListQuery = listQueryWith({ itemId: uuid.optional() })
/** operators: only employees whose login is an operator (tablet PIN) — operator pickers on reports */
export const employeeListQuery = listQueryWith({ operators: bool.optional() })

// ── MACHINE TYPES (each company's own list: machine_types) ───────────────────
/** "Turn mill" / "turn-mill" → TURN_MILL: the code stored on machines and routing steps */
export const MACHINE_TYPE_CODE_RE = /^[A-Z0-9][A-Z0-9_]{0,29}$/
export const toMachineTypeCode = (v: string) => v.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30)
export const machineTypeCode = z.preprocess(v => (typeof v === 'string' ? toMachineTypeCode(v) : v),
  z.string().regex(MACHINE_TYPE_CODE_RE, 'Pick a machine type from the list'))
export const createMachineTypeSchema = z.object({ name: reqText(60) })
export const machineTypeCodeParams = z.object({ code: machineTypeCode })

// ── CUSTOMERS (= vendors: one table; the sales screens add and edit them with these fields) ─────────
const customerFields = {
  /** Empty on a new vendor = the next V#### is given (vendorCode.ts); can be changed later */
  code: z.preprocess(v => (isBlank(v) ? undefined : v), z.string().trim().min(1).max(50).optional()),
  name: reqText(255),
  contactPerson: optText(255),
  phone: optText(20),
  email: optEmail,
  address: optText(2000),
  city: optText(100),
  state: optText(100),
  pincode: z.preprocess(v => (isBlank(v) ? null : typeof v === 'string' ? v.trim() : v), z.string().regex(/^[1-9]\d{5}$/, 'PIN code is 6 digits').nullable()).optional(),
  gstNumber: optGstin,
  /** Short code of the firm, letters / digits, saved in capitals */
  prefix: z.preprocess(v => (isBlank(v) ? null : typeof v === 'string' ? v.trim().toUpperCase() : v), z.string().regex(/^[A-Z0-9-]{1,10}$/, 'Prefix: up to 10 letters / digits').nullable()).optional(),
  creditTermsDays: z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().int().min(0).max(365).optional()),
  notes: optText(5000),
  isActive: bool.optional(),
}
export const createCustomerSchema = z.object(customerFields)
export const updateCustomerSchema = z.object(customerFields).partial()

// ── VENDORS (customers are the same records: the customer fields plus what we buy from them) ─────────────
const vendorFields = {
  ...customerFields,
  /** Not given = BOTH (a firm added from a sales screen) */
  vendorType: z.enum(vendorTypeEnum.enumValues).optional(),
  rating: z.preprocess(v => (isBlank(v) ? null : v), z.coerce.number().int().min(1).max(5).nullable()).optional(),
  leadTimeDays: optPosInt,
  paymentTerms: optText(100),
}
export const createVendorSchema = z.object(vendorFields)
export const updateVendorSchema = z.object(vendorFields).partial()

// Employees are added / edited in HR (modules/hr/hr.validators.ts)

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
  /** Carries a share of the shop's fixed costs in its hour rate (off for compressors, welding sets…) */
  carriesShopCost: bool.optional(),
}

const machineFields = {
  code: reqText(50),
  name: reqText(255),
  machineType: machineTypeCode,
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
  setupHourlyRate: optNum,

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
  basis: z.enum(['DAYS', 'RUNNING_HOURS']).optional(),
  frequencyHours: z.coerce.number().int().min(1).max(100_000).optional().nullable(),
  frequencyDays: z.coerce.number().int().min(1),
  lastDoneAt: optDate,
  nextDueAt: optDate,
  checklistJson: z.array(z.unknown()).or(z.record(z.unknown())).nullable().optional(),
  isActive: bool.optional(),
})

export const STOCK_SHAPES = ['ROUND_BAR', 'HEX_BAR', 'SQUARE_BAR', 'FLAT_BAR', 'PLATE', 'TUBE', 'CASTING', 'FORGING', 'OTHER'] as const
/** GET /items/duplicates — warning on the item form */
export const itemDuplicatesQuery = z.object({
  code: optText(50).optional(), customerPartNo: optText(100).optional(), drawingNo: optText(100).optional(), excludeId: uuid.optional(),
})

// ── ITEMS ────────────────────────────────────────────────────────────────────
// The item is saved in three groups. Each is its own object so a screen, an import or a new feature can take just the
// group it needs; `itemFields` below is all of them together (what create / update accept).
/** Core: what identifies the part */
export const itemCoreFields = {
  name: reqText(255),
  description: optText(5000),
  category: optText(100),
  drawingNo: optText(100),
  unit: z.preprocess(v => (isBlank(v) ? undefined : v), z.string().trim().max(20).optional()),
  customerId: optUuid,
  customerPartNo: optText(100),
  isActive: bool.optional(),
}
/** Material and stock: what the part is cut from and how much it weighs (status is changed only through release / unrelease) */
export const itemMaterialFields = {
  materialSpec: optText(255),
  weightKg: optNum,
  stockShape: z.preprocess(v => (isBlank(v) ? null : v), z.enum(STOCK_SHAPES).nullable()).optional(),
  stockSizeMm: optNum,
  stockWidthMm: optNum,
  stockLengthMm: optNum,
  stockWeightKg: optNum,
  rawMaterialId: optUuid,
  startFrom: z.preprocess(v => (isBlank(v) ? null : v), z.enum(['BAR', 'BOUGHT', 'CUSTOMER']).nullable()).optional(),
}
/** Commercial: what goes on the invoice and what the part costs to take in */
export const itemCommercialFields = {
  // JOB_WORK items: ₹ per piece charged instead of material cost
  handlingCharge: optNum,
  hsnCode: z.preprocess(v => (isBlank(v) ? null : v), z.string().trim().regex(/^\d{4,8}$/, 'HSN is 4 to 8 digits').nullable()).optional(),
  boughtPricePerPiece: optNum.optional(),
}
const itemFields = { ...itemCoreFields, ...itemMaterialFields, ...itemCommercialFields }
// createItemSchema / updateItemSchema are defined after bomLine (they carry the BOM + drawing links)

const toolLine = z.object({
  toolId: uuid,
  insertId: optUuid,
  quantity: z.preprocess(v => (isBlank(v) ? 1 : v), z.coerce.number().int().min(1)),
  expectedLifePieces: optPosInt,
  toolPosition: optText(20),
  insertGrade: optText(100),
  cuttingSpeedMmin: optNum,
  feedMmRev: optNum,
  /** ₹ per piece typed for this tool; blank = worked out from the tool and insert */
  costPerPiece: optNum,
  /** ₹ per tool / per insert on this step; blank = the master price */
  toolPrice: optNum,
  insertPrice: optNum,
}).superRefine((t, ctx) => {
  // An insert is costed by the edge, so it cannot be priced without this number
  if (t.insertId && !t.expectedLifePieces && t.costPerPiece === null) {
    ctx.addIssue({ code: 'custom', path: ['expectedLifePieces'], message: 'Enter the pieces per edge of the insert' })
  }
})

/** One tool in one pocket. */
const onePerPocket = (lines: { toolPosition: string | null }[], ctx: z.RefinementCtx) => {
  const seen = new Set<string>()
  for (const [i, l] of lines.entries()) {
    const pocket = l.toolPosition?.trim().toUpperCase()
    if (!pocket) continue
    if (seen.has(pocket)) ctx.addIssue({ code: 'custom', path: [i, 'toolPosition'], message: `Pocket ${l.toolPosition} is used twice on this step` })
    seen.add(pocket)
  }
}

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

export const routingFileParams = z.object({ id: uuid, kind: z.enum(ROUTING_FILE_KINDS) })

export const routingOperationLine = z.object({
  // Present when editing an existing operation — keeps its id so drawing dimensions, NC programs and job cards stay linked
  id: uuid.optional(),
  sequence: z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().int().min(0).optional()),
  operationId: uuid,
  // A machine TYPE (the job runs on whichever machine of the type is free); its rate prices the quote
  machineType: z.preprocess(
    v => (isBlank(v) ? null : typeof v === 'string' ? v.trim().toUpperCase().replace(/[\s-]+/g, '_') : v),
    z.string().regex(MACHINE_TYPE_CODE_RE, 'Pick a machine type from the list').nullable(),
  ).optional(),
  // One exact machine (Master → Machines); its type replaces machineType on save
  machineId: optUuid.optional(),
  setupTimeMin: optNum,
  cycleTimeMin: optNum,
  loadUnloadTimeMin: optNum,
  unloadTimeMin: optNum,
  measureTimeMin: optNum,
  otherCostPerPiece: optNum,
  otherCostNote: optText(255),
  qtyCheckEvery: optPosInt,
  usualBatch: optPosInt,
  inputWeightKg: optNum,
  outputWeightKg: optNum,
  pocketCount: optPosInt,
  isExternal: bool.optional(),
  /** MACHINE | MANUAL (in-house, no machine) | OUTSIDE (vendor); left out = from isExternal and the operation type */
  workType: z.enum(['MACHINE', 'MANUAL', 'OUTSIDE']).optional(),
  vendorId: optUuid,
  /** Outside step: days the vendor usually takes */
  vendorDays: optPosInt,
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
  settingApprovalRequired: bool.optional(),
  firstOffQty: optPosInt,
  ncProgramRef: optText(100),
  tools: z.array(toolLine).max(50).superRefine(onePerPocket).default([]),
  gauges: z.array(gaugeLine).max(50).default([]),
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
// Drawings are optional (usually uploaded from the item's Drawings tab); when sent, `primaryDrawingId` picks the
// primary one (default: current / oldest).
// items.drawing_no mirrors the primary drawing's number; without drawings it is the Drawing ID typed on the item.
const itemBom = z.array(bomLine).max(200)
  .refine(lines => new Set(lines.map(l => l.materialId)).size === lines.length, 'Each material can be added only once')
const itemDrawingIds = z.array(uuid).min(1, 'Add at least one drawing').max(50)
  .refine(ids => new Set(ids).size === ids.length, 'Each drawing can be added only once')
// drawingNo: the Drawing ID typed for an item without drawings; once it has a primary drawing that drawing's number
// is used (drawingLinks.syncItemPrimary) and a typed one is ignored (item.controller update)
const itemFieldsNoDrawingNo = itemFields
// The code (GJ-…) is generated by the server from itemType and never sent. The type is chosen once, when the
// item is created, and cannot be changed afterwards (it is not part of the update schema).
export const createItemSchema = z.object({
  itemType: z.enum(itemTypeEnum.enumValues, { errorMap: () => ({ message: 'Choose In-house or Job work' }) }),
  // Part code: typed by the user, or empty → generated. Never changed after creation.
  code: z.preprocess(v => (typeof v === 'string' ? v.trim() : v), z.string().max(50)
    .regex(/^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/, 'Use letters, digits, space, - _ . /').nullable().optional().or(z.literal(''))),
  ...itemFieldsNoDrawingNo, bom: itemBom.optional(), drawingIds: itemDrawingIds.optional(), primaryDrawingId: optUuid.optional(),
})
/** A job-work item belongs to the customer who supplies its material — applied by every route that creates an item. */
export const jobWorkNeedsCustomer = (v: { itemType: string; customerId?: string | null }) => v.itemType !== 'JOB_WORK' || !!v.customerId
export const JOB_WORK_CUSTOMER_MSG = 'A job-work item needs its customer'
export const updateItemSchema = z.object(itemFieldsNoDrawingNo).partial().extend({
  bom: itemBom.optional(), drawingIds: itemDrawingIds.optional(), primaryDrawingId: optUuid.optional(),
})

// ── OPERATIONS ───────────────────────────────────────────────────────────────
const operationFields = {
  code: reqText(50),
  name: reqText(255),
  description: optText(5000),
  /** A built-in kind, or the code of a type the company added */
  operationType: z.string().trim().min(1, 'Pick the type').max(40),
  isActive: bool.optional(),
}
export const createOperationSchema = z.object({
  ...operationFields,
  /** Empty on a new operation = the next OP-#### is given (operationCode.ts) */
  code: z.preprocess(v => (isBlank(v) ? undefined : v), z.string().trim().min(1).max(50).optional()),
})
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
// The code is generated by the server (MI### / MJ###) — never accepted from the client.
// Only in-house (OWN) materials can be created for now; customer material comes with job work.
const materialFields = {
  name: reqText(255),
  materialType: z.enum(materialTypeEnum.enumValues),
  unit: reqText(20),
  weightPerPieceKg: optNum,
  unitCost: optNum,
  // The scrap type this material turns into (its price lives on the type: Scrap → Scrap types)
  scrapTypeId: optUuid,
  // Bar stock: whole bars of a standard length that are cut into pieces (Stores → Cut bars)
  shape: z.preprocess(v => (isBlank(v) ? null : String(v).toUpperCase()), z.enum(['ROUND', 'HEX', 'SQUARE', 'FLAT', 'PIPE', 'TUBE', 'PLATE', 'SHEET']).nullable().optional()),
  sizeMm: optNum,
  barLengthMm: optNum,
  kgPerMeter: optNum,
  minRemnantMm: optNum,
  isActive: bool.optional(),
}
/** Material list filter: the shop's own materials (MI…) or customers' (MJ…) — item pickers use it */
export const materialListQuery = listQueryWith({ ownerType: z.enum(materialOwnerEnum.enumValues).optional() })
export const createMaterialSchema = z.object(materialFields)
export const updateMaterialSchema = z.object(materialFields).partial()

// ── TOOLS ────────────────────────────────────────────────────────────────────
/** A number that must be filled in and more than 0; goes to the DB as a string (Drizzle numeric). */
const reqPositive = z.preprocess(
  v => (isBlank(v) ? undefined : Number(v)),
  z.number({ required_error: 'Required', invalid_type_error: 'Enter a number' }).positive('Must be more than 0').transform(String),
)
// Only the code and the cost must be filled in; a tool without a name is called by its code
const optPositive = z.preprocess(
  v => (isBlank(v) ? null : Number(v)),
  z.number({ invalid_type_error: 'Enter a number' }).positive('Must be more than 0').transform(String).nullable(),
)
const toolFields = {
  code: reqText(50),
  name: optText(255),
  /** Size as written: 2525, 3232, Ø10 */
  size: optText(50),
  make: optText(100),
  specification: optText(255),
  toolType: optText(100),
  costPerUnit: reqPositive,
  // Parts one tool makes before it is changed (the Hours option was dropped); blank = not tracked
  lifeUnit: z.enum(toolLifeUnitEnum.enumValues).default('PIECES'),
  totalLife: optPositive,
  currentLifeRemaining: optNum,
  isConsumable: bool.optional(),
  /** Inserts the tool holds (blank = 1) */
  insertPockets: optPosInt,
  /** Inserts this tool takes */
  insertIds: z.array(uuid).max(200).optional(),
  isActive: bool.optional(),
}
export const createToolSchema = z.object(toolFields)
export const updateToolSchema = z.object({ ...toolFields, lifeUnit: z.enum(toolLifeUnitEnum.enumValues) }).partial()

// ── CUTTING INSERTS ──────────────────────────────────────────────────────────
// Only the name must be filled in (the code is made from it when blank): old stock is often written up without a
// price, grade or nose radius
const blankToUndef = (v: unknown) => (isBlank(v) ? undefined : v)
const insertFields = {
  code: optText(100),
  name: reqText(255),
  make: optText(100),
  grade: optText(100),
  /** Size as written: 160404, 09T308, 400 */
  size: optText(50),
  /** What it cuts: SS, MS, CI, Aluminium, Mix, Finishing */
  material: optText(100),
  notes: optText(5000),
  cuttingEdges: z.preprocess(blankToUndef,
    z.coerce.number({ invalid_type_error: 'Enter a number' }).int('Whole number').min(1).max(16).optional()),
  pricePerInsert: z.preprocess(blankToUndef, z.coerce.number({ invalid_type_error: 'Enter a number' }).min(0).transform(String).optional()),
  cornerRadiusMm: optNum,
  minStockQty: z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().int().min(0).optional()),
  isActive: bool.optional(),
}
/** An insert code from its parts: "TNMG 160404 MS DESKAR" → "TNMG-160404-MS-DESKAR" */
export const insertCodeFrom = (...parts: (string | null | undefined)[]) =>
  parts.filter(Boolean).join('-').toUpperCase().replace(/[^A-Z0-9.]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90)
/** No code: made from name, size, material and company (the server adds -2, -3… when it is taken) */
export const createInsertSchema = z.object(insertFields)
  .transform(d => ({ ...d, code: d.code || insertCodeFrom(d.name, d.size, d.material, d.make) }))
/** Code emptied on an edit: keeps the one it has */
export const updateInsertSchema = z.object(insertFields).partial().transform(d => {
  if (d.code !== null) return d
  const { code: _c, ...rest } = d
  return rest
})
export const adjustInsertStockSchema = z.object({
  delta: z.coerce.number().int().refine(v => v !== 0, 'Must not be zero'),
  reason: reqText(255),
})

// ── GAUGES ───────────────────────────────────────────────────────────────────
// Instruments & equipment: only the code (instrument ID) and the price must be filled in
const gaugeFields = {
  code: reqText(50),
  name: optText(255),
  gaugeType: optText(100),
  serialNo: optText(100),
  /** Instrument, Gauge, or the company's own kind */
  category: optText(50),
  make: optText(100),
  rangeText: optText(100),
  price: reqPositive,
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
/** No name: called by its description (type), else its code */
export const createGaugeSchema = z.object(gaugeFields).transform(d => ({ ...d, name: d.name || d.gaugeType || d.code }))
/** Name emptied on an edit: keeps the one it has */
export const updateGaugeSchema = z.object(gaugeFields).partial().transform(d => {
  if (d.name !== null) return d
  const { name: _n, ...rest } = d
  return rest
})

// ── SHIFTS ───────────────────────────────────────────────────────────────────
const shiftFields = {
  name: reqText(100),
  startTime: timeOfDay,
  endTime: timeOfDay,
  breakMinutes: z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().int().min(0).max(600).optional()),
  // Scheduled break window, both or neither; the reports cut it out of the shift
  breakStart: z.preprocess(v => (v === '' ? null : v), timeOfDay.nullable().optional()),
  breakEnd: z.preprocess(v => (v === '' ? null : v), timeOfDay.nullable().optional()),
  isActive: bool.optional(),
}
const breakWindowComplete = (d: { breakStart?: string | null; breakEnd?: string | null }) => !d.breakStart === !d.breakEnd
const BREAK_BOTH = { message: 'Give both the break start and the break end, or neither', path: ['breakEnd'] }
export const createShiftSchema = z.object(shiftFields).refine(breakWindowComplete, BREAK_BOTH)
export const updateShiftSchema = z.object(shiftFields).partial().refine(breakWindowComplete, BREAK_BOTH)

// ── REJECT REASONS ───────────────────────────────────────────────────────────
export const createRejectReasonSchema = z.object({
  code: reqText(50),
  description: reqText(2000),
  category: reqText(50),
  isActive: bool.optional(),
})

// ── MACHINE TYPE RATES (quoting rate per machine type) ───────────────────────
export const machineTypeParams = z.object({ machineType: machineTypeCode })
/** null / blank = no fixed rate → the average of the type's machines is used */
export const setMachineTypeRateSchema = z.object({
  hourlyRate: z.preprocess(v => (isBlank(v) ? null : v), z.coerce.number().min(0).nullable()),
  /** blank = setup runs at the run rate */
  setupHourlyRate: z.preprocess(v => (isBlank(v) ? null : v), z.coerce.number().positive().nullable()),
})

// ── Item documents (not drawings) ────────────────────────────────────────────
export const itemDocumentSchema = z.object({ name: reqText(255), refNo: optText(100), notes: optText(2000) })
export const itemDocParams = z.object({ id: uuid, docId: uuid })

// ── Excel import of master data (masterImport.ts) ────────────────────────────
/** dryRun (default true) only checks; mode=upsert updates existing codes; onlyValid saves the rows without errors */
export const masterImportQuery = z.object({
  dryRun: bool.default(true),
  mode: z.enum(['create', 'upsert']).default('create'),
  onlyValid: bool.default(false),
})

export const createOperationTypeSchema = z.object({ name: z.string().trim().min(2, 'Name the type').max(60), baseType: z.enum(operationTypeEnum.enumValues) })
export const operationTypeCodeParams = z.object({ code: z.string().trim().min(1).max(40) })

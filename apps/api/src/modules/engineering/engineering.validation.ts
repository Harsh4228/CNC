// engineering request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
// Upload routes are multipart: every body field arrives as a string, so run validate() after multer.
import { z } from 'zod'
import { SIM_CHECKS, type SimCheckKey } from './ncVerification'
import { ppapStatusEnum, drawingTypeEnum } from '@/db/schema'
import { uuid, optUuid, reqText, optText, optDate, bool, idParams, uuidParams, listQueryWith, emptyObject } from '@/utils/validation'
import { createItemSchema } from '@/modules/master/master.validation'
import { CONTROLLERS, OPERATION_TYPES, TOOL_TYPES, drawingExtractionZ } from '@/services/ai.service'
import { legacyTool } from './planTools'
import { DRAWING_ITEM_FIELDS, type DrawingItemField } from './drawingQuality'

const blankToUndef = (v: unknown) => (v === '' || v === null || v === 'ALL' ? undefined : v)
const optQueryUuid = z.preprocess(blankToUndef, uuid.optional())
const ppapStatus = z.enum(ppapStatusEnum.enumValues)

export const emptyQuery = emptyObject
export const emptyBody = emptyObject

// ── New item from drawing: supporting data read beforehand (casting drawing reading, 3D model measurement) ──
const sNum = z.number().finite().nullable().optional()
const sStr = z.string().trim().max(200).nullable().optional()
/** JSON in the multipart field `support` of POST /drawings/analyze — data for the drawing reading, never instructions */
export const drawingSupportZ = z.object({
  casting: z.object({
    kind: sStr, drawingNo: sStr, material: sStr, materialStandard: sStr, castingWeightKg: sNum,
    overallLengthMm: sNum, overallWidthMm: sNum, overallHeightMm: sNum, machiningAllowanceMm: sNum, heatTreatment: sStr,
  }).strict().nullable().optional(),
  model: z.object({
    format: z.enum(['STEP', 'STL']),
    partName: z.string().trim().max(120).nullable(),
    sizeMm: z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() }).strict(),
    volumeCm3: z.number().finite().nullable(),
    diameters: z.array(z.object({ mm: z.number().finite(), faces: z.number().int() }).strict()).max(40),
    notes: z.array(z.string().max(200)).max(6),
  }).strict().nullable().optional(),
}).strict()
export type DrawingSupport = z.infer<typeof drawingSupportZ>
export const analyzeDrawingSchema = z.object({ support: z.string().max(20_000).optional() }).strict()

// ── Drawings ──────────────────────────────────────────────────────────────────
const optQueryBool = z.preprocess(blankToUndef, bool.optional())
export const listDrawingsQuery = listQueryWith({ itemId: optQueryUuid, unassigned: optQueryBool })
export const drawingIdParams = idParams
export const revisionIdParams = uuidParams('revId')
/** Copy dimensions from an older revision of the same drawing */
export const copyDimensionsSchema = z.object({ fromRevisionId: uuid }).strict()

// '' / null clear the field (null); omitted = leave unchanged
const optBodyUuid = z.preprocess(v => (v === '' ? null : v), uuid.nullable().optional())
const drawingType = z.enum(drawingTypeEnum.enumValues)

/**
 * Single drawing upload (multipart; the file itself is checked in the service).
 * - New drawing: drawingNo required; itemId optional (blank = Unassigned until an item is created for it).
 * - Revision (isRevision=true): drawingId required; itemId, when sent, must be the drawing's item.
 */
export const uploadDrawingSchema = z.object({
  isRevision: bool.optional(),
  drawingId: optBodyUuid,
  drawingNo: optText(100),
  title: optText(300),
  drawingType: z.preprocess(v => (v === '' ? undefined : v), drawingType.optional()),
  itemId: optBodyUuid,
  isPrimary: bool.optional(),
  revision: reqText(20),
  changeNotes: optText(5000),
  receivedDate: optDate,
  customerRef: optText(100),
}).superRefine((d, ctx) => {
  if (d.isRevision && !d.drawingId) ctx.addIssue({ code: 'custom', path: ['drawingId'], message: 'Select the drawing to revise' })
  if (!d.isRevision && !d.drawingNo) ctx.addIssue({ code: 'custom', path: ['drawingNo'], message: 'Drawing no is required' })
})

/** Edit drawing details / item link (JSON). itemId null = back to Unassigned. Revisions are not edited here. */
export const updateDrawingSchema = z.object({
  drawingNo: reqText(100).optional(),
  title: optText(300).optional(),
  drawingType: drawingType.optional(),
  itemId: optBodyUuid,
  isPrimary: bool.optional(),
})

// ── NC programs ───────────────────────────────────────────────────────────────
export const listNcProgramsQuery = listQueryWith({ itemId: optQueryUuid, machineId: optQueryUuid, routingOperationId: optQueryUuid })
export const ncProgramIdParams = idParams
export const ncVersionParams = uuidParams('id', 'vId')

/** Upload the CAM file for a routing step → a new DRAFT version (the step gives the item and machine type). */
export const uploadNcProgramSchema = z.object({
  routingOperationId: uuid,
  programNo: reqText(100),
  machineId: optUuid.optional(),
  controller: z.preprocess(v => (v === '' ? null : v), z.enum(CONTROLLERS).nullable().optional()),
  description: optText(5000),
  notes: optText(5000),
})

// ── PPAP ──────────────────────────────────────────────────────────────────────
export const listPpapQuery = listQueryWith({
  itemId: optQueryUuid,
  customerId: optQueryUuid,
  status: z.preprocess(blankToUndef, ppapStatus.optional()),
})
export const ppapIdParams = idParams

const ppapFields = {
  itemId: uuid,
  customerId: uuid,
  docType: reqText(100),
  status: ppapStatus.default('PENDING'),
  notes: optText(5000),
}

export const createPpapSchema = z.object(ppapFields)
// Partial without the create-time default, so a file-only re-upload doesn't reset status
export const updatePpapSchema = z.object({ ...ppapFields, status: ppapStatus }).partial()

// ── Drawing Dimensions ────────────────────────────────────────────────────────
export const dimIdParams = uuidParams('dimId')

const DIMENSION_TYPES = ['DIAMETER', 'RADIUS', 'LENGTH', 'ANGLE', 'THREAD', 'GDT', 'DEPTH', 'CHAMFER', 'OTHER'] as const
const dimType = z.enum(DIMENSION_TYPES)
const blankNull = (v: unknown) => (v === '' ? null : v)
const optNullText = (max: number) => z.preprocess(blankNull, z.string().max(max).nullable().optional())
const optNullUuid = z.preprocess(blankNull, uuid.nullable().optional())

const dimensionFields = {
  balloonNo: optNullText(10),
  dimensionName: reqText(100),
  featureDescription: optNullText(300),
  quantity: z.coerce.number().int().min(1).max(9999).optional(),
  fitClass: optNullText(20),
  surfaceFinishRa: optNullText(20),
  toleranceText: optNullText(60),
  limitType: z.preprocess(blankNull, z.enum(['BILATERAL', 'MIN', 'MAX', 'REF', 'NONE']).nullable().optional()),
  featureKind: z.preprocess(blankNull, z.enum(['EXTERNAL', 'INTERNAL', 'NA']).nullable().optional()),
  measuringInstrument: optNullText(200),
  dimensionType: dimType,
  isParametric: z.boolean().optional(),
  sizeVariant: optNullText(50),
  sapCode: optNullText(100),
  nominalValue: optNullText(100),
  tolerancePlus: optNullText(50),
  toleranceMinus: optNullText(50),
  unit: z.string().max(20).optional(),
  gdtSymbol: optNullText(20),
  datumReference: optNullText(20),
  isCritical: z.boolean().optional(),
  standardReference: optNullText(200),
  notes: optNullText(2000),
  routingOperationId: optNullUuid,
}

export const createDimensionSchema = z.object(dimensionFields)
export const updateDimensionSchema = z.object(dimensionFields).partial()

// ── AI flow ───────────────────────────────────────────────────────────────────
export const opIdParams = uuidParams('opId')
export const jobIdParams = uuidParams('jobId')
export const itemIdParams = uuidParams('itemId')

const nullNum = z.preprocess(v => (v === '' || v === undefined ? null : v), z.coerce.number().min(0).nullable())

export const confirmPlanSchema = z.object({
  operations: z.array(z.object({
    sequence: z.coerce.number().int().min(0),
    operationName: reqText(255),
    existingOperationCode: z.string().max(50).nullable().optional().transform(v => v ?? null),
    operationType: z.enum(OPERATION_TYPES),
    // A type the company does not have is saved empty (processPlan.controller)
    machineType: z.string().trim().max(30),
    isExternal: z.boolean().default(false),
    vendorCode: z.string().max(50).nullable().default(null),
    setupTimeMin: nullNum,
    cycleTimeMin: nullNum,
    dimensionIds: z.array(uuid).max(500).default([]),
    fixtureNote: z.string().max(2000).nullable().default(null),
    cuttingSpeedMmin: nullNum,
    feedMmRev: nullNum,
    depthOfCutMm: nullNum,
    spindleRpm: z.preprocess(v => (v === '' || v === undefined ? null : v), z.coerce.number().int().min(0).nullable()),
    coolantType: z.string().max(200).nullable().default(null),
    surfaceFinishRa: nullNum,
    qualityCheckType: z.enum(['FIRST_PIECE', 'SAMPLING', '100%']).default('FIRST_PIECE'),
    inspectionFrequency: z.preprocess(v => (v === '' || v === undefined ? null : v), z.coerce.number().int().min(1).nullable()),
    tools: z.array(z.union([
      z.string().max(500).transform(legacyTool),
      z.object({
        position: z.string().max(20).nullable().default(null),
        existingToolCode: z.string().max(50).nullable().default(null),
        existingInsertCode: z.string().max(100).nullable().default(null),
        name: z.string().trim().min(1).max(255),
        toolType: z.enum(TOOL_TYPES).catch('OTHER'),
        specification: z.string().max(255).nullable().default(null),
        insertGrade: z.string().max(100).nullable().default(null),
        quantity: z.coerce.number().int().min(1).max(100).catch(1),
        expectedLifePieces: z.preprocess(v => (v === '' || v === undefined ? null : v), z.coerce.number().int().min(1).nullable()).catch(null),
        cuttingSpeedMmin: nullNum.catch(null),
        feedMmRev: nullNum.catch(null),
      }),
    ])).max(60).default([]),
    workInstructions: z.string().max(20_000).default(''),
    reasoning: z.string().max(5000).nullable().optional(),
    // Code made by CAM for this step: saved as its NC program (draft) when the routing is created
    camProgram: z.object({
      ref: z.string().trim().min(1).max(100), code: z.string().min(1).max(2_000_000),
      // Fanuc and Siemens from older screens; the others since CAM writes the shop's own control
      controller: z.enum(['FANUC', 'SIEMENS', 'HAAS', 'MITSUBISHI', 'HEIDENHAIN']), minutes: z.number().min(0).max(100_000),
    }).optional(),
  })).min(1, 'The plan has no operations').max(60),
})

export const generateNcSchema = z.object({
  machineId: optUuid.optional(),
  controller: z.enum(CONTROLLERS).nullable().optional(),
  programRef: optText(100).optional(),
  /** Programmer workflow: write the code for this version's approved setup plan (CAM placeholders included) */
  ncVersionId: optUuid.optional(),
})

export const saveNcSchema = z.object({
  // Optional: the program is for the step's machine type + controller; a machine only when proven on one
  machineId: optUuid.optional(),
  /** AI = generated, MANUAL = written / pasted in the editor */
  source: z.enum(['AI', 'MANUAL']).optional(),
  programRef: reqText(100),
  code: z.string().min(1, 'Program is empty').max(2_000_000),
  controller: z.enum(CONTROLLERS).nullable().optional(),
  description: optText(5000).optional(),
  notes: optText(5000).optional(),
})

/**
 * New item from an analyzed drawing. The drawing is created in the same call (so the item's
 * drawingIds / primary are not sent); `drawingNo` = the number the user confirmed in the form,
 * else the one read from the title block.
 */
export const createItemFromDrawingSchema = z.object({
  item: createItemSchema.omit({ drawingIds: true, primaryDrawingId: true }),
  drawingNo: optText(100).optional(),
  revision: reqText(20),
  changeNotes: optText(5000).optional(),
  fileName: reqText(80),
  method: z.enum(['AI', 'TEXT']),
  extraction: drawingExtractionZ,
  selectedVariant: z.string().max(50).nullable().optional(),
  // v2 pipeline run returned by the analysis (review flags, provider / prompt version)
  runId: z.string().uuid().nullable().optional(),
})

/** A new item that takes over a ballooned drawing (Ballooning module): the item's fields, and the ballooned revision */
export const createItemFromBalloonedSchema = z.object({
  item: createItemSchema.omit({ drawingIds: true, primaryDrawingId: true }),
  revisionId: uuid,
  drawingNo: optText(100).optional(),
  revision: optText(20).optional(),
})

/** An existing item takes over a ballooned drawing: as a new revision of its drawing (drawingId), else as a drawing of its own */
export const adoptBalloonedSchema = z.object({
  revisionId: uuid,
  itemId: uuid,
  drawingId: uuid.optional(),
  revision: optText(20).optional(),
  changeNotes: optText(5000).optional(),
}).superRefine((d, ctx) => {
  if (d.drawingId && !d.revision) ctx.addIssue({ code: 'custom', path: ['revision'], message: 'Enter the revision' })
})

export const setVariantSchema = z.object({ size: reqText(50) })

// '±0.5', '+0.2/-0.1', '-0.5' — parsed like a printed tolerance; blank clears it
const tolText = z.preprocess(v => (v === '' ? null : v), z.string().trim().max(40).regex(/^(±|\+|-)\s*\d|^\+.*\/.*-/, 'Use a tolerance like ±0.5 or +0.2/-0.1').nullable().optional())
export const defaultToleranceSchema = z.object({ linear: tolText, angular: tolText })

// ── Drawing quality: verify dimensions, Excel import, Drawing vs Item ────────
/** No ids = verify every unverified dimension of the revision */
export const verifyDimensionsSchema = z.object({ ids: z.array(uuid).max(1000).optional() })
export const unverifyDimensionsSchema = z.object({ ids: z.array(uuid).min(1).max(1000) })
/** Dimensions put on one routing step (null = taken off their step) */
export const assignDimensionsSchema = z.object({ dimensionIds: z.array(uuid).min(1).max(1000), routingOperationId: uuid.nullable(), mode: z.enum(['add', 'move', 'remove']).optional() })
/** Multipart form: `confirm` = 'true' saves the rows; otherwise preview only */
export const importDimensionsSchema = z.object({ confirm: bool.optional() })
/** ?current=true → download the revision's current dimensions (to edit and upload again) */
export const dimensionTemplateQuery = z.object({ current: bool.optional() })
export const applyDrawingFieldsSchema = z.object({
  fields: z.array(z.enum(Object.keys(DRAWING_ITEM_FIELDS) as [DrawingItemField, ...DrawingItemField[]])).min(1),
})

/** Dimensions tab "Save": every pending change of the revision at once */
export const dimensionBatchSchema = z.object({
  updates: z.array(z.object({ id: uuid, data: updateDimensionSchema })).max(1000).default([]),
  creates: z.array(createDimensionSchema).max(1000).default([]),
  deletes: z.array(uuid).max(1000).default([]),
  verify: z.array(uuid).max(1000).default([]),
  unverify: z.array(uuid).max(1000).default([]),
}).refine(b => b.updates.length + b.creates.length + b.deletes.length + b.verify.length + b.unverify.length > 0, { message: 'Nothing to save' })

/** Package link of a finish revision to its casting revision (null = none) */
export const revisionCastingSchema = z.object({ castingRevisionId: uuid.nullable() })

// ── NC Programmer workflow (Phase D) ─────────────────────────────────────────

// Generate setup plan for a routing operation
export const generateSetupPlanSchema = z.object({
  machineId: z.string().uuid().optional().nullable(),
  /** The draft version the plan is for (version page); without it a new draft version is made */
  ncVersionId: z.string().uuid().optional().nullable(),
})

// Programmer-approved setup plan saved back to the NC version
export const approveSetupPlanSchema = z.object({
  setupPlan: z.object({
    assumptions: z.array(z.string().max(500)).max(20),
    operations: z.array(z.object({
      opNo: z.string().max(20),
      machineType: z.string().max(50),
      clampingMethod: z.string().max(200),
      jawSizeMm: z.number().nullable(),
      workOffset: z.string().max(20),
      workZeroDescription: z.string().max(300),
      stockDimensions: z.string().max(100).nullable(),
      features: z.array(z.object({
        id: z.string().max(50),
        type: z.enum(['face_mill', 'bore', 'drill', 'tap', 'pocket', 'contour', 'turn', 'chamfer', 'other']),
        description: z.string().max(300),
        status: z.enum(['AI_GENERATED', 'NEEDS_CAM']),
        toolRecommendation: z.string().max(200).nullable(),
        cuttingStrategy: z.string().max(200).nullable(),
        placeholderFilled: z.boolean(),
      })).max(50),
      notes: z.string().max(1000).nullable(),
      // How the part is held and zeroed (older plans may not have these)
      locatingSurfaces: z.string().max(500).optional(),
      clampPoints: z.string().max(1000).optional(),
      zeroMeasuringMethod: z.enum(['PROBE', 'EDGE_FINDER', 'TOUCH_OFF', 'DIAL_INDICATOR', 'OTHER']).optional(),
      fixtureSuggestion: z.string().max(200).nullable().optional(),
      fixtureId: z.string().uuid().nullable().optional(),
      fixtureCode: z.string().max(50).nullable().optional(),
      fixtureName: z.string().max(255).nullable().optional(),
      tools: z.array(z.object({
        toolNo: z.string().max(20),
        description: z.string().max(300),
        holder: z.string().max(200).nullable(),
        stickOutMm: z.number().min(0).max(2000).nullable(),
        notes: z.string().max(500).nullable(),
        toolId: z.string().uuid().nullable().optional(),
      })).max(60).optional(),
    })).min(1).max(10),
    programmingNotes: z.string().max(2000).nullable(),
  }),
})

// Fixtures for the setup plan picker (tool room fixtures in service)
export const fixtureOptionsQuery = z.object({ search: z.string().trim().max(100).optional() })

// Fill placeholder: G-code content only — printable ASCII + whitespace
const GCODE_SAFE = /^[\x20-\x7E\t\r\n]*$/
export const fillPlaceholderSchema = z.object({
  featureId: z.string().max(50),
  code: z.string()
    .min(1, 'Code is required')
    .max(512_000, 'Code block too large (max 500 KB)')
    .refine(v => GCODE_SAFE.test(v), 'G-code must contain only printable ASCII characters'),
})

// Simulation sign-off
const SIM_TOOLS = ['NX', 'VERICUT', 'MASTERCAM', 'FUSION360', 'OTHER'] as const
// Multipart form: the checklist arrives as JSON text ({"postedCode": true, …}); the handler checks it is complete
const emptyField = z.literal('').transform(() => undefined)
const simChecklist = z.union([
  emptyField,
  z.preprocess(
    v => (typeof v === 'string' ? (() => { try { return JSON.parse(v) } catch { return v } })() : v),
    z.object(Object.fromEntries(SIM_CHECKS.map(c => [c.key, z.boolean().optional()])) as Record<SimCheckKey, z.ZodOptional<z.ZodBoolean>>).strip(),
  ),
]).optional().nullable()
export const recordSimulationSchema = z.object({
  status: z.enum(['PASS', 'FAIL']),
  tool: z.enum(SIM_TOOLS),
  note: z.string().max(2000).optional().nullable(),
  /** The machine whose model the program was simulated on (required for a PASS) */
  machineId: z.union([emptyField, z.string().uuid()]).optional().nullable(),
  checklist: simChecklist,
})

// Code from the editor / AI into an existing draft version
export const saveVersionCodeSchema = z.object({
  code: z.string().min(1, 'Program is empty').max(2_000_000),
  source: z.enum(['AI', 'MANUAL']),
})

// DNC program number on routing operation
export const dncProgramNoSchema = z.object({
  dncProgramNo: z.string().max(100).nullable(),
})

/** Start the NC workflow of a routing step (empty draft version: setup plan first) */
export const startNcWorkflowSchema = z.object({
  programNo: reqText(100),
  machineId: optUuid.optional(),
  controller: z.preprocess(v => (v === '' ? null : v), z.enum(CONTROLLERS).nullable().optional()),
}).strict()

// ── Customer queries on a drawing revision ───────────────────────────────────
export const queryIdParams = uuidParams('id')
export const createDrawingQuerySchema = z.object({
  question: reqText(2000),
  balloonNo: optText(20),
})
export const answerDrawingQuerySchema = z.object({ answer: reqText(4000) })

// ── Work instructions ────────────────────────────────────────────────────────
export const wiIdParams = uuidParams('id')
export const wiVersionParams = uuidParams('id', 'vId')
const wiStep = z.object({
  text: reqText(500),
  tool: optText(200),
  speed: optText(60),
  feed: optText(60),
  depthOfCut: optText(60),
  coolant: optText(60),
  check: optText(300),
})
export const updateWorkInstructionSchema = z.object({
  setupNotes: optText(4000),
  inputCondition: optText(1000),
  machineSettings: optText(2000),
  safetyNotes: optText(2000),
  changeNote: optText(500),
  steps: z.array(wiStep).max(100),
}).partial()

// ── Re-read with instructions (Dimensions tab) ───────────────────────────────
/** Empty body = read the whole drawing as before (older browsers send {}) */
export const extractRequestSchema = z.object({
  instructions: optText(2000).optional(),
  balloons: z.preprocess(v => (typeof v === 'string' && !v.trim() ? null : v), z.string().trim().max(300)
    .regex(/^[\d\s,;–-]+$/, 'Balloons as numbers and ranges, e.g. 34-53, 7').nullable()).optional(),
})

/** Plan / re-plan the process: the engineer's instructions and the plan being improved (the one under review) */
export const planProcessRequestSchema = z.object({
  instructions: optText(4000).optional(),
  /** Plan without a 3D model: the machining setups are then the AI's own estimate, with no code */
  withoutModel: z.boolean().optional(),
  previousPlan: z.array(z.object({
    sequence: z.coerce.number().int().min(0).max(9999),
    operationName: z.string().trim().min(1).max(255),
    machineType: z.string().max(40).nullable().optional(),
    isExternal: z.boolean().optional(),
    vendorCode: z.string().max(50).nullable().optional(),
    setupTimeMin: z.number().finite().min(0).nullable().optional(),
    cycleTimeMin: z.number().finite().min(0).nullable().optional(),
    balloons: z.array(z.string().max(30)).max(500).optional(),
    tools: z.array(z.string().max(300)).max(60).optional(),
    // The CAM program the step runs, and the values the engineer gave (kept when planned again)
    camProgramRef: z.string().trim().max(100).nullable().optional(),
    fromInstructions: z.array(z.enum(['SETUP_TIME', 'CYCLE_TIME', 'CUTTING_DATA'])).max(3).optional(),
    cuttingSpeedMmin: z.number().finite().min(0).max(100_000).nullable().optional(),
    feedMmRev: z.number().finite().min(0).max(1000).nullable().optional(),
  })).max(60).optional(),
})

// Ballooning
const fraction = z.number().min(0).max(1)
export const balloonSpotSchema = z.object({ page: z.number().int().min(1).max(50), x: fraction, y: fraction }).strict()
export const balloonAutoSchema = z.object({ renumber: z.boolean().default(false) }).strict()
export const pageImageQuery = z.object({ page: z.coerce.number().int().min(1).max(20).default(1) }).strict()

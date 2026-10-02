/**
 * Drawing → dimensions → routing → NC program: the item engineering flow.
 *
 *   1. Drawing upload (on item creation or as a new revision) → extraction. The AI transcribes the
 *      drawing (two passes: read + audit); drawingNormalize.ts turns that into exact values: size-table
 *      lookup, tolerance parsing, ISO fits / general tolerances, upper & lower limits, instrument, gauge.
 *   2. Engineer reviews / edits dimensions (limits are recomputed on every edit) and picks the size
 *      for table drawings (re-resolved from the stored transcription, no new AI call)
 *   3. AI process plan → engineer edits → confirm → new active routing, each dimension linked to the
 *      operation that produces it, inspection gauges per operation
 *   4. Per operation: AI NC program → engineer reviews → saved as a versioned NC program
 */
import * as fs from 'fs'
import * as path from 'path'
import { randomUUID } from 'crypto'
import { and, asc, desc, eq, inArray, lte, ne, notInArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { env } from '@/config/env'
import {
  drawings, drawingRevisions, drawingExtractions, drawingExtractionRuns, drawingDimensions, ncPrograms, ncProgramVersions,
  items, machines, operations, itemRoutings, routingOperations, gauges, operationGauges,
} from '@/db/schema'
import { pipelineEnabled, runDrawingPipeline, saveRun, type PipelineRun } from '@/services/drawingPipeline/pipeline'
import { pipelineConfigured } from '@/services/llm/config'
import { AppError } from '@/middleware/errorHandler'
import { findRouting } from '@/modules/master/controllers/routing.controller'
import { ensureItemRouting, assertStepsRemovable, markRoutingEdited, routingSteps } from '@/modules/master/itemRouting'
import { syncItemPrimary, findPrimaryRevision } from './drawingLinks'
import { revisionChecks, assertDimensionsVerified } from './drawingQuality.service'
import { addNcVersion, findNcStep } from './ncProgramVersions'
import type { PdfExtractResult } from '@/services/pdfExtract.service'
import {
  AI_MODEL, CONTROLLERS, isAiConfigured, isAiReadableDrawing,
  extractDrawing, planProcess, generateNcCode,
  type AiExtractResult, type PlannedOperation,
} from '@/services/ai.service'
import {
  resolveDrawing, resolveDimension, pickVariant, normalizeTable, type DefaultTolerances, type GaugeRow, type ResolvedDimension, type SizeTable,
} from '@/services/drawingNormalize'

// pdfjs is loaded on demand: if it cannot load in this runtime, only the text-layer hint / text fallback is lost
const pdfText = () => import('@/services/pdfExtract.service')

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
export type DimensionType = typeof drawingDimensions.$inferSelect['dimensionType']

/** Fit strings to their varchar columns — AI text can run long and must never fail the insert. */
const cut = (v: string | null | undefined, max: number) => {
  const s = v?.trim()
  return s ? s.slice(0, max) : null
}

const balloonOrder = (a: { balloonNo: string | null; dimensionName: string }, b: typeof a) => {
  const na = parseInt(a.balloonNo ?? '', 10)
  const nb = parseInt(b.balloonNo ?? '', 10)
  if (!isNaN(na) && !isNaN(nb) && na !== nb) return na - nb
  if (isNaN(na) !== isNaN(nb)) return isNaN(na) ? 1 : -1
  return a.dimensionName.localeCompare(b.dimensionName)
}

/** Dimension sources a re-read of the drawing keeps (entered by a person or imported from the Excel template) */
const KEPT_SOURCES = ['MANUAL', 'EXCEL']

export const dimensionColumns = {
  id: drawingDimensions.id,
  revisionId: drawingDimensions.revisionId,
  balloonNo: drawingDimensions.balloonNo,
  dimensionName: drawingDimensions.dimensionName,
  featureDescription: drawingDimensions.featureDescription,
  dimensionType: drawingDimensions.dimensionType,
  quantity: drawingDimensions.quantity,
  isParametric: drawingDimensions.isParametric,
  sizeVariant: drawingDimensions.sizeVariant,
  tableColumn: drawingDimensions.tableColumn,
  sapCode: drawingDimensions.sapCode,
  nominalValue: drawingDimensions.nominalValue,
  toleranceText: drawingDimensions.toleranceText,
  tolerancePlus: drawingDimensions.tolerancePlus,
  toleranceMinus: drawingDimensions.toleranceMinus,
  fitClass: drawingDimensions.fitClass,
  limitType: drawingDimensions.limitType,
  toleranceSource: drawingDimensions.toleranceSource,
  upperLimit: drawingDimensions.upperLimit,
  lowerLimit: drawingDimensions.lowerLimit,
  unit: drawingDimensions.unit,
  featureKind: drawingDimensions.featureKind,
  gdtSymbol: drawingDimensions.gdtSymbol,
  datumReference: drawingDimensions.datumReference,
  surfaceFinishRa: drawingDimensions.surfaceFinishRa,
  isCritical: drawingDimensions.isCritical,
  measuringInstrument: drawingDimensions.measuringInstrument,
  gaugeId: drawingDimensions.gaugeId,
  standardReference: drawingDimensions.standardReference,
  notes: drawingDimensions.notes,
  source: drawingDimensions.source,
  verifiedAt: drawingDimensions.verifiedAt,
  verifiedBy: drawingDimensions.verifiedBy,
  reviewFlags: drawingDimensions.reviewFlags,
  routingOperationId: drawingDimensions.routingOperationId,
  createdAt: drawingDimensions.createdAt,
  updatedAt: drawingDimensions.updatedAt,
}

const loadGauges = (q: Tx | typeof db = db): Promise<GaugeRow[]> =>
  q.select({ id: gauges.id, code: gauges.code, name: gauges.name, gaugeType: gauges.gaugeType, rangeMin: gauges.rangeMin, rangeMax: gauges.rangeMax })
    .from(gauges).where(eq(gauges.isActive, true))

/** Resolved dimension → drawing_dimensions insert/update values */
const toRow = (d: ResolvedDimension) => ({
  balloonNo: cut(d.balloonNo, 10),
  dimensionName: cut(d.dimensionName, 100) ?? 'Unnamed',
  featureDescription: cut(d.featureDescription, 300),
  dimensionType: d.dimensionType as DimensionType,
  quantity: d.quantity,
  isParametric: d.isParametric,
  sizeVariant: cut(d.sizeVariant, 50),
  tableColumn: cut(d.tableColumn, 40),
  nominalValue: cut(d.nominalValue, 100),
  toleranceText: cut(d.toleranceText, 60),
  tolerancePlus: cut(d.tolerancePlus, 50),
  toleranceMinus: cut(d.toleranceMinus, 50),
  fitClass: cut(d.fitClass, 20),
  limitType: d.limitType,
  toleranceSource: d.toleranceSource,
  upperLimit: cut(d.upperLimit, 40),
  lowerLimit: cut(d.lowerLimit, 40),
  unit: cut(d.unit, 20) ?? 'mm',
  featureKind: cut(d.featureKind, 10),
  gdtSymbol: cut(d.gdtSymbol, 20),
  datumReference: cut(d.datumReference, 20),
  surfaceFinishRa: cut(d.surfaceFinishRa, 20),
  isCritical: d.isCritical,
  measuringInstrument: cut(d.measuringInstrument, 200),
  gaugeId: d.gaugeId,
  notes: d.notes?.trim() || null,
})

// ── Extraction: text-parser fallback mapped to the AI result shape ────────────

function fromTextParser(r: PdfExtractResult): AiExtractResult {
  const covered = new Set(r.dimensions.map(d => d.balloonNo).filter(Boolean))
  const placeholders = r.balloonNumbers.filter(b => !covered.has(b)).map(b => ({
    balloonNo: b, dimensionName: `Balloon ${b}`, dimensionType: 'OTHER' as const, unit: 'mm',
  }))
  return {
    titleBlock: {
      drawingNo: r.titleBlock.drawingNo ?? null,
      documentNo: r.titleBlock.documentNo ?? null,
      partNumber: null,
      title: r.titleBlock.title ?? null,
      revision: null,
      customer: null,
      company: r.titleBlock.company ?? null,
      drawnBy: r.titleBlock.drawnBy ?? null,
      checkedBy: r.titleBlock.checkedBy ?? null,
      approvedBy: r.titleBlock.approvedBy ?? null,
      issueDate: r.titleBlock.issueDate ?? null,
      issueNo: r.titleBlock.issueNo ?? null,
      scale: r.titleBlock.scale ?? null,
    },
    part: {
      partType: 'OTHER',
      description: '',
      material: r.titleBlock.material ?? null,
      heatTreatment: null,
      surfaceTreatment: null,
      generalTolerance: r.generalTolerance ?? null,
      generalSurfaceFinish: null,
      maxDiameterMm: null,
      overallLengthMm: null,
      overallWidthMm: null,
      overallHeightMm: null,
      stockSuggestion: null,
      estimatedWeightKg: null,
    },
    sizeTable: { isParametric: false, columns: [], rows: [] },
    unit: r.unit,
    dimensions: [...r.dimensions, ...placeholders].map(d => {
      const plus = 'tolerancePlus' in d ? d.tolerancePlus : undefined
      const minus = 'toleranceMinus' in d ? d.toleranceMinus : undefined
      return {
        balloonNo: d.balloonNo ?? null,
        featureDescription: null,
        dimensionName: d.dimensionName,
        dimensionType: d.dimensionType,
        tableColumn: null,
        nominalValue: 'nominalValue' in d ? d.nominalValue ?? null : null,
        toleranceText: plus || minus ? `${plus ?? '+0'}/${minus ?? '-0'}` : null,
        limitType: 'NONE' as const,
        appliesToSizes: [],
        quantity: 1,
        featureKind: 'NA' as const,
        unit: d.unit,
        gdtSymbol: 'gdtSymbol' in d ? d.gdtSymbol ?? null : null,
        datumReference: 'datumReference' in d ? d.datumReference ?? null : null,
        surfaceFinishRa: null,
        markedSpecial: false,
        measuringInstrument: null,
        notes: 'notes' in d ? d.notes ?? null : null,
      }
    }),
    notes: r.notes,
    warnings: [
      'Read with the basic PDF text parser (AI is not configured). Values drawn as geometry, scanned drawings and table images are not captured — review every dimension.',
    ],
    pageCount: r.pageCount,
  }
}

/**
 * Reads a drawing file. AI when configured (errors surface to the user), text parser otherwise.
 * EXTRACTION_PIPELINE=v2 → the provider-neutral pipeline (drawingPipeline/); its run (providers, prompt versions,
 * review flags) is returned for saving with the extraction.
 */
async function readDrawing(filePath: string): Promise<{ result: AiExtractResult; method: 'AI' | 'TEXT'; run?: PipelineRun }> {
  const isPdf = path.extname(filePath).toLowerCase() === '.pdf'
  const v2 = pipelineEnabled()

  if (v2 ? pipelineConfigured() : isAiConfigured()) {
    if (!isAiReadableDrawing(filePath)) {
      throw new AppError('AI can read PDF and image drawings (PNG/JPG/WEBP). Export DXF/DWG drawings to PDF and upload that file.', 400)
    }
    // The embedded text layer is a cheap, exact hint for the model (the drawing stays authoritative)
    const textLayer = isPdf
      ? await pdfText().then(m => m.getRawPdfText(filePath)).catch((err: unknown) => {
        console.warn('[extract] PDF text layer unavailable, using the drawing image only:', (err as Error)?.message)
        return null
      })
      : null
    if (v2) {
      const run = await runDrawingPipeline({ filePath, textLayer })
      return { result: run.legacy, method: 'AI', run }
    }
    const result = await extractDrawing({ filePath, textLayer: textLayer?.slice(0, 40_000) })
    return { result, method: 'AI' }
  }

  if (!isPdf) {
    throw new AppError('Only PDF drawings can be read without AI. Add ANTHROPIC_API_KEY to apps/api/.env to read images.', 400)
  }
  const { extractFromPdf } = await pdfText()
  return { result: fromTextParser(await extractFromPdf(filePath)), method: 'TEXT' }
}

/**
 * Stores a transcription for a revision and (re)builds its non-manual dimensions from it.
 * Operation links survive a re-read / size change (matched on balloon + callout).
 * runId: the v2 pipeline run of this reading (null = none); undefined (re-resolve) keeps the stored one.
 */
async function saveExtraction(tx: Tx, revisionId: string, itemId: string | null, x: AiExtractResult, method: 'AI' | 'TEXT', opts: { variant?: string | null; defaults?: DefaultTolerances; runId?: string | null } = {}) {
  const tb = x.titleBlock
  const p = x.part

  // Review flags per balloon come from the run (server-side), also when the size / default tolerance changes
  const [stored] = await tx.select({ runId: drawingExtractions.runId }).from(drawingExtractions).where(eq(drawingExtractions.revisionId, revisionId)).limit(1)
  const runId = opts.runId !== undefined ? opts.runId : stored?.runId ?? null
  const [run] = runId
    ? await tx.select({ flags: drawingExtractionRuns.flagsByBalloon }).from(drawingExtractionRuns).where(eq(drawingExtractionRuns.id, runId)).limit(1)
    : []
  const flagsByBalloon = (run?.flags ?? {}) as Record<string, unknown[]>
  if (runId && opts.runId) await tx.update(drawingExtractionRuns).set({ revisionId }).where(eq(drawingExtractionRuns.id, runId))

  // The revision this one replaces (same drawing, older) — a new revision inherits its decisions and links
  const [thisRev] = await tx.select({ drawingId: drawingRevisions.drawingId, createdAt: drawingRevisions.createdAt })
    .from(drawingRevisions).where(eq(drawingRevisions.id, revisionId)).limit(1)
  const [older] = thisRev
    ? await tx.select({ id: drawingRevisions.id }).from(drawingRevisions)
      .where(and(eq(drawingRevisions.drawingId, thisRev.drawingId), ne(drawingRevisions.id, revisionId), lte(drawingRevisions.createdAt, thisRev.createdAt)))
      .orderBy(desc(drawingRevisions.createdAt)).limit(1)
    : []

  // A re-read keeps what the engineer already decided for this revision (size, default tolerances);
  // a first read of a new revision takes them from the revision it replaces
  const decided = (id: string) => tx.select({ size: drawingExtractions.selectedVariant, lin: drawingExtractions.defaultTolerance, ang: drawingExtractions.defaultAngleTolerance })
    .from(drawingExtractions).where(eq(drawingExtractions.revisionId, id)).limit(1)
  const [prev] = (await decided(revisionId))[0] ? await decided(revisionId) : older ? await decided(older.id) : []
  const defaults: DefaultTolerances = opts.defaults ?? { linear: prev?.lin ?? null, angular: prev?.ang ?? null }
  const requested = opts.variant ?? prev?.size ?? null

  // Unassigned drawings (no item yet) are read without item context
  const [item] = !itemId ? [] : await tx.select({ code: items.code, name: items.name, materialSpec: items.materialSpec, description: items.description, weightKg: items.weightKg })
    .from(items).where(eq(items.id, itemId)).limit(1)
  const table: SizeTable = normalizeTable(x.sizeTable)
  let row = pickVariant(table, { requested, itemCode: item?.code, itemName: item?.name })
  if (opts.variant && !row) throw new AppError(`Size "${opts.variant}" is not in the drawing's size table`, 400)
  if (!row && requested && !opts.variant) row = pickVariant(table, { itemCode: item?.code, itemName: item?.name })  // stored size no longer in a re-read table
  const resolved = resolveDrawing({ sizeTable: table, dimensions: x.dimensions, generalTolerance: p.generalTolerance }, { variant: row, gauges: await loadGauges(tx), defaults })
  const warnings = [...x.warnings, ...resolved.warnings]

  await tx.delete(drawingExtractions).where(eq(drawingExtractions.revisionId, revisionId))
  const [extraction] = await tx.insert(drawingExtractions).values({
    revisionId,
    documentNo: cut(tb.documentNo, 300),
    drawingNo: cut(tb.drawingNo ?? tb.partNumber, 100),
    drawingTitle: tb.title?.trim() || null,
    drawnBy: cut(tb.drawnBy, 100),
    checkedBy: cut(tb.checkedBy, 100),
    approvedByName: cut(tb.approvedBy, 100),
    issueDate: cut(tb.issueDate, 50),
    issueNo: cut(tb.issueNo ?? tb.revision, 20),
    material: cut(p.material, 300),
    scale: cut(tb.scale, 50),
    company: cut(tb.customer ?? tb.company, 200),
    unit: cut(x.unit, 10) ?? 'mm',
    generalTolerance: cut(p.generalTolerance, 200),
    balloonCount: x.dimensions.filter(d => d.balloonNo).length,
    notes: x.notes.length ? JSON.stringify(x.notes) : null,
    pageCount: x.pageCount,
    method,
    aiModel: method === 'AI' ? AI_MODEL : null,
    partType: cut(p.partType, 30),
    partDescription: p.description?.trim() || null,
    heatTreatment: cut(p.heatTreatment, 300),
    surfaceTreatment: cut(p.surfaceTreatment, 300),
    generalSurfaceFinish: cut(p.generalSurfaceFinish, 100),
    stockSuggestion: cut(p.stockSuggestion, 300),
    warnings: warnings.length ? JSON.stringify(warnings) : null,
    isParametric: table.isParametric,
    variants: table.isParametric ? table : null,
    selectedVariant: cut(resolved.variant, 50),
    defaultTolerance: cut(defaults.linear, 40),
    defaultAngleTolerance: cut(defaults.angular, 40),
    itemCode: cut(resolved.itemCode ?? tb.partNumber, 100),
    rawResult: x,
    runId: run ? runId : null,
    extractedAt: new Date(),
  }).returning()

  // Keep operation links of rows that are re-created (same balloon + callout)
  const previous = await tx.select({
    balloonNo: drawingDimensions.balloonNo, dimensionName: drawingDimensions.dimensionName, routingOperationId: drawingDimensions.routingOperationId,
    nominalValue: drawingDimensions.nominalValue, upperLimit: drawingDimensions.upperLimit, lowerLimit: drawingDimensions.lowerLimit,
    verifiedAt: drawingDimensions.verifiedAt, verifiedBy: drawingDimensions.verifiedBy,
  })
    .from(drawingDimensions)
    .where(and(eq(drawingDimensions.revisionId, revisionId), notInArray(drawingDimensions.source, KEPT_SOURCES)))
  // A rebuild of THIS revision (size chosen, default tolerance, re-read) keeps the ✓ of rows whose value did not
  // change; a changed value — or a new revision — has to be checked again
  const sameValue = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim() === (b ?? '').trim()
  const verifiedBefore = new Map(previous.filter(r => r.verifiedAt).map(r => [
    `${r.balloonNo ?? ''}|${r.dimensionName.trim().toUpperCase()}`, r,
  ]))
  const carriedVerification = (row: { balloonNo?: string | null; dimensionName: string; nominalValue?: string | null; upperLimit?: string | null; lowerLimit?: string | null }) => {
    const before = verifiedBefore.get(`${row.balloonNo ?? ''}|${row.dimensionName.trim().toUpperCase()}`)
    return before && sameValue(before.nominalValue, row.nominalValue) && sameValue(before.upperLimit, row.upperLimit) && sameValue(before.lowerLimit, row.lowerLimit)
      ? { verifiedAt: before.verifiedAt, verifiedBy: before.verifiedBy }
      : {}
  }
  const linkKey = (b: string | null, n: string) => `${b ?? ''}|${n.trim().toUpperCase()}`
  let carried: { balloonNo: string | null; dimensionName: string; routingOperationId: string | null }[] = previous
  if (!previous.length) {
    // First reading of a new revision: take over the operation links of the revision it replaces
    if (older) {
      carried = await tx.select({ balloonNo: drawingDimensions.balloonNo, dimensionName: drawingDimensions.dimensionName, routingOperationId: drawingDimensions.routingOperationId })
        .from(drawingDimensions).where(eq(drawingDimensions.revisionId, older.id))
    }
  }
  const links = new Map(carried.filter(r => r.routingOperationId).map(r => [linkKey(r.balloonNo, r.dimensionName), r.routingOperationId]))

  // Manually added and Excel-imported rows survive; everything previously read by AI / text is replaced
  await tx.delete(drawingDimensions).where(and(eq(drawingDimensions.revisionId, revisionId), notInArray(drawingDimensions.source, KEPT_SOURCES)))
  if (resolved.dimensions.length) {
    await tx.insert(drawingDimensions).values(resolved.dimensions.map(d => {
      const row = toRow(d)
      const flags = d.balloonNo ? flagsByBalloon[d.balloonNo] : undefined
      return {
        ...row,
        ...carriedVerification(row),
        revisionId,
        source: method,
        reviewFlags: flags?.length ? flags : null,
        routingOperationId: links.get(linkKey(d.balloonNo, d.dimensionName)) ?? null,
      }
    }))
  }

  // Drawing record: number / title from the title block when not set yet
  const [drw] = await tx.select({ id: drawings.id, drawingNo: drawings.drawingNo, title: drawings.title })
    .from(drawings).innerJoin(drawingRevisions, eq(drawingRevisions.drawingId, drawings.id))
    .where(eq(drawingRevisions.id, revisionId)).limit(1)
  if (drw && (!drw.drawingNo || !drw.title)) {
    await tx.update(drawings).set({
      drawingNo: drw.drawingNo ?? cut(tb.drawingNo ?? tb.partNumber, 100),
      title: drw.title ?? cut(tb.title, 300),
    }).where(eq(drawings.id, drw.id))
  }

  // The item master is never changed by a reading: the primary drawing's values are offered in the
  // "Drawing vs Item" review (drawingQuality.service) and the user picks what to take over.
  // items.drawing_no mirrors the primary drawing (see drawingLinks).

  return extraction
}

export async function loadRevision(revisionId: string) {
  const [rev] = await db
    .select({
      id: drawingRevisions.id, filePath: drawingRevisions.filePath, revision: drawingRevisions.revision,
      itemId: drawings.itemId, isPrimary: drawings.isPrimary, isCurrent: drawingRevisions.isCurrent,
      itemName: items.name, itemCode: items.code, material: items.materialSpec,
    })
    .from(drawingRevisions)
    .innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
    .leftJoin(items, eq(drawings.itemId, items.id))
    .where(eq(drawingRevisions.id, revisionId))
    .limit(1)
  if (!rev) throw new AppError('Drawing revision not found', 404)
  return rev
}

/**
 * The routing is planned only from the item's PRIMARY drawing, current revision (a casting / assembly /
 * inspection drawing must never replace the machining routing), and only once every dimension is verified.
 */
async function assertPlanSource(rev: Awaited<ReturnType<typeof loadRevision>>, action: string) {
  if (!rev.isPrimary) throw new AppError(`This is not the item's primary drawing — ${action} from the primary drawing`, 422)
  if (!rev.isCurrent) throw new AppError(`Rev ${rev.revision} is not the current revision — ${action} from the current one`, 422)
  await assertDimensionsVerified(db, rev.id, action)
}

/** An uploaded file name handed back to the client — only a bare generated name inside UPLOAD_DIR is accepted. */
function resolveUploadedFile(fileName: string) {
  if (!/^[0-9a-f-]{36}\.(pdf|png|jpe?g|gif|webp)$/i.test(fileName)) throw new AppError('Invalid drawing file reference', 400)
  const filePath = path.join(env.UPLOAD_DIR, fileName)
  if (!fs.existsSync(filePath)) throw new AppError('Uploaded drawing not found — upload it again.', 404)
  return filePath
}

// ── Machines / controller helpers ─────────────────────────────────────────────

const machineInfoColumns = {
  id: machines.id, code: machines.code, name: machines.name, machineType: machines.machineType,
  controllerMake: machines.controllerMake, axes: machines.numberOfAxes, maxRpm: machines.spindleMaxRpm,
  maxTurningDiaMm: machines.maxTurningDiaMm, x: machines.xTravelMm, y: machines.yTravelMm, z: machines.zTravelMm,
}
type MachineRow = { code: string; name: string; machineType: string; controllerMake: string | null; axes: number | null; maxRpm: number | null; maxTurningDiaMm: string | null; x: string | null; y: string | null; z: string | null }
const machineForAi = (m: MachineRow) => ({
  code: m.code, name: m.name, machineType: m.machineType, controllerMake: m.controllerMake, axes: m.axes,
  maxRpm: m.maxRpm, maxTurningDiaMm: m.maxTurningDiaMm,
  travels: m.x || m.y || m.z ? `X${m.x ?? '?'} Y${m.y ?? '?'} Z${m.z ?? '?'} mm` : null,
})

function controllerFor(make: string | null | undefined): (typeof CONTROLLERS)[number] {
  const upper = (make ?? '').toUpperCase()
  return CONTROLLERS.find(c => c !== 'OTHER' && upper.includes(c)) ?? (upper.includes('SINUMERIK') ? 'SIEMENS' : upper.includes('MAZATROL') ? 'MAZAK' : 'FANUC')
}

export type DimensionInput = Partial<typeof drawingDimensions.$inferInsert>

/** Recomputes limits / criticality / gauge for one dimension as entered or edited by an engineer. */
export async function recompute(revisionId: string, d: DimensionInput & { dimensionName?: string; dimensionType?: DimensionType }) {
  const [ext] = await db.select({ generalTolerance: drawingExtractions.generalTolerance, lin: drawingExtractions.defaultTolerance, ang: drawingExtractions.defaultAngleTolerance })
    .from(drawingExtractions).where(eq(drawingExtractions.revisionId, revisionId)).limit(1)
  const warnings: string[] = []
  const r = resolveDimension({
    balloonNo: d.balloonNo ?? null,
    featureDescription: d.featureDescription ?? null,
    dimensionName: d.dimensionName ?? '',
    dimensionType: d.dimensionType ?? 'OTHER',
    tableColumn: null,                                // table value already resolved into nominalValue
    nominalValue: d.nominalValue ?? null,
    toleranceText: d.toleranceText ?? null,
    limitType: d.limitType ?? null,
    appliesToSizes: [],
    quantity: d.quantity ?? 1,
    featureKind: d.featureKind ?? null,
    unit: d.unit ?? 'mm',
    gdtSymbol: d.gdtSymbol ?? null,
    datumReference: d.datumReference ?? null,
    surfaceFinishRa: d.surfaceFinishRa ?? null,
    markedSpecial: false,
    measuringInstrument: d.measuringInstrument ?? null,
    notes: d.notes ?? null,
  }, { row: null, table: null, generalTolerance: ext?.generalTolerance ?? null, defaults: { linear: ext?.lin ?? null, angular: ext?.ang ?? null }, gauges: await loadGauges(), warnings })
  const row = toRow(r)
  return {
    ...row,
    // Keep table metadata and an explicit ★ from the engineer
    isParametric: d.isParametric ?? row.isParametric,
    sizeVariant: d.sizeVariant ?? row.sizeVariant,
    tableColumn: d.tableColumn ?? row.tableColumn,
    isCritical: row.isCritical || !!d.isCritical,     // a ★ set by the engineer stays until they clear it
    notes: warnings.length ? [row.notes, ...warnings].filter(Boolean).join('\n') : row.notes,
  }
}

// ═════════════════════════════════════════════════════════════════════════════

export const engineeringFlowService = {
  // ─── 1. EXTRACTION ─────────────────────────────────────────────────────────

  extractRevision: async (revisionId: string) => {
    const rev = await loadRevision(revisionId)
    if (!rev.filePath) throw new AppError('No file attached to this revision', 400)
    const { result, method, run } = await readDrawing(rev.filePath)
    await db.transaction(async tx => {
      const runId = run ? await saveRun(tx, run, { revisionId, fileName: path.basename(rev.filePath!) }) : null
      await saveExtraction(tx, revisionId, rev.itemId, result, method, { runId })
    })
    return engineeringFlowService.getRevisionExtraction(revisionId)
  },

  /** Step 1 of "new item from drawing": read the drawing before the item exists, to prefill the form. */
  analyzeUpload: async (filePath: string) => {
    try {
      const { result, method, run } = await readDrawing(filePath)
      // v2: the run is stored now and linked to the revision when the item is created
      const runId = run ? await saveRun(db, run, { fileName: path.basename(filePath) }) : null
      return { fileName: path.basename(filePath), method, extraction: result, runId }
    } catch (err) {
      await fs.promises.unlink(filePath).catch(() => {})
      throw err
    }
  },

  /** Step 2: item + drawing + revision + extraction in one transaction, reusing the analysis (no second AI call). */
  createItemFromDrawing: async (data: {
    item: typeof items.$inferInsert
    /** Drawing no confirmed in the form; else the title block's; else the item code */
    drawingNo?: string | null
    revision: string
    changeNotes?: string | null
    fileName: string
    method: 'AI' | 'TEXT'
    extraction: AiExtractResult
    selectedVariant?: string | null
    /** v2 pipeline run returned by analyzeUpload */
    runId?: string | null
  }) => {
    const filePath = resolveUploadedFile(data.fileName)
    const drawingNo = cut(data.drawingNo || data.extraction.titleBlock.drawingNo || data.extraction.titleBlock.partNumber || data.item.code, 100)!
    const [dup] = await db.select({ id: drawings.id }).from(drawings).where(eq(drawings.drawingNo, drawingNo)).limit(1)
    if (dup) throw new AppError(`Drawing ${drawingNo} already exists. Upload it as a revision of that drawing, or change the drawing no`, 409)
    return db.transaction(async tx => {
      const [item] = await tx.insert(items).values(data.item).returning({ id: items.id, code: items.code, name: items.name })
      // The item's first (and primary) drawing; items.drawing_no is copied from it by syncItemPrimary
      const [drawing] = await tx.insert(drawings).values({
        itemId: item.id, currentRevision: data.revision, isPrimary: true,
        drawingNo,
        title: cut(data.extraction.titleBlock.title, 300),
      }).returning({ id: drawings.id })
      await syncItemPrimary(tx, item.id, drawing.id)
      const [revision] = await tx.insert(drawingRevisions).values({
        drawingId: drawing.id, revision: data.revision, filePath, changeNotes: data.changeNotes ?? null, isCurrent: true,
      }).returning({ id: drawingRevisions.id })
      // Only a run of this same upload that is not linked to a drawing yet
      const [run] = data.runId
        ? await tx.select({ id: drawingExtractionRuns.id }).from(drawingExtractionRuns)
          .where(and(eq(drawingExtractionRuns.id, data.runId), eq(drawingExtractionRuns.fileName, data.fileName), sql`${drawingExtractionRuns.revisionId} IS NULL`)).limit(1)
        : []
      await saveExtraction(tx, revision.id, item.id, data.extraction, data.method, { variant: data.selectedVariant, runId: run?.id ?? null })
      return { item, drawingId: drawing.id, revisionId: revision.id }
    })
  },

  /** Re-resolves dimensions from the stored transcription — size change / default tolerance. No AI call. */
  reresolve: async (revisionId: string, opts: { variant?: string; defaults?: DefaultTolerances }) => {
    const rev = await loadRevision(revisionId)
    const [ext] = await db.select({ raw: drawingExtractions.rawResult, method: drawingExtractions.method })
      .from(drawingExtractions).where(eq(drawingExtractions.revisionId, revisionId)).limit(1)
    if (!ext?.raw) throw new AppError('Read the drawing first', 400)
    const raw = (typeof ext.raw === 'string' ? JSON.parse(ext.raw) : ext.raw) as AiExtractResult
    if (opts.variant && !raw.sizeTable?.isParametric) throw new AppError('This drawing has no size table', 400)
    await db.transaction(tx => saveExtraction(tx, revisionId, rev.itemId, raw, ext.method === 'AI' ? 'AI' : 'TEXT', opts))
    return engineeringFlowService.getRevisionExtraction(revisionId)
  },

  setVariant: (revisionId: string, size: string) => engineeringFlowService.reresolve(revisionId, { variant: size }),

  setDefaultTolerance: (revisionId: string, defaults: DefaultTolerances) => engineeringFlowService.reresolve(revisionId, { defaults }),

  getRevisionExtraction: async (revisionId: string) => {
    const [extraction] = await db.select().from(drawingExtractions).where(eq(drawingExtractions.revisionId, revisionId)).limit(1)
    const dims = await db
      .select({
        ...dimensionColumns,
        ropSequence: routingOperations.sequence,
        ropMachineType: routingOperations.machineType,
        ropOperationId: routingOperations.operationId,
        opName: operations.name,
        opCode: operations.code,
        gaugeCode: gauges.code,
        gaugeName: gauges.name,
      })
      .from(drawingDimensions)
      .leftJoin(routingOperations, eq(drawingDimensions.routingOperationId, routingOperations.id))
      .leftJoin(operations, eq(routingOperations.operationId, operations.id))
      .leftJoin(gauges, eq(drawingDimensions.gaugeId, gauges.id))
      .where(eq(drawingDimensions.revisionId, revisionId))

    const parseList = (s: string | null | undefined): string[] => {
      try { return s ? JSON.parse(s) : [] } catch { return [] }
    }

    // v2 pipeline: who read it (providers / models / prompt versions) and the run-level flags
    const [run] = extraction?.runId
      ? await db.select({
        id: drawingExtractionRuns.id, status: drawingExtractionRuns.status,
        extractProvider: drawingExtractionRuns.extractProvider, extractModel: drawingExtractionRuns.extractModel,
        extractPromptVersion: drawingExtractionRuns.extractPromptVersion,
        verifyProvider: drawingExtractionRuns.verifyProvider, verifyModel: drawingExtractionRuns.verifyModel,
        verifyPromptVersion: drawingExtractionRuns.verifyPromptVersion,
        runFlags: drawingExtractionRuns.runFlags, flaggedCount: drawingExtractionRuns.flaggedCount,
        durationMs: drawingExtractionRuns.durationMs, createdAt: drawingExtractionRuns.createdAt,
      }).from(drawingExtractionRuns).where(eq(drawingExtractionRuns.id, extraction.runId)).limit(1)
      : []

    return {
      extraction: extraction
        ? { ...extraction, rawResult: undefined, notesList: parseList(extraction.notes), warningsList: parseList(extraction.warnings), run: run ?? null }
        : null,
      dimensions: dims.sort(balloonOrder).map(({ ropSequence, ropMachineType, ropOperationId, opName, opCode, gaugeCode, gaugeName, ...d }) => ({
        ...d,
        gauge: d.gaugeId ? { id: d.gaugeId, code: gaugeCode, name: gaugeName } : null,
        routingOperation: d.routingOperationId ? {
          id: d.routingOperationId,
          sequence: ropSequence,
          machineType: ropMachineType,
          operation: ropOperationId ? { id: ropOperationId, name: opName, code: opCode } : null,
        } : null,
      })),
      // Balloon / tolerance / verification checks (see dimensionChecks.ts)
      checks: await revisionChecks(db, revisionId),
    }
  },

  /** Entered by a person → counts as verified. */
  createDimension: async (revisionId: string, data: DimensionInput & { dimensionName: string; dimensionType: DimensionType }, userId?: string) => {
    await loadRevision(revisionId)
    const values = await recompute(revisionId, data)
    const [dim] = await db.insert(drawingDimensions)
      .values({ ...values, revisionId, source: 'MANUAL', verifiedAt: new Date(), verifiedBy: userId ?? null })
      .returning(dimensionColumns)
    return dim
  },

  /** Editing a value / tolerance / instrument means a person checked the row → it becomes verified. */
  updateDimension: async (id: string, data: DimensionInput, userId?: string) => {
    const checkedByPerson = Object.keys(data).some(k => !['routingOperationId', 'gaugeId'].includes(k))
    if (Object.keys(data).length === 0) throw new AppError('Nothing to update', 400)
    const [current] = await db.select(dimensionColumns).from(drawingDimensions).where(eq(drawingDimensions.id, id)).limit(1)
    if (!current) throw new AppError('Dimension not found', 404)
    // Upper / lower tolerance typed separately ("+0.5" / "-0.2") → one tolerance text the resolver understands
    if ('tolerancePlus' in data || 'toleranceMinus' in data) {
      const sign = (v: string | null | undefined, neg: boolean) => {
        const t = (v ?? '').toString().trim().replace(',', '.')
        if (!t) return neg ? '-0' : '+0'
        return /^[+-]/.test(t) ? t : `${neg ? '-' : '+'}${t}`
      }
      const plus = 'tolerancePlus' in data ? data.tolerancePlus : current.tolerancePlus
      const minus = 'toleranceMinus' in data ? data.toleranceMinus : current.toleranceMinus
      data = { ...data, toleranceText: plus || minus ? `${sign(plus, false)}/${sign(minus, true)}` : null, limitType: plus || minus ? 'BILATERAL' : current.limitType }
      delete data.tolerancePlus
      delete data.toleranceMinus
    }
    // Anything that changes the value, tolerance or instrument goes back through the resolver
    const affectsLimits = ['nominalValue', 'toleranceText', 'dimensionType', 'featureKind', 'limitType', 'dimensionName', 'measuringInstrument', 'gdtSymbol']
      .some(k => k in data)
    const values = affectsLimits
      ? { ...(await recompute(current.revisionId, { ...current, ...data })), routingOperationId: data.routingOperationId ?? current.routingOperationId }
      : data
    const verified = checkedByPerson ? { verifiedAt: new Date(), verifiedBy: userId ?? null } : {}
    const [dim] = await db.update(drawingDimensions).set({ ...values, ...verified, updatedAt: new Date() })
      .where(eq(drawingDimensions.id, id)).returning(dimensionColumns)
    return dim
  },

  deleteDimension: async (id: string) => {
    const [dim] = await db.delete(drawingDimensions).where(eq(drawingDimensions.id, id)).returning({ id: drawingDimensions.id })
    if (!dim) throw new AppError('Dimension not found', 404)
    return dim
  },

  // ─── 2. PROCESS PLAN ───────────────────────────────────────────────────────

  planProcessForRevision: async (revisionId: string) => {
    if (!isAiConfigured()) throw new AppError('AI is not configured. Add ANTHROPIC_API_KEY to apps/api/.env', 503)
    const rev = await loadRevision(revisionId)
    await assertPlanSource(rev, 'plan the process')
    const [extraction] = await db.select().from(drawingExtractions).where(eq(drawingExtractions.revisionId, revisionId)).limit(1)
    const dims = (await db.select(dimensionColumns).from(drawingDimensions).where(eq(drawingDimensions.revisionId, revisionId))).sort(balloonOrder)
    if (!dims.length) throw new AppError('No dimensions on this drawing yet. Extract the drawing (or add dimensions) first.', 400)

    const [opMaster, shopMachines] = await Promise.all([
      db.select({ code: operations.code, name: operations.name, operationType: operations.operationType })
        .from(operations).where(eq(operations.isActive, true)).orderBy(asc(operations.code)),
      db.select(machineInfoColumns).from(machines).where(eq(machines.isActive, true)).orderBy(asc(machines.code)),
    ])

    const refs = dims.map((d, i) => ({ ref: `D${i + 1}`, dim: d }))
    const byRef = new Map(refs.map(r => [r.ref, r.dim]))
    let notes: string[] = []
    try { notes = extraction?.notes ? JSON.parse(extraction.notes) : [] } catch { /* legacy plain text */ }

    const plan = await planProcess({
      filePath: rev.filePath && isAiReadableDrawing(rev.filePath) && fs.existsSync(rev.filePath) ? rev.filePath : null,
      itemName: `${rev.itemName} (${rev.itemCode})`,
      material: rev.material ?? extraction?.material ?? null,
      partType: extraction?.partType ?? null,
      partDescription: extraction?.partDescription ?? null,
      stockSuggestion: extraction?.stockSuggestion ?? null,
      generalTolerance: extraction?.generalTolerance ?? null,
      sizeVariant: extraction?.selectedVariant ?? null,
      notes,
      dimensions: refs.map(({ ref, dim }) => ({ ref, ...dim })),
      operationMaster: opMaster,
      machines: shopMachines.map(machineForAi),
    })

    const assigned = new Set<string>()
    const ops = plan.operations
      .sort((a, b) => a.sequence - b.sequence)
      .map(op => {
        const dimensionIds = op.dimensionRefs.flatMap(r => {
          const d = byRef.get(r.trim().toUpperCase())
          if (!d || assigned.has(d.id)) return []
          assigned.add(d.id)
          return [d.id]
        })
        const matched = opMaster.find(m => m.code === op.existingOperationCode)
        return { ...op, existingOperationCode: matched ? matched.code : null, dimensionIds }
      })
    const unassigned = refs.filter(r => !assigned.has(r.dim.id))

    return {
      revisionId,
      itemId: rev.itemId,
      summary: plan.summary,
      rawMaterial: plan.rawMaterial,
      assumptions: [
        ...plan.assumptions,
        ...(unassigned.length ? [`Not assigned to any operation: ${unassigned.map(r => r.dim.balloonNo ? `#${r.dim.balloonNo}` : r.dim.dimensionName).join(', ')} — assign them after confirming.`] : []),
      ],
      operations: ops,
      dimensions: refs.map(({ ref, dim }) => ({
        id: dim.id, ref, balloonNo: dim.balloonNo, dimensionName: dim.dimensionName, isCritical: dim.isCritical,
      })),
    }
  },

  /** Replaces the item's routing steps with the (engineer-edited) plan and links each dimension to its operation. */
  confirmProcessPlan: async (revisionId: string, userId: string, body: {
    operations: Array<Omit<PlannedOperation, 'dimensionRefs' | 'reasoning'> & { dimensionIds: string[]; reasoning?: string | null }>
  }) => {
    const rev = await loadRevision(revisionId)
    if (!body.operations.length) throw new AppError('The plan has no operations', 400)
    if (!rev.itemId) throw new AppError('Assign this drawing to an item before creating its routing', 422)
    await assertPlanSource(rev, 'create the routing')
    const itemId = rev.itemId

    const routingId = await db.transaction(async tx => {
      // Resolve every operation against the master (code → name), creating missing master entries
      const master = await tx.select({ id: operations.id, code: operations.code, name: operations.name }).from(operations)
      const codes = new Set(master.map(m => m.code.toUpperCase()))
      const operationIds: string[] = []
      for (const op of body.operations) {
        const found = master.find(m => op.existingOperationCode && m.code === op.existingOperationCode)
          ?? master.find(m => m.name.trim().toLowerCase() === op.operationName.trim().toLowerCase())
        if (found) { operationIds.push(found.id); continue }

        const base = `OP-${op.operationName.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '')}`.slice(0, 44)
        let code = base
        for (let n = 2; codes.has(code.toUpperCase()); n++) code = `${base}-${n}`
        codes.add(code.toUpperCase())
        const [created] = await tx.insert(operations).values({
          code, name: op.operationName.trim().slice(0, 255), operationType: op.operationType,
          description: 'Created from AI process plan',
        }).returning({ id: operations.id, code: operations.code, name: operations.name })
        master.push(created)
        operationIds.push(created.id)
      }

      // The item's one routing (master/itemRouting): the plan replaces its steps — refused when job cards use
      // them — and the routing goes back to DRAFT, reviewed for this revision when it is the primary drawing's
      // current one, otherwise for the primary's.
      const routing = { id: await ensureItemRouting(tx, itemId, userId) }
      await assertStepsRemovable(tx, await routingSteps(tx, routing.id))
      await tx.delete(routingOperations).where(eq(routingOperations.routingId, routing.id))
      await markRoutingEdited(tx, routing.id)
      const builtFor = rev.isPrimary && rev.isCurrent ? revisionId : (await findPrimaryRevision(tx, itemId))?.id ?? null
      await tx.update(itemRoutings).set({ needsReview: false, drawingRevisionId: builtFor }).where(eq(itemRoutings.id, routing.id))

      const num = (v: number | null | undefined) => (v == null || !isFinite(v) ? null : String(v))
      const inserted = await tx.insert(routingOperations).values(body.operations.map((op, i) => {
        const fixtureLong = op.fixtureNote && op.fixtureNote.length > 100
        return {
          routingId: routing.id,
          sequence: op.sequence,
          operationId: operationIds[i],
          machineType: op.machineType,
          isExternal: op.isExternal,
          setupTimeMin: num(op.setupTimeMin),
          cycleTimeMin: num(op.cycleTimeMin),
          cuttingSpeedMmin: num(op.cuttingSpeedMmin),
          feedMmRev: num(op.feedMmRev),
          depthOfCutMm: num(op.depthOfCutMm),
          spindleRpm: op.spindleRpm ?? null,
          coolantType: cut(op.coolantType, 50),
          fixtureCode: cut(op.fixtureNote, 100),
          surfaceFinishRa: num(op.surfaceFinishRa),
          qualityCheckType: cut(op.qualityCheckType, 50),
          inspectionFrequency: op.inspectionFrequency ?? null,
          workInstructions: [fixtureLong ? `Fixture / clamping: ${op.fixtureNote}` : null, op.workInstructions?.trim() || null]
            .filter(Boolean).join('\n\n') || null,
          notes: [
            op.tools.length ? `Tools:\n${op.tools.map(t => `- ${t}`).join('\n')}` : null,
            op.reasoning ? `Planning note: ${op.reasoning}` : null,
          ].filter(Boolean).join('\n\n') || null,
        }
      })).returning({ id: routingOperations.id })

      // Re-link this drawing's dimensions to the new operations
      await tx.update(drawingDimensions).set({ routingOperationId: null, updatedAt: new Date() })
        .where(eq(drawingDimensions.revisionId, revisionId))
      for (let i = 0; i < body.operations.length; i++) {
        const ids = body.operations[i].dimensionIds
        if (!ids.length) continue
        await tx.update(drawingDimensions).set({ routingOperationId: inserted[i].id, updatedAt: new Date() })
          .where(and(eq(drawingDimensions.revisionId, revisionId), inArray(drawingDimensions.id, ids)))
      }

      // Inspection plan per operation: every inspected dimension with its limits, instrument and gauge
      const linked = await tx.select(dimensionColumns).from(drawingDimensions)
        .where(and(eq(drawingDimensions.revisionId, revisionId), inArray(drawingDimensions.routingOperationId, inserted.map(o => o.id))))
      const toNumber = (v: string | null) => (v != null && v.trim() !== '' && !isNaN(parseFloat(v)) ? parseFloat(v) : null)
      const gaugeRows = linked
        .filter(d => d.limitType !== 'REF')
        .sort(balloonOrder)
        .map(d => {
          const opIdx = inserted.findIndex(o => o.id === d.routingOperationId)
          const op = body.operations[opIdx]
          const nominal = toNumber(d.nominalValue)
          const upper = toNumber(d.upperLimit)
          const lower = toNumber(d.lowerLimit)
          const freq = op.qualityCheckType === '100%' || d.isCritical ? '1' : op.inspectionFrequency ? String(op.inspectionFrequency) : null
          return {
            routingOperationId: d.routingOperationId!,
            gaugeId: d.gaugeId,
            // Quantity in the parameter so the inspector checks every one of the identical features
            parameter: `${d.balloonNo ? `#${d.balloonNo} ` : ''}${d.quantity > 1 ? `${d.quantity}X ` : ''}${d.dimensionName}${d.featureDescription ? ` — ${d.featureDescription}` : ''}`.slice(0, 255),
            nominalMm: nominal != null && d.unit === 'mm' ? String(nominal) : null,
            tolerancePlusMm: nominal != null && upper != null && d.unit === 'mm' ? String(+(upper - nominal).toFixed(4)) : null,
            toleranceMinusMm: nominal != null && lower != null && d.unit === 'mm' ? String(+(nominal - lower).toFixed(4)) : null,
            unit: d.unit.slice(0, 20),
            checkFrequency: freq,
            notes: [d.measuringInstrument, d.limitType === 'MIN' ? `min ${d.lowerLimit}` : d.limitType === 'MAX' ? `max ${d.upperLimit}` : null, d.isCritical ? 'CRITICAL' : null]
              .filter(Boolean).join(' · ') || null,
          }
        })
      if (gaugeRows.length) await tx.insert(operationGauges).values(gaugeRows)
      return routing.id
    })

    return findRouting(routingId)
  },

  // ─── 3. NC PROGRAMS ────────────────────────────────────────────────────────

  generateNcCodeForOperation: async (routingOperationId: string, opts: { machineId?: string | null; controller?: string | null; programRef?: string | null }) => {
    if (!isAiConfigured()) throw new AppError('AI is not configured. Add ANTHROPIC_API_KEY to apps/api/.env', 503)

    const [op] = await db
      .select({
        id: routingOperations.id, routingId: routingOperations.routingId, sequence: routingOperations.sequence,
        machineType: routingOperations.machineType, isExternal: routingOperations.isExternal,
        cuttingSpeedMmin: routingOperations.cuttingSpeedMmin, feedMmRev: routingOperations.feedMmRev,
        depthOfCutMm: routingOperations.depthOfCutMm, spindleRpm: routingOperations.spindleRpm,
        coolantType: routingOperations.coolantType, fixtureCode: routingOperations.fixtureCode,
        surfaceFinishRa: routingOperations.surfaceFinishRa, workInstructions: routingOperations.workInstructions,
        notes: routingOperations.notes, ncProgramRef: routingOperations.ncProgramRef,
        operationName: operations.name, operationType: operations.operationType,
        itemId: itemRoutings.itemId, itemName: items.name, itemCode: items.code,
        drawingNo: items.drawingNo, material: items.materialSpec,
      })
      .from(routingOperations)
      .innerJoin(itemRoutings, eq(routingOperations.routingId, itemRoutings.id))
      .innerJoin(items, eq(itemRoutings.itemId, items.id))
      .leftJoin(operations, eq(routingOperations.operationId, operations.id))
      .where(eq(routingOperations.id, routingOperationId))
      .limit(1)
    if (!op) throw new AppError('Routing operation not found', 404)
    if (op.isExternal) throw new AppError('This is an external (subcontracted) operation — it has no NC program.', 400)

    const [previous, dims, currentRev] = await Promise.all([
      db.select({ sequence: routingOperations.sequence, name: operations.name, machineType: routingOperations.machineType })
        .from(routingOperations).leftJoin(operations, eq(routingOperations.operationId, operations.id))
        .where(and(eq(routingOperations.routingId, op.routingId), sql`${routingOperations.sequence} < ${op.sequence}`))
        .orderBy(asc(routingOperations.sequence)),
      db.select(dimensionColumns).from(drawingDimensions).where(eq(drawingDimensions.routingOperationId, routingOperationId)),
      db.select({ id: drawingRevisions.id, filePath: drawingRevisions.filePath })
        .from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
        .where(and(eq(drawings.itemId, op.itemId), eq(drawingRevisions.isCurrent, true))).limit(1),
    ])
    const rev = currentRev[0]
    const [extraction] = rev
      ? await db.select({ stock: drawingExtractions.stockSuggestion, material: drawingExtractions.material, size: drawingExtractions.selectedVariant })
        .from(drawingExtractions).where(eq(drawingExtractions.revisionId, rev.id)).limit(1)
      : []

    // Machine: the one asked for, else the first active machine of this operation's type
    let machine: (MachineRow & { id: string }) | undefined
    if (opts.machineId) {
      ;[machine] = await db.select(machineInfoColumns).from(machines).where(eq(machines.id, opts.machineId)).limit(1)
      if (!machine) throw new AppError('Machine not found', 404)
    } else if (op.machineType) {
      ;[machine] = await db.select(machineInfoColumns).from(machines)
        .where(and(eq(machines.isActive, true), sql`${machines.machineType}::text = ${op.machineType.toUpperCase()}`))
        .orderBy(asc(machines.code)).limit(1)
    }
    const controller = opts.controller || controllerFor(machine?.controllerMake)
    const programRef = opts.programRef || op.ncProgramRef || `${op.itemCode}-OP${op.sequence}`

    const result = await generateNcCode({
      filePath: rev?.filePath && isAiReadableDrawing(rev.filePath) && fs.existsSync(rev.filePath) ? rev.filePath : null,
      programRef,
      programNo: `O${String(op.sequence).padStart(4, '0')}`,
      controller,
      machine: machine ? machineForAi(machine) : null,
      machineType: op.machineType ?? 'VMC',
      operation: {
        sequence: op.sequence, name: op.operationName ?? 'Operation', fixtureCode: op.fixtureCode,
        workInstructions: op.workInstructions, cuttingSpeedMmin: op.cuttingSpeedMmin, feedMmRev: op.feedMmRev,
        depthOfCutMm: op.depthOfCutMm, spindleRpm: op.spindleRpm, coolantType: op.coolantType,
        surfaceFinishRa: op.surfaceFinishRa, notes: op.notes,
      },
      previousOperations: previous.map(p => ({ sequence: p.sequence, name: p.name ?? 'Operation', machineType: p.machineType })),
      itemName: op.itemName, itemCode: op.itemCode, drawingNo: op.drawingNo,
      material: op.material ?? extraction?.material ?? null,
      stock: extraction?.stock ?? null,
      sizeVariant: extraction?.size ?? null,
      dimensions: dims.sort(balloonOrder),
    })

    return {
      ...result,
      programRef,
      controller,
      machineId: machine?.id ?? null,
      machineName: machine ? `${machine.code} — ${machine.name}` : null,
      operationId: routingOperationId,
      dimensionCount: dims.length,
    }
  },

  /** Saves reviewed NC code as a new version of the operation's program (creating the program on first save). */
  saveNcProgram: async (routingOperationId: string, userId: string, data: {
    machineId?: string | null; programRef: string; code: string; description?: string | null; notes?: string | null; controller?: string | null
    /** AI = generated (default), MANUAL = written / pasted in the editor */
    source?: 'AI' | 'MANUAL'
  }) => {
    // Fails early (before writing the file) for an unknown / external step
    await findNcStep(db, routingOperationId)
    const ext = data.controller?.toUpperCase() === 'SIEMENS' ? '.mpf' : data.controller?.toUpperCase() === 'HEIDENHAIN' ? '.h' : '.nc'
    const filePath = path.join(env.UPLOAD_DIR, `${randomUUID()}${ext}`)
    await fs.promises.writeFile(filePath, data.code.replace(/\r?\n/g, '\r\n'), 'utf8')

    try {
      return await db.transaction(tx => addNcVersion(tx, {
        routingOperationId, programNo: data.programRef, filePath, userId,
        machineId: data.machineId ?? null, controller: data.controller ?? null, description: data.description,
        notes: data.notes ?? (data.source === 'MANUAL' ? 'Written in the editor — prove out before release' : 'AI-generated — prove out before release'),
      }))
    } catch (err) {
      await fs.promises.unlink(filePath).catch(() => {})
      throw err
    }
  },

  /** The item's routing when it is built for this drawing revision (none or one), with operation / NC counts. */
  getRevisionRoutings: async (revisionId: string) => {
    const rows = await db.select({ id: itemRoutings.id, isActive: itemRoutings.isActive, approvedAt: itemRoutings.approvedAt, needsReview: itemRoutings.needsReview, createdAt: itemRoutings.createdAt })
      .from(itemRoutings).where(and(eq(itemRoutings.drawingRevisionId, revisionId), eq(itemRoutings.isActive, true))).orderBy(desc(itemRoutings.createdAt))
    return Promise.all(rows.map(async r => {
      const ops = await db.select({ id: routingOperations.id, isExternal: routingOperations.isExternal })
        .from(routingOperations).where(eq(routingOperations.routingId, r.id))
      const progs = ops.length
        ? await db.select({ op: ncPrograms.routingOperationId }).from(ncPrograms).where(inArray(ncPrograms.routingOperationId, ops.map(o => o.id)))
        : []
      return { ...r, operationCount: ops.length, machiningOps: ops.filter(o => !o.isExternal).length, withProgram: new Set(progs.map(p => p.op)).size }
    }))
  },

  // ─── Item progress through the flow ────────────────────────────────────────

  getItemFlowStatus: async (itemId: string) => {
    const [active] = await db.select({ revId: itemRoutings.drawingRevisionId }).from(itemRoutings)
      .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true))).orderBy(desc(itemRoutings.createdAt)).limit(1)
    const [rev] = await db
      .select({ id: drawingRevisions.id, revision: drawingRevisions.revision, filePath: drawingRevisions.filePath, approvedAt: drawingRevisions.approvedAt, drawingNo: drawings.drawingNo })
      .from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
      .where(active?.revId ? eq(drawingRevisions.id, active.revId) : and(eq(drawings.itemId, itemId), eq(drawingRevisions.isCurrent, true)))
      .orderBy(drawings.createdAt).limit(1)

    const [extraction] = rev
      ? await db.select({ method: drawingExtractions.method, extractedAt: drawingExtractions.extractedAt })
        .from(drawingExtractions).where(eq(drawingExtractions.revisionId, rev.id)).limit(1)
      : []
    const dims = rev
      ? await db.select({ isCritical: drawingDimensions.isCritical, routingOperationId: drawingDimensions.routingOperationId })
        .from(drawingDimensions).where(eq(drawingDimensions.revisionId, rev.id))
      : []

    const [routing] = await db.select({ id: itemRoutings.id, approvedAt: itemRoutings.approvedAt, needsReview: itemRoutings.needsReview })
      .from(itemRoutings).where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true)))
      .orderBy(desc(itemRoutings.createdAt)).limit(1)
    const ops = routing
      ? await db.select({ id: routingOperations.id, isExternal: routingOperations.isExternal })
        .from(routingOperations).where(eq(routingOperations.routingId, routing.id))
      : []
    const opIds = ops.map(o => o.id)
    const programs = opIds.length
      ? await db.select({ routingOperationId: ncPrograms.routingOperationId }).from(ncPrograms)
        .where(and(inArray(ncPrograms.routingOperationId, opIds), eq(ncPrograms.isActive, true)))
      : []
    const opIdSet = new Set(opIds)

    return {
      drawing: rev ? { revisionId: rev.id, revision: rev.revision, drawingNo: rev.drawingNo, hasFile: !!rev.filePath, approved: !!rev.approvedAt } : null,
      extraction: extraction ? {
        method: extraction.method,
        extractedAt: extraction.extractedAt,
        dimensionCount: dims.length,
        criticalCount: dims.filter(d => d.isCritical).length,
        assignedCount: dims.filter(d => d.routingOperationId && opIdSet.has(d.routingOperationId)).length,
      } : null,
      routing: routing ? { id: routing.id, approved: !!routing.approvedAt, needsReview: routing.needsReview, operationCount: ops.length } : null,
      nc: {
        machiningOps: ops.filter(o => !o.isExternal).length,
        withProgram: new Set(programs.map(p => p.routingOperationId)).size,
      },
      aiConfigured: isAiConfigured(),
    }
  },
}

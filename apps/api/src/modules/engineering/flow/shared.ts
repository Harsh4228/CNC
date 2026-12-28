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
 *
 * Shared by the engineering controllers (controllers/*.controller.ts), the AI background jobs and
 * dimensionBatch / dimensionExcel. Single-handler steps (create item from drawing, confirm plan, save NC,
 * flow status) live in their controller.
 */
// Shared pieces of the engineering flow: dimension columns, saving an extraction, revision loading, recompute.
import * as fs from 'fs'
import * as path from 'path'
import { and, desc, eq, lte, ne, notInArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawings, drawingRevisions, drawingExtractions, drawingExtractionRuns, drawingDimensions, items, machines, gauges } from '@/db/schema'
import { hintsFrom, placeBalloons } from '../balloons/place'
import { locateCallouts } from '../balloons/locate'
import { pipelineEnabled, runDrawingPipeline, type PipelineRun } from '@/services/drawingPipeline/pipeline'
import { pipelineConfigured } from '@/services/llm/config'
import { AppError } from '@/middleware/errorHandler'
import { assertDimensionsVerified } from '../drawingQuality'
import type { PdfExtractResult } from '@/services/pdfExtract.service'
import { AI_MODEL, CONTROLLERS, isAiConfigured, isAiReadableDrawing, extractDrawing, type AiExtractResult, supportBlock } from '@/services/ai.service'
import { readModelGeometry, modelSummaryText, isReadableModel } from '@/services/model3d'
import { pmiSummaryLines, readStepPmi } from '@/modules/cam/stepPmi'
import { tenantUploadDir } from '@/platform/uploads'
import { balloonsInTextLayer } from '../readGuidance'
import { resolveDrawing, resolveDimension, pickVariant, normalizeTable, type DefaultTolerances, type GaugeRow, type ResolvedDimension, type SizeTable } from '@/services/drawingNormalize'

// pdfjs is loaded on demand: if it cannot load in this runtime, only the text-layer hint / text fallback is lost
const pdfText = () => import('@/services/pdfExtract.service')

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
export type DimensionType = typeof drawingDimensions.$inferSelect['dimensionType']

/** Fit strings to their varchar columns — AI text can run long and must never fail the insert. */
export const cut = (v: string | null | undefined, max: number) => {
  const s = v?.trim()
  return s ? s.slice(0, max) : null
}

export const balloonOrder = (a: { balloonNo: string | null; dimensionName: string }, b: typeof a) => {
  const na = parseInt(a.balloonNo ?? '', 10)
  const nb = parseInt(b.balloonNo ?? '', 10)
  if (!isNaN(na) && !isNaN(nb) && na !== nb) return na - nb
  if (isNaN(na) !== isNaN(nb)) return isNaN(na) ? 1 : -1
  return a.dimensionName.localeCompare(b.dimensionName)
}

/** Dimension sources a re-read of the drawing keeps (entered by a person, imported from the Excel template, or copied
 *  from an older revision) */
const KEPT_SOURCES = ['MANUAL', 'EXCEL', 'COPY']

export const dimensionColumns = {
  id: drawingDimensions.id,
  revisionId: drawingDimensions.revisionId,
  balloonNo: drawingDimensions.balloonNo,
  balloonPage: drawingDimensions.balloonPage,
  anchorX: drawingDimensions.anchorX,
  anchorY: drawingDimensions.anchorY,
  balloonX: drawingDimensions.balloonX,
  balloonY: drawingDimensions.balloonY,
  balloonColor: drawingDimensions.balloonColor,
  balloonSize: drawingDimensions.balloonSize,
  markW: drawingDimensions.markW,
  markH: drawingDimensions.markH,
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
export async function readDrawing(filePath: string, support?: string | null, guidance = ''): Promise<{ result: AiExtractResult; method: 'AI' | 'TEXT'; run?: PipelineRun; expectedBalloons: number | null }> {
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
    // How many balloons the PDF itself shows (balloon tools write the numbers into it): a reading that stops early is caught
    const expectedBalloons = balloonsInTextLayer(textLayer)
    if (v2) {
      // The v2 prompts take one hint block: the casting / 3D model data and the engineer's request ride after the text layer
      const run = await runDrawingPipeline({ filePath, textLayer: [textLayer, supportBlock(support).trim(), guidance.trim()].filter(Boolean).join('\n\n') || null })
      console.log('[balloons] located:', JSON.stringify(await locateCallouts(filePath, run.legacy.dimensions)))
      return { result: run.legacy, method: 'AI', run, expectedBalloons }
    }
    const result = await extractDrawing({ filePath, textLayer: textLayer?.slice(0, 40_000), support, guidance })
    // Where each dimension is printed: found in the text, or read off a gridded zoom — not estimated from the whole page
    console.log('[balloons] located:', JSON.stringify(await locateCallouts(filePath, result.dimensions)))
    return { result, method: 'AI', expectedBalloons }
  }

  if (!isPdf) {
    throw new AppError('Only PDF drawings can be read without AI. Images need the AI module.', 400)
  }
  const { extractFromPdf } = await pdfText()
  return { result: fromTextParser(await extractFromPdf(filePath)), method: 'TEXT', expectedBalloons: null }
}

/**
 * Stores a transcription for a revision and (re)builds its non-manual dimensions from it.
 * Operation links survive a re-read / size change (matched on balloon + callout).
 * runId: the v2 pipeline run of this reading (null = none); undefined (re-resolve) keeps the stored one.
 */
export async function saveExtraction(tx: Tx, revisionId: string, itemId: string | null, x: AiExtractResult, method: 'AI' | 'TEXT', opts: { variant?: string | null; defaults?: DefaultTolerances; runId?: string | null; expectedBalloons?: number | null } = {}) {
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
    // The balloons the drawing really has when the PDF says so (a reading that stops early then shows the rest as missing)
    balloonCount: Math.max(x.dimensions.filter(d => d.balloonNo).length, opts.expectedBalloons ?? 0),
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
  // A balloon the app numbered or a person moved stays put when the rows are rebuilt (size chosen, re-read)
  const placedBefore = await tx.select({
    balloonNo: drawingDimensions.balloonNo, dimensionName: drawingDimensions.dimensionName, balloonPage: drawingDimensions.balloonPage,
    anchorX: drawingDimensions.anchorX, anchorY: drawingDimensions.anchorY, balloonX: drawingDimensions.balloonX, balloonY: drawingDimensions.balloonY,
    balloonColor: drawingDimensions.balloonColor, balloonSize: drawingDimensions.balloonSize,
    markW: drawingDimensions.markW, markH: drawingDimensions.markH,
  }).from(drawingDimensions).where(and(eq(drawingDimensions.revisionId, revisionId), notInArray(drawingDimensions.source, KEPT_SOURCES)))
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

  // Where each balloon sits, and a number for every row the drawing gave none
  await placeBalloons(tx, revisionId, { hints: hintsFrom(x.dimensions), previous: placedBefore })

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
  // "Drawing vs Item" review (drawingQuality.ts) and the user picks what to take over.
  // items.drawing_no mirrors the primary drawing (see drawingLinks).

  return extraction
}

/**
 * What the item's 3D model measures (overall size, volume, round faces) as prompt lines, or null: the model kept
 * with a current drawing revision, else an item document of type 3D model. STEP / STL only.
 */
export async function itemModelSummary(itemId: string | null | undefined): Promise<string | null> {
  if (!itemId) return null
  const revs = await db.select({ model: drawingRevisions.modelFilePath, file: drawingRevisions.filePath, type: drawings.drawingType, primary: drawings.isPrimary })
    .from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
    .where(and(eq(drawings.itemId, itemId), eq(drawingRevisions.isCurrent, true)))
  const candidates = [
    ...revs.filter(r => r.primary).map(r => r.model), ...revs.map(r => r.model),
    ...revs.filter(r => r.type === 'MODEL_3D').map(r => r.file),
  ].filter((p): p is string => !!p && isReadableModel(p) && fs.existsSync(p))
  for (const p of candidates) {
    const g = await readModelGeometry(p)
    if (!g) continue
    return [modelSummaryText(g), ...(await modelPmiLines(p))].join('\n')
  }
  return null
}

/** The sizes and tolerances on the 3D model (STEP AP242 PMI) for the planner; a native NX part's PMI cannot be read */
async function modelPmiLines(file: string): Promise<string[]> {
  if (/\.prt$/i.test(file)) return ['Note: the model is a native NX part; its PMI (sizes and tolerances on the model) is not readable here. Export STEP AP242 with semantic PMI to give them to the planner.']
  if (!/\.(stp|step)$/i.test(file)) return []
  try {
    return pmiSummaryLines(readStepPmi(await fs.promises.readFile(file, 'latin1')))
  } catch (err) {
    console.warn('[plan] model PMI not read:', (err as Error).message)
    return []
  }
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
export async function assertPlanSource(rev: Awaited<ReturnType<typeof loadRevision>>, action: string) {
  if (!rev.isPrimary) throw new AppError(`This is not the item's primary drawing — ${action} from the primary drawing`, 422)
  if (!rev.isCurrent) throw new AppError(`Rev ${rev.revision} is not the current revision — ${action} from the current one`, 422)
  await assertDimensionsVerified(db, rev.id, action)
}

/** An uploaded file name handed back to the client — only a bare generated name inside UPLOAD_DIR is accepted. */
export function resolveUploadedFile(fileName: string) {
  if (!/^[0-9a-f-]{36}\.(pdf|png|jpe?g|gif|webp)$/i.test(fileName)) throw new AppError('Invalid drawing file reference', 400)
  const filePath = path.join(tenantUploadDir(), fileName)
  if (!fs.existsSync(filePath)) throw new AppError('Uploaded drawing not found — upload it again.', 404)
  return filePath
}

// ── Machines / controller helpers ─────────────────────────────────────────────

export const machineInfoColumns = {
  id: machines.id, code: machines.code, name: machines.name, machineType: machines.machineType,
  controllerMake: machines.controllerMake, axes: machines.numberOfAxes, maxRpm: machines.spindleMaxRpm,
  maxTurningDiaMm: machines.maxTurningDiaMm, x: machines.xTravelMm, y: machines.yTravelMm, z: machines.zTravelMm,
}
export type MachineRow = { code: string; name: string; machineType: string; controllerMake: string | null; axes: number | null; maxRpm: number | null; maxTurningDiaMm: string | null; x: string | null; y: string | null; z: string | null }
export const machineForAi = (m: MachineRow) => ({
  code: m.code, name: m.name, machineType: m.machineType, controllerMake: m.controllerMake, axes: m.axes,
  maxRpm: m.maxRpm, maxTurningDiaMm: m.maxTurningDiaMm,
  travels: m.x || m.y || m.z ? `X${m.x ?? '?'} Y${m.y ?? '?'} Z${m.z ?? '?'} mm` : null,
})

export function controllerFor(make: string | null | undefined): (typeof CONTROLLERS)[number] {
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


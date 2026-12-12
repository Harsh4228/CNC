import * as fs from 'fs'
import { placeBalloons, shiftBalloonNumbers } from '../balloons/place'
import * as path from 'path'
import { asc, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawingExtractions, drawingExtractionRuns, drawingDimensions, drawingReadRequests, operations, routingOperations, gauges, users } from '@/db/schema'
import { keepTypedInstrument } from '../dimensionInstrument'
import { saveRun } from '@/services/drawingPipeline/pipeline'
import { AppError } from '@/middleware/errorHandler'
import { revisionChecks } from '../drawingQuality'
import { parseBalloonList, guidanceText } from '../readGuidance'
import { type AiExtractResult } from '@/services/ai.service'
import { type DefaultTolerances } from '@/services/drawingNormalize'
import { type DimensionInput, type DimensionType, balloonOrder, dimensionColumns, loadRevision, readDrawing, recompute, saveExtraction } from './shared'

// ═════════════════════════════════════════════════════════════════════════════
// ─── 1. EXTRACTION ─────────────────────────────────────────────────────────

/**
 * Reads the revision's drawing — the whole drawing, or only some balloons — following the engineer's
 * instructions when given (the Dimensions tab's "chat"). A partial re-read replaces only the balloons asked for;
 * every other row stays as it is. Manual / Excel rows are never touched. Each request is logged with what it found.
 */
export const extractRevision = async (revisionId: string, opts: { instructions?: string | null; balloons?: string | null; userId?: string | null } = {}) => {
  const rev = await loadRevision(revisionId)
  if (!rev.filePath) throw new AppError('No file attached to this revision', 400)
  const only = parseBalloonList(opts.balloons)
  const log = (values: Partial<typeof drawingReadRequests.$inferInsert>) => (opts.instructions?.trim() || only.length)
    ? db.insert(drawingReadRequests).values({
      revisionId, instructions: opts.instructions?.trim() || null, balloons: opts.balloons?.trim() || null, createdBy: opts.userId ?? null, ...values,
    })
    : Promise.resolve()
  try {
    const { result, method, run, expectedBalloons } = await readDrawing(rev.filePath, null, guidanceText(opts.instructions, only))
    // Only some balloons asked for: they replace their rows in the last reading, the rest stays
    let x: AiExtractResult = result
    if (only.length) {
      const [stored] = await db.select({ raw: drawingExtractions.rawResult }).from(drawingExtractions).where(eq(drawingExtractions.revisionId, revisionId)).limit(1)
      const prev = stored?.raw as AiExtractResult | null
      if (prev?.dimensions) {
        const asked = new Set(only)
        x = {
          ...prev,
          dimensions: [...prev.dimensions.filter(d => !asked.has(String(d.balloonNo ?? ''))), ...result.dimensions.filter(d => asked.has(String(d.balloonNo ?? '')))],
          warnings: [...prev.warnings, ...result.warnings.map(w => `Re-read ${opts.balloons}: ${w}`)],
        }
      }
    }
    await db.transaction(async tx => {
      const runId = run && !only.length ? await saveRun(tx, run, { revisionId, fileName: path.basename(rev.filePath!) }) : undefined
      await saveExtraction(tx, revisionId, rev.itemId, x, method, { ...(runId !== undefined ? { runId } : {}), expectedBalloons })
    })
    const out = await getRevisionExtraction(revisionId)
    const foundNow = new Set(result.dimensions.map(d => String(d.balloonNo ?? '')).filter(Boolean))
    await log({ found: only.length ? only.filter(b => foundNow.has(b)).length : foundNow.size, stillMissing: out.checks.missingBalloons.join(', ').slice(0, 1000) || null })
    return out
  } catch (err) {
    await log({ status: 'FAILED', error: (err as Error)?.message?.slice(0, 1000) ?? 'Reading failed' }).catch(() => {})
    throw err
  }
}

/** The re-read requests of a revision, oldest first (the Dimensions tab shows them as a conversation) */
export const readRequests = (revisionId: string) =>
  db.select({
    id: drawingReadRequests.id, instructions: drawingReadRequests.instructions, balloons: drawingReadRequests.balloons,
    found: drawingReadRequests.found, stillMissing: drawingReadRequests.stillMissing, status: drawingReadRequests.status,
    error: drawingReadRequests.error, createdAt: drawingReadRequests.createdAt, by: users.username,
  }).from(drawingReadRequests).leftJoin(users, eq(drawingReadRequests.createdBy, users.id))
    .where(eq(drawingReadRequests.revisionId, revisionId)).orderBy(asc(drawingReadRequests.createdAt)).limit(200)

/** Step 1 of "new item from drawing": read the drawing before the item exists, to prefill the form. */
export const analyzeUpload = async (filePath: string, support?: string | null) => {
  try {
    const { result, method, run } = await readDrawing(filePath, support)
    // v2: the run is stored now and linked to the revision when the item is created
    const runId = run ? await saveRun(db, run, { fileName: path.basename(filePath) }) : null
    return { fileName: path.basename(filePath), method, extraction: result, runId }
  } catch (err) {
    await fs.promises.unlink(filePath).catch(() => {})
    throw err
  }
}

/** Re-resolves dimensions from the stored transcription — size change / default tolerance. No AI call. */
export const reresolve = async (revisionId: string, opts: { variant?: string; defaults?: DefaultTolerances }) => {
  const rev = await loadRevision(revisionId)
  const [ext] = await db.select({ raw: drawingExtractions.rawResult, method: drawingExtractions.method })
    .from(drawingExtractions).where(eq(drawingExtractions.revisionId, revisionId)).limit(1)
  if (!ext?.raw) throw new AppError('Read the drawing first', 400)
  const raw = (typeof ext.raw === 'string' ? JSON.parse(ext.raw) : ext.raw) as AiExtractResult
  if (opts.variant && !raw.sizeTable?.isParametric) throw new AppError('This drawing has no size table', 400)
  await db.transaction(tx => saveExtraction(tx, revisionId, rev.itemId, raw, ext.method === 'AI' ? 'AI' : 'TEXT', opts))
  return getRevisionExtraction(revisionId)
}

export const getRevisionExtraction = async (revisionId: string) => {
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
}

/** Entered by a person → counts as verified. */
export const createDimension = async (revisionId: string, data: DimensionInput & { dimensionName: string; dimensionType: DimensionType }, userId?: string) => {
  await loadRevision(revisionId)
  const values = keepTypedInstrument(await recompute(revisionId, data), data.measuringInstrument)
  // A typed number that is in use moves the others along
  if (values.balloonNo) await shiftBalloonNumbers(db, revisionId, new Map([['new', values.balloonNo]]))
  const [dim] = await db.insert(drawingDimensions)
    // The step picked for the row stays linked (the resolver only works out values, limits and instrument)
    .values({ ...values, routingOperationId: data.routingOperationId ?? null, revisionId, source: 'MANUAL', verifiedAt: new Date(), verifiedBy: userId ?? null })
    .returning(dimensionColumns)
  // No number typed → the next one, and the balloon goes onto its callout
  await placeBalloons(db, revisionId)
  const [saved] = await db.select(dimensionColumns).from(drawingDimensions).where(eq(drawingDimensions.id, dim.id)).limit(1)
  return saved
}

/** Editing a value / tolerance / instrument means a person checked the row → it becomes verified. */
export const updateDimension = async (id: string, data: DimensionInput, userId?: string) => {
  const checkedByPerson = Object.keys(data).some(k => !['routingOperationId', 'gaugeId'].includes(k))
  if (Object.keys(data).length === 0) throw new AppError('Nothing to update', 400)
  const [current] = await db.select(dimensionColumns).from(drawingDimensions).where(eq(drawingDimensions.id, id)).limit(1)
  if (!current) throw new AppError('Dimension not found', 404)
  if (data.balloonNo?.trim() && data.balloonNo.trim() !== current.balloonNo) {
    await shiftBalloonNumbers(db, current.revisionId, new Map([[id, data.balloonNo.trim()]]))
  }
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
    ? {
        ...keepTypedInstrument(await recompute(current.revisionId, { ...current, ...data }), 'measuringInstrument' in data ? data.measuringInstrument : null),
        routingOperationId: data.routingOperationId ?? current.routingOperationId,
      }
    : data
  const verified = checkedByPerson ? { verifiedAt: new Date(), verifiedBy: userId ?? null } : {}
  const [dim] = await db.update(drawingDimensions).set({ ...values, ...verified, updatedAt: new Date() })
    .where(eq(drawingDimensions.id, id)).returning(dimensionColumns)
  return dim
}

export const deleteDimension = async (id: string) => {
  const [dim] = await db.delete(drawingDimensions).where(eq(drawingDimensions.id, id)).returning({ id: drawingDimensions.id })
  if (!dim) throw new AppError('Dimension not found', 404)
  return dim
}

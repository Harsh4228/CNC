// Drawing reading: AI / text extraction of a revision, "new item from drawing", size / default tolerance re-resolve.
// AI steps run as background jobs: the response is { jobId }, poll GET /ai-jobs/:jobId.
import { Request, Response, NextFunction } from 'express'
import { readCastingDrawing, isAiConfigured } from '@/services/ai.service'
import { and, eq, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawings, drawingRevisions, drawingExtractionRuns, items } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { startAiJob } from '@/services/aiJobs'
import { syncItemPrimary } from '../drawingLinks'
import { adoptAsDrawing, adoptAsRevision } from '../balloonedDrawing'
import { newItemCode } from '@/modules/master/itemCode'
import { prepareNewItem } from '@/modules/master/itemRules'
import {
  extractRevision, readRequests, analyzeUpload, reresolve, getRevisionExtraction, saveExtraction, resolveUploadedFile, cut,
} from '../engineeringFlow'
import type { CreateItemFromDrawingData } from '../engineering.types'
import { drawingSupportZ } from '../engineering.validation'
import { measureModel, modelSummaryText, isReadableModel } from '@/services/model3d'
import fs from 'fs'

/** The `support` field (JSON) → prompt lines, checked field by field; bad JSON is refused, nothing is passed raw. */
function parseSupport(raw: string | undefined): string | null {
  if (!raw?.trim()) return null
  let json: unknown
  try { json = JSON.parse(raw) } catch { throw new AppError('Supporting data is not valid JSON', 400) }
  const parsed = drawingSupportZ.safeParse(json)
  if (!parsed.success) throw new AppError('Supporting data has the wrong shape', 400)
  const { casting: c, model } = parsed.data
  const lines: string[] = []
  if (c) {
    const size = [c.overallLengthMm, c.overallWidthMm, c.overallHeightMm].filter(v => v != null)
    lines.push(`${c.kind === 'FORGING' ? 'Forging' : 'Casting'} drawing:`,
      ...[
        c.drawingNo && `- Drawing no: ${c.drawingNo}`,
        (c.material || c.materialStandard) && `- Material: ${[c.material, c.materialStandard].filter(Boolean).join(' ')}`,
        c.castingWeightKg != null && `- Weight: ${c.castingWeightKg} kg`,
        size.length && `- Overall size: ${size.join(' × ')} mm`,
        c.machiningAllowanceMm != null && `- Machining allowance: ${c.machiningAllowanceMm} mm`,
        c.heatTreatment && `- Heat treatment: ${c.heatTreatment}`,
      ].filter((l): l is string => typeof l === 'string'))
  }
  if (model) lines.push('3D model (measured from the file):', modelSummaryText(model))
  return lines.length ? lines.join('\n') : null
}

export const extractionController = {
  /** Extraction for an existing revision (re-runs; manually added dimensions are kept). */
  extract: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const revId = req.params.revId
      const { instructions, balloons } = (req.body ?? {}) as { instructions?: string | null; balloons?: string | null }
      success(res, startAiJob('extract', req.user!.userId, () => extractRevision(revId, { instructions, balloons, userId: req.user!.userId })), 'Extraction started', 202)
    } catch (err) { next(err) }
  },

  /** GET /drawings/revisions/:revId/read-requests — the re-read conversation of a revision */
  readRequests: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await readRequests(req.params.revId)) } catch (err) { next(err) }
  },

  /** Step 1 of "new item from drawing": read the drawing before the item exists, to prefill the form. */
  /** Casting / forging drawing → weight, material, number / revision, size, heat treatment, tests (AI job). */
  readCasting: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) throw new AppError('Attach the casting drawing', 400)
      if (!isAiConfigured()) throw new AppError('AI is not configured — enter the casting weight and material by hand', 503)
      const filePath = req.file.path
      const fileName = req.file.filename
      success(res, startAiJob('casting', req.user!.userId, async () => ({ fileName, reading: await readCastingDrawing(filePath) })), 'Reading started', 202)
    } catch (err) { next(err) }
  },

  /** A saved revision of a casting / forging drawing → the same reading (new casting revision: weight / material changed?). */
  readCastingRevision: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!isAiConfigured()) throw new AppError('AI is not configured — enter the casting weight and material by hand', 503)
      const [rev] = await db.select({ filePath: drawingRevisions.filePath }).from(drawingRevisions)
        .where(eq(drawingRevisions.id, req.params.revId)).limit(1)
      if (!rev) throw new AppError('Drawing revision not found', 404)
      if (!rev.filePath) throw new AppError('This revision has no file', 422)
      const filePath = rev.filePath
      success(res, startAiJob('casting', req.user!.userId, async () => ({ reading: await readCastingDrawing(filePath) })), 'Reading started', 202)
    } catch (err) { next(err) }
  },

  /** The drawing, read with what is known from its casting drawing and 3D model (multipart field `support`, JSON). */
  analyze: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) throw new AppError('Attach the drawing file', 400)
      const filePath = req.file.path
      const support = parseSupport((req.body as { support?: string }).support)
      success(res, startAiJob('analyze', req.user!.userId, () => analyzeUpload(filePath, support)), 'Analysis started', 202)
    } catch (err) { next(err) }
  },

  /** A 3D model → overall size, volume, round faces (no AI). The upload is a temporary copy: removed again. */
  readModel: async (req: Request, res: Response, next: NextFunction) => {
    const filePath = req.file?.path
    try {
      if (!filePath) throw new AppError('Attach the 3D model file', 400)
      const { geometry, why } = await measureModel(filePath, req.file?.originalname || undefined)
      if (!geometry) throw new AppError(`${why ?? 'Nothing could be read from this model file'} — the file is still kept with the item`, isReadableModel(filePath) ? 422 : 415)
      success(res, geometry)
    } catch (err) { next(err) } finally {
      if (filePath) await fs.promises.unlink(filePath).catch(() => { /* already gone */ })
    }
  },

  /** Step 2: item + drawing + revision + extraction in one transaction, reusing the analysis (no second AI call). */
  createItemFromDrawing: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreateItemFromDrawingData
      const filePath = resolveUploadedFile(data.fileName)
      // The item code is generated, so the drawing number falls back to the drawing's own part number, never to a code
      const drawingNoRaw = data.drawingNo || data.extraction.titleBlock.drawingNo || data.extraction.titleBlock.partNumber
      if (!drawingNoRaw) throw new AppError('The drawing has no drawing number — enter one', 400)
      const drawingNo = cut(drawingNoRaw, 100)!
      const { handlingCharge } = await prepareNewItem(data.item)
      const [dup] = await db.select({ id: drawings.id }).from(drawings).where(eq(drawings.drawingNo, drawingNo)).limit(1)
      if (dup) throw new AppError(`Drawing ${drawingNo} already exists. Upload it as a revision of that drawing, or change the drawing no`, 409)
      const created = await db.transaction(async tx => {
        const { bom: _bom, code: typedCode, ...itemFields } = data.item
        const code = await newItemCode(data.item.itemType, typedCode, tx)
        const [item] = await tx.insert(items).values({ ...itemFields, code, handlingCharge }).returning({ id: items.id, code: items.code, name: items.name })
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
      success(res, created, 'Item created from drawing', 201)
    } catch (err) { next(err) }
  },

  /** A new item that takes over a drawing from the Ballooning module (file, dimensions and balloons stay as they are). */
  createItemFromBallooned: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as { item: CreateItemFromDrawingData['item']; revisionId: string; drawingNo?: string | null; revision?: string | null }
      const { handlingCharge } = await prepareNewItem(data.item)
      const created = await db.transaction(async tx => {
        const { bom: _bom, code: typedCode, ...itemFields } = data.item
        const code = await newItemCode(data.item.itemType, typedCode, tx)
        const [item] = await tx.insert(items).values({ ...itemFields, code, handlingCharge }).returning({ id: items.id, code: items.code, name: items.name })
        const taken = await adoptAsDrawing(tx, req.user!.userId, req.ip ?? null, { revisionId: data.revisionId, itemId: item.id, drawingNo: data.drawingNo, revision: data.revision })
        return { item, drawingId: taken.drawingId, revisionId: taken.revisionId }
      })
      success(res, created, 'Item created from the ballooned drawing', 201)
    } catch (err) { next(err) }
  },

  /** An existing item takes over a ballooned drawing: a new revision of its drawing, or a drawing of its own. */
  adoptBallooned: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const b = req.body as { revisionId: string; itemId: string; drawingId?: string; revision?: string | null; changeNotes?: string | null }
      const userId = req.user!.userId
      const out = await db.transaction(async tx => {
        const [item] = await tx.select({ id: items.id }).from(items).where(eq(items.id, b.itemId)).limit(1)
        if (!item) throw new AppError('Item not found', 404)
        if (b.drawingId) {
          const [d] = await tx.select({ itemId: drawings.itemId }).from(drawings).where(eq(drawings.id, b.drawingId)).limit(1)
          if (d && d.itemId !== b.itemId) throw new AppError('That drawing does not belong to the selected item', 422)
          return adoptAsRevision(tx, userId, req.ip ?? null, { revisionId: b.revisionId, drawingId: b.drawingId, revision: b.revision ?? '', changeNotes: b.changeNotes })
        }
        return adoptAsDrawing(tx, userId, req.ip ?? null, { revisionId: b.revisionId, itemId: b.itemId, revision: b.revision })
      })
      success(res, out, b.drawingId ? 'Ballooned drawing added as a new revision' : 'Ballooned drawing added to the item', 201)
    } catch (err) { next(err) }
  },

  /** Table drawings: choose the size → values / limits re-resolved from the stored transcription (no AI call). */
  setVariant: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await reresolve(req.params.revId, { variant: req.body.size }), 'Size updated')
    } catch (err) { next(err) }
  },

  /** Tolerance for dimensions the drawing gives none for → limits recomputed (no AI call). */
  setDefaultTolerance: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await reresolve(req.params.revId, { defaults: { linear: req.body.linear ?? null, angular: req.body.angular ?? null } }), 'Default tolerance applied')
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await getRevisionExtraction(req.params.revId))
    } catch (err) { next(err) }
  },
}

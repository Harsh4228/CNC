// Work instructions: the controlling document of a routing step that has no NC program (conventional lathe, radial
// drill, grinder, gear machine, deburr bench…). One per step, with versions under the same release control as NC
// programs: DRAFT → REVIEWED → RELEASED; releasing a version supersedes the previous released one, and a released
// version is never edited — "New version" copies it into a draft. A work order takes the released version onto its
// job card (production/controllers/workOrder/lifecycle.ts).
import { Request, Response, NextFunction } from 'express'
import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  workInstructions, workInstructionVersions, routingOperations, itemRoutings, items, operations, operationTools, tools,
  operationGauges, gauges, type WorkInstructionStep,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { writeAudit } from '@/services/auditLog'
import type { Db } from './drawingLinks'

export type WiStatus = 'DRAFT' | 'REVIEWED' | 'RELEASED' | 'SUPERSEDED'

/** WI-<item code>-<op sequence>, e.g. WI-P1234-50 */
export const wiNumber = (itemCode: string, sequence: number) => `WI-${itemCode}-${sequence}`.slice(0, 120)

/** The released work-instruction version of each step (stepId → versionId) */
export const releasedInstructionsForSteps = async (tx: Db, stepIds: string[]) => {
  const map = new Map<string, string>()
  if (!stepIds.length) return map
  const rows = await tx.select({ stepId: workInstructions.routingOperationId, versionId: workInstructionVersions.id })
    .from(workInstructions)
    .innerJoin(workInstructionVersions, eq(workInstructionVersions.workInstructionId, workInstructions.id))
    .where(and(inArray(workInstructions.routingOperationId, stepIds), eq(workInstructionVersions.status, 'RELEASED')))
  for (const r of rows) map.set(r.stepId, r.versionId)
  return map
}

/** The best work-instruction state of each step (released > reviewed > draft), for the readiness stepper */
export const instructionStatesForSteps = async (tx: Db, stepIds: string[]) => {
  const map = new Map<string, Exclude<WiStatus, 'SUPERSEDED'>>()
  if (!stepIds.length) return map
  const rank = { DRAFT: 1, REVIEWED: 2, RELEASED: 3 } as const
  const rows = await tx.select({ stepId: workInstructions.routingOperationId, status: workInstructionVersions.status })
    .from(workInstructions)
    .innerJoin(workInstructionVersions, eq(workInstructionVersions.workInstructionId, workInstructions.id))
    .where(inArray(workInstructions.routingOperationId, stepIds))
  for (const r of rows) {
    if (!(r.status in rank)) continue
    const s = r.status as keyof typeof rank
    const cur = map.get(r.stepId)
    if (!cur || rank[s] > rank[cur]) map.set(r.stepId, s)
  }
  return map
}

/** First draft from what the step already holds: its instruction text (one line = one step), tools, gauges, fixture */
export const draftFromStep = async (tx: Db, opId: string) => {
  const [op] = await tx.select({
    workInstructions: routingOperations.workInstructions, fixtureCode: routingOperations.fixtureCode,
    cuttingSpeedMmin: routingOperations.cuttingSpeedMmin, feedMmRev: routingOperations.feedMmRev,
    depthOfCutMm: routingOperations.depthOfCutMm, spindleRpm: routingOperations.spindleRpm, coolantType: routingOperations.coolantType,
  }).from(routingOperations).where(eq(routingOperations.id, opId)).limit(1)
  if (!op) throw new AppError('Routing step not found', 404)

  const stepTools = await tx.select({ name: tools.name, code: tools.code, speed: operationTools.cuttingSpeedMmin, feed: operationTools.feedMmRev })
    .from(operationTools).leftJoin(tools, eq(operationTools.toolId, tools.id))
    .where(eq(operationTools.routingOperationId, opId))
  const stepGauges = await tx.select({
    parameter: operationGauges.parameter, nominal: operationGauges.nominalMm, plus: operationGauges.tolerancePlusMm,
    minus: operationGauges.toleranceMinusMm, gauge: gauges.name,
  }).from(operationGauges).leftJoin(gauges, eq(operationGauges.gaugeId, gauges.id))
    .where(eq(operationGauges.routingOperationId, opId))

  const speed = op.spindleRpm ? `${op.spindleRpm} rpm` : op.cuttingSpeedMmin ? `${op.cuttingSpeedMmin} m/min` : null
  const feed = op.feedMmRev ? `${op.feedMmRev} mm/rev` : null
  const lines = (op.workInstructions ?? '').split(/\r?\n/).map(l => l.replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean)
  const steps: WorkInstructionStep[] = lines.length
    ? lines.map(text => ({ text, speed, feed, depthOfCut: op.depthOfCutMm ? `${op.depthOfCutMm} mm` : null, coolant: op.coolantType ?? null }))
    : stepTools.map(t => ({
      text: `Cut with ${t.name ?? t.code ?? 'tool'}`, tool: t.name ?? t.code ?? null,
      speed: t.speed ? `${t.speed} m/min` : speed, feed: t.feed ? `${t.feed} mm/rev` : feed, coolant: op.coolantType ?? null,
    }))
  for (const g of stepGauges) {
    const tol = g.plus || g.minus ? ` +${g.plus ?? 0} / -${g.minus ?? 0}` : ''
    steps.push({ text: `Check ${g.parameter ?? 'size'}`, check: `${g.nominal ?? ''}${tol}${g.gauge ? ` with ${g.gauge}` : ''}`.trim() || null })
  }
  return { steps, setupNotes: op.fixtureCode ? `Fixture ${op.fixtureCode}` : null }
}

const findVersion = async (tx: Db, wiId: string, vId: string) => {
  const [v] = await tx.select().from(workInstructionVersions)
    .where(and(eq(workInstructionVersions.id, vId), eq(workInstructionVersions.workInstructionId, wiId))).limit(1)
  if (!v) throw new AppError('Work instruction version not found', 404)
  return v
}

const stepOf = async (opId: string) => {
  const [step] = await db.select({ id: routingOperations.id, sequence: routingOperations.sequence, itemId: itemRoutings.itemId, itemCode: items.code, name: operations.name })
    .from(routingOperations)
    .innerJoin(itemRoutings, eq(routingOperations.routingId, itemRoutings.id))
    .innerJoin(items, eq(itemRoutings.itemId, items.id))
    .leftJoin(operations, eq(routingOperations.operationId, operations.id))
    .where(eq(routingOperations.id, opId)).limit(1)
  if (!step) throw new AppError('Routing step not found', 404)
  return step
}

const instructionOf = async (opId: string) => {
  const [wi] = await db.select().from(workInstructions).where(eq(workInstructions.routingOperationId, opId)).limit(1)
  if (!wi) return null
  const versions = await db.select().from(workInstructionVersions)
    .where(eq(workInstructionVersions.workInstructionId, wi.id)).orderBy(desc(workInstructionVersions.version))
  return { ...wi, versions }
}

type VersionBody = {
  setupNotes?: string | null; inputCondition?: string | null; machineSettings?: string | null; safetyNotes?: string | null
  changeNote?: string | null; steps?: WorkInstructionStep[]
}

const audit = (req: Request, tx: Db, action: string, id: string, values: Record<string, unknown>) =>
  writeAudit(tx, { userId: req.user!.userId, action, entityType: 'work_instruction', entityId: id, newValues: values, ipAddress: req.ip ?? null })

export const workInstructionController = {
  /** GET /routing-operations/:opId/work-instruction — the step's work instruction with every version (null = none yet) */
  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await stepOf(req.params.opId)
      success(res, await instructionOf(req.params.opId))
    } catch (err) { next(err) }
  },

  /** POST /routing-operations/:opId/work-instruction — starts it: version 1 drafted from the step's text, tools and gauges */
  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const step = await stepOf(req.params.opId)
      const userId = req.user!.userId
      await db.transaction(async (tx) => {
        const [exists] = await tx.select({ id: workInstructions.id }).from(workInstructions)
          .where(eq(workInstructions.routingOperationId, step.id)).for('update').limit(1)
        if (exists) throw new AppError('This step already has a work instruction — reload the page', 409)
        const draft = await draftFromStep(tx, step.id)
        const [wi] = await tx.insert(workInstructions).values({ itemId: step.itemId, routingOperationId: step.id, wiNo: wiNumber(step.itemCode, step.sequence) })
          .returning({ id: workInstructions.id, wiNo: workInstructions.wiNo })
        await tx.insert(workInstructionVersions).values({ workInstructionId: wi.id, version: 1, ...draft, createdBy: userId })
        await audit(req, tx, 'WORK_INSTRUCTION_CREATED', wi.id, { wiNo: wi.wiNo, step: step.sequence })
      })
      success(res, await instructionOf(step.id), 'Work instruction started', 201)
    } catch (err) { next(err) }
  },

  /** PUT /work-instructions/:id/versions/:vId — edits a draft (reviewed and released versions are fixed) */
  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as VersionBody
      const v = await findVersion(db, req.params.id, req.params.vId)
      if (v.status !== 'DRAFT') throw new AppError(`Version ${v.version} is ${v.status.toLowerCase()} — only a draft can be changed. Make a new version instead`, 409)
      const [row] = await db.update(workInstructionVersions).set({ ...body, updatedAt: new Date() })
        .where(and(eq(workInstructionVersions.id, v.id), eq(workInstructionVersions.status, 'DRAFT'))).returning()
      if (!row) throw new AppError('This version was changed by someone else — reload the page', 409)
      success(res, row, 'Saved')
    } catch (err) { next(err) }
  },

  /** POST /work-instructions/:id/versions/:vId/review — a draft is checked and marked reviewed */
  review: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const v = await findVersion(db, req.params.id, req.params.vId)
      if (v.status !== 'DRAFT') throw new AppError(`Version ${v.version} is ${v.status.toLowerCase()} — only a draft can be reviewed`, 409)
      if (!v.steps.length) throw new AppError('Add at least one numbered step before review', 422)
      await db.transaction(async (tx) => {
        await tx.update(workInstructionVersions).set({ status: 'REVIEWED', reviewedBy: req.user!.userId, reviewedAt: new Date(), updatedAt: new Date() })
          .where(eq(workInstructionVersions.id, v.id))
        await audit(req, tx, 'WORK_INSTRUCTION_REVIEWED', req.params.id, { version: v.version })
      })
      success(res, await instructionOf((await wiStep(req.params.id))), 'Reviewed')
    } catch (err) { next(err) }
  },

  /** POST /work-instructions/:id/versions/:vId/back-to-draft — a reviewed version goes back for changes */
  backToDraft: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const v = await findVersion(db, req.params.id, req.params.vId)
      if (v.status !== 'REVIEWED') throw new AppError(`Version ${v.version} is ${v.status.toLowerCase()} — only a reviewed version goes back to draft`, 409)
      await db.update(workInstructionVersions).set({ status: 'DRAFT', reviewedBy: null, reviewedAt: null, updatedAt: new Date() })
        .where(eq(workInstructionVersions.id, v.id))
      success(res, await instructionOf(await wiStep(req.params.id)), 'Back to draft')
    } catch (err) { next(err) }
  },

  /** POST /work-instructions/:id/versions/:vId/release — reviewed → released; the previous released one is superseded */
  release: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.userId
      await db.transaction(async (tx) => {
        await tx.select({ id: workInstructions.id }).from(workInstructions).where(eq(workInstructions.id, req.params.id)).for('update')
        const v = await findVersion(tx, req.params.id, req.params.vId)
        if (v.status !== 'REVIEWED') throw new AppError(`Version ${v.version} is ${v.status.toLowerCase()} — review it before releasing`, 409)
        await tx.update(workInstructionVersions).set({ status: 'SUPERSEDED', updatedAt: new Date() })
          .where(and(eq(workInstructionVersions.workInstructionId, req.params.id), eq(workInstructionVersions.status, 'RELEASED')))
        await tx.update(workInstructionVersions).set({ status: 'RELEASED', releasedBy: userId, releasedAt: new Date(), updatedAt: new Date() })
          .where(eq(workInstructionVersions.id, v.id))
        await audit(req, tx, 'WORK_INSTRUCTION_RELEASED', req.params.id, { version: v.version })
      })
      success(res, await instructionOf(await wiStep(req.params.id)), 'Released — the next work order runs this version')
    } catch (err) { next(err) }
  },

  /** POST /work-instructions/:id/new-version — copies the newest version into a new draft (one open draft at a time) */
  newVersion: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.userId
      await db.transaction(async (tx) => {
        const [wi] = await tx.select({ id: workInstructions.id }).from(workInstructions).where(eq(workInstructions.id, req.params.id)).for('update').limit(1)
        if (!wi) throw new AppError('Work instruction not found', 404)
        const all = await tx.select().from(workInstructionVersions).where(eq(workInstructionVersions.workInstructionId, wi.id)).orderBy(asc(workInstructionVersions.version))
        const open = all.find(v => v.status === 'DRAFT' || v.status === 'REVIEWED')
        if (open) throw new AppError(`Version ${open.version} is still ${open.status.toLowerCase()} — finish or change that one`, 409)
        const last = all[all.length - 1]
        await tx.insert(workInstructionVersions).values({
          workInstructionId: wi.id, version: (last?.version ?? 0) + 1, steps: last?.steps ?? [], setupNotes: last?.setupNotes ?? null,
          inputCondition: last?.inputCondition ?? null, machineSettings: last?.machineSettings ?? null, safetyNotes: last?.safetyNotes ?? null,
          createdBy: userId,
        })
      })
      success(res, await instructionOf(await wiStep(req.params.id)), 'New draft version', 201)
    } catch (err) { next(err) }
  },
}

const wiStep = async (wiId: string) => {
  const [wi] = await db.select({ opId: workInstructions.routingOperationId }).from(workInstructions).where(eq(workInstructions.id, wiId)).limit(1)
  if (!wi) throw new AppError('Work instruction not found', 404)
  return wi.opId
}

// A routing per drawing revision. The item has one ACTIVE routing — the one built for its current primary drawing
// revision; the routings of its other revisions are kept (inactive, each with its drawing_revision_id) so an old
// revision can be made again exactly as before:
//   - the current primary revision changes (new revision uploaded, "Make current", primary drawing changed):
//     the active routing is kept for its own revision and the new revision's routing becomes active — the one
//     kept for it, else rebuilt from its last approved snapshot (routings changed before this existed), else a
//     DRAFT copy of the active one (steps, tools, gauges, step files, work instructions, NC programs) to adapt;
//   - a routing made before the item had any drawing simply belongs to the first revision;
//   - a revision deleted as a mistake takes its routing with it when nothing used it yet.
import fs from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import { and, desc, eq, ne, inArray, getTableColumns } from 'drizzle-orm'
import {
  itemRoutings, routingOperations, operationTools, operationGauges, ncPrograms, ncProgramVersions,
  workInstructions, workInstructionVersions, routingSnapshots, jobCards, quotationItems, soItems, drawingRevisions,
} from '@/db/schema'
import { findPrimaryRevision, type Db } from '@/modules/engineering/drawingLinks'
import { tenantUploadDir } from '@/platform/uploads'
import { trackStorageDelta } from '@/platform/limits'

/** Files copied for the new routing (removed again if the copy fails) and their size */
interface CopyCtx { tx: Db; files: string[]; bytes: number }

/** A step file / NC file of the new routing is its own copy: deleting it on one revision never removes it on the other */
const dupFile = async (ctx: CopyCtx, p: string | null | undefined): Promise<string | null> => {
  if (!p || !fs.existsSync(p)) return null
  const target = path.join(tenantUploadDir(), `${randomUUID()}${path.extname(p)}`)
  await fs.promises.copyFile(p, target)
  ctx.files.push(target)
  ctx.bytes += (await fs.promises.stat(target)).size
  return target.replace(/\\/g, '/')
}

/** Only the keys that are columns of `table` (snapshot JSON carries joined names and nested objects too) */
const columnsOf = <T extends Record<string, unknown>>(table: Parameters<typeof getTableColumns>[0], row: T) => {
  const cols = new Set(Object.keys(getTableColumns(table)))
  return Object.fromEntries(Object.entries(row).filter(([k]) => cols.has(k) && k !== 'id')) as Record<string, unknown>
}

/** programNo is unique: O1001 → O1001-B (→ O1001-B2 …); a copy of O1001-B for Rev C is O1001-C, not O1001-B-C */
const freeProgramNo = async (tx: Db, programNo: string, revision: string, fromRevision: string | null) => {
  const base = fromRevision && programNo.endsWith(`-${fromRevision}`) ? programNo.slice(0, -(fromRevision.length + 1)) : programNo
  const stem = `${base}-${revision}`.slice(0, 96)
  for (let i = 1; i < 100; i++) {
    const no = i === 1 ? stem : `${stem}${i}`
    const [taken] = await tx.select({ id: ncPrograms.id }).from(ncPrograms).where(eq(ncPrograms.programNo, no)).limit(1)
    if (!taken) return no
  }
  return `${stem}-${randomUUID().slice(0, 6)}`
}

/** Copies every step of `fromRoutingId` into `toRoutingId`, with its tools, gauges, files, work instruction and NC programs */
const copySteps = async (ctx: CopyCtx, fromRoutingId: string, toRoutingId: string, revision: string, fromRevision: string | null) => {
  const { tx } = ctx
  const steps = await tx.select().from(routingOperations).where(eq(routingOperations.routingId, fromRoutingId))
  if (!steps.length) return
  const stepMap = new Map<string, string>()
  for (const s of steps) {
    const { id, ...rest } = s
    const [n] = await tx.insert(routingOperations).values({
      ...rest, routingId: toRoutingId,
      drawingFile: await dupFile(ctx, s.drawingFile),
      setupSheetFile: await dupFile(ctx, s.setupSheetFile),
      fixturePhotoFile: await dupFile(ctx, s.fixturePhotoFile),
    }).returning({ id: routingOperations.id })
    stepMap.set(id, n.id)
  }
  const oldIds = [...stepMap.keys()]

  const toolRows = await tx.select().from(operationTools).where(inArray(operationTools.routingOperationId, oldIds))
  if (toolRows.length) await tx.insert(operationTools).values(toolRows.map(({ id: _id, ...t }) => ({ ...t, routingOperationId: stepMap.get(t.routingOperationId)! })))
  const gaugeRows = await tx.select().from(operationGauges).where(inArray(operationGauges.routingOperationId, oldIds))
  if (gaugeRows.length) await tx.insert(operationGauges).values(gaugeRows.map(({ id: _id, ...g }) => ({ ...g, routingOperationId: stepMap.get(g.routingOperationId)! })))

  // Work instruction of each step: its latest version
  const wis = await tx.select().from(workInstructions).where(inArray(workInstructions.routingOperationId, oldIds))
  for (const wi of wis) {
    const [latest] = await tx.select().from(workInstructionVersions)
      .where(eq(workInstructionVersions.workInstructionId, wi.id)).orderBy(desc(workInstructionVersions.version)).limit(1)
    const { id: _id, createdAt: _c, ...wiRest } = wi
    const [n] = await tx.insert(workInstructions).values({ ...wiRest, routingOperationId: stepMap.get(wi.routingOperationId)! }).returning({ id: workInstructions.id })
    if (latest) {
      const { id: _vid, ...v } = latest
      await tx.insert(workInstructionVersions).values({ ...v, workInstructionId: n.id, version: 1 })
    }
  }

  // NC programs of each step: the version in use (released / current, else the newest), as version 1 of a copy
  const progs = await tx.select().from(ncPrograms).where(inArray(ncPrograms.routingOperationId, oldIds))
  for (const p of progs) {
    const versions = await tx.select().from(ncProgramVersions).where(eq(ncProgramVersions.ncProgramId, p.id)).orderBy(desc(ncProgramVersions.version))
    const use = versions.find(v => v.isCurrent) ?? versions[0]
    const { id: _id, createdAt: _c, ...pRest } = p
    const programNo = await freeProgramNo(tx, p.programNo, revision, fromRevision)
    const newStep = stepMap.get(p.routingOperationId!)!
    const [n] = await tx.insert(ncPrograms).values({ ...pRest, programNo, routingOperationId: newStep }).returning({ id: ncPrograms.id })
    if (use) {
      const { id: _vid, ...v } = use
      await tx.insert(ncProgramVersions).values({
        ...v, ncProgramId: n.id, version: 1,
        filePath: await dupFile(ctx, v.filePath),
        simulationScreenshotPath: await dupFile(ctx, v.simulationScreenshotPath),
      })
    }
    // The step names the program it runs
    await tx.update(routingOperations).set({ ncProgramRef: programNo })
      .where(and(eq(routingOperations.id, newStep), eq(routingOperations.ncProgramRef, p.programNo)))
  }
}

/** Steps (with tools and gauges) of an approved snapshot into `toRoutingId` — no NC programs / work instructions */
const stepsFromSnapshot = async (ctx: CopyCtx, steps: unknown, toRoutingId: string) => {
  const { tx } = ctx
  for (const raw of (Array.isArray(steps) ? steps : []) as Record<string, unknown>[]) {
    if (!raw.operationId) continue
    const s = columnsOf(routingOperations, raw)
    const [n] = await tx.insert(routingOperations).values({
      ...s, routingId: toRoutingId,
      drawingFile: await dupFile(ctx, raw.drawingFile as string | null),
      setupSheetFile: await dupFile(ctx, raw.setupSheetFile as string | null),
      fixturePhotoFile: await dupFile(ctx, raw.fixturePhotoFile as string | null),
    } as typeof routingOperations.$inferInsert).returning({ id: routingOperations.id })
    const toolsJson = (Array.isArray(raw.tools) ? raw.tools : []) as Record<string, unknown>[]
    const gaugesJson = (Array.isArray(raw.gauges) ? raw.gauges : []) as Record<string, unknown>[]
    const toolValues = toolsJson.filter(t => t.toolId).map(t => ({ ...columnsOf(operationTools, t), routingOperationId: n.id }))
    const gaugeValues = gaugesJson.filter(g => g.parameter).map(g => ({ ...columnsOf(operationGauges, g), routingOperationId: n.id }))
    if (toolValues.length) await tx.insert(operationTools).values(toolValues as (typeof operationTools.$inferInsert)[])
    if (gaugeValues.length) await tx.insert(operationGauges).values(gaugeValues as (typeof operationGauges.$inferInsert)[])
  }
}

/**
 * After the item's current primary drawing revision may have changed: makes the routing of that revision the
 * active one (kept / rebuilt / copied, see the top of this file). Returns what happened, for the message.
 */
export const followPrimaryRevision = async (tx: Db, itemId: string, userId?: string | null)
  : Promise<'SAME' | 'ADOPTED' | 'KEPT' | 'SNAPSHOT' | 'COPIED' | 'NONE'> => {
  const current = await findPrimaryRevision(tx, itemId)
  if (!current) return 'NONE'
  const [active] = await tx.select({ id: itemRoutings.id, drawingRevisionId: itemRoutings.drawingRevisionId })
    .from(itemRoutings).where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true))).limit(1)
  if (active?.drawingRevisionId === current.id) return 'SAME'
  // Made before the item had a drawing: it is the routing of this (first) revision
  if (active && !active.drawingRevisionId) {
    await tx.update(itemRoutings).set({ drawingRevisionId: current.id }).where(eq(itemRoutings.id, active.id))
    return 'ADOPTED'
  }
  const [kept] = await tx.select({ id: itemRoutings.id }).from(itemRoutings)
    .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, false), eq(itemRoutings.drawingRevisionId, current.id)))
    .orderBy(desc(itemRoutings.updatedAt)).limit(1)
  // One active routing per item: the old one is kept for its own revision first
  if (active) await tx.update(itemRoutings).set({ isActive: false }).where(eq(itemRoutings.id, active.id))
  if (kept) {
    await tx.update(itemRoutings).set({ isActive: true }).where(eq(itemRoutings.id, kept.id))
    return 'KEPT'
  }
  if (!active) return 'NONE'

  const [created] = await tx.insert(itemRoutings).values({
    itemId, drawingRevisionId: current.id, isActive: true, needsReview: true, createdBy: userId ?? null,
  }).returning({ id: itemRoutings.id })
  const ctx: CopyCtx = { tx, files: [], bytes: 0 }
  let fromSnapshot = false
  try {
    // Approved before for this revision (its routing was changed in place before routings were kept per revision)
    const itemRoutingIds = (await tx.select({ id: itemRoutings.id }).from(itemRoutings).where(eq(itemRoutings.itemId, itemId))).map(r => r.id)
    const [snap] = await tx.select({ steps: routingSnapshots.steps }).from(routingSnapshots)
      .where(and(eq(routingSnapshots.drawingRevisionId, current.id), inArray(routingSnapshots.routingId, itemRoutingIds)))
      .orderBy(desc(routingSnapshots.approvedAt)).limit(1)
    fromSnapshot = !!snap
    if (snap) await stepsFromSnapshot(ctx, snap.steps, created.id)
    else {
      const [from] = await tx.select({ revision: drawingRevisions.revision }).from(drawingRevisions).where(eq(drawingRevisions.id, active.drawingRevisionId!)).limit(1)
      await copySteps(ctx, active.id, created.id, current.revision, from?.revision ?? null)
    }
  } catch (err) {
    for (const f of ctx.files) await fs.promises.unlink(f).catch(() => { /* already gone */ })
    throw err
  }
  if (ctx.bytes) await trackStorageDelta(ctx.bytes)
  return fromSnapshot ? 'SNAPSHOT' : 'COPIED'
}

/**
 * A revision deleted as a mistake: its routing goes too when no job card, quote or order used it. Returns the
 * files to delete after the transaction (step files, NC files).
 */
export const discardRevisionRoutings = async (tx: Db, revisionId: string): Promise<string[]> => {
  const files: string[] = []
  const routings = await tx.select({ id: itemRoutings.id, itemId: itemRoutings.itemId, approvedAt: itemRoutings.approvedAt })
    .from(itemRoutings).where(eq(itemRoutings.drawingRevisionId, revisionId))
  for (const r of routings) {
    // Never the item's only routing, never an approved one: those stay (the next revision takes them over)
    if (r.approvedAt) continue
    const [other] = await tx.select({ id: itemRoutings.id }).from(itemRoutings)
      .where(and(eq(itemRoutings.itemId, r.itemId), ne(itemRoutings.id, r.id))).limit(1)
    if (!other) continue
    const steps = await tx.select().from(routingOperations).where(eq(routingOperations.routingId, r.id))
    const stepIds = steps.map(s => s.id)
    const [used] = stepIds.length
      ? await tx.select({ id: jobCards.id }).from(jobCards).where(inArray(jobCards.routingOperationId, stepIds)).limit(1)
      : []
    const [quoted] = await tx.select({ id: quotationItems.id }).from(quotationItems).where(eq(quotationItems.routingId, r.id)).limit(1)
    const [ordered] = await tx.select({ id: soItems.id }).from(soItems).where(eq(soItems.routingId, r.id)).limit(1)
    if (used || quoted || ordered) continue
    if (stepIds.length) {
      const progs = await tx.select({ id: ncPrograms.id }).from(ncPrograms).where(inArray(ncPrograms.routingOperationId, stepIds))
      if (progs.length) {
        const vers = await tx.select({ filePath: ncProgramVersions.filePath, shot: ncProgramVersions.simulationScreenshotPath })
          .from(ncProgramVersions).where(inArray(ncProgramVersions.ncProgramId, progs.map(p => p.id)))
        for (const v of vers) files.push(...[v.filePath, v.shot].filter((f): f is string => !!f))
        await tx.delete(ncProgramVersions).where(inArray(ncProgramVersions.ncProgramId, progs.map(p => p.id)))
        await tx.delete(ncPrograms).where(inArray(ncPrograms.id, progs.map(p => p.id)))
      }
      for (const s of steps) files.push(...[s.drawingFile, s.setupSheetFile, s.fixturePhotoFile].filter((f): f is string => !!f))
      // Tools, gauges and work instructions go with their steps (cascade)
      await tx.delete(routingOperations).where(eq(routingOperations.routingId, r.id))
    }
    await tx.delete(routingSnapshots).where(eq(routingSnapshots.routingId, r.id))
    await tx.delete(itemRoutings).where(eq(itemRoutings.id, r.id))
  }
  return files
}

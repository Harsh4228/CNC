// Import from NX on an item's Routing tab: read the uploaded file (the NX export .json, or the .prt itself), propose the
// routing steps, and — after the engineer has reviewed them — replace the item's routing steps with them.
// Company data only through `db`; the uploaded file is read and removed again, nothing of it is kept.
import fs from 'fs'
import path from 'path'
import { asc, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { itemRoutings, items, operations, operationTools, routingOperations, tools } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { auditInTx } from '@/modules/auth/audit'
import { knownMachineTypes } from '@/modules/master/machineTypes'
import { assertStepsRemovable, ensureItemRouting, markRoutingEdited, routingSteps } from '@/modules/master/itemRouting'
import { stepFieldsFor } from '@/modules/master/stepWork'
import { loadRouteShop } from '../../cam/routeShop.service'
import { typeForKind } from '../../cam/routeShop'
import { findPrimaryRevision } from '../drawingLinks'
import { resolvePlanTools } from '../planTools'
import { cadProgram, MAX_NATIVE_BYTES } from '../../cam/nativeCad'
import { readNxCamFile } from './nxCamFile'
import { parseNxExport } from './nxExport'
import { DEFAULT_TOOL_CHANGE_SEC, planFromExport, planFromFile, type NxGrouping, type NxProposal, type PlanShop } from './nxPlan'
import type { NxImportConfirm } from './nxImport.validation'

const norm = (v: string | null | undefined) => (v ?? '').toUpperCase().replace(/[^A-Z0-9.]+/g, '')

export interface NxPreview {
  proposal: NxProposal
  machineTypes: { code: string; name: string }[]
  /** Tool name → the tool master entry it matches (by name), or null = it will be added to the master */
  toolMatches: Record<string, { code: string; name: string } | null>
  /** Steps the item's routing has now: saving replaces them */
  currentSteps: number
}

/** Reads the file and proposes the steps. The upload is removed whatever happens. */
export async function previewNxImport(itemId: string, file: { path: string; originalname: string }, groupBy?: NxGrouping): Promise<NxPreview> {
  try {
    const [item] = await db.select({ id: items.id }).from(items).where(eq(items.id, itemId)).limit(1)
    if (!item) throw new AppError('Item not found', 404)
    const ext = path.extname(file.originalname).toLowerCase()
    const stat = await fs.promises.stat(file.path)
    if (stat.size > MAX_NATIVE_BYTES) throw new AppError('This file is too large to read here', 413)
    const buf = await fs.promises.readFile(file.path)

    const shop = await loadRouteShop(itemId)
    const machineType = typeForKind('VMC', shop.types, shop.machines, { maxDia: 0 }, null)
    const plan: PlanShop = {
      machineType,
      toolChangeSec: shop.camMachines.find(m => m.machineType === machineType)?.toolChangeSec ?? DEFAULT_TOOL_CHANGE_SEC,
      recordedSetups: (machineType ? shop.setupHistory.get(machineType) : null) ?? [],
    }
    const partName = path.basename(file.originalname, ext)

    let proposal: NxProposal
    if (ext === '.json' || ext === '.txt') {
      try { proposal = planFromExport(parseNxExport(buf.toString('utf8')), plan, groupBy) } catch (err) { throw new AppError((err as Error).message, 422) }
    } else if (ext === '.prt') {
      if (cadProgram(buf) !== 'NX') throw new AppError('This .prt is not an NX part file. Creo and other CAD programs cannot be read here.', 422)
      proposal = planFromFile(readNxCamFile(buf), partName, plan)
    } else {
      throw new AppError('Upload the NX part file (.prt) or the .json the SpindleIQ journal writes in NX.', 422)
    }

    const master = await db.select({ code: tools.code, name: tools.name, specification: tools.specification }).from(tools).orderBy(asc(tools.code))
    const toolMatches: NxPreview['toolMatches'] = {}
    for (const s of proposal.steps) for (const t of s.tools) {
      const hit = master.find(m => norm(m.name) === norm(t.name) || norm(m.code) === norm(t.name))
      toolMatches[t.name] = hit ? { code: hit.code, name: hit.name } : null
    }
    const [routing] = await db.select({ id: itemRoutings.id }).from(itemRoutings)
      .where(eq(itemRoutings.itemId, itemId)).limit(1)
    const currentSteps = routing ? (await routingSteps(db, routing.id)).length : 0
    return { proposal, machineTypes: shop.types, toolMatches, currentSteps }
  } finally {
    await fs.promises.unlink(file.path).catch(() => { /* already gone */ })
  }
}

const OPERATION_CODE = 'OP-CNC-MILLING'

/** The reviewed steps replace the item's routing steps; new tools join the tool master. One transaction. */
export async function confirmNxImport(itemId: string, userId: string, ip: string | undefined, steps: NxImportConfirm['steps'], source: NxImportConfirm['source']) {
  if (!steps.length) throw new AppError('There are no steps to save', 400)
  const [item] = await db.select({ id: items.id, code: items.code }).from(items).where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)
  const known = await knownMachineTypes()
  const unknown = steps.map(s => s.machineType).find(t => t && !known.has(t))
  if (unknown) throw new AppError(`Machine type ${unknown} is not in your list — add it under Master → Machines → Machine types`, 422)

  const created = await db.transaction(async tx => {
    // One shared "CNC milling" operation of the master: found by name, made once
    let [op] = await tx.select({ id: operations.id }).from(operations).where(eq(operations.code, OPERATION_CODE)).limit(1)
    if (!op) {
      [op] = await tx.insert(operations).values({ code: OPERATION_CODE, name: 'CNC milling', operationType: 'MACHINING', description: 'Created by Import from NX' })
        .onConflictDoNothing().returning({ id: operations.id })
      if (!op) [op] = await tx.select({ id: operations.id }).from(operations).where(eq(operations.code, OPERATION_CODE)).limit(1)
    }

    const routingId = await ensureItemRouting(tx, itemId, userId)
    await assertStepsRemovable(tx, await routingSteps(tx, routingId))
    await tx.delete(routingOperations).where(eq(routingOperations.routingId, routingId))
    await markRoutingEdited(tx, routingId)
    const primary = await findPrimaryRevision(tx, itemId)
    await tx.update(itemRoutings).set({ needsReview: false, drawingRevisionId: primary?.id ?? null }).where(eq(itemRoutings.id, routingId))

    const planTools = await resolvePlanTools(tx, steps.map(s => ({
      tools: s.tools.map((t, i) => ({
        position: t.number ? `T${t.number}` : `T${i + 1}`, existingToolCode: null, existingInsertCode: null, name: t.name, toolType: t.toolType,
        specification: [t.diameterMm ? `Ø${t.diameterMm}` : null, t.cornerRadiusMm ? `R${t.cornerRadiusMm}` : null, t.lengthMm ? `L${t.lengthMm}` : null].filter(Boolean).join(' ') || null,
        insertGrade: null, quantity: 1, expectedLifePieces: null, cuttingSpeedMmin: t.cuttingSpeedMmin, feedMmRev: t.feedMmRev,
      })),
    })))

    const str = (v: number | null) => (v == null || !Number.isFinite(v) ? null : String(v))
    const inserted = await tx.insert(routingOperations).values(steps.map((s, i) => stepFieldsFor('MACHINE', {
      routingId, sequence: i + 1, operationId: op.id, machineType: s.machineType,
      setupTimeMin: str(s.setupTimeMin), cycleTimeMin: str(s.cycleTimeMin), loadUnloadTimeMin: str(s.loadUnloadTimeMin),
      workInstructions: s.workInstructions.slice(0, 20_000),
      notes: `Imported from NX (${source}) — setup ${s.nxSetup}`.slice(0, 2000),
    }))).returning({ id: routingOperations.id })

    const toolRows = inserted.flatMap((o, i) => planTools.perOp[i].rows.map(r => ({ ...r, routingOperationId: o.id })))
    if (toolRows.length) await tx.insert(operationTools).values(toolRows)

    await auditInTx(tx, {
      userId, action: 'ROUTING_IMPORTED_FROM_NX', entityType: 'item_routing', entityId: routingId, ipAddress: ip,
      newValues: { item: item.code, source, steps: steps.length, tools: toolRows.length, newTools: planTools.created.slice(0, 200) },
    })
    return { routingId, newTools: planTools.created, toolLines: toolRows.length }
  })
  return { ...created, steps: steps.length }
}

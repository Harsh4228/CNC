import { and, asc, eq, ilike, inArray, notInArray, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { camHolders, camToolSpecs, tools } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { suggest, type CuttingRow, type LibraryTool, type ToolKind } from './toolLibrary'
import type { SuggestInput } from './camTools.validation'

const n = (v: string | null | undefined) => (v === null || v === undefined ? null : Number(v))
const s = (v: number | null | undefined) => (v === null || v === undefined ? null : String(v))
const like = (v: string) => `%${v.replace(/[\\%_]/g, '\\$&')}%`

const specColumns = {
  id: camToolSpecs.id, toolId: camToolSpecs.toolId, kind: camToolSpecs.kind, diameterMm: camToolSpecs.diameterMm,
  flutes: camToolSpecs.flutes, cornerRadiusMm: camToolSpecs.cornerRadiusMm, tipDiameterMm: camToolSpecs.tipDiameterMm,
  stickOutMm: camToolSpecs.stickOutMm, neckDiameterMm: camToolSpecs.neckDiameterMm, headThicknessMm: camToolSpecs.headThicknessMm,
  neckLengthMm: camToolSpecs.neckLengthMm, flankAngleDeg: camToolSpecs.flankAngleDeg, holderId: camToolSpecs.holderId, toolNumber: camToolSpecs.toolNumber, lifeMinutes: camToolSpecs.lifeMinutes, usedMinutes: camToolSpecs.usedMinutes, usedResetAt: camToolSpecs.usedResetAt,
  offsetNumber: camToolSpecs.offsetNumber, cuttingData: camToolSpecs.cuttingData, notes: camToolSpecs.notes,
  isActive: camToolSpecs.isActive, code: tools.code, name: tools.name, holderName: camHolders.name,
  holderMaxRpm: camHolders.maxRpm,
}
const specQuery = () => db.select(specColumns).from(camToolSpecs)
  .innerJoin(tools, eq(tools.id, camToolSpecs.toolId))
  .leftJoin(camHolders, eq(camHolders.id, camToolSpecs.holderId))

export async function listTools(q: { search?: string; kind?: ToolKind; kinds?: ToolKind[]; includeInactive?: boolean }) {
  const where = [
    q.includeInactive ? undefined : eq(camToolSpecs.isActive, true),
    q.kind ? eq(camToolSpecs.kind, q.kind) : undefined,
    q.kinds?.length ? inArray(camToolSpecs.kind, q.kinds) : undefined,
    q.search ? or(ilike(tools.code, like(q.search)), ilike(tools.name, like(q.search))) : undefined,
  ].filter(Boolean) as never[]
  return specQuery().where(and(...where)).orderBy(asc(camToolSpecs.kind), asc(tools.code)).limit(500)
}

/** Tools of the tool master that are not in the library yet (the create dialog's choices) */
export async function masterToolsNotInLibrary(search?: string) {
  const inLibrary = db.select({ id: camToolSpecs.toolId }).from(camToolSpecs)
  return db.select({ id: tools.id, code: tools.code, name: tools.name, toolType: tools.toolType, size: tools.size })
    .from(tools)
    .where(and(eq(tools.isActive, true), notInArray(tools.id, inLibrary),
      search ? or(ilike(tools.code, like(search)), ilike(tools.name, like(search))) : undefined))
    .orderBy(asc(tools.code)).limit(100)
}

async function assertHolder(holderId: string | null | undefined) {
  if (!holderId) return
  const [h] = await db.select({ id: camHolders.id }).from(camHolders).where(and(eq(camHolders.id, holderId), eq(camHolders.isActive, true)))
  if (!h) throw new AppError('That holder does not exist or is switched off. Pick another holder.', 404)
}

type SpecInput = Record<string, unknown> & { cuttingData?: CuttingRow[] }
const specValues = (b: SpecInput) => {
  const out: Record<string, unknown> = {}
  for (const k of ['diameterMm', 'cornerRadiusMm', 'tipDiameterMm', 'stickOutMm', 'neckDiameterMm', 'headThicknessMm', 'neckLengthMm', 'flankAngleDeg'] as const) if (k in b) out[k] = s(b[k] as number | null)
  for (const k of ['kind', 'flutes', 'lifeMinutes', 'holderId', 'toolNumber', 'offsetNumber', 'cuttingData', 'notes', 'isActive'] as const) if (k in b) out[k] = b[k]
  return out
}

export async function createTool(body: SpecInput & { toolId: string }, userId: string) {
  const [master] = await db.select({ id: tools.id }).from(tools).where(eq(tools.id, body.toolId))
  if (!master) throw new AppError('That tool is not in the tool master. Add it under Master → Tools first.', 404)
  const [dup] = await db.select({ id: camToolSpecs.id }).from(camToolSpecs).where(eq(camToolSpecs.toolId, body.toolId))
  if (dup) throw new AppError('This tool is already in the CAM tool library. Edit its line instead.', 409)
  await assertHolder(body.holderId as string | null)
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(camToolSpecs).values({ toolId: body.toolId, kind: body.kind as ToolKind, ...specValues(body) }).returning()
    await writeAudit(tx, { userId, action: 'CREATE', entityType: 'cam_tool_spec', entityId: row.id, newValues: { toolId: body.toolId, kind: body.kind } })
    return row
  })
}

export async function updateTool(id: string, body: SpecInput, userId: string) {
  const [before] = await db.select().from(camToolSpecs).where(eq(camToolSpecs.id, id))
  if (!before) throw new AppError('That library tool was not found. Reload the list.', 404)
  if (body.holderId) await assertHolder(body.holderId as string)
  return db.transaction(async (tx) => {
    const [row] = await tx.update(camToolSpecs).set({ ...specValues(body), updatedAt: new Date() }).where(eq(camToolSpecs.id, id)).returning()
    await writeAudit(tx, { userId, action: body.isActive === false ? 'DEACTIVATE' : 'UPDATE', entityType: 'cam_tool_spec', entityId: id, oldValues: before as never, newValues: row as never })
    return row
  })
}

export const listHolders = (includeInactive = false) =>
  db.select().from(camHolders).where(includeInactive ? undefined : eq(camHolders.isActive, true)).orderBy(asc(camHolders.name)).limit(500)

const holderValues = (b: Record<string, unknown>) => {
  const out: Record<string, unknown> = {}
  for (const k of ['gaugeLengthMm', 'diameterMm'] as const) if (k in b) out[k] = s(b[k] as number | null)
  for (const k of ['name', 'holderType', 'maxRpm', 'notes', 'isActive'] as const) if (k in b) out[k] = b[k]
  return out
}

export async function createHolder(body: Record<string, unknown>, userId: string) {
  const [dup] = await db.select({ id: camHolders.id }).from(camHolders).where(sql`lower(${camHolders.name}) = lower(${String(body.name)})`)
  if (dup) throw new AppError('A holder with this name already exists. Use another name.', 409)
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(camHolders).values({ name: String(body.name), ...holderValues(body) }).returning()
    await writeAudit(tx, { userId, action: 'CREATE', entityType: 'cam_holder', entityId: row.id, newValues: { name: row.name } })
    return row
  })
}

export async function updateHolder(id: string, body: Record<string, unknown>, userId: string) {
  const [before] = await db.select().from(camHolders).where(eq(camHolders.id, id))
  if (!before) throw new AppError('That holder was not found. Reload the list.', 404)
  if (typeof body.name === 'string' && body.name.toLowerCase() !== before.name.toLowerCase()) {
    const [dup] = await db.select({ id: camHolders.id }).from(camHolders).where(sql`lower(${camHolders.name}) = lower(${body.name})`)
    if (dup) throw new AppError('A holder with this name already exists. Use another name.', 409)
  }
  return db.transaction(async (tx) => {
    const [row] = await tx.update(camHolders).set({ ...holderValues(body), updatedAt: new Date() }).where(eq(camHolders.id, id)).returning()
    await writeAudit(tx, { userId, action: body.isActive === false ? 'DEACTIVATE' : 'UPDATE', entityType: 'cam_holder', entityId: id, oldValues: before as never, newValues: row as never })
    return row
  })
}

export async function suggestFor(id: string, input: SuggestInput) {
  const [r] = await specQuery().where(eq(camToolSpecs.id, id))
  if (!r) throw new AppError('That library tool was not found. Reload the list.', 404)
  let holder: LibraryTool['holder'] = null
  if (r.holderId) {
    const [h] = await db.select().from(camHolders).where(eq(camHolders.id, r.holderId))
    if (h) holder = { name: h.name, gaugeLengthMm: n(h.gaugeLengthMm), diameterMm: n(h.diameterMm), maxRpm: h.maxRpm }
  }
  const tool: LibraryTool = {
    kind: r.kind, diameterMm: n(r.diameterMm), flutes: r.flutes, cornerRadiusMm: n(r.cornerRadiusMm),
    tipDiameterMm: n(r.tipDiameterMm), stickOutMm: n(r.stickOutMm), holder,
    cuttingData: (r.cuttingData as CuttingRow[]) ?? [], machineMaxRpm: input.machineMaxRpm ?? null,
  }
  return suggest(tool, {
    materialGroup: input.materialGroup, deepestCutMm: input.deepestCutMm ?? undefined,
    featureMm: input.featureMm ?? undefined, featureKind: input.featureKind,
  }, input.partDiameterMm ?? undefined)
}

/** The user starts a tool's life count again (a new tool or a new edge was fitted). Audited. */
export async function resetToolUsed(id: string, userId: string) {
  const [before] = await db.select({ usedMinutes: camToolSpecs.usedMinutes }).from(camToolSpecs).where(eq(camToolSpecs.id, id))
  if (!before) throw new AppError('That library tool was not found. Reload the list.', 404)
  return db.transaction(async (tx) => {
    const [row] = await tx.update(camToolSpecs).set({ usedMinutes: '0', usedResetAt: new Date(), updatedAt: new Date() }).where(eq(camToolSpecs.id, id)).returning()
    await writeAudit(tx, { userId, action: 'RESET_TOOL_LIFE', entityType: 'cam_tool_spec', entityId: id, oldValues: { usedMinutes: before.usedMinutes }, newValues: { usedMinutes: '0' } })
    return row
  })
}

/**
 * Adds the cutting minutes of a released program to the library tools it uses. A tool number counts only when exactly one
 * active library tool has that number (otherwise it is not known which tool it is). Returns what was added.
 */
export async function addUsedMinutes(perTool: { toolNo: number; cutMin: number }[], userId: string) {
  const added: { toolNo: number; minutes: number }[] = []
  for (const t of perTool) {
    if (!(t.cutMin > 0)) continue
    const rows = await db.select({ id: camToolSpecs.id }).from(camToolSpecs).where(and(eq(camToolSpecs.toolNumber, t.toolNo), eq(camToolSpecs.isActive, true)))
    if (rows.length !== 1) continue
    await db.transaction(async (tx) => {
      await tx.update(camToolSpecs).set({ usedMinutes: sql`${camToolSpecs.usedMinutes} + ${t.cutMin.toFixed(2)}`, updatedAt: new Date() }).where(eq(camToolSpecs.id, rows[0].id))
      await writeAudit(tx, { userId, action: 'ADD_TOOL_LIFE_USED', entityType: 'cam_tool_spec', entityId: rows[0].id, newValues: { addedMinutes: t.cutMin, toolNo: t.toolNo } })
    })
    added.push({ toolNo: t.toolNo, minutes: t.cutMin })
  }
  return added
}

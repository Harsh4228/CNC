// CAM: machining code from an item's STEP model. Reading and code making change nothing; only addToRoute writes,
// and only the steps the person chose (a new step, or the time of one they picked).
import { readLatheTime } from './codeTimeLathe'
import { readCodeTime } from './codeTime'
import * as fs from 'fs'
import { and, asc, count, desc, eq, gte, ilike, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawingDimensions, drawingRevisions, drawings, items, itemRoutings, operations, routingOperations } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import type { tableQueryFor } from '@/utils/tableQuery'
import { findPrimaryRevision } from '../engineering/drawingLinks'
import { ensureItemRouting, markRoutingEdited } from '../master/itemRouting'
import { markDraftSent } from './camDraft.service'
import { generationDialect, styledPrograms } from './post'
import { assertMachineType } from '../master/machineTypes'
import { stepFieldsFor, workTypeOf } from '../master/stepWork'
import { findFeatures, round3, type PartFeatures } from './features'
import { lathePrograms, levelDiameters, type LathePlan } from './lathe'
import { drillPrograms } from './mill'
import { reclampSetups } from './indexed'
import { manualPrograms, modelFeatures } from './manual'
import { annotatePrograms, checkDialect } from './handReport'
import { meshFaceWhy } from './mesh'
import { readStepSolid } from './step'
import { readParasolidSolid } from './parasolid'
import { readIgesSolid } from './iges'
import { MAX_NATIVE_BYTES, isParasolidNative, readNativeSolid } from './nativeCad'
import type { Solid } from './step'
import { readStepPmi, type StepPmi } from './stepPmi'
import { straightDias, toleranceTargets, type Matched } from './toleranceTargets'
import { loadAssemblyChoice, loadEdits } from './camModelEdits.store'
import type { AssemblyChoice } from './camModelEdits.validation'
import { applyEdits, editsView, fixturesFromModel } from './modelEdits'
import type { GenerateInput, ManualInput, ProposeInput, RouteInput } from './cam.validation'
import { listTools } from './camTools.service'
import { proposeOperations, type LibraryEntry } from './proposeOps'
import type { CuttingRow } from './toolLibrary'

type TableQuery = ReturnType<typeof tableQueryFor>

/**
 * The models CAM can read: STEP, IGES, Parasolid (.x_t text, .x_b binary) and the part files of the Parasolid-based
 * CAD programs — NX .prt, SolidWorks .sldprt, Solid Edge .par / .psm — whose solid is read from inside them (nativeCad.ts).
 * A Creo .prt also ends in .prt: it is refused with plain words when it is opened.
 */
const MODEL_FILE = /\.(stp|step|x_t|igs|iges|x_b|xmt_txt|xmt_bin|prt|sldprt|par|psm)$/i
const MODEL_SQL = '\\.(stp|step|x_t|igs|iges|x_b|xmt_txt|xmt_bin|prt|sldprt|par|psm)$'
const MAX_MODEL_BYTES = 20 * 1024 * 1024
const hasModel = sql`(${drawingRevisions.modelFilePath} ~* ${MODEL_SQL} or ${drawingRevisions.filePath} ~* ${MODEL_SQL})`

export const listColumns = {
  drawingNo: drawings.drawingNo, title: drawings.title, revision: drawingRevisions.revision, createdAt: drawingRevisions.createdAt,
  'item.code': items.code,
}

export async function listModels({ search, page = 1, pageSize = 20 }: { search?: string; page?: number; pageSize?: number }, tq: TableQuery) {
  const term = search ? `%${search}%` : null
  const where = tq.whereWith(and(
    hasModel,
    term ? or(ilike(drawings.drawingNo, term), ilike(drawings.title, term), ilike(items.code, term), ilike(items.name, term)) : undefined,
  ))
  const current = and(eq(drawingRevisions.drawingId, drawings.id), eq(drawingRevisions.isCurrent, true))
  const rows = await db.select({
    revId: drawingRevisions.id, drawingNo: drawings.drawingNo, title: drawings.title, revision: drawingRevisions.revision,
    createdAt: drawingRevisions.createdAt, itemCode: items.code, itemName: items.name,
  }).from(drawings).innerJoin(drawingRevisions, current).leftJoin(items, eq(drawings.itemId, items.id))
    .where(where).orderBy(...tq.orderBy(desc(drawingRevisions.createdAt))).limit(pageSize).offset((page - 1) * pageSize)
  const [{ total }] = await db.select({ total: count() }).from(drawings)
    .innerJoin(drawingRevisions, current).leftJoin(items, eq(drawings.itemId, items.id)).where(where)
  return { items: rows, total: Number(total), page, pageSize }
}

async function findModel(revId: string) {
  const [rev] = await db.select({
    revId: drawingRevisions.id, revision: drawingRevisions.revision, filePath: drawingRevisions.filePath, modelFilePath: drawingRevisions.modelFilePath,
    drawingNo: drawings.drawingNo, title: drawings.title, itemId: drawings.itemId, itemCode: items.code, itemName: items.name,
  }).from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
    .leftJoin(items, eq(drawings.itemId, items.id)).where(eq(drawingRevisions.id, revId)).limit(1)
  if (!rev) throw new AppError('Model not found', 404)
  const { filePath, modelFilePath, ...model } = rev
  const file = [modelFilePath, filePath].find((p): p is string => !!p && MODEL_FILE.test(p))
  if (!file) throw new AppError('This drawing has no 3D model CAM can read (STEP, IGES, Parasolid .x_t / .x_b, NX .prt, SolidWorks .sldprt or Solid Edge .par)', 404)
  return { model, file }
}

/** The 3D model CAM can read for an item: the primary drawing's first, from its current revisions */
export async function itemModelRevision(itemId: string): Promise<{ revId: string; drawingNo: string } | null> {
  const rows = await db.select({
    revId: drawingRevisions.id, drawingNo: drawings.drawingNo, isPrimary: drawings.isPrimary,
    model: drawingRevisions.modelFilePath, file: drawingRevisions.filePath,
  }).from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
    .where(and(eq(drawings.itemId, itemId), eq(drawingRevisions.isCurrent, true)))
  const usable = rows.filter(r => [r.model, r.file].some(p => !!p && MODEL_FILE.test(p) && fs.existsSync(p)))
  usable.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
  return usable[0] ? { revId: usable[0].revId, drawingNo: usable[0].drawingNo } : null
}

/** The item's route as it is now, for choosing which step gets a time */
async function routeOf(itemId: string) {
  return db.select({
    id: routingOperations.id, sequence: routingOperations.sequence, operationName: operations.name, operationType: operations.operationType,
    machineType: routingOperations.machineType, cycleTimeMin: routingOperations.cycleTimeMin,
    workType: routingOperations.workType, isExternal: routingOperations.isExternal,
  }).from(routingOperations)
    .innerJoin(itemRoutings, eq(routingOperations.routingId, itemRoutings.id))
    .leftJoin(operations, eq(routingOperations.operationId, operations.id))
    .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true)))
    .orderBy(asc(routingOperations.sequence))
}

export async function openModel(revId: string) {
  const { model } = await findModel(revId)
  return { model, route: model.itemId ? await routeOf(model.itemId) : [] }
}

/** The diameters of the model that the item's drawing gives a tolerance for: aim at the middle of it */
async function drawingTargets(itemId: string, part: PartFeatures) {
  const rev = await findPrimaryRevision(db, itemId)
  if (!rev) return null
  const dims = (await db.select({
    balloonNo: drawingDimensions.balloonNo, name: drawingDimensions.dimensionName, nominal: drawingDimensions.nominalValue,
    upper: drawingDimensions.upperLimit, lower: drawingDimensions.lowerLimit, kind: drawingDimensions.featureKind,
  }).from(drawingDimensions).where(and(eq(drawingDimensions.revisionId, rev.id), eq(drawingDimensions.dimensionType, 'DIAMETER'))))
    .map(d => ({ ...d, nominal: Number.parseFloat(d.nominal ?? ''), upper: Number.parseFloat(d.upper ?? ''), lower: Number.parseFloat(d.lower ?? '') }))
    .filter(d => Number.isFinite(d.nominal))
  const matched: Matched[] = []
  for (const { dia, bore } of straightDias(part)) {
    const d = dims.find(x => Math.abs(x.nominal - dia) <= 0.05 && x.kind !== (bore ? 'EXTERNAL' : 'INTERNAL'))
    if (!d || !Number.isFinite(d.upper) || !Number.isFinite(d.lower)) continue
    matched.push({ dia, aim: round3((d.upper + d.lower) / 2), balloonNo: d.balloonNo, name: d.name, bore, from: 'DRAWING' })
  }
  return { matched, drawing: `drawing ${rev.drawingNo} rev ${rev.revision}` }
}

/**
 * The model file, STEP, IGES or Parasolid, read into faces. In an assembly file the part and the fixture bodies are the ones
 * saved for this revision (Assembly screen); `choice` looks at another choice without saving it.
 */
export async function readModel(revId: string, choice?: Partial<AssemblyChoice>) {
  const { model, file } = await findModel(revId)
  if (!fs.existsSync(file)) throw new AppError('The model file is missing — upload it again', 404)
  // A native part file also carries previews and light-weight copies: only its solid is read, so it may be larger
  const native = isParasolidNative(file)
  const size = (await fs.promises.stat(file)).size
  if (size > (native ? MAX_NATIVE_BYTES : MAX_MODEL_BYTES)) {
    throw new AppError(`This model is over ${native ? 150 : 20} MB. Export only the one part, then upload it again.`, 422)
  }

  // What the model or the settings cannot give is said in plain words, not as a server fault
  const explain = <T>(work: () => T): T => {
    try { return work() } catch (err) { throw new AppError((err as Error).message, 422) }
  }
  if (native) {
    const buf = await fs.promises.readFile(file)
    // A native part's PMI is not in its Parasolid copy: only STEP AP242 carries it
    return { model, solid: explain(() => readNativeSolid(buf, file)), explain, format: 'PARASOLID' as const, pmi: (): StepPmi | null => null }
  }
  const text = await fs.promises.readFile(file, 'utf8')
  const saved = choice ? null : await loadAssemblyChoice(revId)
  const pick = { occurrence: choice?.occurrence ?? saved?.occurrence ?? undefined, fixtures: choice?.fixtures ?? saved?.fixtures ?? [] }
  const read = /\.x_t$/i.test(file) ? readParasolidSolid : /\.(igs|iges)$/i.test(file) ? readIgesSolid : (t: string) => readStepSolid(t, pick)
  const solid = explain(() => read(text))
  const format = /\.x_t$/i.test(file) ? 'PARASOLID' as const : /\.(igs|iges)$/i.test(file) ? 'IGES' as const : 'STEP' as const
  // The sizes and tolerances on the model (STEP AP242 semantic PMI), read only when asked for
  let pmiRead: StepPmi | undefined
  const pmi = (): StepPmi | null => {
    if (format !== 'STEP') return null
    // PMI is extra: a file whose PMI cannot be followed still makes code, without it
    try { return (pmiRead ??= readStepPmi(text)) } catch (err) { console.warn('[cam] model PMI not read:', (err as Error).message); return null }
  }
  return { model, solid, explain, format, pmi }
}

/**
 * The model's holes and pockets with the ones added in the model editor after them (the model file is never changed).
 * Everything that makes code reads the part through this, so an added hole is drilled like one of the model.
 */
export async function partWithEdits(revId: string, solid: Solid, explain: <T>(work: () => T) => T) {
  const base = explain(() => findFeatures(solid))
  const edits = await loadEdits(revId)
  const applied = applyEdits(base, edits)
  // Bodies of an assembly that were marked as fixtures: boxes in the machining frame, checked like the ones drawn by hand
  const modelFixtures = fixturesFromModel(solid, base)
  return { part: applied.part, base, edits, added: applied.added, notes: applied.notes, modelFixtures }
}

/** For the 3D view: every face with its surface and outline, and the drawing's sizes to check a picked face against */
const round4 = (n: number) => Math.round(n * 10_000) / 10_000
const xyz4 = (v: number[]) => v.map(round4)
/** One face as the 3D view reads it */
function shapeFace(f: Solid['faces'][number]) {
  // A free-form face is drawn from triangles made here, where its surface is known (coarser than for cutting); one that cannot
  // be trimmed safely says why
  const free = f.kind === 'NURBS' ? meshFaceWhy(f, 0.1) : null
  return {
    kind: f.kind, o: xyz4(f.o), d: xyz4(f.d), R: round4(f.R), r2: round4(f.r2), semi: f.semi, same: f.same,
    // Each loop as one ring of points; an edge's last point is the next one's first
    loops: f.bounds.map(loop => loop.flatMap(edge => edge.pts.slice(0, -1).map(xyz4))),
    ...(free && { tris: free.tris.map(round4), ...(free.why && { refused: free.why }) }),
  }
}

export async function modelShape(revId: string, choice?: Partial<AssemblyChoice>) {
  const { model, solid, explain } = await readModel(revId, choice)
  const round = round4
  const xyz = xyz4
  const faces = solid.faces.map(shapeFace)
  const rev = model.itemId ? await findPrimaryRevision(db, model.itemId) : null
  const dimensions = !rev ? [] : (await db.select({
    balloonNo: drawingDimensions.balloonNo, name: drawingDimensions.dimensionName, type: drawingDimensions.dimensionType,
    nominal: drawingDimensions.nominalValue, upper: drawingDimensions.upperLimit, lower: drawingDimensions.lowerLimit,
  }).from(drawingDimensions).where(eq(drawingDimensions.revisionId, rev.id)))
  // Where the part's machining frame lies in these coordinates, to put a program's tool path on the model
  const { part, base, edits, added, notes, modelFixtures } = await partWithEdits(revId, solid, explain)
  const frame = { turned: part.turned, o: xyz(part.frame.o), d: xyz(part.frame.d), u: xyz(part.frame.u), v: xyz(part.frame.v), zMin: round(part.zMin), zMax: round(part.zMax) }
  const addedTo = new Set(added.map(a => a.to))
  return {
    faces, frame, freeform: solid.freeform, unitNote: solid.unitNote,
    drawing: rev ? `${rev.drawingNo} rev ${rev.revision}` : null, dimensions,
    features: modelFeatures(part, solid).map(f => addedTo.has(f.id) ? { ...f, added: true as const, label: `${f.label} (added)` } : f),
    // The model editor's overlay: the stock, the fixtures and the marks, to draw and to use in the simulator
    edits: editsView(base, edits, added, notes, modelFixtures),
    // The fixture bodies of an assembly, drawn like the part's faces (same frame)
    fixtureFaces: (solid.fixtureFaces ?? []).map(shapeFace),
    assembly: solid.assembly ?? null,
  }
}

/** The programs for operations chosen by hand on the model; changes nothing */
export async function generateByHand(revId: string, input: ManualInput) {
  const { model, solid, explain } = await readModel(revId)
  const { part } = await partWithEdits(revId, solid, explain)
  // Haas, Mitsubishi and Heidenhain code is made from the Fanuc text (post.ts / dialects.ts); a refusal is said in plain words
  const mill = { ...input.mill, dialect: generationDialect(input.mill.dialect) }
  return explain(() => {
    // Switched-off operations stay in the saved list but are not cut
    const active = input.operations.filter(o => !o.suppressed)
    if (!active.length) throw new Error('Every operation in the list is switched off. Switch at least one on to make code.')
    checkDialect(active, input.mill.dialect)
    const made = annotatePrograms(manualPrograms(part, active, mill, model.drawingNo, input.zero), mill, input.toolLife)
    return { programs: styledPrograms(made.programs, input.style, { drawingNo: model.drawingNo, dialect: input.mill.dialect, fanucStd: input.fanucStd }), toolUse: made.toolUse }
  })
}

/** An operation list proposed from the model's holes and pockets and the tool library; changes nothing */
export async function proposeByLibrary(revId: string, input: ProposeInput) {
  const { solid, explain } = await readModel(revId)
  const { part } = await partWithEdits(revId, solid, explain)
  const num = (v: string | null) => (v === null ? null : Number(v))
  const rows = await listTools({ kinds: ['DRILL', 'END_MILL', 'TAP', 'CHAMFER_MILL'] })
  const library: LibraryEntry[] = rows.map(r => ({
    id: r.id, code: r.code, name: r.name, toolNumber: r.toolNumber, lifeMinutes: r.lifeMinutes, notes: r.notes,
    tool: {
      kind: r.kind, diameterMm: num(r.diameterMm), flutes: r.flutes, cornerRadiusMm: num(r.cornerRadiusMm), tipDiameterMm: num(r.tipDiameterMm),
      stickOutMm: num(r.stickOutMm), holder: r.holderName ? { name: r.holderName, gaugeLengthMm: null, diameterMm: null, maxRpm: r.holderMaxRpm } : null,
      cuttingData: (r.cuttingData as CuttingRow[]) ?? [],
    },
  }))
  const proposal = explain(() => proposeOperations({
    part, library, featureIds: input.features, callouts: input.callouts, materialGroup: input.materialGroup,
    reservedToolNos: input.reservedToolNos, edgeBreakMm: input.edgeBreakMm, machineMaxRpm: input.machineMaxRpm,
  }))
  return { ...proposal, libraryTools: library.length }
}

/** The holder assumed for the side clampings' clearance check: Ø40, tool 50 mm out of it */
export const SIDE_HOLDER = { holderDia: 40, stickOut: 50 }

export interface GenerateOptions {
  /** Also make one more 3-axis clamping per side of the part (holes and pockets square to its axis), when this says so */
  sides?: (part: PartFeatures) => boolean
}

/**
 * Automatic lathe and VMC code from the model. `settings` may be a function of the part, so the routing planner can
 * choose stock, threads and taps from what the model holds without reading the file twice.
 */
export async function generate(revId: string, settings: GenerateInput | ((part: PartFeatures) => GenerateInput), plan?: LathePlan, opts: GenerateOptions = {}) {
  const { model, solid, explain, pmi } = await readModel(revId)
  const { part } = await partWithEdits(revId, solid, explain)
  const input = typeof settings === 'function' ? settings(part) : settings
  const drawing = input.useDrawingTolerance && model.itemId ? await drawingTargets(model.itemId, part) : null
  const tolerance = input.useDrawingTolerance && part.turned ? toleranceTargets(part, drawing, pmi()) : null
  const targets = tolerance?.targets ?? { outer: new Map(), inner: new Map() }
  const setups = part.turned ? explain(() => lathePrograms(part, input.lathe, targets, model.drawingNo, plan)) : []
  const mill = { ...input.mill, dialect: generationDialect(input.mill.dialect) }
  const drill = explain(() => drillPrograms(part.holes, mill, model.drawingNo, part.pockets, part.turned ? undefined : part.extent, part.turned ? part.maxDia / 2 : 0))
  // The sides of the part as more 3-axis clampings; a model whose clearance cannot be checked is said, not refused
  let sides: ReturnType<typeof reclampSetups> | null = null
  if (opts.sides?.(part)) {
    try { sides = reclampSetups(solid, part, { mill, ...SIDE_HOLDER }, model.drawingNo) } catch (err) { sides = { setups: [], warnings: [`The sides of the part are not programmed: ${(err as Error).message}`] } }
  }
  const sidePrograms = (sides?.setups ?? []).flatMap(c => (c.program ? [{ ...c.program, time: readCodeTime(c.program.code, mill.safeZ) }] : []))
  // Styled in one list, so the shop style numbers the side programs after the others
  const millStyled = explain(() => styledPrograms([...drill.map(p => ({ ...p, time: readCodeTime(p.code, mill.safeZ) })), ...sidePrograms], input.style, { drawingNo: model.drawingNo, dialect: input.mill.dialect, fanucStd: input.fanucStd }))
  let nextSide = drill.length
  return {
    part: {
      turned: part.turned, length: round3(part.length), maxDia: round3(part.maxDia), holes: part.holes, pockets: part.pockets.length,
      warnings: part.warnings, unitNote: solid.unitNote,
      // The diameters a thread can be chosen for
      diameters: part.turned ? levelDiameters(part).map(d => ({ dia: d.dia, internal: d.internal, length: round3(d.z2 - d.z1) })) : [],
    },
    setups: explain(() => styledPrograms(setups.map(p => ({ ...p, time: readLatheTime(p.code) })), input.style, { drawingNo: model.drawingNo, lathe: input.lathe.controller })),
    drill: millStyled.slice(0, drill.length),
    sides: sides && {
      warnings: sides.warnings,
      setups: sides.setups.map(c => ({
        id: c.id, label: c.label, clamping: c.clamping, zero: c.zero, holes: c.holes.map(h => h.dia), pockets: c.pockets, refused: c.refused,
        program: c.program ? millStyled[nextSide++] : null,
      })),
    },
    tolerance: tolerance && { drawing: tolerance.drawing, matched: tolerance.matched, unmatched: tolerance.unmatched, notes: tolerance.notes },
  }
}

export async function addToRoute(revId: string, { steps }: RouteInput, userId: string) {
  const { model } = await findModel(revId)
  const itemId = model.itemId
  if (!itemId) throw new AppError('This model is not linked to an item. Link it under Engineering → Drawings first.', 422)

  await db.transaction(async (tx) => {
    const routingId = await ensureItemRouting(tx, itemId, userId)
    const current = await tx.select({
      id: routingOperations.id, sequence: routingOperations.sequence, workType: routingOperations.workType,
      isExternal: routingOperations.isExternal, operationType: operations.operationType, cycleTimeMin: routingOperations.cycleTimeMin,
    }).from(routingOperations).leftJoin(operations, eq(routingOperations.operationId, operations.id))
      .where(eq(routingOperations.routingId, routingId)).orderBy(asc(routingOperations.sequence))

    for (const step of steps.filter(s => s.stepId)) {
      const found = current.find(c => c.id === step.stepId)
      if (!found) throw new AppError('That step is not in this item\'s route any more. Reload and try again.', 409)
      if (workTypeOf(found, found.operationType) !== 'MACHINE') throw new AppError(`Step ${found.sequence} is not a machine step`, 422)
      await tx.update(routingOperations).set({ cycleTimeMin: String(step.cycleTimeMin) }).where(eq(routingOperations.id, found.id))
    }

    const fresh = steps.filter(s => !s.stepId)
    if (fresh.length) {
      // New machining goes before the first inspection step, else at the end; steps before it keep their numbers
      const inspection = current.find(c => c.operationType === 'INSPECTION' || c.operationType === 'QUALITY_CHECK')
      const first = inspection?.sequence ?? (current.at(-1)?.sequence ?? 0) + 1
      if (inspection) {
        await tx.update(routingOperations).set({ sequence: sql`${routingOperations.sequence} + ${fresh.length}` })
          .where(and(eq(routingOperations.routingId, routingId), gte(routingOperations.sequence, first)))
      }
      for (const [i, step] of fresh.entries()) {
        const [op] = await tx.select({ id: operations.id, operationType: operations.operationType }).from(operations).where(eq(operations.id, step.operationId!)).limit(1)
        if (!op) throw new AppError('Operation not found', 404)
        if (workTypeOf({}, op.operationType) !== 'MACHINE') throw new AppError('Choose a machining operation for a CAM setup', 422)
        await assertMachineType(tx, step.machineType)
        await tx.insert(routingOperations).values(stepFieldsFor('MACHINE', {
          routingId, sequence: first + i, operationId: op.id, machineType: step.machineType ?? null,
          cycleTimeMin: String(step.cycleTimeMin), notes: step.notes ?? null,
        }))
      }
    }
    // A changed route must be approved again
    await markRoutingEdited(tx, routingId)
    await writeAudit(tx, {
      userId, action: 'CAM_ROUTE_UPDATE', entityType: 'routing', entityId: routingId,
      oldValues: { steps: current.map(c => ({ sequence: c.sequence, cycleTimeMin: c.cycleTimeMin })) },
      newValues: { model: model.drawingNo, changes: steps },
    })
    // The programmer's draft of this item remembers that its operations are now in the routing
    await markDraftSent(tx, itemId, revId, steps.length)
  })
  return routeOf(itemId)
}

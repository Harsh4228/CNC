// Step 6 — a won chat quote becomes a real item (docs/chat-quotes.md).
// The quote part (Quick Quote) is converted exactly as Sales → Quote items does it (convertQuickQuote: customer, item
// with the next code, DRAFT routing from its steps). Then, best effort and each part on its own:
//   - the requester's 2D drawing (and 3D model) is COPIED into the item's drawings as revision A (or the revision read
//     from the drawing) — the request keeps its own files — with the dimensions the engineer approved on the request;
//   - the tools of the approved routing plan that the shop has in its tool master are put on the routing steps.
// Tools the master does not have are never created here: they come back as a list for the toolroom to add.
// What could not be done is said in `notes` — the item itself is made either way.
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  chatQuoteFiles, chatQuoteRequests, cuttingInserts, dimensionTypeEnum, drawingDimensions, drawingRevisions, drawings,
  itemRoutings, items, operationTools, operations, quickQuotes, routingOperations, tools, vendors,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { tenantUploadDir } from '@/platform/uploads'
import { assertStorageQuota, trackStorageDelta } from '@/platform/limits'
import { convertQuickQuote, type ConvertInput } from '@/modules/sales/quickQuotes'
import { syncItemPrimary } from '@/modules/engineering/drawingLinks'
import { followPrimaryRevision } from '@/modules/master/revisionRoutings'
import type { ChatQuotePlan, ChatQuoteReading, PlanTool } from './types'

type RequestRow = typeof chatQuoteRequests.$inferSelect
type DimensionType = (typeof dimensionTypeEnum.enumValues)[number]

const cut = (v: unknown, max: number): string | null => {
  const s = v === null || v === undefined ? '' : String(v).trim()
  return s ? s.slice(0, max) : null
}

// ── Pure rules (tests/chatQuotesConvert.test.ts) ─────────────────────────────────────────────────────────────────

/** 3D model files a drawing revision takes (engineering drawing.controller MODEL_EXTENSIONS, as far as chat sends them) */
export const MODEL_EXTENSIONS = ['.step', '.stp', '.igs', '.iges', '.stl', '.x_t', '.x_b', '.sldprt', '.prt', '.ipt']

/**
 * The drawing number for the item's drawing: the one read from the drawing (engineer-corrected), else the customer's
 * part number, else the quote part's drawing / part number, else the chat request number — never the item code
 * (the same rule as "new item from drawing").
 */
export const drawingNumberFor = (o: { readingNo?: string | null; partNo?: string | null; quoteDrawingNo?: string | null; quotePartNo?: string | null; requestNo: string }): string =>
  cut(o.readingNo, 100) ?? cut(o.partNo, 100) ?? cut(o.quoteDrawingNo, 100) ?? cut(o.quotePartNo, 100) ?? o.requestNo.slice(0, 100)

const DIMENSION_TYPES = new Set<string>(dimensionTypeEnum.enumValues)
const LIMIT_TYPES = new Set(['BILATERAL', 'MIN', 'MAX', 'REF', 'BASIC'])

/**
 * The approved reading's dimensions as drawing_dimensions rows. The engineer approved each value on the request
 * (Approve drawing), so the rows carry that approval as their verification; the drawing revision itself is left for
 * Engineering to approve as for any item.
 */
export const dimensionRows = (reading: Pick<ChatQuoteReading, 'source' | 'dimensions'>, revisionId: string, approval: { at: Date; by: string | null }) =>
  (Array.isArray(reading.dimensions) ? reading.dimensions : []).map((d) => {
    const type = String(d.dimensionType ?? '').toUpperCase()
    const limit = String(d.limitType ?? '').toUpperCase()
    return {
      revisionId,
      balloonNo: cut(d.balloonNo, 10),
      dimensionName: cut(d.dimensionName, 100) ?? 'Unnamed',
      featureDescription: cut(d.featureDescription, 300),
      dimensionType: (DIMENSION_TYPES.has(type) ? type : 'OTHER') as DimensionType,
      quantity: Math.max(1, Math.floor(Number(d.quantity) || 1)),
      nominalValue: cut(d.nominalValue, 100),
      toleranceText: cut(d.toleranceText, 60),
      limitType: LIMIT_TYPES.has(limit) ? limit : null,
      upperLimit: cut(d.upperLimit, 40),
      lowerLimit: cut(d.lowerLimit, 40),
      unit: cut(d.unit, 20) ?? 'mm',
      gdtSymbol: cut(d.gdtSymbol, 20),
      datumReference: cut(d.datumReference, 20),
      surfaceFinishRa: cut(d.surfaceFinishRa, 20),
      isCritical: d.isCritical === true,
      measuringInstrument: cut(d.measuringInstrument, 200),
      // AI and reused readings are AI rows; a reading typed by the engineer is a manual one
      source: reading.source === 'MANUAL' ? 'MANUAL' : 'AI',
      verifiedAt: approval.at,
      verifiedBy: approval.by,
    }
  })

export interface RoutingStep { id: string; sequence: number; name: string }

/**
 * Which routing step each plan step became: by name first (Convert names the operation after the quote part's step),
 * then — when both have the same number of steps — the ones left by position. null = not found.
 */
export const matchPlanSteps = (planSteps: { sequence: number; name: string }[], routing: RoutingStep[]): (string | null)[] => {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
  const ops = [...routing].sort((a, b) => a.sequence - b.sequence)
  const order = planSteps.map((p, i) => ({ p, i })).sort((a, b) => a.p.sequence - b.p.sequence)
  const out: (string | null)[] = planSteps.map(() => null)
  const used = new Set<string>()
  for (const { p, i } of order) {
    const hit = ops.find((o) => !used.has(o.id) && norm(o.name) === norm(p.name))
    if (hit) { out[i] = hit.id; used.add(hit.id) }
  }
  if (ops.length === planSteps.length) {
    order.forEach(({ i }, pos) => {
      const op = ops[pos]
      if (!out[i] && !used.has(op.id)) { out[i] = op.id; used.add(op.id) }
    })
  }
  return out
}

/** A tool of the plan the shop must add itself (or put on the routing by hand) */
export interface ToolroomTool {
  /** "10 · Turning": the plan step it is for */
  step: string
  name: string
  toolType: string
  specification: string | null
  toolCode: string | null
  insertCode: string | null
  insertGrade: string | null
  quantity: number
  /**
   * NO_CODE: the plan has no tool master code for it · TOOL_NOT_IN_MASTER: the code is not an active tool in the
   * master · INSERT_NOT_IN_MASTER: the tool was put on the step, its insert is not in the insert master ·
   * STEP_NOT_FOUND: the tool is in the master but its step is not in the routing (add it there by hand)
   */
  reason: 'NO_CODE' | 'TOOL_NOT_IN_MASTER' | 'INSERT_NOT_IN_MASTER' | 'STEP_NOT_FOUND'
}

/** A tool to put on a routing step (operation_tools) */
export interface ToolLink {
  routingOperationId: string
  toolId: string
  insertId: string | null
  quantity: number
  /** With an insert: pieces one edge makes; without: pieces one tool makes (null = the tool master's life) */
  expectedLifePieces: number | null
  insertGrade: string | null
}

const lower = (v: string | null | undefined) => (v ?? '').trim().toLowerCase()
const positiveInt = (v: unknown) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? n : null }

/** The codes the plan names (lower case), to look them up in the masters */
export const planCodes = (plan: ChatQuotePlan | null) => {
  const steps = Array.isArray(plan?.steps) ? plan!.steps : []
  const all = steps.flatMap((s) => (Array.isArray(s.tools) ? s.tools : []))
  return {
    tools: [...new Set(all.map((t) => lower(t.toolCode)).filter(Boolean))],
    inserts: [...new Set(all.map((t) => lower(t.insertCode)).filter(Boolean))],
  }
}

/**
 * The plan's tools split into what goes on the routing (master tools, with their master insert when it has one) and
 * what the toolroom has to add. `stepIds` = matchPlanSteps (null when no routing is looked at: the toolroom list only).
 * The same tool + insert twice on one step becomes one line with the quantities added.
 */
export const splitPlanTools = (
  plan: ChatQuotePlan | null, toolIds: Map<string, string>, insertIds: Map<string, string>, stepIds: (string | null)[] | null,
) => {
  const links = new Map<string, ToolLink>()
  const toolroom: ToolroomTool[] = []
  const unattached: ToolroomTool[] = []
  const steps = Array.isArray(plan?.steps) ? plan!.steps : []
  steps.forEach((s, i) => {
    for (const t of (Array.isArray(s.tools) ? s.tools : []) as PlanTool[]) {
      const entry = (reason: ToolroomTool['reason']): ToolroomTool => ({
        step: `${s.sequence} · ${s.name}`, name: String(t.name ?? ''), toolType: String(t.toolType ?? ''), specification: t.specification ?? null,
        toolCode: cut(t.toolCode, 50), insertCode: cut(t.insertCode, 100), insertGrade: cut(t.insertGrade, 100),
        quantity: positiveInt(t.quantity) ?? 1, reason,
      })
      if (!lower(t.toolCode)) { toolroom.push(entry('NO_CODE')); continue }
      const toolId = toolIds.get(lower(t.toolCode))
      if (!toolId) { toolroom.push(entry('TOOL_NOT_IN_MASTER')); continue }
      const insertId = lower(t.insertCode) ? insertIds.get(lower(t.insertCode)) ?? null : null
      if (lower(t.insertCode) && !insertId) toolroom.push(entry('INSERT_NOT_IN_MASTER'))
      if (!stepIds) continue
      const opId = stepIds[i] ?? null
      if (!opId) { unattached.push(entry('STEP_NOT_FOUND')); continue }
      const key = `${opId}|${toolId}|${insertId ?? ''}`
      const had = links.get(key)
      if (had) { had.quantity += positiveInt(t.quantity) ?? 1; continue }
      links.set(key, {
        routingOperationId: opId, toolId, insertId, quantity: positiveInt(t.quantity) ?? 1,
        expectedLifePieces: insertId ? positiveInt(t.piecesPerEdge) : positiveInt(t.lifePieces),
        insertGrade: cut(t.insertGrade, 100),
      })
    }
  })
  return { links: [...links.values()], toolroom, unattached }
}

// ── With the database ────────────────────────────────────────────────────────────────────────────────────────────

const requestRow = async (id: string): Promise<RequestRow> => {
  const [r] = await db.select().from(chatQuoteRequests).where(eq(chatQuoteRequests.id, id)).limit(1)
  if (!r) throw new AppError('Quote request not found', 404)
  return r
}

/** Master tool / insert ids by lower-case code (active tools that are not rejected; active inserts) */
const masterIds = async (plan: ChatQuotePlan | null) => {
  const codes = planCodes(plan)
  const none: { id: string; code: string }[] = []
  const [toolRows, insertRows] = await Promise.all([
    codes.tools.length
      ? db.select({ id: tools.id, code: tools.code }).from(tools)
        .where(and(inArray(sql`lower(${tools.code})`, codes.tools), eq(tools.isActive, true), isNull(tools.rejectedAt)))
      : none,
    codes.inserts.length
      ? db.select({ id: cuttingInserts.id, code: cuttingInserts.code }).from(cuttingInserts)
        .where(and(inArray(sql`lower(${cuttingInserts.code})`, codes.inserts), eq(cuttingInserts.isActive, true)))
      : none,
  ])
  return {
    toolIds: new Map(toolRows.map((t) => [lower(t.code), t.id])),
    insertIds: new Map(insertRows.map((t) => [lower(t.code), t.id])),
  }
}

/** The newest file of a kind the request still has on disk (inside its own folder) */
const newestFile = async (r: RequestRow, kind: 'DRAWING' | 'MODEL', accept?: (name: string) => boolean) => {
  const rows = await db.select().from(chatQuoteFiles)
    .where(and(eq(chatQuoteFiles.requestId, r.id), eq(chatQuoteFiles.kind, kind))).orderBy(desc(chatQuoteFiles.createdAt))
  return rows.find((f) => (!accept || accept(f.fileName)) && fs.existsSync(f.filePath)) ?? null
}
const isModelFile = (name: string) => MODEL_EXTENSIONS.includes(path.extname(name).toLowerCase())

/** What the Convert card shows: converted already (to which item), or whether it can be, with what it will bring */
export const convertStatus = async (id: string) => {
  const r = await requestRow(id)
  const [q] = r.quickQuoteId
    ? await db.select({
      id: quickQuotes.id, quoteNo: quickQuotes.quoteNo, leadName: quickQuotes.leadName, customerId: quickQuotes.customerId, customerName: vendors.name,
      materialCostPerPiece: quickQuotes.materialCostPerPiece, convertedItemId: quickQuotes.convertedItemId,
      drawingNo: quickQuotes.drawingNo, partNo: quickQuotes.partNo,
    }).from(quickQuotes).leftJoin(vendors, eq(quickQuotes.customerId, vendors.id)).where(eq(quickQuotes.id, r.quickQuoteId)).limit(1)
    : []
  const [item] = q?.convertedItemId
    ? await db.select({ id: items.id, code: items.code, name: items.name }).from(items).where(eq(items.id, q.convertedItemId)).limit(1)
    : []
  const why = item ? null
    : r.status !== 'WON' ? 'Only a quote the requester marked won can become an item.'
      : !q ? 'This request has no quote part (Make quote) — there is nothing to convert.'
        : null
  const [drawing, model] = await Promise.all([newestFile(r, 'DRAWING'), newestFile(r, 'MODEL', isModelFile)])
  const { toolIds, insertIds } = await masterIds(r.plan)
  const approved = r.readingStatus === 'APPROVED' && r.reading ? r.reading.dimensions?.length ?? 0 : 0
  return {
    canConvert: !why && !item,
    why,
    converted: item ? { itemId: item.id, itemCode: item.code, itemName: item.name } : null,
    quote: q ? { id: q.id, quoteNo: q.quoteNo, leadName: q.leadName, customerId: q.customerId, customerName: q.customerName } : null,
    // What the requester chose in CellMate (job work = the customer sends the material); older requests: material
    // priced on the quote → we buy it (in-house), none → job work
    suggestedItemType: (r.supply === 'JOB_WORK' ? 'JOB_WORK' : q && Number(q.materialCostPerPiece) > 0 ? 'IN_HOUSE' : r.supply === 'WITH_MATERIAL' && r.plan ? 'IN_HOUSE' : 'JOB_WORK') as ConvertInput['itemType'],
    brings: {
      drawing: drawing?.fileName ?? null,
      model: model?.fileName ?? null,
      drawingNo: drawingNumberFor({ readingNo: r.reading?.drawingNo, partNo: r.partNo, quoteDrawingNo: q?.drawingNo, quotePartNo: q?.partNo, requestNo: r.requestNo }),
      approvedDimensions: approved,
      planSteps: Array.isArray(r.plan?.steps) ? r.plan!.steps.length : 0,
    },
    // Tools of the plan the masters do not have now (drops off as the toolroom adds them)
    toolroom: splitPlanTools(r.plan, toolIds, insertIds, null).toolroom,
  }
}

export interface DrawingAttached { drawingId: string; drawingNo: string; revision: string; dimensions: number; model: boolean; modelOnly: boolean }

/** Copies a request file into the company's upload folder (a new name; the request keeps its own) */
const copyIn = async (src: string, copied: string[]) => {
  const target = path.join(tenantUploadDir(), `${crypto.randomUUID()}${path.extname(src).toLowerCase()}`)
  await fs.promises.copyFile(src, target, fs.constants.COPYFILE_EXCL)
  copied.push(target)
  return target.replace(/\\/g, '/')
}

/** The drawing (and model) as the item's drawing, revision A or as read, with the approved dimensions */
const attachDrawing = async (r: RequestRow, itemId: string, userId: string | null, notes: string[]): Promise<DrawingAttached | null> => {
  const [drawingFile, model, anyModel] = await Promise.all([newestFile(r, 'DRAWING'), newestFile(r, 'MODEL', isModelFile), newestFile(r, 'MODEL')])
  if (anyModel && !model) {
    notes.push(`The 3D model ${anyModel.fileName} is a kind of file a drawing revision does not take — download it from this request and keep it with the item by hand.`)
  }
  if (!drawingFile && !model) {
    notes.push('The request has no 2D drawing or 3D model to attach — add the drawing on the item.')
    return null
  }
  const [q] = r.quickQuoteId ? await db.select({ drawingNo: quickQuotes.drawingNo, partNo: quickQuotes.partNo }).from(quickQuotes).where(eq(quickQuotes.id, r.quickQuoteId)).limit(1) : []
  const drawingNo = drawingNumberFor({ readingNo: r.reading?.drawingNo, partNo: r.partNo, quoteDrawingNo: q?.drawingNo, quotePartNo: q?.partNo, requestNo: r.requestNo })
  const [taken] = await db.select({ id: drawings.id }).from(drawings).where(eq(drawings.drawingNo, drawingNo)).limit(1)
  if (taken) {
    notes.push(`Drawing ${drawingNo} already exists in Engineering → Drawings, so the requester's drawing was not attached. Upload it as a revision of that drawing, or attach it to the item by hand.`)
    return null
  }
  const bytes = (drawingFile?.sizeBytes ?? 0) + (model?.sizeBytes ?? 0)
  assertStorageQuota(bytes)
  const copied: string[] = []
  try {
    const mainPath = await copyIn((drawingFile ?? model)!.filePath, copied)
    const modelPath = drawingFile && model ? await copyIn(model.filePath, copied) : null
    const revision = cut(r.reading?.drawingRevision, 20) ?? 'A'
    // Dimensions only from a reading the engineer approved
    const reading = r.readingStatus === 'APPROVED' && drawingFile ? r.reading : null
    const out = await db.transaction(async (tx) => {
      const [d] = await tx.insert(drawings).values({
        itemId, drawingNo, title: cut(r.partName, 300), drawingType: drawingFile ? 'PART' : 'MODEL_3D', currentRevision: revision,
      }).returning({ id: drawings.id })
      const [rev] = await tx.insert(drawingRevisions).values({
        drawingId: d.id, revision, filePath: mainPath, modelFilePath: modelPath, isCurrent: true,
        receivedDate: r.createdAt, changeNotes: `Received through CellMate, chat quote ${r.requestNo}`.slice(0, 500),
      }).returning({ id: drawingRevisions.id })
      const rows = reading ? dimensionRows(reading, rev.id, { at: r.drawingApprovedAt ?? new Date(), by: r.drawingApprovedBy ?? userId }) : []
      if (rows.length) await tx.insert(drawingDimensions).values(rows)
      // The item's primary drawing (a 3D model alone never is); the draft routing from Convert becomes this revision's
      await syncItemPrimary(tx, itemId, drawingFile ? d.id : undefined)
      await followPrimaryRevision(tx, itemId, userId)
      return { drawingId: d.id, drawingNo, revision, dimensions: rows.length, model: !!modelPath || !drawingFile, modelOnly: !drawingFile }
    })
    await trackStorageDelta(bytes)
    if (drawingFile && r.readingStatus !== 'APPROVED') notes.push('The drawing reading was not approved on this request, so no dimensions were copied — read or enter them on the item\'s drawing.')
    return out
  } catch (err) {
    for (const f of copied) await fs.promises.unlink(f).catch(() => { /* already gone */ })
    throw err
  }
}

/** The plan's master tools on the item's routing steps; the rest listed for the toolroom */
const attachTools = async (r: RequestRow, itemId: string) => {
  const plan = r.plan
  const { toolIds, insertIds } = await masterIds(plan)
  const [routing] = await db.select({ id: itemRoutings.id }).from(itemRoutings)
    .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true))).limit(1)
  const steps: RoutingStep[] = routing
    ? await db.select({ id: routingOperations.id, sequence: routingOperations.sequence, name: operations.name })
      .from(routingOperations).innerJoin(operations, eq(routingOperations.operationId, operations.id))
      .where(eq(routingOperations.routingId, routing.id)).orderBy(asc(routingOperations.sequence))
    : []
  const split = splitPlanTools(plan, toolIds, insertIds, matchPlanSteps(Array.isArray(plan?.steps) ? plan!.steps : [], steps))
  if (split.links.length) {
    await db.transaction(async (tx) => {
      await tx.insert(operationTools).values(split.links.map((l) => ({
        routingOperationId: l.routingOperationId, toolId: l.toolId, insertId: l.insertId, quantity: l.quantity,
        expectedLifePieces: l.expectedLifePieces, insertGrade: l.insertGrade,
      })))
    })
  }
  return { linked: split.links.length, toolroom: split.toolroom, unattached: split.unattached }
}

/**
 * Convert: only a request the requester marked won, with its quote part. The item is made by convertQuickQuote
 * (which refuses a second convert — two people pressing at once get one item); drawing and tools follow, each on its
 * own, and what failed is reported, never undone into a lost item.
 */
export const convertRequest = async (id: string, input: ConvertInput, userId: string | null, ip?: string | null) => {
  const r = await requestRow(id)
  if (r.status !== 'WON') throw new AppError('Only a quote the requester marked won can become an item', 409)
  if (!r.quickQuoteId) throw new AppError('This request has no quote part (Make quote) — there is nothing to convert', 409)
  const made = await convertQuickQuote(r.quickQuoteId, input, userId)
  const notes: string[] = []

  let drawing: DrawingAttached | null = null
  try {
    drawing = await attachDrawing(r, made.itemId, userId, notes)
  } catch (err) {
    console.error(`[chat-quotes] convert ${r.requestNo}: attaching the drawing failed:`, err)
    notes.push(`The drawing could not be attached (${err instanceof AppError ? err.message : 'an error on the server'}) — download it from this request and add it on the item.`)
  }

  let tooling: Awaited<ReturnType<typeof attachTools>> = { linked: 0, toolroom: [], unattached: [] }
  if (Array.isArray(r.plan?.steps) && r.plan!.steps.length) {
    try {
      tooling = await attachTools(r, made.itemId)
    } catch (err) {
      console.error(`[chat-quotes] convert ${r.requestNo}: adding the tools failed:`, err)
      notes.push('The tools of the routing plan could not be put on the routing — add them on the item\'s routing.')
    }
  } else {
    notes.push('The request has no routing plan, so no tools were put on the routing.')
  }

  const [item] = await db.select({ name: items.name }).from(items).where(eq(items.id, made.itemId)).limit(1)
  await db.transaction(async (tx) => {
    if (made.customerId) await tx.update(chatQuoteRequests).set({ customerId: made.customerId, updatedAt: new Date() }).where(eq(chatQuoteRequests.id, id))
    await writeAudit(tx, {
      userId, action: 'CHAT_QUOTE_CONVERTED', entityType: 'chat_quote_request', entityId: id, ipAddress: ip,
      newValues: {
        itemId: made.itemId, itemCode: made.itemCode, customerId: made.customerId, itemType: input.itemType,
        drawingNo: drawing?.drawingNo ?? null, dimensions: drawing?.dimensions ?? 0, toolsLinked: tooling.linked,
        toolroom: tooling.toolroom.length, unattached: tooling.unattached.length,
      },
    })
  })

  return {
    itemId: made.itemId, itemCode: made.itemCode, itemName: item?.name ?? r.partName, customerId: made.customerId,
    drawing, toolsLinked: tooling.linked, toolroom: tooling.toolroom, unattached: tooling.unattached, notes,
  }
}

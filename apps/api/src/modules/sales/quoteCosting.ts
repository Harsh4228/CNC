// Quote costing engine: the cost of ONE piece of an item, built from its BOM and active routing.
//   material  = item input weight × raw material price (the full input weight — machining scrap is never
//               deducted, it is the shop's own income) + Σ other BOM lines qty/piece × unit cost
//   machining = Σ per step (cycle + load + unload + measuring min) × machine-TYPE rate ÷ 60 — setup is not costed
//               (the job runs on whichever machine of the type is free, so the type rate is used — machineRates.ts);
//               hand work (inspection, deburring, no machine type) uses the shop labour rate
//   tooling   = Σ per step tool cost × qty ÷ pieces per tool life
//   outsource = Σ external steps: vendor rate per piece, or per kg × item weight
//   scrap %   = rejection history of the item's job cards (enough pieces), else the shop default
// Routing readiness: needs review → error; not approved → estimate (can't be sent); none → machining not costed.
// `gaps`: inputs missing so the price is too LOW (no BOM, no machine rate, no vendor rate…) — the quote shows them
// and asks before sending. `warnings` = gaps + notes that don't lower the price.
import { eq, and, inArray, isNotNull, asc, desc, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  items, itemBom, materials, scrapTypes, itemRoutings, routingOperations, operations, vendors, operationTools, tools,
  drawings, drawingRevisions, jobCards, workOrders, jobTimeLogs, pieceOperations,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { getMachineTypeRates, type MachineTypeRate } from '@/modules/master/machineRates'
import { findPrimaryRevision } from '@/modules/engineering/drawingLinks'
import { getCostingSettings, type CostingSettings } from '@/services/costingSettings'
import { itemScrap, isKg, bomRawMaterial } from '@/modules/master/itemScrap'
import { shopOverhead, type ShopOverhead } from '@/services/shopOverhead'
import type { ItemCostEstimate, MaterialCostLine, OperationCostLine, ToolCostLine } from './sales.types'

import { toolLineCost } from './toolLineCost'
import { stepMachineCost } from './stepMachineCost'
import { cuttingInserts } from '@/db/schema'
const round = (n: number, dp = 4) => Math.round((n + Number.EPSILON) * 10 ** dp) / 10 ** dp
const numOrNull = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))

export interface CostItemOptions {
  qty: number
  /** Pieces per setup; default = qty */
  lotSize?: number | null
  /** Pass when costing several lines so rates / settings are read once */
  typeRates?: MachineTypeRate[]
  settings?: CostingSettings
  overhead?: ShopOverhead
  /** Cost of the routing kept for this drawing revision (each revision keeps its own); default = the active routing */
  revisionId?: string | null
}

/** The item's active routing with its approval / review state. */
export const activeRouting = async (itemId: string) => {
  const [routing] = await db
    .select({
      id: itemRoutings.id, approvedAt: itemRoutings.approvedAt, updatedAt: itemRoutings.updatedAt,
      needsReview: itemRoutings.needsReview, drawingRevisionId: itemRoutings.drawingRevisionId,
    })
    .from(itemRoutings)
    .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true)))
    .limit(1)
  return routing ?? null
}

/** The routing kept for one drawing revision of the item (the active one first, should there be two) */
export const revisionRouting = async (itemId: string, revisionId: string) => {
  const [routing] = await db
    .select({
      id: itemRoutings.id, approvedAt: itemRoutings.approvedAt, updatedAt: itemRoutings.updatedAt,
      needsReview: itemRoutings.needsReview, drawingRevisionId: itemRoutings.drawingRevisionId,
    })
    .from(itemRoutings)
    .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.drawingRevisionId, revisionId)))
    .orderBy(desc(itemRoutings.isActive), desc(itemRoutings.updatedAt))
    .limit(1)
  if (!routing) throw new AppError('No routing is kept for that drawing revision', 404)
  return routing
}

/** Shop-floor actuals per operation of the item: run minutes per piece, setup minutes, rejection. */
const itemActuals = async (itemId: string) => {
  const rows = await db
    .select({
      operationId: jobCards.operationId,
      jobs: sql<string>`count(*)`,
      good: sql<string>`coalesce(sum(${jobCards.goodQty}), 0)`,
      reject: sql<string>`coalesce(sum(${jobCards.rejectQty}), 0)`,
      runMin: sql<string>`coalesce(sum(greatest(extract(epoch from (${jobCards.completedAt} - ${jobCards.startedAt})) / 60 - coalesce(${jobCards.setupTimeActualMin}, 0), 0)), 0)`,
      setupMin: sql<string>`avg(${jobCards.setupTimeActualMin})`,
    })
    .from(jobCards)
    .innerJoin(workOrders, eq(jobCards.woId, workOrders.id))
    .where(and(
      eq(workOrders.itemId, itemId), eq(jobCards.isExternal, false),
      isNotNull(jobCards.startedAt), isNotNull(jobCards.completedAt),
    ))
    .groupBy(jobCards.operationId)
  // Where operators record activity timers, use them: setup = setup + first-piece time per job card,
  // run per piece = loading + cycle + unloading + inspection + deburring ÷ finished pieces
  const timed = await db
    .select({
      operationId: jobCards.operationId,
      setupSec: sql<string>`coalesce(sum(${jobTimeLogs.durationSec}) filter (where ${jobTimeLogs.activity} in ('SETUP', 'FIRST_PIECE')), 0)`,
      runSec: sql<string>`coalesce(sum(${jobTimeLogs.durationSec}) filter (where ${jobTimeLogs.activity} in ('LOADING', 'CYCLE', 'UNLOADING', 'INSPECTION', 'DEBURRING')), 0)`,
      setupJobs: sql<string>`count(distinct ${jobTimeLogs.jobCardId}) filter (where ${jobTimeLogs.activity} in ('SETUP', 'FIRST_PIECE'))`,
    })
    .from(jobTimeLogs)
    .innerJoin(jobCards, eq(jobTimeLogs.jobCardId, jobCards.id))
    .innerJoin(workOrders, eq(jobCards.woId, workOrders.id))
    .where(and(eq(workOrders.itemId, itemId), isNotNull(jobTimeLogs.endedAt)))
    .groupBy(jobCards.operationId)
  const timedPieces = await db
    .select({ operationId: jobCards.operationId, n: sql<string>`count(*)` })
    .from(pieceOperations)
    .innerJoin(jobCards, eq(pieceOperations.jobCardId, jobCards.id))
    .innerJoin(workOrders, eq(jobCards.woId, workOrders.id))
    .where(and(eq(workOrders.itemId, itemId), inArray(pieceOperations.status, ['OK', 'REJECTED'])))
    .groupBy(jobCards.operationId)

  const actuals = rows.map(r => {
    const pieces = Number(r.good) + Number(r.reject)
    const t = timed.find(x => x.operationId === r.operationId)
    const tPieces = Number(timedPieces.find(x => x.operationId === r.operationId)?.n ?? 0)
    const timedCycle = t && tPieces > 0 && Number(t.runSec) > 0 ? round(Number(t.runSec) / 60 / tPieces, 2) : null
    const timedSetup = t && Number(t.setupJobs) > 0 ? round(Number(t.setupSec) / 60 / Number(t.setupJobs), 1) : null
    return {
      operationId: r.operationId,
      jobs: Number(r.jobs),
      pieces,
      rejectRate: pieces > 0 ? Number(r.reject) / pieces : 0,
      cycleMin: timedCycle ?? (pieces > 0 ? round(Number(r.runMin) / pieces, 2) : null),
      setupMin: timedSetup ?? (numOrNull(r.setupMin) === null ? null : round(Number(r.setupMin), 1)),
    }
  })
  return actuals
}

/** Drawing revision the quote is for: the one the routing was built on, else the item's current primary. */
const quotedDrawing = async (itemId: string, routingDrawingRevisionId: string | null) => {
  if (routingDrawingRevisionId) {
    const [rev] = await db
      .select({ id: drawingRevisions.id, revision: drawingRevisions.revision, drawingNo: drawings.drawingNo })
      .from(drawingRevisions)
      .innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
      .where(eq(drawingRevisions.id, routingDrawingRevisionId))
      .limit(1)
    if (rev) return rev
  }
  const primary = await findPrimaryRevision(db, itemId)
  return primary ? { id: primary.id, revision: primary.revision, drawingNo: primary.drawingNo } : null
}

/** Machine types that are really hand work: costed at the labour rate when no machine of the type has a rate */
const HAND_WORK = new Set(['INSPECTION', 'OTHER'])

export const costItem = async (itemId: string, opts: CostItemOptions): Promise<ItemCostEstimate> => {
  const [item] = await db.select({
    id: items.id, code: items.code, itemType: items.itemType, startFrom: items.startFrom, boughtPricePerPiece: items.boughtPricePerPiece, handlingCharge: items.handlingCharge, weightKg: items.weightKg, stockWeightKg: items.stockWeightKg, stockShape: items.stockShape,
    rawMaterialId: items.rawMaterialId, rmCode: materials.code, rmName: materials.name, rmUnit: materials.unit,
    rmUnitCost: materials.unitCost, rmScrapRate: scrapTypes.ratePerKg,
  })
    .from(items).leftJoin(materials, eq(items.rawMaterialId, materials.id)).leftJoin(scrapTypes, eq(materials.scrapTypeId, scrapTypes.id))
    .where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)

  const qty = Math.max(opts.qty || 1, 0.001)
  const lotSize = Math.max(Math.round(opts.lotSize || qty), 1)
  const [typeRates, settings] = await Promise.all([
    opts.typeRates ?? getMachineTypeRates(),
    opts.settings ?? getCostingSettings(),
  ])
  const rateByType = new Map(typeRates.map(r => [r.machineType as string, r]))
  const weightKg = numOrNull(item.weightKg)
  const warnings: string[] = []
  const gaps: string[] = []
  /** A missing input that leaves the price too low */
  const gap = (msg: string) => { gaps.push(msg); warnings.push(msg) }

  // ── Material ──
  const bomRows = await db
    .select({
      materialId: itemBom.materialId, qtyPerPiece: itemBom.quantityPerPiece, unit: itemBom.unit,
      code: materials.code, name: materials.name, unitCost: materials.unitCost,
      materialType: materials.materialType, materialUnit: materials.unit, scrapRate: scrapTypes.ratePerKg,
    })
    .from(itemBom)
    .leftJoin(materials, eq(itemBom.materialId, materials.id))
    .leftJoin(scrapTypes, eq(materials.scrapTypeId, scrapTypes.id))
    .where(eq(itemBom.itemId, itemId))
  const isJobWork = item.itemType === 'JOB_WORK'
  const material: MaterialCostLine[] = []
  const inputKg = numOrNull(item.stockWeightKg)
  // Main raw material: the one picked on the item, else (with an input weight) the BOM's raw material in kg
  // A part bought ready to machine, or the customer's: no bar is cut, so no raw material is charged
  const noBar = isJobWork || item.startFrom === 'BOUGHT' || item.startFrom === 'CUSTOMER'
  const fromBom = !noBar && !item.rawMaterialId && inputKg ? bomRawMaterial(bomRows) : null
  const raw = noBar ? null : item.rawMaterialId
    ? { id: item.rawMaterialId, code: item.rmCode, name: item.rmName, unit: item.rmUnit, unitCost: item.rmUnitCost, scrapRate: item.rmScrapRate }
    : fromBom && { id: fromBom.materialId, code: fromBom.code, name: fromBom.name, unit: fromBom.materialUnit, unitCost: fromBom.unitCost, scrapRate: fromBom.scrapRate }
  // Charged on the full input weight
  if (raw) {
    const unitCost = numOrNull(raw.unitCost)
    if (unitCost === null) gap(`Material ${raw.code ?? ''} has no price (Master → Materials)`)
    if (!inputKg) gap(`Raw material ${raw.code ?? ''} is set but the item has no input weight (Item → Details)`)
    else if (raw.unit && !isKg(raw.unit)) {
      warnings.push(`Material ${raw.code ?? ''} is priced per ${raw.unit}, the input weight is in kg — check the price unit`)
    }
    material.push({
      materialId: raw.id, code: raw.code, name: raw.name, qtyPerPiece: inputKg ?? 0, unit: 'KG',
      unitCost, cost: round((inputKg ?? 0) * (unitCost ?? 0)), fromItemWeight: true,
    })
  }
  if (item.startFrom === 'BOUGHT') {
    const price = numOrNull(item.boughtPricePerPiece)
    if (price === null) gap(`${item.code} starts from a bought part, but it has no purchase price (Item → Details) — material not costed`)
    material.push({
      materialId: item.id, code: item.code, name: 'Bought part (casting / blank)', qtyPerPiece: 1, unit: 'PCS',
      unitCost: price, cost: round(price ?? 0),
    })
  }
  // Job work: the customer supplies the material, so no BOM line is charged (consumables the shop adds go in 'other').
  // A bought part keeps its consumables, but its old raw-material lines are not bar anyone cuts any more.
  const bomToCharge = isJobWork ? [] : item.startFrom === 'BOUGHT' ? bomRows.filter(b => b.materialType !== 'RAW_MATERIAL') : bomRows
  for (const b of bomToCharge) {
    if (raw && b.materialId === raw.id) {
      if (Number(b.qtyPerPiece) !== inputKg) {
        warnings.push(`BOM qty ${Number(b.qtyPerPiece)} ${b.unit} of ${b.code ?? ''} not used — the raw material is costed on the item's input weight (${inputKg} kg)`)
      }
      continue
    }
    const unitCost = numOrNull(b.unitCost)
    if (unitCost === null) gap(`Material ${b.code ?? ''} has no unit cost (Master → Materials)`)
    material.push({
      materialId: b.materialId, code: b.code, name: b.name, qtyPerPiece: Number(b.qtyPerPiece), unit: b.unit,
      unitCost, cost: round(Number(b.qtyPerPiece) * (unitCost ?? 0)),
    })
  }
  const handlingCharge = isJobWork ? numOrNull(item.handlingCharge) : null
  if (isJobWork) {
    if (handlingCharge === null) gap(`Job-work item ${item.code} has no handling charge (Item → Details) — material is the customer's, so only machining is priced`)
    else warnings.push(`Job work: the customer supplies the material — priced on machining + handling charge ${handlingCharge}/pc, no material cost`)
  } else if (!material.length) {
    gap(inputKg
      ? `No raw material — material not costed. Input weight is ${inputKg} kg/pc: pick its raw material on the item (Details)`
      : 'No raw material — pick it with the input weight on the item (Details), or add it to the BOM')
  }
  // Machining scrap (input − finish weight): shown on internal cost screens only, never taken off the price
  const scrap = raw ? itemScrap(inputKg, weightKg, numOrNull(raw.scrapRate)) : null
  const metalScrap = scrap && raw
    ? { ...scrap, inputKg: inputKg!, finishKg: weightKg!, scrapRate: numOrNull(raw.scrapRate), materialId: raw.id, materialName: raw.name }
    : null

  // ── Routing readiness ──
  const routing = opts.revisionId ? await revisionRouting(itemId, opts.revisionId) : await activeRouting(itemId)
  if (routing?.needsReview) {
    throw new AppError(`The routing of ${item.code} needs review (the drawing changed) — update it or mark it reviewed before quoting`, 422)
  }
  if (!routing) gap('No routing — machining not costed')
  else if (!routing.approvedAt) warnings.push('Routing is not approved yet — this is an estimate')

  // ── Operations ──
  const opRows = routing
    ? await db
      .select({
        id: routingOperations.id, sequence: routingOperations.sequence, operationId: routingOperations.operationId,
        machineType: routingOperations.machineType, setupTimeMin: routingOperations.setupTimeMin,
        cycleTimeMin: routingOperations.cycleTimeMin, loadUnloadTimeMin: routingOperations.loadUnloadTimeMin, sentOutside: routingOperations.isExternal,
        unloadTimeMin: routingOperations.unloadTimeMin, measureTimeMin: routingOperations.measureTimeMin, otherCostNote: routingOperations.otherCostNote,
        workType: routingOperations.workType,
        otherCostPerPiece: routingOperations.otherCostPerPiece, machineId: routingOperations.machineId,
        externalRate: routingOperations.externalRate, externalRateUnit: routingOperations.externalRateUnit,
        operationCode: operations.code, operationName: operations.name, vendorName: vendors.name,
      })
      .from(routingOperations)
      .leftJoin(operations, eq(routingOperations.operationId, operations.id))
      .leftJoin(vendors, eq(routingOperations.vendorId, vendors.id))
      .where(eq(routingOperations.routingId, routing.id))
      .orderBy(asc(routingOperations.sequence))
    : []
  if (routing && !opRows.length) gap('Routing has no steps — machining not costed')

  const opIds = opRows.map(o => o.id)
  const toolRows = opIds.length
    ? await db
      .select({
        routingOperationId: operationTools.routingOperationId, toolId: operationTools.toolId,
        quantity: operationTools.quantity, expectedLifePieces: operationTools.expectedLifePieces,
        code: tools.code, name: tools.name, costPerUnit: tools.costPerUnit, totalLife: tools.totalLife, lifeUnit: tools.lifeUnit,
        isConsumable: tools.isConsumable, insertPockets: tools.insertPockets, stepCostPerPiece: operationTools.costPerPiece,
        stepToolPrice: operationTools.toolPrice, stepInsertPrice: operationTools.insertPrice,
        insertId: operationTools.insertId, insertCode: cuttingInserts.code, insertPrice: cuttingInserts.pricePerInsert,
        insertEdges: cuttingInserts.cuttingEdges, insertPiecesPerEdge: cuttingInserts.piecesPerEdge,
      })
      .from(operationTools)
      .leftJoin(tools, eq(operationTools.toolId, tools.id))
      .leftJoin(cuttingInserts, eq(operationTools.insertId, cuttingInserts.id))
      .where(inArray(operationTools.routingOperationId, opIds))
    : []

  const actuals = await itemActuals(itemId)
  const actualByOp = new Map(actuals.map(a => [a.operationId, a]))

  // The ideal item: every setup costed as done in the shop. Only an outside-only step (plating, heat treatment…) is
  // priced by its vendor. A shop setup sent to a vendor for now (Master → Outside work) keeps its shop cost here, so
  // the shop knows what the process costs in-house; its vendor rate is shown beside it.
  const operationLines = opRows.map((r): OperationCostLine => {
    const o = { ...r, isExternal: r.workType === 'OUTSIDE' }
    const label = `Step ${o.sequence} ${o.operationName ?? ''}`.trim()
    const setupMin = Number(o.setupTimeMin ?? 0)
    const cycleMin = Number(o.cycleTimeMin ?? 0)
    const loadUnloadMin = Number(o.loadUnloadTimeMin ?? 0)
    const unloadMin = Number(o.unloadTimeMin ?? 0)
    const measureMin = Number(o.measureTimeMin ?? 0)
    const unit = o.externalRateUnit === 'KG' || o.externalRateUnit === 'PIECE' ? o.externalRateUnit : null
    const externalRate = numOrNull(o.externalRate)

    const stepTypeRate = o.machineType ? rateByType.get(o.machineType) : undefined
    // A setup that runs on one exact machine ("Runs on") is costed at that machine's own rates
    const exact = o.machineId ? stepTypeRate?.machines.find(m => m.id === o.machineId) ?? typeRates.flatMap(t => t.machines).find(m => m.id === o.machineId) : undefined
    const setupRate = o.isExternal ? null : exact?.setupRate ?? stepTypeRate?.setupRate ?? null
    let rate: number | null = null
    let rateSource: OperationCostLine['rateSource'] = null
    let outsourcingCost = 0
    if (o.isExternal) {
      if (externalRate === null) gap(`${label}: outsourced, but no vendor rate (set it on the routing step)`)
      else if (unit === 'KG' && weightKg === null) gap(`${label}: vendor rate is per kg, but the item has no weight`)
      else outsourcingCost = externalRate * (unit === 'KG' ? (weightKg ?? 0) : 1)
    } else if (setupMin || cycleMin || loadUnloadMin || unloadMin || measureMin) {
      const typeRate = o.machineType ? rateByType.get(o.machineType) : undefined
      if (exact && exact.rate > 0) {
        rate = exact.rate
        rateSource = 'MACHINE'
      } else if (typeRate?.rate) {
        rate = typeRate.rate
        rateSource = typeRate.source === 'NONE' ? null : typeRate.source
        if (typeRate.source === 'AVERAGE' && typeRate.machineCount > 1) {
          warnings.push(`${label}: runs on any ${o.machineType} machine — costed at the average of its ${typeRate.machineCount} machines; set Runs on (Routing) to cost it on one machine`)
        }
      } else if (!o.machineType || HAND_WORK.has(o.machineType)) {
        // Inspection, deburring, assembly…: the operator's time at the shop labour rate
        if (settings.labourRatePerHour > 0) {
          rate = settings.labourRatePerHour
          rateSource = 'LABOUR'
        } else gap(`${label}: hand work but no labour rate set (Quote settings) — time not costed`)
      } else {
        gap(typeRate?.machineCount
          ? `${label}: the ${o.machineType} machines have no hour rate yet — enter their costs (Master → Machines) or a fixed ${o.machineType} rate; time not costed`
          : `${label}: no ${o.machineType} machine and no fixed rate — time not costed`)
      }
    }

    // Tool cost per piece: typed on the step, else the tool by its life and the insert by its edges (toolLineCost.ts)
    const toolLines = toolRows.filter(t => t.routingOperationId === o.id).map((t): ToolCostLine => {
      // Typed on the step: the tool's ₹ per piece, the insert's price (over the masters)
      const costPerUnit = numOrNull(t.costPerUnit)
      const insertPrice = numOrNull(t.stepInsertPrice) ?? numOrNull(t.insertPrice)
      const insertEdges = t.insertEdges ?? 1
      const line = toolLineCost({
        quantity: t.quantity,
        stepLife: t.expectedLifePieces,
        typedCostPerPiece: numOrNull(t.stepCostPerPiece),
        toolPerPiece: numOrNull(t.stepToolPrice),
        toolPrice: costPerUnit,
        // The master's life counts only in pieces (a life in hours is not a piece count)
        toolLife: t.lifeUnit === 'PIECES' ? numOrNull(t.totalLife) : null,
        toolWears: t.isConsumable !== false,
        insert: t.insertId ? { price: insertPrice, edges: insertEdges, piecesPerEdge: t.insertPiecesPerEdge, perTool: t.insertPockets } : null,
      })
      if (line.missing.length) gap(`${label}: tool ${t.code ?? ''}${t.insertCode ? ` / insert ${t.insertCode}` : ''} has ${line.missing.join(', ')} — tooling too low`)
      return {
        toolId: t.toolId, code: t.code, name: t.name, quantity: t.quantity, costPerUnit,
        lifePieces: line.lifePieces ? round(line.lifePieces, 1) : null,
        source: line.source,
        costPerPiece: line.costPerPiece,
        ...(t.insertId ? { insert: { code: t.insertCode, price: insertPrice, edges: insertEdges, piecesPerEdge: line.piecesPerEdge, costPerEdge: line.insertCostPerEdge } } : {}),
      }
    })

    const actual = actualByOp.get(o.operationId)
    return {
      routingOperationId: o.id, sequence: o.sequence, operationCode: o.operationCode, operationName: o.operationName,
      machineType: o.machineType, rate, rateSource, ...(setupRate !== null ? { setupRate } : {}), setupMin, cycleMin, loadUnloadMin, unloadMin, measureMin,
      ...(o.isExternal ? { setupCost: 0, setupInfo: 0, cycleCost: 0 } : stepMachineCost({ setupMin, cycleMin, loadUnloadMin, unloadMin, measureMin, rate, setupRate })),
      toolingCost: round(toolLines.reduce((s, t) => s + t.costPerPiece, 0)),
      tools: toolLines,
      isExternal: o.isExternal, vendorName: o.vendorName, externalRate, externalRateUnit: unit,
      ...(r.sentOutside && !o.isExternal ? { sentOutside: true } : {}),
      outsourcingCost: round(outsourcingCost),
      // Other cost typed on the step (₹ / piece): part of the step's cost
      otherCost: round(Number(o.otherCostPerPiece ?? 0)),
      otherCostNote: o.otherCostNote ?? null,
      actual: actual ? { cycleMin: actual.cycleMin, setupMin: actual.setupMin, jobs: actual.jobs, pieces: actual.pieces } : null,
    }
  })

  // ── Scrap: yield over all steps from history, once enough pieces were made ──
  const historyPieces = actuals.reduce((m, a) => Math.max(m, a.pieces), 0)
  const fromHistory = historyPieces >= settings.scrapHistoryMinPieces
  const scrapPct = fromHistory
    ? round((1 - actuals.reduce((y, a) => y * (1 - a.rejectRate), 1)) * 100, 2)
    : settings.defaultScrapPercent

  const drawing = await quotedDrawing(itemId, routing?.drawingRevisionId ?? null)
  if (!drawing) warnings.push('Item has no primary drawing')

  // ── Shop costs (salaries, rent…): already in the machine cost above — every machine that carries shop cost has its
  // share in its hour rate (services/shopOverhead.ts). The shop earns through machine time: no separate overhead.
  const shop = opts.overhead ?? await shopOverhead()
  const overhead = null
  if (shop.monthly <= 0) gap('No shop costs entered (Finance → Shop costs) — machine rates carry no shop cost')
  else if (shop.perMachineHour === null) gap('No active machine carries shop cost (Machine → Carries shop cost) — shop cost not charged')

  const estimate: ItemCostEstimate = {
    materialCost: round(material.reduce((s, m) => s + m.cost, 0)),
    machineCost: round(operationLines.reduce((s, o) => s + o.setupCost + o.cycleCost + (o.otherCost ?? 0), 0)),
    toolingCost: round(operationLines.reduce((s, o) => s + o.toolingCost, 0)),
    outsourcingCost: round(operationLines.reduce((s, o) => s + o.outsourcingCost, 0)),
    handlingCost: round(handlingCharge ?? 0),
    scrapPct: Math.min(scrapPct, 50),
    overheadCost: 0,
    lotSize,
    routingId: routing?.id ?? null,
    isEstimate: !!routing && !routing.approvedAt,
    drawingRevisionId: drawing?.id ?? null,
    drawingNo: drawing?.drawingNo ?? null,
    drawingRevision: drawing?.revision ?? null,
    breakdown: {
      qty, lotSize, weightKg, material, operations: operationLines, metalScrap,
      jobWork: isJobWork ? { handlingCharge } : null,
      scrap: { pct: Math.min(scrapPct, 50), source: fromHistory ? 'HISTORY' : 'DEFAULT', pieces: historyPieces },
      overhead,
      routing: routing ? { id: routing.id, status: routing.approvedAt ? 'APPROVED' : 'DRAFT' } : null,
      warnings,
      gaps,
    },
  }
  return estimate
}

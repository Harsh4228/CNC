// Quality reports of a batch, to print or save as PDF (blank to fill in by hand, or with the readings recorded):
//   - setting approval (F-QA-11) of one setup: the first N trial pieces with the machine settings
//   - in-process inspection piece-wise (F-QA-13) of one setup: every piece, the step's characteristics
//   - final inspection of the batch: every piece, every dimension of the item's drawing
// A setup is a job card once released, else (batch still planned) a step of the item's active routing.
// Setup characteristics come from the setting approval prefill (routing step → tools, linked drawing dimensions with
// limits); the pieces are the batch's numbered pieces (serials) once released, else 1…N.
import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  jobCards, workOrders, productionLots, productionPieces, pieceMeasurements, items, machines, vendors,
  itemRoutings, routingOperations, operations, users, employees,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { settingApprovalPrefill } from './settingApprovalPrefill'
import { itemDrawingDimensions } from './itemDimensions'
import { qualityLetterhead } from './letterhead'

/** More pieces than this on one sheet is a mistake (a batch released in one lot holds at most 5000) */
const MAX_SHEET_PIECES = 5000

export type SheetKind = 'setting' | 'all' | 'final'
export interface SetupRef { jobCardId?: string; routingOperationId?: string }

const num = (v: string | null | undefined) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))

async function loadWorkOrder(woId: string) {
  const [wo] = await db.select({
    id: workOrders.id, woNo: workOrders.woNo, qty: workOrders.qty, lotNo: workOrders.lotNo, status: workOrders.status,
    createdAt: workOrders.createdAt, itemId: items.id, itemCode: items.code, itemName: items.name, partNo: items.customerPartNo,
    material: items.materialSpec, itemDrawingNo: items.drawingNo, customer: vendors.name,
  }).from(workOrders).innerJoin(items, eq(workOrders.itemId, items.id)).leftJoin(vendors, eq(items.customerId, vendors.id))
    .where(eq(workOrders.id, woId)).limit(1)
  if (!wo) throw new AppError('Batch not found', 404)
  return wo
}

/** Setups of the batch in order: its in-house job cards once released, else the item's active routing steps */
export async function workOrderSetups(woId: string) {
  const wo = await loadWorkOrder(woId)
  const cards = await db.select({
    jobCardId: jobCards.id, routingOperationId: jobCards.routingOperationId, sequence: jobCards.sequence, jcNo: jobCards.jcNo,
    operation: operations.name, machineCode: machines.code, isExternal: jobCards.isExternal, workType: jobCards.workType, skippedAt: jobCards.skippedAt,
  }).from(jobCards).leftJoin(operations, eq(jobCards.operationId, operations.id)).leftJoin(machines, eq(jobCards.machineId, machines.id))
    .where(eq(jobCards.woId, woId)).orderBy(asc(jobCards.sequence))
  // Setup reports are for machine setups only (not in-house hand work or outside work)
  const inHouse = cards.filter(c => c.workType === 'MACHINE' && !c.skippedAt)
  if (cards.length) {
    return inHouse.map((c, i) => ({
      setupNo: i + 1, jobCardId: c.jobCardId as string | null, routingOperationId: c.routingOperationId,
      label: `Op ${c.sequence} — ${c.operation ?? 'Operation'}`, jcNo: c.jcNo as string | null, machine: c.machineCode as string | null,
    }))
  }
  const steps = await db.select({ id: routingOperations.id, sequence: routingOperations.sequence, operation: operations.name, machineType: routingOperations.machineType })
    .from(routingOperations).innerJoin(itemRoutings, eq(routingOperations.routingId, itemRoutings.id))
    .leftJoin(operations, eq(routingOperations.operationId, operations.id))
    .where(and(eq(itemRoutings.itemId, wo.itemId), eq(itemRoutings.isActive, true), eq(routingOperations.workType, 'MACHINE')))
    .orderBy(asc(routingOperations.sequence))
  return steps.map((s, i) => ({
    setupNo: i + 1, jobCardId: null as string | null, routingOperationId: s.id as string | null,
    label: `Op ${s.sequence} — ${s.operation ?? 'Operation'}`, jcNo: null as string | null, machine: s.machineType?.replace(/_/g, ' ') ?? null,
  }))
}

export async function inspectionSheet(woId: string, setup: SetupRef, kind: SheetKind, count: number) {
  const wo = await loadWorkOrder(woId)
  const drawing = await itemDrawingDimensions(wo.itemId)

  // ── The setup (not for the final inspection) ──
  let setupInfo: { setupNo: number | null; operation: string; jcNo: string | null; machine: string | null; operator: string | null } =
    { setupNo: null, operation: 'Final inspection', jcNo: null, machine: null, operator: null }
  let pre: Awaited<ReturnType<typeof settingApprovalPrefill>> | null = null
  if (kind !== 'final') {
    if (!setup.jobCardId && !setup.routingOperationId) throw new AppError('Pick the setup', 422)
    if (setup.jobCardId) {
      const [jc] = await db.select({ woId: jobCards.woId }).from(jobCards).where(eq(jobCards.id, setup.jobCardId)).limit(1)
      if (!jc || jc.woId !== woId) throw new AppError('This setup is not part of the batch', 404)
    }
    pre = await settingApprovalPrefill(setup.jobCardId ? { jobCardId: setup.jobCardId } : { routingOperationId: setup.routingOperationId })
    const setups = await workOrderSetups(woId)
    const me = setups.find(s => (setup.jobCardId ? s.jobCardId === setup.jobCardId : s.routingOperationId === setup.routingOperationId))
    setupInfo = { setupNo: me?.setupNo ?? null, operation: pre.context.step, jcNo: me?.jcNo ?? null, machine: pre.context.machine ?? me?.machine ?? (pre.context.machineType ? pre.context.machineType.replace(/_/g, ' ') : null), operator: pre.context.operator }
  }

  const want = kind === 'setting' ? count : Math.min(Math.round(Number(wo.qty)), MAX_SHEET_PIECES)

  // Numbered pieces once released (first lot first), else plain numbers
  const lots = await db.select({ id: productionLots.id, lotNo: productionLots.lotNo }).from(productionLots)
    .where(eq(productionLots.woId, woId)).orderBy(asc(productionLots.createdAt))
  const pieceRows = lots.length
    ? await db.select({ id: productionPieces.id, pieceNo: productionPieces.pieceNo, serialNo: productionPieces.serialNo, status: productionPieces.status })
      .from(productionPieces).where(inArray(productionPieces.lotId, lots.map(l => l.id)))
      .orderBy(asc(productionPieces.lotId), asc(productionPieces.pieceNo)).limit(want)
    : []
  const pieces = pieceRows.length
    ? pieceRows.map(p => ({ id: p.id as string | null, no: p.pieceNo, serial: p.serialNo, status: p.status as string | null }))
    : Array.from({ length: want }, (_, i) => ({ id: null, no: i + 1, serial: String(i + 1), status: null }))

  // ── Characteristics: the step's (setup reports) or every dimension of the drawing (final inspection) ──
  type Char = { seqNo: number; balloon: string | null; characteristic: string; specification: string; nominal: string; upper: number | null; lower: number | null; instrument: string }
  let chars: Char[]
  const warnings: string[] = []
  if (pre) {
    chars = pre.productParams.map(p => ({
      seqNo: p.seqNo, balloon: /^#(\S+)/.exec(p.productCharacteristic)?.[1] ?? null, characteristic: p.productCharacteristic,
      specification: p.productSpecification, nominal: p.nominal, upper: p.toleranceUpperMm, lower: p.toleranceLowerMm, instrument: p.instrument,
    }))
    warnings.push(...pre.warnings)
  } else {
    const dims = drawing.dims
    chars = dims.map((d, i) => ({
      seqNo: i + 1, balloon: d.balloonNo,
      characteristic: `${d.balloonNo ? `#${d.balloonNo} ` : ''}${d.dimensionName}${d.featureDescription ? ` — ${d.featureDescription}` : ''}`,
      specification: [d.nominalValue, d.toleranceText].filter(Boolean).join(' ') || d.dimensionName,
      nominal: d.nominalValue ?? '',
      upper: num(d.upperLimit), lower: num(d.lowerLimit),
      instrument: [d.measuringInstrument, d.gaugeCode ? `[${d.gaugeCode}]` : ''].filter(Boolean).join(' '),
    }))
    if (!drawing.revisionId) warnings.push('The item has no drawing with a current revision — no dimensions to list.')
    else if (!chars.length) warnings.push('The item\'s drawing has no dimensions entered yet.')
  }

  // Readings already recorded: at this setup, or (final inspection) the latest one at any setup
  const ids = pieces.map(p => p.id).filter((x): x is string => !!x)
  const readings = ids.length
    ? await db.select({
      pieceId: pieceMeasurements.pieceId, balloonNo: pieceMeasurements.balloonNo, characteristic: pieceMeasurements.characteristic,
      measured: pieceMeasurements.measured, measuredText: pieceMeasurements.measuredText, result: pieceMeasurements.result,
      // Who measured it: the operator ID (employee code), else the login
      byCode: employees.code, byUser: users.username,
    }).from(pieceMeasurements)
      .leftJoin(users, eq(pieceMeasurements.measuredBy, users.id)).leftJoin(employees, eq(users.employeeId, employees.id))
      .where(and(inArray(pieceMeasurements.pieceId, ids), setup.jobCardId && kind !== 'final' ? eq(pieceMeasurements.jobCardId, setup.jobCardId) : undefined))
      .orderBy(desc(pieceMeasurements.measuredAt))
    : []
  const characteristics = chars.map(c => {
    const values = pieces.map(pc => {
      if (!pc.id || (kind !== 'final' && !setup.jobCardId)) return null
      const r = readings.find(m => m.pieceId === pc.id && (c.balloon ? m.balloonNo === c.balloon : m.characteristic === c.characteristic))
      if (!r) return null
      const v = r.measured != null ? Number(r.measured) : null
      const ng = r.result === 'NG' || (v != null && ((c.upper != null && v > c.upper) || (c.lower != null && v < c.lower)))
      return { value: v != null ? String(v) : r.measuredText ?? '', ng }
    })
    return { seqNo: c.seqNo, balloonNo: c.balloon, characteristic: c.characteristic, specification: c.specification, nominal: c.nominal, upper: c.upper, lower: c.lower, instrument: c.instrument, values }
  })

  return {
    kind,
    company: await qualityLetterhead(),
    header: {
      woNo: wo.woNo, woDate: wo.createdAt, woQty: Number(wo.qty), lotNo: lots.map(l => l.lotNo).join(', ') || wo.lotNo || null, lotCount: lots.length, released: lots.length > 0,
      itemCode: wo.itemCode, itemName: wo.itemName, partNo: wo.partNo ?? '', material: wo.material ?? '', customer: wo.customer ?? '',
      drawingNo: drawing.drawingNo ?? wo.itemDrawingNo ?? null, drawingRev: drawing.revision, dieNo: drawing.dieNo,
      heatLot: pre?.header.lotNo || null,
      setupNo: setupInfo.setupNo, operation: setupInfo.operation, jcNo: setupInfo.jcNo ?? '', machine: setupInfo.machine, operator: setupInfo.operator,
    },
    machineSettings: kind === 'setting' && pre ? pre.machineParams : [],
    // SIGN row: who measured the piece (operator ID), the latest reading of this report's scope
    pieces: pieces.map(p => {
      const r = p.id ? readings.find(m => m.pieceId === p.id) : undefined
      return { no: p.no, serial: p.serial, status: p.status, signedBy: r ? r.byCode ?? r.byUser ?? null : null }
    }),
    characteristics,
    warnings,
  }
}

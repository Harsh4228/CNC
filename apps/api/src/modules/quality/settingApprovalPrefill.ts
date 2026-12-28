// A new Setting Approval Report (F-QA-11) filled from the item's routing step:
//   - header: item code / name / customer part no / material; from a job card also machine, operator, lot
//   - machine settings: one row per tool of the step (tool, insert, RPM, feed, coolant, cutting speed, fixture)
//   - product characteristics: the drawing dimensions linked to the step (as the Routing tab shows them) with their
//     computed limits and instrument. An inspection step gets every dimension of the drawing. Nothing linked:
//     the step's inspection checks; else, when no step of the routing has links yet, every dimension of the drawing
// The setter only records the observations; OK / NG is evaluated against the limits when the report is read.
import { and, asc, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  items, itemRoutings, routingOperations, operations, operationTools, operationGauges, tools, gauges, cuttingInserts,
  jobCards, workOrders, materialLots, machines, employees,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { itemDrawingDimensions, routingHasLinks, stepDimensions, type DimensionRow } from './itemDimensions'

const OBSERVATIONS = 8

const cut = (v: string | null | undefined, max: number) => (v?.trim() ? v.trim().slice(0, max) : '')
const num = (v: string | null | undefined) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
/** "30.0000" → "30" */
const plain = (v: string | null | undefined) => (num(v) == null ? '' : String(Number(v)))
export async function settingApprovalPrefill(params: { routingOperationId?: string; jobCardId?: string }) {
  // ── Job card (optional): gives the step, machine, operator and material lot ──
  const [jc] = params.jobCardId
    ? await db.select({
      id: jobCards.id, jcNo: jobCards.jcNo, routingOperationId: jobCards.routingOperationId, operationId: jobCards.operationId,
      machineId: jobCards.machineId, operatorId: jobCards.operatorId, itemId: workOrders.itemId, woNo: workOrders.woNo,
      lotNo: materialLots.lotNo, machineName: machines.name, machineCode: machines.code, operatorName: employees.name,
    })
      .from(jobCards)
      .innerJoin(workOrders, eq(jobCards.woId, workOrders.id))
      .leftJoin(materialLots, eq(jobCards.materialLotId, materialLots.id))
      .leftJoin(machines, eq(jobCards.machineId, machines.id))
      .leftJoin(employees, eq(jobCards.operatorId, employees.id))
      .where(eq(jobCards.id, params.jobCardId)).limit(1)
    : []
  if (params.jobCardId && !jc) throw new AppError('Job card not found', 404)

  let stepId = params.routingOperationId ?? jc?.routingOperationId ?? null
  if (!stepId && jc) {
    // Older job cards without a step link: the item's step with the same operation
    const [s] = await db.select({ id: routingOperations.id }).from(routingOperations)
      .innerJoin(itemRoutings, eq(routingOperations.routingId, itemRoutings.id))
      .where(and(eq(itemRoutings.itemId, jc.itemId), eq(routingOperations.operationId, jc.operationId)))
      .orderBy(asc(routingOperations.sequence)).limit(1)
    stepId = s?.id ?? null
  }
  if (!stepId) throw new AppError('This job card is not linked to a routing step — fill the report by hand', 422)

  // ── Routing step + item ──
  const [step] = await db.select({
    id: routingOperations.id, sequence: routingOperations.sequence, operationId: routingOperations.operationId,
    operationName: operations.name, machineType: routingOperations.machineType,
    spindleRpm: routingOperations.spindleRpm, feedMmRev: routingOperations.feedMmRev, cuttingSpeedMmin: routingOperations.cuttingSpeedMmin,
    coolantType: routingOperations.coolantType, fixtureCode: routingOperations.fixtureCode, itemId: itemRoutings.itemId,
    routingId: routingOperations.routingId,
  })
    .from(routingOperations)
    .innerJoin(itemRoutings, eq(routingOperations.routingId, itemRoutings.id))
    .leftJoin(operations, eq(routingOperations.operationId, operations.id))
    .where(eq(routingOperations.id, stepId)).limit(1)
  if (!step) throw new AppError('Routing step not found', 404)
  const [item] = await db.select({ id: items.id, code: items.code, name: items.name, customerPartNo: items.customerPartNo, materialSpec: items.materialSpec })
    .from(items).where(eq(items.id, step.itemId)).limit(1)

  // ── Machine settings: one row per tool ──
  const stepTools = await db.select({
    toolPosition: operationTools.toolPosition, code: tools.code, name: tools.name, insertGrade: operationTools.insertGrade,
    cuttingSpeedMmin: operationTools.cuttingSpeedMmin, feedMmRev: operationTools.feedMmRev,
    insertCode: cuttingInserts.code, insertSpec: cuttingInserts.grade,
  }).from(operationTools).innerJoin(tools, eq(operationTools.toolId, tools.id))
    .leftJoin(cuttingInserts, eq(operationTools.insertId, cuttingInserts.id))
    .where(eq(operationTools.routingOperationId, step.id)).orderBy(asc(operationTools.toolPosition))
  const rpm = step.spindleRpm != null ? String(step.spindleRpm) : ''
  const feed = (v: string | null) => (plain(v) ? `${plain(v)} mm/rev` : '')
  const coolant = step.coolantType ? step.coolantType.replace(/_/g, ' ') : ''
  const vc = (v: string | null) => (plain(v) ? `Vc ${plain(v)} m/min` : '')
  const fixture = step.fixtureCode ? `Fixture ${step.fixtureCode}` : ''
  const machineParams = stepTools.length
    ? stepTools.map((t, i) => ({
      seqNo: i + 1,
      tooling: cut([t.toolPosition, `${t.code} — ${t.name}`, t.insertCode ? `(${[t.insertCode, t.insertSpec].filter(Boolean).join(' ')})` : t.insertGrade ? `(${t.insertGrade})` : ''].filter(Boolean).join(' '), 255),
      rpm,
      feed: cut(feed(t.feedMmRev ?? step.feedMmRev), 50),
      coolantRatio: cut(coolant, 50),
      checkPressure: '',
      remarks: cut([vc(t.cuttingSpeedMmin ?? step.cuttingSpeedMmin), i === 0 ? fixture : ''].filter(Boolean).join(' · '), 1000),
    }))
    : [{ seqNo: 1, tooling: cut(fixture, 255), rpm, feed: cut(feed(step.feedMmRev), 50), coolantRatio: cut(coolant, 50), checkPressure: '', remarks: cut(vc(step.cuttingSpeedMmin), 1000) }]

  // ── Product characteristics: dimensions made / checked in this step ──
  const isInspectionStep = /inspect|\bqc\b|quality|\bcmm\b/i.test(`${step.operationName ?? ''} ${step.machineType ?? ''}`)
  // An inspection step checks the whole part: every dimension of the drawing, whatever is linked to it
  let wholeDrawing: 'inspection' | 'unlinked' | null = isInspectionStep ? 'inspection' : null
  let dims: DimensionRow[] = isInspectionStep ? (await itemDrawingDimensions(step.itemId)).dims : await stepDimensions(step.id)
  if (isInspectionStep && !dims.length) { dims = await stepDimensions(step.id); wholeDrawing = null }
  const blankObs = () => Array<number | null>(OBSERVATIONS).fill(null)
  let source: 'dimensions' | 'checks' | 'none' = 'dimensions'
  const toParams = (list: DimensionRow[]) => list.map((d, i) => ({
    seqNo: i + 1,
    productCharacteristic: cut(`${d.balloonNo ? `#${d.balloonNo} ` : ''}${d.dimensionName}${d.featureDescription ? ` — ${d.featureDescription}` : ''}`, 255),
    productSpecification: cut([d.nominalValue, d.toleranceText].filter(Boolean).join(' ') || d.dimensionName, 255),
    /** The specification without its tolerance, for forms that print the limits in their own columns */
    nominal: d.nominalValue ?? '',
    toleranceUpperMm: num(d.upperLimit),
    toleranceLowerMm: num(d.lowerLimit),
    instrument: cut([d.measuringInstrument, d.gaugeCode ? `[${d.gaugeCode}]` : ''].filter(Boolean).join(' '), 255),
    observations: blankObs(),
  }))
  let productParams = toParams(dims)
  if (!productParams.length) {
    const checks = await db.select({
      parameter: operationGauges.parameter, nominalMm: operationGauges.nominalMm, plus: operationGauges.tolerancePlusMm,
      minus: operationGauges.toleranceMinusMm, unit: operationGauges.unit, gaugeCode: gauges.code, gaugeName: gauges.name,
    }).from(operationGauges).leftJoin(gauges, eq(operationGauges.gaugeId, gauges.id))
      .where(eq(operationGauges.routingOperationId, step.id))
    source = checks.length ? 'checks' : 'none'
    productParams = checks.map((g, i) => {
      const nominal = num(g.nominalMm)
      const plus = num(g.plus)
      const minus = num(g.minus)
      return {
        seqNo: i + 1,
        productCharacteristic: cut(g.parameter, 255),
        productSpecification: cut([plain(g.nominalMm), plus != null || minus != null ? `+${Math.abs(plus ?? 0)}/-${Math.abs(minus ?? 0)}` : '', g.unit].filter(Boolean).join(' '), 255),
        nominal: [plain(g.nominalMm), g.unit].filter(Boolean).join(' '),
        toleranceUpperMm: nominal != null && plus != null ? +(nominal + Math.abs(plus)).toFixed(4) : null,
        toleranceLowerMm: nominal != null && minus != null ? +(nominal - Math.abs(minus)).toFixed(4) : null,
        instrument: cut(g.gaugeCode ? `${g.gaugeName ?? ''} [${g.gaugeCode}]` : '', 255),
        observations: blankObs(),
      }
    })
    // No step of the routing has dimensions linked yet: every dimension of the drawing, to be trimmed by hand
    if (!productParams.length) {
      const stepIds = (await db.select({ id: routingOperations.id }).from(routingOperations).where(eq(routingOperations.routingId, step.routingId))).map(r => r.id)
      if (!(await routingHasLinks(stepIds))) {
        dims = (await itemDrawingDimensions(step.itemId)).dims
        productParams = toParams(dims)
        if (productParams.length) { source = 'dimensions'; wholeDrawing = 'unlinked' }
      }
    }
  }

  const unverified = dims.filter(d => !d.verifiedAt).length
  const warnings = [
    ...(wholeDrawing === 'unlinked' ? ['No dimension is linked to any routing step yet — every dimension of the drawing is listed. Link each dimension to its step in the item’s Routing tab.'] : []),
    ...(source === 'none' ? ['No dimension is linked to this step and it has no inspection checks — link dimensions in the item\'s Routing tab, or add the characteristics here.'] : []),
    ...(source === 'checks' ? ['No drawing dimension is linked to this step — the step\'s inspection checks are used.'] : []),
    ...(unverified ? [`${unverified} of the step's dimensions are not verified against the drawing yet.`] : []),
    ...(productParams.some(p => p.toleranceUpperMm == null && p.toleranceLowerMm == null) ? ['Some characteristics have no limits (no tolerance on the drawing) — their observations cannot be judged OK / NG.'] : []),
  ]

  return {
    header: {
      itemId: item?.id ?? null,
      routingOperationId: step.id,
      jobCardId: jc?.id ?? null,
      operationId: step.operationId,
      machineId: jc?.machineId ?? null,
      operatorId: jc?.operatorId ?? null,
      itemCode: item?.code ?? '',
      itemName: item?.name ?? '',
      partNo: item?.customerPartNo ?? '',
      material: item?.materialSpec ?? '',
      lotNo: jc?.lotNo ?? '',
      heatNo: '',
    },
    context: {
      step: `Op ${step.sequence} — ${step.operationName ?? 'Operation'}`,
      machineType: step.machineType,
      machine: jc?.machineId ? `${jc.machineCode ?? ''} ${jc.machineName ?? ''}`.trim() : null,
      operator: jc?.operatorName ?? null,
      jobCard: jc ? `${jc.jcNo} (batch ${jc.woNo})` : null,
      source,
    },
    machineParams,
    productParams,
    warnings,
  }
}

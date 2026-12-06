// Operator shift report and machine hourly report. This file only loads rows and shapes the answer; every number
// comes from shiftTime.ts (tested), so the categories always add up to the shift.
import { and, asc, eq, gt, gte, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  jobTimeLogs, lotTasks, jobCards, workOrders, items, operations, routingOperations, machines, employees, shifts, productionPieces,
  pieceOperations, downtimeLogs, operatorBreaks, shiftHandovers, productionLots,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import {
  MIN, shiftWindow, hourSlots, classifyOperator, classifyMachine, noOperatorGaps, segmentsIn, sumBy, dateInZone,
  type ShiftWindow, type Slot, type Segment,
} from './shiftTime'
import { operatorFormRows, operatorFormTotals, machineFormRows, machineFormTotals, type FormLogInfo } from './shiftForms'
import { companyTimeZone } from '@/services/companyClock'

/** The company's wall clock (its Time zone setting; services/companyClock.ts). Shifts are entered in it, timestamps stored in UTC. */
export const plantTimeZone = () => companyTimeZone()

const round1 = (n: number) => Math.round(n * 10) / 10
const mins = (ms: number) => round1(ms / MIN)
const iso = (ms: number) => new Date(ms).toISOString()
const ms = (d: Date | null | undefined) => (d ? d.getTime() : null)

/** Activities that make up the run time of a piece (machine-side work) — used for efficiency */
const RUN_ACTIVITIES = ['LOADING', 'CYCLE', 'UNLOADING', 'INSPECTION', 'DEBURRING']
const LOSS_ACTIVITIES = ['WAITING', 'TOOL_CHANGE', 'OTHER']

const loadShift = async (shiftId: string, date: string) => {
  const [shift] = await db.select().from(shifts).where(eq(shifts.id, shiftId)).limit(1)
  if (!shift) throw new AppError('Shift not found', 404)
  const win = shiftWindow(date, {
    startTime: shift.startTime.slice(0, 5), endTime: shift.endTime.slice(0, 5),
    breakStart: shift.breakStart?.slice(0, 5) ?? null, breakEnd: shift.breakEnd?.slice(0, 5) ?? null,
  }, plantTimeZone())
  return { shift, win }
}

const windowOut = (shift: { name: string; startTime: string; endTime: string }, win: ShiftWindow, date: string, now: number) => ({
  shiftName: shift.name, date, timeZone: plantTimeZone(),
  start: iso(win.start), end: iso(win.end), hours: round1((win.end - win.start) / 3_600_000),
  scheduledBreak: win.scheduledBreak ? { start: iso(win.scheduledBreak.start), end: iso(win.scheduledBreak.end) } : null,
  breakFits: win.breakFits,
  /** The shift is still running: the report counts up to this moment */
  inProgress: now < win.end,
  countedUntil: iso(Math.min(now, win.end)),
})

/** Rows overlapping [start, end): started before the end and not ended before the start (open ones included) */
const overlaps = <T extends { startedAt: unknown; endedAt: unknown }>(table: { startedAt: T['startedAt']; endedAt: T['endedAt'] }, win: { start: number; end: number }) =>
  and(lt(table.startedAt as never, new Date(win.end)), or(isNull(table.endedAt as never), gt(table.endedAt as never, new Date(win.start))))

// ── Operator report ──────────────────────────────────────────────────────────

export const operatorShiftReport = async (operatorId: string, date: string, shiftId: string, nowMs = Date.now()) => {
  const [emp] = await db.select({ id: employees.id, code: employees.code, name: employees.name }).from(employees).where(eq(employees.id, operatorId)).limit(1)
  if (!emp) throw new AppError('Operator not found', 404)
  const { shift, win } = await loadShift(shiftId, date)
  const effEnd = Math.min(win.end, nowMs)

  const [logs, breaks, downs, handovers] = await Promise.all([
    db.select({
      id: jobTimeLogs.id, activity: jobTimeLogs.activity, startedAt: jobTimeLogs.startedAt, endedAt: jobTimeLogs.endedAt, endReason: jobTimeLogs.endReason,
      machineId: jobTimeLogs.machineId, machineCode: machines.code, taskId: jobTimeLogs.taskId, taskNo: lotTasks.taskNo, woNo: workOrders.woNo,
      itemCode: items.code, operationName: operations.name, pieceId: jobTimeLogs.pieceId, serialNo: productionPieces.serialNo,
      plannedCycleMin: routingOperations.cycleTimeMin, plannedSetupMin: routingOperations.setupTimeMin, notes: jobTimeLogs.notes,
      plannedLoadMin: routingOperations.loadUnloadTimeMin, plannedUnloadMin: routingOperations.unloadTimeMin, plannedMeasureMin: routingOperations.measureTimeMin,
      lotNo: productionLots.lotNo, sequence: jobCards.sequence, partNo: items.drawingNo, customerPartNo: items.customerPartNo,
    })
      .from(jobTimeLogs)
      .leftJoin(machines, eq(jobTimeLogs.machineId, machines.id))
      .leftJoin(lotTasks, eq(jobTimeLogs.taskId, lotTasks.id))
      .leftJoin(jobCards, eq(jobTimeLogs.jobCardId, jobCards.id))
      .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .leftJoin(routingOperations, eq(jobCards.routingOperationId, routingOperations.id))
      .leftJoin(productionPieces, eq(jobTimeLogs.pieceId, productionPieces.id))
      .leftJoin(productionLots, eq(jobTimeLogs.lotId, productionLots.id))
      .where(and(eq(jobTimeLogs.operatorId, operatorId), overlaps(jobTimeLogs, win)))
      .orderBy(asc(jobTimeLogs.startedAt)),
    db.select().from(operatorBreaks).where(and(eq(operatorBreaks.operatorId, operatorId), overlaps(operatorBreaks, win))).orderBy(asc(operatorBreaks.startedAt)),
    db.select({
      id: downtimeLogs.id, machineId: downtimeLogs.machineId, machineCode: machines.code, reason: downtimeLogs.reasonCategory,
      startTime: downtimeLogs.startTime, endTime: downtimeLogs.endTime, description: downtimeLogs.description,
    })
      .from(downtimeLogs).leftJoin(machines, eq(downtimeLogs.machineId, machines.id))
      .where(and(eq(downtimeLogs.operatorId, operatorId), lt(downtimeLogs.startTime, new Date(win.end)), or(isNull(downtimeLogs.endTime), gt(downtimeLogs.endTime, new Date(win.start)))))
      .orderBy(asc(downtimeLogs.startTime)),
    db.select({
      id: shiftHandovers.id, kind: shiftHandovers.kind, machineId: shiftHandovers.machineId, machineCode: machines.code,
      fromOperatorId: shiftHandovers.fromOperatorId, toOperatorId: shiftHandovers.toOperatorId,
      endedAt: shiftHandovers.endedAt, startedAt: shiftHandovers.startedAt, midCycle: shiftHandovers.midCycle, notes: shiftHandovers.notes,
    })
      .from(shiftHandovers).leftJoin(machines, eq(shiftHandovers.machineId, machines.id))
      .where(and(
        or(eq(shiftHandovers.toOperatorId, operatorId), eq(shiftHandovers.fromOperatorId, operatorId)),
        // an hour of slack each way: the outgoing operator of the previous shift / the incoming of the next one
        gte(shiftHandovers.startedAt, new Date(win.start - 3_600_000)),
        lte(shiftHandovers.startedAt, new Date(win.end + 3_600_000)),
      ))
      .orderBy(asc(shiftHandovers.startedAt)),
  ])

  // Presence: in-handovers inside the shift say when this operator arrived, out-handovers when they left
  const inTimes = handovers.filter(h => h.toOperatorId === operatorId && h.startedAt.getTime() < win.end).map(h => h.startedAt.getTime())
  const outTimes = handovers.filter(h => h.fromOperatorId === operatorId && h.endedAt && h.endedAt.getTime() > win.start).map(h => h.endedAt!.getTime())
  const arrivedAt = inTimes.length && Math.min(...inTimes) > win.start ? Math.min(...inTimes) : null
  const lastOut = outTimes.length ? Math.max(...outTimes) : null
  const leftAt = lastOut !== null && !inTimes.some(t => t > lastOut) ? lastOut : null

  const c = classifyOperator({
    window: win, now: nowMs, arrivedAt, leftAt,
    logs: logs.map(l => ({ start: l.startedAt.getTime(), end: ms(l.endedAt), activity: l.activity, meta: l.id })),
    breaks: breaks.map(b => ({ start: b.startedAt.getTime(), end: ms(b.endedAt), type: b.breakType, machineRunning: b.machineRunning })),
  })

  // Pieces finished by this operator inside the window
  const pieces = await db.select({
    serialNo: productionPieces.serialNo, status: pieceOperations.status, startedAt: pieceOperations.startedAt, completedAt: pieceOperations.completedAt,
    rejectReason: pieceOperations.rejectReason, machineCode: machines.code, taskNo: lotTasks.taskNo, woNo: workOrders.woNo,
    operationName: operations.name, plannedCycleMin: routingOperations.cycleTimeMin,
  })
    .from(pieceOperations)
    .innerJoin(productionPieces, eq(pieceOperations.pieceId, productionPieces.id))
    .leftJoin(machines, eq(pieceOperations.machineId, machines.id))
    .leftJoin(lotTasks, eq(pieceOperations.taskId, lotTasks.id))
    .leftJoin(jobCards, eq(pieceOperations.jobCardId, jobCards.id))
    .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
    .leftJoin(operations, eq(jobCards.operationId, operations.id))
    .leftJoin(routingOperations, eq(jobCards.routingOperationId, routingOperations.id))
    .where(and(
      eq(pieceOperations.operatorId, operatorId),
      inArray(pieceOperations.status, ['OK', 'REJECTED', 'REWORK']),
      gte(pieceOperations.completedAt, new Date(win.start)),
      lt(pieceOperations.completedAt, new Date(effEnd)),
    ))
    .orderBy(asc(pieceOperations.completedAt))

  // Per job: booked time by activity (clipped to the window, via the partition segments) and pieces
  const workSegs = c.segments.filter(s => s.layer === 'WORK')
  const logById = new Map(logs.map(l => [l.id, l]))
  type Job = {
    key: string; woNo: string | null; itemCode: string | null; operationName: string | null; machineCode: string | null; taskNo: string | null
    plannedSetupMin: number | null; plannedCycleMin: number | null; byActivity: Record<string, number>; totalMs: number
    piecesOk: number; piecesRejected: number; piecesRework: number
  }
  const jobs = new Map<string, Job>()
  for (const s of workSegs) {
    const l = logById.get(s.meta as string)
    if (!l) continue
    const key = l.taskId ?? `${l.woNo}|${l.operationName}|${l.machineCode}`
    let j = jobs.get(key)
    if (!j) {
      j = {
        key, woNo: l.woNo, itemCode: l.itemCode, operationName: l.operationName, machineCode: l.machineCode, taskNo: l.taskNo,
        plannedSetupMin: l.plannedSetupMin === null ? null : Number(l.plannedSetupMin), plannedCycleMin: l.plannedCycleMin === null ? null : Number(l.plannedCycleMin),
        byActivity: {}, totalMs: 0, piecesOk: 0, piecesRejected: 0, piecesRework: 0,
      }
      jobs.set(key, j)
    }
    j.byActivity[s.label] = (j.byActivity[s.label] ?? 0) + (s.end - s.start)
    j.totalMs += s.end - s.start
  }
  for (const p of pieces) {
    const j = [...jobs.values()].find(x => x.taskNo === p.taskNo && x.operationName === p.operationName)
    if (!j) continue
    if (p.status === 'OK') j.piecesOk++
    else if (p.status === 'REJECTED') j.piecesRejected++
    else j.piecesRework++
  }

  // Efficiency: ideal time of the pieces finished / the machine-side time booked
  const runMs = [...c.byActivity.entries()].filter(([a]) => RUN_ACTIVITIES.includes(a)).reduce((s, [, v]) => s + v, 0)
  const idealMin = pieces.filter(p => p.status === 'OK' || p.status === 'REJECTED').reduce((s, p) => s + (p.plannedCycleMin === null ? 0 : Number(p.plannedCycleMin)), 0)
  const withoutPlan = pieces.filter(p => p.plannedCycleMin === null).length

  const ordinal = (n: number | null) => (n === null ? null : n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`)
  const logInfo = new Map<string, FormLogInfo>(logs.map(l => [l.id, {
    partNumber: l.customerPartNo || l.partNo || l.itemCode || '', batchNo: l.lotNo, setup: ordinal(l.sequence), plannedCycleMin: l.plannedCycleMin === null ? null : Number(l.plannedCycleMin),
    plannedSetupMin: l.plannedSetupMin === null ? null : Number(l.plannedSetupMin),
    plannedLoadMin: l.plannedLoadMin === null && l.plannedUnloadMin === null ? null : Number(l.plannedLoadMin ?? 0) + Number(l.plannedUnloadMin ?? 0),
    plannedMeasureMin: l.plannedMeasureMin === null ? null : Number(l.plannedMeasureMin),
  }]))
  const form = operatorFormRows({
    slots: hourSlots(win, win.scheduledBreak), segments: c.segments, effEnd, logInfo,
    pieces: pieces.filter(p => p.completedAt).map(p => ({ at: p.completedAt!.getTime(), status: p.status, rejectReason: p.rejectReason })),
    downs: downs.map(d => ({ start: d.startTime.getTime(), end: d.endTime ? d.endTime.getTime() : effEnd })),
  })
  const openTimers = logs.filter(l => !l.endedAt).length
  const checks = [
    {
      key: 'ADDS_UP', ok: c.workMs + c.breakMs + c.scheduledBreakMs + c.notArrivedMs + c.handedOverMs + c.unbookedMs === c.windowMs,
      text: 'Work + break + not present + unbooked = the shift time counted',
    },
    { key: 'NO_DOUBLE_BOOKING', ok: c.overlapMs === 0, text: 'No two timers or breaks of this operator overlap', detail: c.overlapMs ? `${mins(c.overlapMs)} min booked twice` : undefined },
    { key: 'ONE_OPEN_TIMER', ok: openTimers <= 1, text: 'At most one timer is running', detail: openTimers > 1 ? `${openTimers} timers are open` : undefined },
    { key: 'BREAK_FITS', ok: win.breakFits, text: 'The shift break lies inside the shift' },
    { key: 'FORM_ROWS', ok: form.every(r => r.ok), text: 'Every hour of the paper form adds up to its 60 minutes' },
  ]

  return {
    kind: 'OPERATOR_SHIFT' as const,
    operator: emp,
    window: windowOut(shift, win, date, nowMs),
    form: { rows: form.map(r => ({ ...r, start: iso(r.start), end: iso(r.end) })), totals: operatorFormTotals(form) },
    summary: {
      shiftMin: mins(c.windowMs), workMin: mins(c.workMs), breakMin: mins(c.breakMs + c.scheduledBreakMs),
      notPresentMin: mins(c.notArrivedMs + c.handedOverMs), unbookedMin: mins(c.unbookedMs), availableMin: mins(c.availableMs),
      utilisationPct: c.availableMs > 0 ? round1((c.workMs / c.availableMs) * 100) : null,
      lossMin: mins([...c.byActivity.entries()].filter(([a]) => LOSS_ACTIVITIES.includes(a)).reduce((s, [, v]) => s + v, 0)),
      lateStartMin: arrivedAt ? mins(arrivedAt - win.start) : 0,
      arrivedAt: arrivedAt ? iso(arrivedAt) : null, leftAt: leftAt ? iso(leftAt) : null,
      piecesOk: pieces.filter(p => p.status === 'OK').length, piecesRejected: pieces.filter(p => p.status === 'REJECTED').length,
      piecesRework: pieces.filter(p => p.status === 'REWORK').length,
      efficiencyPct: runMs > 0 && idealMin > 0 ? round1(Math.min(999, (idealMin / (runMs / MIN)) * 100)) : null,
      piecesWithoutPlannedCycle: withoutPlan,
    },
    byActivity: [...c.byActivity.entries()].map(([activity, v]) => ({ activity, minutes: mins(v) })).sort((a, b) => b.minutes - a.minutes),
    byBreak: [...c.byBreakType.entries()].map(([type, v]) => ({ type, minutes: mins(v) })),
    jobs: [...jobs.values()].map(j => ({
      ...j, byActivity: Object.fromEntries(Object.entries(j.byActivity).map(([k, v]) => [k, mins(v)])), totalMin: mins(j.totalMs), totalMs: undefined, key: undefined,
      actualSetupMin: mins(j.byActivity.SETUP ?? 0) + mins(j.byActivity.FIRST_PIECE ?? 0),
    })),
    pieces: pieces.map(p => ({
      serialNo: p.serialNo, result: p.status, machineCode: p.machineCode, woNo: p.woNo, operationName: p.operationName,
      startedAt: iso(p.startedAt.getTime()), completedAt: p.completedAt ? iso(p.completedAt.getTime()) : null, rejectReason: p.rejectReason,
    })),
    timeline: c.segments.map(s => ({
      start: iso(s.start), end: iso(s.end), minutes: mins(s.end - s.start), category: s.layer, label: s.label,
      machineCode: s.layer === 'WORK' ? logById.get(s.meta as string)?.machineCode ?? null : null,
      piece: s.layer === 'WORK' ? logById.get(s.meta as string)?.serialNo ?? null : null,
      workOrder: s.layer === 'WORK' ? logById.get(s.meta as string)?.woNo ?? null : null,
    })),
    breaks: breaks.map(b => ({ type: b.breakType, start: iso(b.startedAt.getTime()), end: b.endedAt ? iso(b.endedAt.getTime()) : null, machineRunning: b.machineRunning, stopReason: b.stopReason })),
    downtimes: downs.map(d => ({
      machineCode: d.machineCode, reason: d.reason, start: iso(d.startTime.getTime()), end: d.endTime ? iso(d.endTime.getTime()) : null, notes: d.description,
    })),
    handovers: handovers.map(h => ({
      kind: h.kind, machineCode: h.machineCode, direction: h.toOperatorId === operatorId ? 'IN' : 'OUT',
      endedAt: h.endedAt ? iso(h.endedAt.getTime()) : null, startedAt: iso(h.startedAt.getTime()),
      gapMin: h.endedAt ? Math.max(0, mins(h.startedAt.getTime() - h.endedAt.getTime())) : 0, midCycle: h.midCycle, notes: h.notes,
    })),
    checks,
    allChecksOk: checks.every(x => x.ok),
  }
}

// ── Machine hourly report ────────────────────────────────────────────────────

export const machineHourlyReport = async (machineId: string, date: string, shiftId: string, nowMs = Date.now()) => {
  const [machine] = await db.select({ id: machines.id, code: machines.code, name: machines.name }).from(machines).where(eq(machines.id, machineId)).limit(1)
  if (!machine) throw new AppError('Machine not found', 404)
  const { shift, win } = await loadShift(shiftId, date)
  const effEnd = Math.min(win.end, nowMs)

  const [logs, downs, breaks, handovers, pieces] = await Promise.all([
    db.select({
      id: jobTimeLogs.id, activity: jobTimeLogs.activity, startedAt: jobTimeLogs.startedAt, endedAt: jobTimeLogs.endedAt,
      operatorId: jobTimeLogs.operatorId, operatorName: employees.name, woNo: workOrders.woNo, itemCode: items.code,
      operationName: operations.name, taskNo: lotTasks.taskNo, pieceId: jobTimeLogs.pieceId, serialNo: productionPieces.serialNo,
      plannedCycleMin: routingOperations.cycleTimeMin,
    })
      .from(jobTimeLogs)
      .leftJoin(employees, eq(jobTimeLogs.operatorId, employees.id))
      .leftJoin(lotTasks, eq(jobTimeLogs.taskId, lotTasks.id))
      .leftJoin(jobCards, eq(jobTimeLogs.jobCardId, jobCards.id))
      .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .leftJoin(routingOperations, eq(jobCards.routingOperationId, routingOperations.id))
      .leftJoin(productionPieces, eq(jobTimeLogs.pieceId, productionPieces.id))
      .where(and(eq(jobTimeLogs.machineId, machineId), overlaps(jobTimeLogs, win)))
      .orderBy(asc(jobTimeLogs.startedAt)),
    db.select().from(downtimeLogs).where(and(
      eq(downtimeLogs.machineId, machineId), lt(downtimeLogs.startTime, new Date(win.end)), or(isNull(downtimeLogs.endTime), gt(downtimeLogs.endTime, new Date(win.start))),
    )).orderBy(asc(downtimeLogs.startTime)),
    db.select({
      id: operatorBreaks.id, operatorId: operatorBreaks.operatorId, operatorName: employees.name, breakType: operatorBreaks.breakType,
      startedAt: operatorBreaks.startedAt, endedAt: operatorBreaks.endedAt, machineRunning: operatorBreaks.machineRunning, stopReason: operatorBreaks.stopReason,
    })
      .from(operatorBreaks).leftJoin(employees, eq(operatorBreaks.operatorId, employees.id))
      .where(and(eq(operatorBreaks.machineId, machineId), overlaps(operatorBreaks, win))).orderBy(asc(operatorBreaks.startedAt)),
    db.select({
      id: shiftHandovers.id, kind: shiftHandovers.kind, fromOperatorId: shiftHandovers.fromOperatorId, toOperatorId: shiftHandovers.toOperatorId,
      endedAt: shiftHandovers.endedAt, startedAt: shiftHandovers.startedAt, midCycle: shiftHandovers.midCycle, notes: shiftHandovers.notes,
    })
      .from(shiftHandovers)
      .where(and(eq(shiftHandovers.machineId, machineId), gte(shiftHandovers.startedAt, new Date(win.start - 3_600_000)), lte(shiftHandovers.startedAt, new Date(win.end))))
      .orderBy(asc(shiftHandovers.startedAt)),
    db.select({
      serialNo: productionPieces.serialNo, status: pieceOperations.status, completedAt: pieceOperations.completedAt,
      operatorName: employees.name, rejectReason: pieceOperations.rejectReason,
    })
      .from(pieceOperations)
      .innerJoin(productionPieces, eq(pieceOperations.pieceId, productionPieces.id))
      .leftJoin(employees, eq(pieceOperations.operatorId, employees.id))
      .where(and(
        eq(pieceOperations.machineId, machineId), inArray(pieceOperations.status, ['OK', 'REJECTED', 'REWORK']),
        gte(pieceOperations.completedAt, new Date(win.start)),
        lt(pieceOperations.completedAt, new Date(effEnd)),
      ))
      .orderBy(asc(pieceOperations.completedAt)),
  ])

  // A break that stopped the machine already opened a downtime at the same instant: count the stop once
  const stoppedStarts = new Set(breaks.filter(b => !b.machineRunning).map(b => b.startedAt.getTime()))
  const downsForStops = downs.filter(d => !stoppedStarts.has(d.startTime.getTime()))
  const stoppedBreakReason = (b: { stopReason: string | null; breakType: string }) => b.stopReason ?? (b.breakType === 'LUNCH' ? 'LUNCH_BREAK' : 'OTHER')

  const gaps = noOperatorGaps(
    { start: win.start, end: effEnd },
    handovers.map(h => ({ endedAt: ms(h.endedAt), startedAt: h.startedAt.getTime() })),
  )

  const c = classifyMachine({
    window: win, now: nowMs, noOperator: gaps,
    logs: logs.map(l => ({ start: l.startedAt.getTime(), end: ms(l.endedAt), activity: l.activity, operatorId: l.operatorId })),
    downtimes: downsForStops.map(d => ({ start: d.startTime.getTime(), end: ms(d.endTime), reason: d.reasonCategory })),
    breaks: breaks.map(b => ({ start: b.startedAt.getTime(), end: ms(b.endedAt), type: b.breakType, machineRunning: b.machineRunning, stopReason: b.machineRunning ? null : stoppedBreakReason(b) })),
  })

  const names = new Map<string, string>()
  for (const l of logs) if (l.operatorId && l.operatorName) names.set(l.operatorId, l.operatorName)
  const logById = new Map(logs.map(l => [l.id, l]))
  // Operator on the machine in a stretch: the one whose timer ran (RUNNING meta = operator id)
  const label = (seg: Segment) => seg.layer === 'RUNNING' ? seg.label : seg.layer === 'STOPPED' ? `STOP:${seg.label}` : seg.layer

  // First time each piece was worked on this machine (a cycle can have begun in an earlier hour or shift)
  const pieceIds = [...new Set(logs.map(l => l.pieceId).filter((x): x is string => !!x))]
  const firstSeen = pieceIds.length
    ? await db.select({ pieceId: jobTimeLogs.pieceId, first: sql<Date>`min(${jobTimeLogs.startedAt})` }).from(jobTimeLogs)
      .where(and(inArray(jobTimeLogs.pieceId, pieceIds), eq(jobTimeLogs.machineId, machineId), eq(jobTimeLogs.activity, 'CYCLE'))).groupBy(jobTimeLogs.pieceId)
    : []
  const firstOf = new Map(firstSeen.map(f => [f.pieceId, new Date(f.first).getTime()]))

  const slots: Slot[] = hourSlots(win, win.scheduledBreak)
  const jobText = (slot: Slot) => {
    const here = logs.filter(l => l.startedAt.getTime() < Math.min(slot.end, effEnd) && (!l.endedAt || l.endedAt.getTime() > slot.start))
    return [...new Set(here.map(l => [l.itemCode, l.operationName].filter(Boolean).join(' ')).filter(Boolean))].join(' | ')
  }
  const form = machineFormRows({ slots, segments: c.segments, effEnd, remarkOf: jobText })

  const rows = slots.filter(s => s.start < effEnd || s.start === win.start).map(slot => {
    const within = { start: slot.start, end: Math.min(slot.end, effEnd) }
    const cut = within.end > within.start ? segmentsIn(c.segments, within) : []
    const byCat = sumBy(cut, s => s.layer)
    const byAct = sumBy(cut.filter(s => s.layer === 'RUNNING'), s => s.label)
    const byStop = sumBy(cut.filter(s => s.layer === 'STOPPED'), s => s.label)
    const slotLogs = [...new Set(cut.filter(s => s.layer === 'RUNNING').map(s => logById.get(s.meta as string)).filter((l): l is NonNullable<typeof l> => !!l))]
    const ops = [...new Set(cut.filter(s => s.layer === 'RUNNING' && typeof s.meta === 'string').map(s => s.meta as string))]
    const slotLogsList = logs.filter(l => l.startedAt.getTime() < within.end && (!l.endedAt || l.endedAt.getTime() > within.start))
    const operatorIds = [...new Set(slotLogsList.map(l => l.operatorId).filter((x): x is string => !!x))]
    const jobsHere = [...new Set(slotLogsList.map(l => [l.woNo, l.itemCode, l.operationName].filter(Boolean).join(' · ')).filter(Boolean))]
    void slotLogs; void ops
    const done = pieces.filter(p => p.completedAt && p.completedAt.getTime() >= slot.start && p.completedAt.getTime() < slot.end)
    // A piece still cycling in this hour (not finished by its end): "piece 7, 1 h 10 m so far"
    const cycling = [...new Set(slotLogsList.filter(l => l.activity === 'CYCLE' && l.pieceId).map(l => l.pieceId!))]
      .filter(pid => !pieces.some(p => p.serialNo === logs.find(l => l.pieceId === pid)?.serialNo && p.completedAt && p.completedAt.getTime() <= within.end))
      .map(pid => {
        const l = logs.find(x => x.pieceId === pid)!
        const since = firstOf.get(pid) ?? l.startedAt.getTime()
        return { serialNo: l.serialNo, sinceMin: mins(Math.max(0, within.end - since)), plannedCycleMin: l.plannedCycleMin === null ? null : Number(l.plannedCycleMin) }
      })
    return {
      start: iso(slot.start), end: iso(slot.end), isBreak: slot.isBreak, lengthMin: mins(slot.end - slot.start), countedMin: mins(Math.max(0, within.end - within.start)),
      runningMin: mins(byCat.get('RUNNING') ?? 0), stoppedMin: mins(byCat.get('STOPPED') ?? 0), noOperatorMin: mins(byCat.get('NO_OPERATOR') ?? 0),
      scheduledBreakMin: mins(byCat.get('SCHEDULED_BREAK') ?? 0), idleMin: mins(byCat.get('IDLE') ?? 0),
      utilisationPct: within.end > within.start && !slot.isBreak ? round1(((byCat.get('RUNNING') ?? 0) / (within.end - within.start)) * 100) : null,
      byActivity: Object.fromEntries([...byAct.entries()].map(([k, v]) => [k, mins(v)])),
      stopReasons: Object.fromEntries([...byStop.entries()].map(([k, v]) => [k, mins(v)])),
      operators: operatorIds.map(id => names.get(id)).filter(Boolean),
      jobs: jobsHere,
      piecesOk: done.filter(p => p.status === 'OK').length, piecesRejected: done.filter(p => p.status === 'REJECTED').length, piecesRework: done.filter(p => p.status === 'REWORK').length,
      pieces: done.map(p => ({ serialNo: p.serialNo, result: p.status, operator: p.operatorName, at: iso(p.completedAt!.getTime()) })),
      cycling,
      throughBreak: slot.isBreak ? (byCat.get('RUNNING') ?? 0) > 0 : false,
    }
  })

  const rowsTotalMs = rows.reduce((s, r) => s + r.countedMin, 0)
  const catSum = c.runningMs + c.stoppedMs + c.noOperatorMs + c.scheduledBreakMs + c.idleMs
  const openTimers = logs.filter(l => !l.endedAt).length
  const checks = [
    { key: 'ADDS_UP', ok: catSum === c.windowMs, text: 'Running + stopped + no operator + break + idle = the shift time counted' },
    {
      key: 'HOURS_ADD_UP', ok: Math.abs(rowsTotalMs - mins(c.windowMs)) < 0.2,
      text: 'The hourly rows add up to the shift total', detail: `rows ${round1(rowsTotalMs)} min, shift ${mins(c.windowMs)} min`,
    },
    { key: 'ONE_OPERATOR_AT_A_TIME', ok: c.overlapMs === 0, text: 'Never two operators timing the machine at once', detail: c.overlapMs ? `${mins(c.overlapMs)} min with overlapping records` : undefined },
    { key: 'ONE_OPEN_TIMER', ok: openTimers <= 1, text: 'At most one timer is running on the machine', detail: openTimers > 1 ? `${openTimers} timers are open` : undefined },
    { key: 'BREAK_FITS', ok: win.breakFits, text: 'The shift break lies inside the shift' },
    { key: 'FORM_ROWS', ok: form.every(r => r.ok), text: 'Every hour of the idle / down-time sheet adds up to its 60 minutes' },
  ]

  return {
    kind: 'MACHINE_HOURLY' as const,
    machine,
    window: windowOut(shift, win, date, nowMs),
    summary: {
      shiftMin: mins(c.windowMs), runningMin: mins(c.runningMs), stoppedMin: mins(c.stoppedMs), noOperatorMin: mins(c.noOperatorMs),
      scheduledBreakMin: mins(c.scheduledBreakMs), idleMin: mins(c.idleMs), runningThroughBreakMin: mins(c.throughBreakMs),
      utilisationPct: c.windowMs - c.scheduledBreakMs > 0 ? round1((c.runningMs / (c.windowMs - c.scheduledBreakMs)) * 100) : null,
      piecesOk: pieces.filter(p => p.status === 'OK').length, piecesRejected: pieces.filter(p => p.status === 'REJECTED').length,
      piecesRework: pieces.filter(p => p.status === 'REWORK').length,
    },
    byActivity: [...c.byActivity.entries()].map(([activity, v]) => ({ activity, minutes: mins(v) })).sort((a, b) => b.minutes - a.minutes),
    stopReasons: [...c.byStopReason.entries()].map(([reason, v]) => ({ reason, minutes: mins(v) })).sort((a, b) => b.minutes - a.minutes),
    hours: rows,
    form: { rows: form.map(r => ({ ...r, start: iso(r.start), end: iso(r.end) })), totals: machineFormTotals(form) },
    operators: [...names.values()],
    handovers: handovers.map(h => ({
      kind: h.kind, from: h.fromOperatorId ? names.get(h.fromOperatorId) ?? null : null, to: names.get(h.toOperatorId) ?? null,
      endedAt: h.endedAt ? iso(h.endedAt.getTime()) : null, startedAt: iso(h.startedAt.getTime()),
      gapMin: h.endedAt ? Math.max(0, mins(h.startedAt.getTime() - h.endedAt.getTime())) : 0, midCycle: h.midCycle, notes: h.notes,
    })),
    breaks: breaks.map(b => ({
      operator: b.operatorName, type: b.breakType, start: iso(b.startedAt.getTime()), end: b.endedAt ? iso(b.endedAt.getTime()) : null,
      machineRunning: b.machineRunning, stopReason: b.stopReason,
    })),
    downtimes: downs.map(d => ({ reason: d.reasonCategory, start: iso(d.startTime.getTime()), end: d.endTime ? iso(d.endTime.getTime()) : null, notes: d.description })),
    pieces: pieces.map(p => ({ serialNo: p.serialNo, result: p.status, operator: p.operatorName, at: iso(p.completedAt!.getTime()), rejectReason: p.rejectReason })),
    checks,
    allChecksOk: checks.every(x => x.ok),
  }
}

export type OperatorShiftReport = Awaited<ReturnType<typeof operatorShiftReport>>
export type MachineHourlyReport = Awaited<ReturnType<typeof machineHourlyReport>>

/** The shift running at an instant (a night shift that began yesterday counts), or null between shifts */
export const shiftRunningAt = <S extends { startTime: string; endTime: string }>(nowMs: number, list: S[], tz = plantTimeZone()): S | null => {
  for (const s of list) {
    for (const day of [dateInZone(nowMs, tz), dateInZone(nowMs - 86_400_000, tz)]) {
      const w = shiftWindow(day, { startTime: s.startTime.slice(0, 5), endTime: s.endTime.slice(0, 5) }, tz)
      if (nowMs >= w.start && nowMs < w.end) return s
    }
  }
  return null
}

/** The shift a given instant falls in, for defaulting the date picker: 'YYYY-MM-DD' of the shift that is running. */
export const shiftDateFor = (nowMs: number, shift: { startTime: string; endTime: string }) => {
  const tz = plantTimeZone()
  const today = dateInZone(nowMs, tz)
  const w = shiftWindow(today, { startTime: shift.startTime.slice(0, 5), endTime: shift.endTime.slice(0, 5) }, tz)
  if (nowMs >= w.start && nowMs < w.end) return today
  // a night shift that began yesterday
  const yesterday = dateInZone(nowMs - 86_400_000, tz)
  return yesterday
}

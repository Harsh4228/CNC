// Automatic scheduling (feature #19), the database side: reads the open work (released / running work orders and
// their unfinished operations), the machines and the shifts, runs planSchedule (autoSchedule.ts) and returns the
// Gantt. Nothing is saved except the planner's pins (planned_start_pin) when a bar is dragged.
//
// "Can we deliver by date X?": the same plan with one more work order of N pieces of an item at the end of the
// queue (its due date X) — its planned finish answers the question without touching the real plan.
import { and, asc, eq, inArray, notInArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { machines, workOrders, jobCards, routingOperations, items, itemRoutings, shifts } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { planSchedule, type PlanMachine, type PlanOperation, type PlanWorkOrder } from './autoSchedule'
import { companyDay, companyDayStart } from '@/services/companyClock'

/** Shifts start from the company's midnight (its time zone), not the server's */
const companyMidnight = (ms: number) => companyDayStart(companyDay(ms)).getTime()

const OPEN_WO = ['RELEASED', 'IN_PROGRESS'] as const
const DEFAULT_SHIFT_HOURS = 8

/** Machines with their working minutes per day and the first shift's start (local time). */
const planMachines = async (): Promise<PlanMachine[]> => {
  const [rows, shiftRows] = await Promise.all([
    db.select({ id: machines.id, code: machines.code, type: machines.machineType, hours: machines.shiftCapacityHours, perDay: machines.shiftsPerDay })
      .from(machines).where(eq(machines.isActive, true)).orderBy(asc(machines.code)),
    db.select({ start: shifts.startTime }).from(shifts).where(eq(shifts.isActive, true)).orderBy(asc(shifts.startTime)),
  ])
  const [h, m] = (shiftRows[0]?.start ?? '08:30').split(':').map(Number)
  return rows.map(r => ({
    id: r.id, code: r.code, machineType: r.type,
    dayMinutes: Math.min(1440, Math.round((Number(r.hours) || DEFAULT_SHIFT_HOURS) * (r.perDay || 1) * 60)),
    dayStartMin: h * 60 + m,
  }))
}

/** Open work orders and their unfinished operations, with times from the routing. */
const openWork = async () => {
  const wos = await db.select({ woId: workOrders.id, woNo: workOrders.woNo, dueDate: workOrders.dueDate, priority: workOrders.priority, itemName: items.name })
    .from(workOrders).leftJoin(items, eq(workOrders.itemId, items.id))
    .where(inArray(workOrders.status, [...OPEN_WO]))
  if (!wos.length) return { wos, ops: [] as (PlanOperation & { status: string; machineCode: string | null })[] }
  const rows = await db.select({
    jobCardId: jobCards.id, jcNo: jobCards.jcNo, woId: jobCards.woId, sequence: jobCards.sequence, machineId: jobCards.machineId,
    status: jobCards.status, plannedQty: jobCards.plannedQty, goodQty: jobCards.goodQty, rejectQty: jobCards.rejectQty,
    pin: jobCards.plannedStartPin, isExternal: jobCards.isExternal, workType: jobCards.workType,
    setupMin: routingOperations.setupTimeMin, cycleMin: routingOperations.cycleTimeMin, machineType: routingOperations.machineType,
    machineCode: machines.code, machineOwnType: machines.machineType,
  })
    .from(jobCards)
    .leftJoin(routingOperations, eq(jobCards.routingOperationId, routingOperations.id))
    .leftJoin(machines, eq(jobCards.machineId, machines.id))
    .where(and(inArray(jobCards.woId, wos.map(w => w.woId)), notInArray(jobCards.status, ['COMPLETED'])))
  // Outside work (vendor), hand work and steps with neither a machine nor a machine type (deburring, packing…)
  // use no machine: not planned on the Gantt, and they do not hold the work order back
  const ops = rows.filter(r => !r.isExternal && r.workType === 'MACHINE' && (r.machineId || r.machineType || r.machineOwnType)).map(r => ({
    jobCardId: r.jobCardId, jcNo: r.jcNo, woId: r.woId,
    woNo: wos.find(w => w.woId === r.woId)?.woNo ?? '',
    sequence: r.sequence, machineId: r.machineId, machineType: r.machineType ?? r.machineOwnType ?? null,
    setupMin: Number(r.setupMin ?? 0), cycleMin: Number(r.cycleMin ?? 0),
    remainingQty: Math.max(0, Number(r.plannedQty) - Number(r.goodQty) - Number(r.rejectQty)),
    notBefore: r.pin, inProgress: r.status === 'IN_PROGRESS', status: r.status, machineCode: r.machineCode,
  }))
  return { wos, ops }
}

/** The plan as the Gantt shows it. */
export const buildSchedule = async (now = new Date()) => {
  const [ms, { wos, ops }] = await Promise.all([planMachines(), openWork()])
  const plan = planSchedule(ms, wos as PlanWorkOrder[], ops, now, companyMidnight)
  const code = new Map(ms.map(m => [m.id, m.code]))
  return {
    generatedAt: now.toISOString(),
    machines: ms.map(m => ({ id: m.id, code: m.code, machineType: m.machineType, dayMinutes: m.dayMinutes })),
    bars: plan.operations.map(o => ({
      jobCardId: o.jobCardId, jcNo: o.jcNo, woId: o.woId, woNo: o.woNo, sequence: o.sequence,
      machineId: o.plannedMachineId, machineCode: o.plannedMachineId ? code.get(o.plannedMachineId) ?? null : null,
      start: o.start?.toISOString() ?? null, end: o.end?.toISOString() ?? null, minutes: o.minutes,
      pinned: !!o.notBefore, inProgress: !!o.inProgress, unplaceable: o.unplaceable,
    })),
    workOrders: plan.workOrders.map(w => ({
      woId: w.woId, woNo: w.woNo, itemName: wos.find(x => x.woId === w.woId)?.itemName ?? null, priority: w.priority,
      dueDate: w.dueDate?.toISOString() ?? null, plannedFinish: w.plannedFinish?.toISOString() ?? null, late: w.late, lateByDays: w.lateByDays,
    })),
    summary: { workOrders: plan.workOrders.length, late: plan.workOrders.filter(w => w.late).length, unplaceable: plan.operations.filter(o => o.unplaceable).length },
  }
}

/** Drag on the Gantt: the operation is planned not before `start` (null = unpin). */
export const pinOperation = async (jobCardId: string, start: Date | null, userId?: string) => {
  const [jc] = await db.update(jobCards).set({ plannedStartPin: start }).where(eq(jobCards.id, jobCardId))
    .returning({ id: jobCards.id, jcNo: jobCards.jcNo })
  if (!jc) throw new AppError('Job card not found', 404)
  await writeAudit(db, { userId, action: start ? 'SCHEDULE_PINNED' : 'SCHEDULE_UNPINNED', entityType: 'job_card', entityId: jc.id, newValues: { jcNo: jc.jcNo, start: start?.toISOString() ?? null } })
  return jc
}

/**
 * Can N pieces of an item be delivered by a date? Planned after all open work (so nothing already promised moves),
 * with the times of the item's active routing.
 */
export const canDeliver = async (itemId: string, qty: number, by: Date, now = new Date()) => {
  const [item] = await db.select({ id: items.id, code: items.code, name: items.name }).from(items).where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)
  const [routing] = await db.select({ id: itemRoutings.id }).from(itemRoutings)
    .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true))).limit(1)
  if (!routing) throw new AppError(`${item.code} has no active routing — add one to plan it`, 409)
  const steps = await db.select({ sequence: routingOperations.sequence, machineType: routingOperations.machineType, setupMin: routingOperations.setupTimeMin, cycleMin: routingOperations.cycleTimeMin })
    .from(routingOperations).where(eq(routingOperations.routingId, routing.id)).orderBy(asc(routingOperations.sequence))
  const machineSteps = steps.filter(s => s.machineType)
  if (!machineSteps.length) throw new AppError(`The routing of ${item.code} has no machine steps to plan`, 409)

  const [ms, { wos, ops }] = await Promise.all([planMachines(), openWork()])
  // Last in the queue: a due date after every open one keeps promised work first
  const latest = Math.max(by.getTime(), ...wos.map(w => w.dueDate?.getTime() ?? 0))
  const probe: PlanWorkOrder = { woId: 'PROBE', woNo: 'ZZZ-PROBE', dueDate: new Date(latest + 1), priority: 'LOW' }
  const probeOps: PlanOperation[] = machineSteps.map(s => ({
    jobCardId: `PROBE-${s.sequence}`, jcNo: `Op ${s.sequence}`, woId: 'PROBE', woNo: probe.woNo, sequence: s.sequence,
    machineId: null, machineType: s.machineType, setupMin: Number(s.setupMin ?? 0), cycleMin: Number(s.cycleMin ?? 0), remainingQty: qty,
  }))
  const plan = planSchedule(ms, [...(wos as PlanWorkOrder[]), probe], [...ops, ...probeOps], now, companyMidnight)
  const steps2 = plan.operations.filter(o => o.woId === 'PROBE')
  const missing = steps2.filter(o => o.unplaceable).map(o => o.machineType)
  const finish = plan.workOrders.find(w => w.woId === 'PROBE')?.plannedFinish ?? null
  return {
    item, qty, by: by.toISOString(),
    possible: !!finish && finish <= by,
    plannedFinish: finish?.toISOString() ?? null,
    missingMachineTypes: [...new Set(missing)],
    steps: steps2.map(o => ({ sequence: o.sequence, machineType: o.machineType, machineId: o.plannedMachineId, minutes: o.minutes, start: o.start?.toISOString() ?? null, end: o.end?.toISOString() ?? null })),
  }
}

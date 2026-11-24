// Automatic scheduling (feature #19), the planning rule only — no database (tests/autoSchedule.test.ts).
//
// Finite capacity, forward from now:
//   - every machine works its shift minutes per day (shift hours × shifts per day, 8 h × 1 when blank), from the
//     shift start; nothing is planned outside them;
//   - work orders go in order of due date (then priority, then work order no.): earliest due date first;
//   - within a work order the operations follow their sequence: an operation starts only after the previous one ends;
//   - an operation needs setup + remaining pieces × cycle time minutes on its machine (or the free machine of its
//     type that finishes it first); one machine does one operation at a time;
//   - a pinned start (dragged on the Gantt) is kept: the operation does not start before it.
// Each work order then has a planned finish, and is late when that is after its due date.

export interface PlanMachine {
  id: string
  code: string
  machineType: string
  /** Working minutes per day */
  dayMinutes: number
  /** Shift start, minutes after midnight (local) */
  dayStartMin: number
}

export interface PlanOperation {
  jobCardId: string
  jcNo: string
  woId: string
  woNo: string
  sequence: number
  /** The machine it is assigned to; null = any machine of `machineType` */
  machineId: string | null
  machineType: string | null
  setupMin: number
  cycleMin: number
  remainingQty: number
  /** Planner's pin from the Gantt: not before this */
  notBefore?: Date | null
  /** Already running: it continues on its machine from now */
  inProgress?: boolean
}

export interface PlanWorkOrder { woId: string; woNo: string; dueDate: Date | null; priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT' }

export interface PlannedOperation extends PlanOperation {
  plannedMachineId: string | null
  start: Date | null
  end: Date | null
  minutes: number
  /** No machine of its type exists */
  unplaceable: boolean
}

export interface PlannedWorkOrder extends PlanWorkOrder {
  plannedFinish: Date | null
  late: boolean
  lateByDays: number
}

const PRIORITY_RANK = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 } as const
const MIN = 60_000
const DAY = 86_400_000

/** Minutes an operation needs: setup + remaining pieces × cycle (whole minutes, at least 1). */
export const operationMinutes = (o: Pick<PlanOperation, 'setupMin' | 'cycleMin' | 'remainingQty' | 'inProgress'>) =>
  Math.max(1, Math.ceil((o.inProgress ? 0 : o.setupMin) + Math.max(0, o.remainingQty) * o.cycleMin))

/**
 * The end of `minutes` of work on a machine starting not before `from`, counting only its working hours.
 * Returns the real start (moved into the next shift if `from` is outside one) and the end.
 */
/** Midnight of the day holding `ms`, in the server's own time zone (the service passes the company's) */
export const localMidnight = (ms: number) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }

export const placeOnCalendar = (m: PlanMachine, from: Date, minutes: number, midnightOf: (ms: number) => number = localMidnight) => {
  const dayStart = (d: Date) => midnightOf(d.getTime()) + m.dayStartMin * MIN
  let t = from.getTime()
  let left = minutes
  let start: number | null = null
  for (let guard = 0; left > 0 && guard < 3660; guard++) {
    let open = dayStart(new Date(t))
    if (t < open - DAY + m.dayMinutes * MIN) open -= DAY      // still inside yesterday's shift (night shift past midnight)
    const close = open + m.dayMinutes * MIN
    if (t < open) t = open
    if (t >= close) { t = open + DAY; continue }
    if (start === null) start = t
    const take = Math.min(left, (close - t) / MIN)
    t += take * MIN
    left -= take
    if (left > 0) t = open + DAY
  }
  return { start: new Date(start ?? t), end: new Date(t) }
}

const byDue = (a: PlanWorkOrder, b: PlanWorkOrder) =>
  (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity)
  || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
  || a.woNo.localeCompare(b.woNo)

/** Plans every open operation; returns the operations with start / end and each work order's planned finish. */
export const planSchedule = (machines: PlanMachine[], workOrders: PlanWorkOrder[], operations: PlanOperation[], now = new Date(), midnightOf: (ms: number) => number = localMidnight) => {
  const free = new Map(machines.map(m => [m.id, now.getTime()]))
  const machineById = new Map(machines.map(m => [m.id, m]))
  const planned: PlannedOperation[] = []
  // Running work first: it holds its machine from now
  const order = [...workOrders].sort(byDue)
  const opsOf = (woId: string) => operations.filter(o => o.woId === woId).sort((a, b) => a.sequence - b.sequence)

  for (const o of operations.filter(x => x.inProgress && x.machineId && machineById.has(x.machineId))) {
    const m = machineById.get(o.machineId!)!
    const minutes = operationMinutes(o)
    const at = placeOnCalendar(m, now, minutes, midnightOf)
    free.set(m.id, at.end.getTime())
    planned.push({ ...o, plannedMachineId: m.id, start: at.start, end: at.end, minutes, unplaceable: false })
  }

  for (const wo of order) {
    let ready = now.getTime()
    for (const o of opsOf(wo.woId)) {
      const done = planned.find(p => p.jobCardId === o.jobCardId)
      if (done) { ready = Math.max(ready, done.end!.getTime()); continue }
      const minutes = operationMinutes(o)
      const candidates = o.machineId ? machines.filter(m => m.id === o.machineId) : machines.filter(m => m.machineType === o.machineType)
      if (!candidates.length) {
        planned.push({ ...o, plannedMachineId: null, start: null, end: null, minutes, unplaceable: true })
        continue
      }
      const notBefore = Math.max(ready, o.notBefore?.getTime() ?? 0)
      // The candidate that finishes it first
      const best = candidates
        .map(m => ({ m, at: placeOnCalendar(m, new Date(Math.max(notBefore, free.get(m.id) ?? now.getTime())), minutes, midnightOf) }))
        .sort((a, b) => a.at.end.getTime() - b.at.end.getTime())[0]
      free.set(best.m.id, best.at.end.getTime())
      ready = best.at.end.getTime()
      planned.push({ ...o, plannedMachineId: best.m.id, start: best.at.start, end: best.at.end, minutes, unplaceable: false })
    }
  }

  const finishes: PlannedWorkOrder[] = order.map(wo => {
    const ops = planned.filter(p => p.woId === wo.woId)
    const ends = ops.map(p => p.end?.getTime()).filter((n): n is number => n !== undefined)
    const plannedFinish = ops.some(p => p.unplaceable) || !ends.length ? null : new Date(Math.max(...ends))
    const late = !!(plannedFinish && wo.dueDate && plannedFinish > wo.dueDate)
    return { ...wo, plannedFinish, late, lateByDays: late ? Math.ceil((plannedFinish!.getTime() - wo.dueDate!.getTime()) / DAY) : 0 }
  })
  return { operations: planned, workOrders: finishes }
}

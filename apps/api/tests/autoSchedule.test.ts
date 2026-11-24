// Run: bun test tests/autoSchedule.test.ts   (from apps/api)
// Automatic scheduling (#19): finite capacity, earliest due date first, operations in sequence. No database.
import { test, expect, describe } from 'bun:test'
import { planSchedule, placeOnCalendar, operationMinutes, type PlanMachine, type PlanOperation, type PlanWorkOrder } from '../src/modules/production/autoSchedule'

// One 8 h shift from 08:30 (510 min after midnight)
const vmc: PlanMachine = { id: 'vmc', code: 'VMC-001', machineType: 'VMC', dayMinutes: 480, dayStartMin: 510 }
const vmc2: PlanMachine = { id: 'vmc2', code: 'VMC-002', machineType: 'VMC', dayMinutes: 480, dayStartMin: 510 }
const lathe: PlanMachine = { id: 'lathe', code: 'LAT-001', machineType: 'LATHE', dayMinutes: 480, dayStartMin: 510 }
const at = (d: string) => new Date(`2026-11-25T${d}:00`)
const op = (o: Partial<PlanOperation> & Pick<PlanOperation, 'jobCardId' | 'woId' | 'sequence'>): PlanOperation =>
  ({ jcNo: o.jobCardId, woNo: o.woId, machineId: null, machineType: 'VMC', setupMin: 0, cycleMin: 1, remainingQty: 60, ...o })
const wo = (woId: string, due: string | null, priority: PlanWorkOrder['priority'] = 'NORMAL'): PlanWorkOrder =>
  ({ woId, woNo: woId, dueDate: due ? new Date(`${due}T20:00:00`) : null, priority })

describe('calendar', () => {
  test('minutes = setup + pieces × cycle; a running operation needs no setup again', () => {
    expect(operationMinutes({ setupMin: 30, cycleMin: 2.5, remainingQty: 40 })).toBe(130)
    expect(operationMinutes({ setupMin: 30, cycleMin: 2.5, remainingQty: 40, inProgress: true })).toBe(100)
  })
  test('work that fits in the shift', () => {
    const r = placeOnCalendar(vmc, at('09:00'), 120)
    expect(r.start).toEqual(at('09:00'))
    expect(r.end).toEqual(at('11:00'))
  })
  test('before the shift: starts at 08:30', () => expect(placeOnCalendar(vmc, at('06:00'), 60).start).toEqual(at('08:30')))
  test('runs past 16:30: the rest goes to the next day', () => {
    const r = placeOnCalendar(vmc, at('15:30'), 120)
    expect(r.end).toEqual(new Date('2026-11-26T09:30:00'))
  })
  test('after the shift: tomorrow morning', () => expect(placeOnCalendar(vmc, at('18:00'), 30).start).toEqual(new Date('2026-11-26T08:30:00')))
})

describe('plan', () => {
  const now = at('08:30')
  test('earliest due date goes first on a shared machine', () => {
    const { operations } = planSchedule([vmc], [wo('WO-B', '2026-11-28'), wo('WO-A', '2026-11-26')],
      [op({ jobCardId: 'b1', woId: 'WO-B', sequence: 10, machineId: 'vmc' }), op({ jobCardId: 'a1', woId: 'WO-A', sequence: 10, machineId: 'vmc' })], now)
    const a = operations.find(o => o.jobCardId === 'a1')!
    const b = operations.find(o => o.jobCardId === 'b1')!
    expect(a.start).toEqual(at('08:30'))
    expect(b.start).toEqual(a.end)
  })
  test('the next operation waits for the previous one', () => {
    const { operations } = planSchedule([vmc, lathe], [wo('WO-A', '2026-11-30')], [
      op({ jobCardId: 'a1', woId: 'WO-A', sequence: 10, machineType: 'LATHE', remainingQty: 120 }),
      op({ jobCardId: 'a2', woId: 'WO-A', sequence: 20, machineType: 'VMC', remainingQty: 60 }),
    ], now)
    expect(operations.find(o => o.jobCardId === 'a2')!.start).toEqual(operations.find(o => o.jobCardId === 'a1')!.end)
  })
  test('of two free machines of the type, the one finishing first is used', () => {
    const { operations } = planSchedule([vmc, vmc2], [wo('WO-A', '2026-11-26'), wo('WO-B', '2026-11-26')], [
      op({ jobCardId: 'a1', woId: 'WO-A', sequence: 10 }), op({ jobCardId: 'b1', woId: 'WO-B', sequence: 10 }),
    ], now)
    expect(new Set(operations.map(o => o.plannedMachineId))).toEqual(new Set(['vmc', 'vmc2']))
  })
  test('late when the planned finish is after the due date', () => {
    // 1000 min of work on one 8 h machine from today 08:30 → finishes on day 3
    const { workOrders } = planSchedule([vmc], [wo('WO-A', '2026-11-25')], [op({ jobCardId: 'a1', woId: 'WO-A', sequence: 10, machineId: 'vmc', remainingQty: 1000 })], now)
    expect(workOrders[0].late).toBe(true)
    expect(workOrders[0].lateByDays).toBeGreaterThanOrEqual(1)
  })
  test('a pinned start (dragged on the Gantt) is kept', () => {
    const { operations } = planSchedule([vmc], [wo('WO-A', '2026-11-30')], [op({ jobCardId: 'a1', woId: 'WO-A', sequence: 10, machineId: 'vmc', notBefore: at('13:00') })], now)
    expect(operations[0].start).toEqual(at('13:00'))
  })
  test('running work holds its machine first', () => {
    const { operations } = planSchedule([vmc], [wo('WO-A', '2026-11-26'), wo('WO-R', '2026-12-30')], [
      op({ jobCardId: 'r1', woId: 'WO-R', sequence: 10, machineId: 'vmc', inProgress: true, remainingQty: 90 }),
      op({ jobCardId: 'a1', woId: 'WO-A', sequence: 10, machineId: 'vmc' }),
    ], now)
    expect(operations.find(o => o.jobCardId === 'a1')!.start).toEqual(at('10:00'))
  })
  test('no machine of the type: not placed, no finish date', () => {
    const { operations, workOrders } = planSchedule([vmc], [wo('WO-A', '2026-11-26')], [op({ jobCardId: 'a1', woId: 'WO-A', sequence: 10, machineType: 'GRINDING' })], now)
    expect(operations[0].unplaceable).toBe(true)
    expect(workOrders[0].plannedFinish).toBeNull()
  })
})

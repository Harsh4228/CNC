// Run: bun test   (from apps/api) — the Excel files of the shift reports are built from a report object (no database)
import { test, expect } from 'bun:test'
import ExcelJS from 'exceljs'
import { operatorReportExcel, machineReportExcel } from '../src/modules/reports/shiftReportExcel'
import type { OperatorShiftReport, MachineHourlyReport } from '../src/modules/reports/shiftReports'

const window = {
  shiftName: 'Day', date: '2026-10-24', timeZone: 'Asia/Kolkata', start: '2026-10-24T03:00:00.000Z', end: '2026-10-24T15:00:00.000Z', hours: 12,
  scheduledBreak: { start: '2026-10-24T07:00:00.000Z', end: '2026-10-24T08:00:00.000Z' }, breakFits: true, inProgress: false, countedUntil: '2026-10-24T15:00:00.000Z',
}
const checks = [{ key: 'ADDS_UP', ok: true, text: 'adds up' }, { key: 'X', ok: false, text: 'broken', detail: '5 min' }]

const opRow = (start: string, end: string, extra: Record<string, unknown> = {}) => ({
  start, end, isBreak: false, lengthMin: 60, countedMin: 60, partNumber: 'PI-1729', batchNo: 'PL-26-00001', setup: '2nd', targetQtyHr: 3, actualQty: 1, partRejQty: 0, toolRejQty: 0,
  reworkQty: 0, proTimeMin: 20, toolChangeMin: 10, loadingMin: 10, settingMin: 0, machineMin: 30, measurementMin: 10, ptoMin: 0, otherWorkMin: 0, breakMin: 0, notPresentMin: 0,
  notBookedMin: 0, ok: true, ...extra,
})
const machRow = (start: string, end: string, extra: Record<string, unknown> = {}) => ({
  start, end, isBreak: false, lengthMin: 60, countedMin: 60, remark: 'PI-1729 Turning', airFaultMin: 0, powerCutMin: 0, breakdownMin: 30, cuttingOilMin: 0, noLoadMin: 0,
  scrapRemoveMin: 15, noOperatorMin: 0, otherMin: 0, totalMin: 45, runningMin: 15, breakMin: 0, notRecordedMin: 0, ok: true, ...extra,
})
const LUNCH = { start: '2026-10-24T07:00:00.000Z', end: '2026-10-24T08:00:00.000Z' }

const operator = {
  kind: 'OPERATOR_SHIFT',
  form: {
    rows: [opRow('2026-10-24T03:00:00.000Z', '2026-10-24T04:00:00.000Z'), opRow(LUNCH.start, LUNCH.end, { isBreak: true, breakMin: 60, partNumber: '', machineMin: 0, toolChangeMin: 0, loadingMin: 0, measurementMin: 0, actualQty: 0 })],
    totals: { actualQty: 1, partRejQty: 0, toolRejQty: 0, reworkQty: 0, proTimeMin: 20, toolChangeMin: 10, loadingMin: 10, settingMin: 0, machineMin: 30, measurementMin: 10, ptoMin: 0, otherWorkMin: 0, breakMin: 60, notPresentMin: 0, notBookedMin: 0, totalMin: 120 },
  }, operator: { id: 'o1', code: 'OPI000001', name: 'Ravi' }, window,
  summary: {
    shiftMin: 720, workMin: 540, breakMin: 60, notPresentMin: 75, unbookedMin: 45, availableMin: 585, utilisationPct: 92.3, lossMin: 20, lateStartMin: 75,
    arrivedAt: '2026-10-24T04:15:00.000Z', leftAt: null, piecesOk: 3, piecesRejected: 1, piecesRework: 0, efficiencyPct: 88.1, piecesWithoutPlannedCycle: 0,
  },
  byActivity: [{ activity: 'CYCLE', minutes: 400 }, { activity: 'SETUP', minutes: 140 }],
  byBreak: [{ type: 'LUNCH', minutes: 60 }],
  jobs: [{ woNo: 'WO-1', itemCode: 'GI0001', operationName: 'Turning', machineCode: 'M1', taskNo: 'T-1', plannedSetupMin: 30, plannedCycleMin: 120, byActivity: { CYCLE: 400 }, totalMin: 540, actualSetupMin: 140, piecesOk: 3, piecesRejected: 1, piecesRework: 0 }],
  pieces: [{ serialNo: 'PL-1-001', result: 'OK', machineCode: 'M1', woNo: 'WO-1', operationName: 'Turning', startedAt: '2026-10-24T04:15:00.000Z', completedAt: '2026-10-24T06:15:00.000Z', rejectReason: null }],
  timeline: [{ start: '2026-10-24T04:15:00.000Z', end: '2026-10-24T06:15:00.000Z', minutes: 120, category: 'WORK', label: 'CYCLE', machineCode: 'M1', piece: 'PL-1-001', workOrder: 'WO-1' }],
  breaks: [{ type: 'LUNCH', start: '2026-10-24T07:00:00.000Z', end: '2026-10-24T08:00:00.000Z', machineRunning: false, stopReason: 'LUNCH_BREAK' }],
  downtimes: [{ machineCode: 'M1', reason: 'LUNCH_BREAK', start: '2026-10-24T07:00:00.000Z', end: '2026-10-24T08:00:00.000Z', notes: null }],
  handovers: [{ kind: 'LATE_START', machineCode: 'M1', direction: 'IN', endedAt: null, startedAt: '2026-10-24T04:15:00.000Z', gapMin: 0, midCycle: false, notes: null }],
  checks, allChecksOk: false,
} as unknown as OperatorShiftReport

const machine = {
  kind: 'MACHINE_HOURLY',
  form: {
    rows: [machRow('2026-10-24T03:00:00.000Z', '2026-10-24T04:00:00.000Z'), machRow(LUNCH.start, LUNCH.end, { isBreak: true, breakMin: 60, remark: '', breakdownMin: 0, scrapRemoveMin: 0, totalMin: 0, runningMin: 0 })],
    totals: { airFaultMin: 0, powerCutMin: 0, breakdownMin: 30, cuttingOilMin: 0, noLoadMin: 0, scrapRemoveMin: 15, noOperatorMin: 0, otherMin: 0, totalMin: 45, runningMin: 15, breakMin: 60, notRecordedMin: 0 },
  }, machine: { id: 'm1', code: 'M1', name: 'VMC 1' }, window,
  summary: { shiftMin: 720, runningMin: 500, stoppedMin: 60, noOperatorMin: 75, scheduledBreakMin: 0, idleMin: 85, runningThroughBreakMin: 0, utilisationPct: 69.4, piecesOk: 3, piecesRejected: 1, piecesRework: 0 },
  byActivity: [{ activity: 'CYCLE', minutes: 400 }], stopReasons: [{ reason: 'LUNCH_BREAK', minutes: 60 }],
  hours: [{
    start: '2026-10-24T03:00:00.000Z', end: '2026-10-24T04:00:00.000Z', isBreak: false, lengthMin: 60, countedMin: 60, runningMin: 0, stoppedMin: 0, noOperatorMin: 60,
    scheduledBreakMin: 0, idleMin: 0, utilisationPct: 0, byActivity: {}, stopReasons: {}, operators: [], jobs: [], piecesOk: 0, piecesRejected: 0, piecesRework: 0,
    pieces: [], cycling: [{ serialNo: 'PL-1-002', sinceMin: 70, plannedCycleMin: 180 }], throughBreak: false,
  }],
  operators: ['Ravi'], handovers: [{ kind: 'SHIFT_CHANGE', from: 'Ravi', to: 'Sam', endedAt: '2026-10-24T09:00:00.000Z', startedAt: '2026-10-24T09:12:00.000Z', gapMin: 12, midCycle: true, notes: null }],
  breaks: [], downtimes: [], pieces: [], checks, allChecksOk: false,
} as unknown as MachineHourlyReport

const sheetText = async (buffer: Buffer) => {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer as unknown as ArrayBuffer)
  const lines: string[] = []
  wb.worksheets[0].eachRow(row => lines.push((row.values as unknown[]).slice(1).map(v => String(v ?? '')).join(' | ')))
  return lines.join('\n')
}

test('operator Excel has the title, the summary, the timeline and the check results', async () => {
  const { buffer, fileName } = await operatorReportExcel(operator)
  expect(fileName).toBe('operator-shift-OPI000001-2026-10-24.xlsx')
  const text = await sheetText(buffer)
  expect(text).toContain('Ravi (OPI000001)')
  expect(text).toContain('Day, 2026-10-24: 08:30 to 20:30')   // the plant's wall clock, not UTC
  expect(text).toContain('Late start (min) | 75')
  expect(text).toContain('Took over')
  expect(text).toContain('FAILED | broken | 5 min')
})

test('machine Excel shows the hour rows, the piece still in the machine and the handover gap', async () => {
  const { buffer, fileName } = await machineReportExcel(machine)
  expect(fileName).toBe('machine-hourly-M1-2026-10-24-Day.xlsx')
  const text = await sheetText(buffer)
  expect(text).toContain('M1 VMC 1')
  expect(text).toContain('08:30 | 09:30')
  expect(text).toContain('PL-1-002: 1h 10m so far of 3h 00m')
  expect(text).toContain('Shift change | Ravi | Sam')
})

const sheetByName = async (buffer: Buffer, name: string) => {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer as unknown as ArrayBuffer)
  const ws = wb.getWorksheet(name)
  const lines: string[] = []
  ws?.eachRow(row => lines.push((row.values as unknown[]).slice(1).map(v => String(v ?? '')).join(' | ')))
  return lines.join('\n')
}

test('operator workbook has the hourly form of the shop: heading columns, the hour row, the lunch line and the totals', async () => {
  const { buffer } = await operatorReportExcel(operator)
  const text = await sheetByName(buffer, 'Operator form')
  expect(text).toContain('DAILY OPERATOR REPORT')
  expect(text).toContain('PART & TOOLS SETTING TIME')
  expect(text).toContain('08:30-09:30 | PI-1729 | PL-26-00001 | 2nd | 3 | 1')
  expect(text).toContain('12:30-13:30 | LUNCH TIME')
  expect(text).toContain('TOTAL')
})

test('machine workbook has the idle / down-time sheet with its own columns and the lunch line', async () => {
  const { buffer } = await machineReportExcel(machine)
  const text = await sheetByName(buffer, 'Idle - down time')
  expect(text).toContain('DAILY MACHINE IDLE TIME / DOWN TIME CODES')
  expect(text).toContain('SCRAP REMOVE TIME')
  expect(text).toContain('08:30-09:30 | PI-1729 Turning |  |  | 30 |  |  | 15 |  |  | 45')
  expect(text).toContain('12:30-13:30 | LUNCH TIME')
})

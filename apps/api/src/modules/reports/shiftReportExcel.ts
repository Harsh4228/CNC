// Excel for the operator shift report and the machine hourly report — same numbers as the screen (built from the same
// report object), times shown on the plant's wall clock.
import ExcelJS from 'exceljs'
import { plantTimeZone, type OperatorShiftReport, type MachineHourlyReport } from './shiftReports'

const tz = () => plantTimeZone()
const clock = (isoStr: string | null) =>
  isoStr ? new Date(isoStr).toLocaleTimeString('en-GB', { timeZone: tz(), hour: '2-digit', minute: '2-digit' }) : ''
const stamp = (isoStr: string | null) =>
  isoStr ? new Date(isoStr).toLocaleString('en-GB', { timeZone: tz(), day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
const hm = (min: number) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m`
const words = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, c => c.toUpperCase())

const HEAD = { bold: true, color: { argb: 'FFFFFFFF' } } as const
const HEAD_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3A5F' } } as const

const table = (ws: ExcelJS.Worksheet, title: string, header: string[], rows: (string | number | null)[][]) => {
  ws.addRow([])
  ws.addRow([title]).font = { bold: true, size: 12 }
  const h = ws.addRow(header)
  h.font = HEAD
  h.eachCell(c => { c.fill = HEAD_FILL })
  if (!rows.length) ws.addRow(['—'])
  for (const r of rows) ws.addRow(r)
}

const checksTable = (ws: ExcelJS.Worksheet, checks: { ok: boolean; text: string; detail?: string }[]) =>
  table(ws, 'Checks', ['Result', 'Check', 'Detail'], checks.map(c => [c.ok ? 'OK' : 'FAILED', c.text, c.detail ?? '']))

const widths = (ws: ExcelJS.Worksheet) => { ws.columns.forEach(col => { col.width = 22 }) }

const finish = async (wb: ExcelJS.Workbook) => Buffer.from(await wb.xlsx.writeBuffer())

export const operatorReportExcel = async (r: OperatorShiftReport) => {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Operator shift')
  ws.addRow([`Operator shift report — ${r.operator.name} (${r.operator.code})`]).font = { bold: true, size: 14 }
  ws.addRow([`${r.window.shiftName}, ${r.window.date}: ${clock(r.window.start)} to ${clock(r.window.end)}${r.window.inProgress ? ` (counted until ${clock(r.window.countedUntil)})` : ''}`])
  const s = r.summary
  table(ws, 'Summary', ['Item', 'Value'], [
    ['Shift time counted', hm(s.shiftMin)], ['Worked', hm(s.workMin)], ['Break', hm(s.breakMin)],
    ['Not present (late start / handed over)', hm(s.notPresentMin)], ['Unbooked', hm(s.unbookedMin)], ['Available to work', hm(s.availableMin)],
    ['Utilisation %', s.utilisationPct], ['Loss time (waiting, tool change, other)', hm(s.lossMin)], ['Late start (min)', s.lateStartMin],
    ['Pieces OK', s.piecesOk], ['Pieces rejected', s.piecesRejected], ['Pieces to rework', s.piecesRework], ['Efficiency %', s.efficiencyPct],
  ])
  table(ws, 'Time by activity', ['Activity', 'Minutes', 'Time'], r.byActivity.map(a => [words(a.activity), a.minutes, hm(a.minutes)]))
  table(ws, 'Breaks', ['Type', 'From', 'To', 'Machine'], r.breaks.map(b => [
    words(b.type), clock(b.start), clock(b.end), b.machineRunning ? 'Kept running' : `Stopped${b.stopReason ? ` (${words(b.stopReason)})` : ''}`,
  ]))
  table(ws, 'Jobs worked', ['Work order', 'Item', 'Operation', 'Machine', 'Task', 'Time', 'Setup (actual / planned min)', 'Planned cycle min', 'OK', 'Rejected', 'Rework'],
    r.jobs.map(j => [j.woNo, j.itemCode, j.operationName, j.machineCode, j.taskNo, hm(j.totalMin), `${j.actualSetupMin} / ${j.plannedSetupMin ?? '—'}`, j.plannedCycleMin, j.piecesOk, j.piecesRejected, j.piecesRework]))
  table(ws, 'Pieces', ['Serial', 'Result', 'Machine', 'Work order', 'Operation', 'Started', 'Finished', 'Reason'],
    r.pieces.map(p => [p.serialNo, p.result, p.machineCode, p.woNo, p.operationName, clock(p.startedAt), clock(p.completedAt), p.rejectReason]))
  table(ws, 'Handovers', ['Direction', 'Kind', 'Machine', 'Outgoing stopped', 'Incoming started', 'Gap (min)', 'Mid-cycle', 'Notes'],
    r.handovers.map(h => [h.direction === 'IN' ? 'Took over' : 'Handed over', words(h.kind), h.machineCode, clock(h.endedAt), clock(h.startedAt), h.gapMin, h.midCycle ? 'Yes' : '', h.notes]))
  table(ws, 'Machine stops during the shift', ['Machine', 'Reason', 'From', 'To', 'Notes'],
    r.downtimes.map(d => [d.machineCode, words(d.reason), stamp(d.start), stamp(d.end), d.notes]))
  table(ws, 'Timeline', ['From', 'To', 'Minutes', 'What', 'Detail', 'Machine', 'Piece', 'Work order'],
    r.timeline.map(t => [clock(t.start), clock(t.end), t.minutes, words(t.category), words(t.label), t.machineCode, t.piece, t.workOrder]))
  checksTable(ws, r.checks)
  widths(ws)
  addOperatorForm(wb, r)
  return { buffer: await finish(wb), fileName: `operator-shift-${r.operator.code}-${r.window.date}.xlsx` }
}

export const machineReportExcel = async (r: MachineHourlyReport) => {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Machine hourly')
  ws.addRow([`Machine hourly report — ${r.machine.code} ${r.machine.name}`]).font = { bold: true, size: 14 }
  ws.addRow([`${r.window.shiftName}, ${r.window.date}: ${clock(r.window.start)} to ${clock(r.window.end)}${r.window.inProgress ? ` (counted until ${clock(r.window.countedUntil)})` : ''}`])
  const s = r.summary
  table(ws, 'Summary', ['Item', 'Value'], [
    ['Shift time counted', hm(s.shiftMin)], ['Running', hm(s.runningMin)], ['Stopped (with reason)', hm(s.stoppedMin)], ['No operator', hm(s.noOperatorMin)],
    ['Scheduled break (not logged)', hm(s.scheduledBreakMin)], ['Idle', hm(s.idleMin)], ['Ran through a break', hm(s.runningThroughBreakMin)],
    ['Utilisation % (of time outside the scheduled break)', s.utilisationPct], ['Pieces OK', s.piecesOk], ['Pieces rejected', s.piecesRejected], ['Pieces to rework', s.piecesRework],
  ])
  table(ws, 'Hour by hour', [
    'From', 'To', 'Running', 'Stopped', 'No operator', 'Break', 'Idle', 'Util %', 'Operator(s)', 'Job', 'What ran', 'Why stopped', 'OK', 'Rejected', 'Rework', 'Piece in the machine',
  ], r.hours.map(h => [
    clock(h.start), clock(h.end), hm(h.runningMin), hm(h.stoppedMin), hm(h.noOperatorMin), hm(h.scheduledBreakMin), hm(h.idleMin), h.utilisationPct,
    h.operators.join(', '), h.jobs.join(' | '),
    Object.entries(h.byActivity).map(([k, v]) => `${words(k)} ${v}m`).join(', '),
    Object.entries(h.stopReasons).map(([k, v]) => `${words(k)} ${v}m`).join(', '),
    h.piecesOk, h.piecesRejected, h.piecesRework,
    h.cycling.map(c => `${c.serialNo ?? 'piece'}: ${hm(c.sinceMin)} so far${c.plannedCycleMin ? ` of ${hm(c.plannedCycleMin)}` : ''}`).join('; '),
  ]))
  table(ws, 'Time by activity', ['Activity', 'Minutes'], r.byActivity.map(a => [words(a.activity), a.minutes]))
  table(ws, 'Why the machine stopped', ['Reason', 'Minutes'], r.stopReasons.map(a => [words(a.reason), a.minutes]))
  table(ws, 'Handovers', ['Kind', 'From', 'To', 'Outgoing stopped', 'Incoming started', 'Gap (min)', 'Mid-cycle', 'Notes'],
    r.handovers.map(h => [words(h.kind), h.from, h.to, clock(h.endedAt), clock(h.startedAt), h.gapMin, h.midCycle ? 'Yes' : '', h.notes]))
  table(ws, 'Operator breaks', ['Operator', 'Type', 'From', 'To', 'Machine'],
    r.breaks.map(b => [b.operator, words(b.type), clock(b.start), clock(b.end), b.machineRunning ? 'Kept running' : `Stopped${b.stopReason ? ` (${words(b.stopReason)})` : ''}`]))
  table(ws, 'Pieces finished', ['Serial', 'Result', 'Operator', 'At', 'Reason'], r.pieces.map(p => [p.serialNo, p.result, p.operator, clock(p.at), p.rejectReason]))
  checksTable(ws, r.checks)
  widths(ws)
  addMachineForm(wb, r)
  return { buffer: await finish(wb), fileName: `machine-hourly-${r.machine.code}-${r.window.date}-${r.window.shiftName.replace(/\W+/g, '')}.xlsx` }
}

// ── The shop's two paper forms, as sheets of the same workbooks ──────────────

const FORM_BORDER = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } } as const
const num = (v: number) => (v === 0 ? '' : v)

const formSheet = (wb: ExcelJS.Workbook, name: string, title: string, meta: [string, string][], header: string[], body: (string | number)[][], totals: (string | number)[], note: string) => {
  const ws = wb.addWorksheet(name, { pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 1 } })
  ws.mergeCells(1, 1, 1, header.length)
  const t = ws.getCell(1, 1); t.value = title; t.font = { bold: true, size: 14 }; t.alignment = { horizontal: 'center' }
  const m = ws.addRow(meta.flat()); m.font = { bold: true }
  const h = ws.addRow(header)
  h.font = { bold: true, size: 9 }; h.alignment = { wrapText: true, horizontal: 'center', vertical: 'middle' }; h.height = 42
  h.eachCell(c => { c.border = FORM_BORDER; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFEFEF' } } })
  for (const r of body) { const row = ws.addRow(r); row.eachCell({ includeEmpty: true }, c => { c.border = FORM_BORDER; c.alignment = { horizontal: 'center', vertical: 'middle' } }); row.getCell(2).alignment = { horizontal: 'left' } }
  const tot = ws.addRow(totals); tot.font = { bold: true }
  tot.eachCell({ includeEmpty: true }, c => { c.border = FORM_BORDER; c.alignment = { horizontal: 'center' } })
  ws.addRow([note]).font = { italic: true, size: 9 }
  ws.getColumn(1).width = 14; ws.getColumn(2).width = 30
  for (let i = 3; i <= header.length; i++) ws.getColumn(i).width = 11
  return ws
}

const slotLabel = (start: string, end: string) => `${clock(start)}-${clock(end)}`

export const addOperatorForm = (wb: ExcelJS.Workbook, r: OperatorShiftReport) => {
  const rows = r.form.rows
  const body: (string | number)[][] = rows.map(f => f.isBreak && f.breakMin >= f.countedMin
    ? [slotLabel(f.start, f.end), 'LUNCH TIME', '', '', '', '', '', '', '', '', '', '', '', '', '', f.countedMin]
    : [slotLabel(f.start, f.end), f.partNumber, f.batchNo, f.setup, f.targetQtyHr ?? '', num(f.actualQty), num(f.partRejQty), num(f.toolRejQty), f.proTimeMin ?? '',
      num(f.toolChangeMin), num(f.loadingMin), num(f.settingMin), num(f.machineMin), num(f.measurementMin), num(f.ptoMin), f.countedMin])
  const t = r.form.totals
  return formSheet(wb, 'Operator form', 'DAILY OPERATOR REPORT',
    [['Operator', r.operator.name], ['Date', r.window.date], ['Shift', r.window.shiftName]],
    ['TIME', 'PART NUMBER', 'BATCH NO', 'SETUP', 'TARGET QTY/HR', 'ACTUAL QTY/HR', 'PART REJ QTY', 'TOOL & INSERT REJ QTY', 'PRO TIME',
      'INSERT & TOOL CHANGE TIME', 'LOADING TIME', 'PART & TOOLS SETTING TIME', 'M/C TIME', 'MEASUREMENT TIME', 'PTO TOTAL TIME', 'TOTAL TIME'],
    body,
    ['TOTAL', '', '', '', '', t.actualQty, t.partRejQty, t.toolRejQty, t.proTimeMin, t.toolChangeMin, t.loadingMin, t.settingMin, t.machineMin, t.measurementMin, t.ptoMin, t.totalMin],
    `Breaks ${t.breakMin} min, not present ${t.notPresentMin} min, not booked ${t.notBookedMin} min, other work ${t.otherWorkMin} min. Times are minutes.`)
}

export const addMachineForm = (wb: ExcelJS.Workbook, r: MachineHourlyReport) => {
  const rows = r.form.rows
  const body: (string | number)[][] = rows.map(f => f.isBreak && f.breakMin >= f.countedMin
    ? [slotLabel(f.start, f.end), 'LUNCH TIME', '', '', '', '', '', '', '', '', '']
    : [slotLabel(f.start, f.end), f.remark, num(f.airFaultMin), num(f.powerCutMin), num(f.breakdownMin), num(f.cuttingOilMin), num(f.noLoadMin),
      num(f.scrapRemoveMin), num(f.noOperatorMin), num(f.otherMin), num(f.totalMin)])
  const t = r.form.totals
  return formSheet(wb, 'Idle - down time', 'DAILY MACHINE IDLE TIME / DOWN TIME CODES',
    [['Machine', `${r.machine.code} ${r.machine.name}`], ['Date', r.window.date], ['Shift', r.window.shiftName]],
    ['TIME', 'REMARK & PART NAME', 'AIR FAULT TIME', 'POWER CUT TIME', 'MACHINE BREAKDOWN TIME', 'CUTTING OIL TIME', 'NO LOAD TIME', 'SCRAP REMOVE TIME',
      'NO OPERATOR TIME', 'OTHER MACHINE TIME', 'TOTAL TIME'],
    body,
    ['TOTAL', '', t.airFaultMin, t.powerCutMin, t.breakdownMin, t.cuttingOilMin, t.noLoadMin, t.scrapRemoveMin, t.noOperatorMin, t.otherMin, t.totalMin],
    `Running ${t.runningMin} min, break ${t.breakMin} min, not recorded ${t.notRecordedMin} min. Times are minutes.`)
}

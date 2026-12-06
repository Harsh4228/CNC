// The shop's two paper forms drawn on screen and for print, filled from the shift reports:
//   OperatorPaperForm  — "Daily operator report" (front sheet): part, qty, rejects, time columns, PTO total
//   MachinePaperForm   — "Daily machine idle time / down time codes" (back sheet)
// The column headings are the ones printed on the sheet; the figures are minutes.
import { useState } from 'react'
import { clockAmPm } from '@/lib/shiftReportFormat'
import { FillTimeDialog, type FillSlot } from './FillTimeDialog'

/** An hour of the paper forms on the 12-hour clock: 08:30-09:30 am, 12:30-01:30 pm */
const span = (a: string, b: string, tz: string) => { const x = clockAmPm(a, tz), y = clockAmPm(b, tz); return x.slice(-2) === y.slice(-2) ? `${x.slice(0, 5)}-${y}` : `${x}-${y}` }
import type {
  MachineFormRow, MachineFormTotals, MachineHourlyReport, OperatorFormRow, OperatorFormTotals, OperatorShiftReport,
} from '@/types/shiftReports'

const TH = 'border border-slate-500 px-1 py-1 text-center text-2xs font-semibold leading-tight align-middle bg-slate-100'
const TD = 'border border-slate-500 px-1 py-1.5 text-center text-sm align-middle'
const TDL = 'border border-slate-500 px-1.5 py-1.5 text-left text-sm align-middle'

/** Empty cell when zero, like a form where nothing was written */
const n = (v: number | null | undefined) => (v === null || v === undefined || v === 0 ? '' : String(v))

function FormTitle({ title, left, date, shift, tz }: { title: string; left: [string, string]; date: string; shift: string; tz: string }) {
  return (
    <div className="mb-1 text-sm">
      <div className="border border-slate-500 bg-white py-1 text-center text-lg font-bold tracking-wide">{title}</div>
      <div className="grid grid-cols-3 border-x border-b border-slate-500">
        <div className="border-r border-slate-500 px-2 py-1"><span className="text-2xs uppercase text-slate-600">{left[0]}</span> <b>{left[1]}</b></div>
        <div className="border-r border-slate-500 px-2 py-1"><span className="text-2xs uppercase text-slate-600">Date</span> <b>{date}</b></div>
        <div className="px-2 py-1"><span className="text-2xs uppercase text-slate-600">Shift</span> <b>{shift}</b> <span className="text-2xs text-slate-500">({tz})</span></div>
      </div>
    </div>
  )
}

function Lunch({ cols, row, tz }: { cols: number; row: { start: string; end: string; countedMin: number }; tz: string }) {
  return (
    <tr className="bg-sky-50">
      <td className={TD}>{span(row.start, row.end, tz)}</td>
      <td className={`${TD} font-semibold tracking-wide`} colSpan={cols - 2}>{clockAmPm(row.start, tz)} to {clockAmPm(row.end, tz)} LUNCH TIME</td>
      <td className={`${TD} font-semibold`}>{row.countedMin}</td>
    </tr>
  )
}

/** `shiftId` + `canBook`: an hour with lost time gets Fill time (what was done / why it stood, written afterwards) */
export function OperatorPaperForm({ r, shiftId, canBook }: { r: OperatorShiftReport; shiftId?: string; canBook?: boolean }) {
  const [booking, setBooking] = useState<FillSlot | null>(null)
  const tz = r.window.timeZone
  const t: OperatorFormTotals = r.form.totals
  const head = ['TIME', 'PART NUMBER', 'BATCH NO', 'SETUP', 'TARGET QTY/HR', 'ACTUAL QTY/HR', 'PART REJ QTY', 'TOOL & INSERT REJ QTY', 'PRO TIME',
    'INSERT & TOOL CHANGE TIME', 'LOADING TIME', 'PART & TOOLS SETTING TIME', 'M/C TIME', 'MEASUREMENT TIME', 'PTO TOTAL TIME', 'OTHER WORK', 'BOOKED', 'BREAK / ABSENT', 'NOT BOOKED (LOST)', 'HOUR']
  const COLS = head.length
  const isLunch = (f: OperatorFormRow) => f.isBreak && f.breakMin >= f.countedMin
  // Minutes the operator accounted for in the hour (every time column), and what is left: the hour − booked − break / absent
  const booked = (f: Pick<OperatorFormRow, 'toolChangeMin' | 'loadingMin' | 'settingMin' | 'machineMin' | 'measurementMin' | 'ptoMin' | 'otherWorkMin'>) =>
    Math.round((f.toolChangeMin + f.loadingMin + f.settingMin + f.machineMin + f.measurementMin + f.ptoMin + f.otherWorkMin) * 10) / 10
  // Over the routing's plan for what was done in the hour: red, with the plan on hover
  const vs = (actual: number, plan?: number | null) => plan && actual > plan + 0.05
    ? <span className="font-bold text-red-600" title={`Plan ${plan} min — ${Math.round((actual - plan) * 10) / 10} min over`}>{n(actual)}<span className="block text-2xs font-normal">plan {plan}</span></span>
    : n(actual)
  const lost = (v: number) => v > 0.05 ? <b className="text-red-600">{n(v)}</b> : n(v)
  return (
    <div className="paper-form">
      <FormTitle title="DAILY OPERATOR REPORT" left={['Operator', r.operator.name]} date={r.window.date} shift={r.window.shiftName} tz={tz} />
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead><tr>{head.map(h => <th key={h} className={TH}>{h}</th>)}</tr></thead>
          <tbody>
            {r.form.rows.map(f => isLunch(f)
              ? <Lunch key={f.start} cols={COLS} row={f} tz={tz} />
              : (
                <tr key={f.start} className={f.ok ? '' : 'bg-red-50'}>
                  <td className={`${TD} whitespace-nowrap`}>{span(f.start, f.end, tz)}</td>
                  <td className={TDL}>{f.partNumber}</td>
                  <td className={TD}>{f.batchNo}</td>
                  <td className={TD}>{f.setup}</td>
                  <td className={TD}>{n(f.targetQtyHr)}</td>
                  <td className={TD}>{n(f.actualQty)}</td>
                  <td className={TD}>{n(f.partRejQty)}</td>
                  <td className={TD}>{n(f.toolRejQty)}</td>
                  <td className={TD}>{n(f.proTimeMin)}</td>
                  <td className={TD}>{n(f.toolChangeMin)}</td>
                  <td className={TD}>{vs(f.loadingMin, f.plan?.loadingMin)}</td>
                  <td className={TD}>{vs(f.settingMin, f.plan?.settingMin)}</td>
                  <td className={TD}>{vs(f.machineMin, f.plan?.machineMin)}</td>
                  <td className={TD}>{vs(f.measurementMin, f.plan?.measurementMin)}</td>
                  <td className={TD}>{n(f.ptoMin)}</td>
                  <td className={TD}>{n(f.otherWorkMin)}</td>
                  <td className={`${TD} font-semibold`}>{n(booked(f))}</td>
                  <td className={TD}>{n(f.breakMin + f.notPresentMin)}</td>
                  <td className={`${TD} ${f.notBookedMin > 0.05 ? 'bg-red-50' : ''}`}>{lost(f.notBookedMin)}
                    {canBook && shiftId && f.notBookedMin >= 1 && (
                      <button type="button" className="mt-0.5 block w-full rounded border border-red-300 bg-white px-1 text-2xs font-semibold text-red-700 hover:bg-red-100 print:hidden"
                        onClick={() => setBooking({ start: f.start, end: f.end, lostMin: Math.round(f.notBookedMin) })}>Fill time</button>
                    )}
                  </td>
                  <td className={`${TD} font-semibold`}>{f.countedMin}</td>
                </tr>
              ))}
          </tbody>
          <tfoot>
            <tr className="font-bold">
              <td className={TD}>TOTAL</td><td className={TD} /><td className={TD} /><td className={TD} /><td className={TD} />
              <td className={TD}>{n(t.actualQty)}</td><td className={TD}>{n(t.partRejQty)}</td><td className={TD}>{n(t.toolRejQty)}</td>
              <td className={TD}>{n(t.proTimeMin)}</td><td className={TD}>{n(t.toolChangeMin)}</td><td className={TD}>{n(t.loadingMin)}</td>
              <td className={TD}>{n(t.settingMin)}</td><td className={TD}>{n(t.machineMin)}</td><td className={TD}>{n(t.measurementMin)}</td>
              <td className={TD}>{n(t.ptoMin)}</td><td className={TD}>{n(t.otherWorkMin)}</td><td className={TD}>{n(booked(t))}</td>
              <td className={TD}>{n(t.breakMin + t.notPresentMin)}</td><td className={TD}>{lost(t.notBookedMin)}</td><td className={TD}>{t.totalMin}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="mt-1 text-2xs text-slate-600">
        Times in minutes. Each hour: BOOKED + BREAK / ABSENT + NOT BOOKED = HOUR. NOT BOOKED is time with no timer, no stop reason and no break — ask the operator where it went. A red time ran over the routing's plan for the pieces done (plan shown under it).
        {r.form.rows.some(f => !f.ok) && <b className="text-red-600"> A red row does not add up to its hour.</b>}
      </p>
      {shiftId && <FillTimeDialog slot={booking} operatorId={r.operator.id} shiftId={shiftId} date={r.window.date} tz={tz} onClose={() => setBooking(null)} />}
    </div>
  )
}

export function MachinePaperForm({ r }: { r: MachineHourlyReport }) {
  const tz = r.window.timeZone
  const t: MachineFormTotals = r.form.totals
  const head = ['TIME', 'REMARK & PART NAME', 'AIR FAULT TIME', 'POWER CUT TIME', 'MACHINE BREAKDOWN TIME', 'CUTTING OIL TIME', 'NO LOAD TIME',
    'SCRAP REMOVE TIME', 'NO OPERATOR TIME', 'OTHER MACHINE TIME', 'TOTAL TIME']
  const COLS = head.length
  const isLunch = (f: MachineFormRow) => f.isBreak && f.breakMin >= f.countedMin
  return (
    <div className="paper-form">
      <FormTitle title="DAILY MACHINE IDLE TIME / DOWN TIME CODES" left={['Machine', `${r.machine.code} ${r.machine.name}`]} date={r.window.date} shift={r.window.shiftName} tz={tz} />
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead><tr>{head.map(h => <th key={h} className={TH}>{h}</th>)}</tr></thead>
          <tbody>
            {r.form.rows.map(f => isLunch(f)
              ? <Lunch key={f.start} cols={COLS} row={f} tz={tz} />
              : (
                <tr key={f.start} className={f.ok ? '' : 'bg-red-50'}>
                  <td className={`${TD} whitespace-nowrap`}>{span(f.start, f.end, tz)}</td>
                  <td className={TDL}>{f.remark}</td>
                  <td className={TD}>{n(f.airFaultMin)}</td>
                  <td className={TD}>{n(f.powerCutMin)}</td>
                  <td className={TD}>{n(f.breakdownMin)}</td>
                  <td className={TD}>{n(f.cuttingOilMin)}</td>
                  <td className={TD}>{n(f.noLoadMin)}</td>
                  <td className={TD}>{n(f.scrapRemoveMin)}</td>
                  <td className={TD}>{n(f.noOperatorMin)}</td>
                  <td className={TD}>{n(f.otherMin)}</td>
                  <td className={`${TD} font-semibold`}>{n(f.totalMin)}</td>
                </tr>
              ))}
          </tbody>
          <tfoot>
            <tr className="font-bold">
              <td className={TD}>TOTAL</td><td className={TD} />
              <td className={TD}>{n(t.airFaultMin)}</td><td className={TD}>{n(t.powerCutMin)}</td><td className={TD}>{n(t.breakdownMin)}</td>
              <td className={TD}>{n(t.cuttingOilMin)}</td><td className={TD}>{n(t.noLoadMin)}</td><td className={TD}>{n(t.scrapRemoveMin)}</td>
              <td className={TD}>{n(t.noOperatorMin)}</td><td className={TD}>{n(t.otherMin)}</td><td className={TD}>{n(t.totalMin)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="mt-1 text-2xs text-slate-600">
        Idle and down time in minutes. Machine ran {t.runningMin} min · lunch / break {t.breakMin} · hour not recorded {t.notRecordedMin}.
        {r.form.rows.some(f => !f.ok) && <b className="text-red-600"> A red row does not add up to its hour.</b>}
      </p>
    </div>
  )
}

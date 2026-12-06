// The two paper forms of the shop, filled from the same shift partition as the detailed reports (shiftTime.ts):
//   - operator's hourly report (front): part, batch, setup, qty, rejects, tool-change / loading / setting / machine /
//     measurement time, PTO total (what the back sheet counted), total
//   - machine idle / down-time sheet (back): air fault, power cut, breakdown, cutting oil, no load, scrap remove,
//     no operator, other machine time, total
// Pure: no database. Every row is built from the partition segments cut to the hour, so a row always adds up to the
// time counted in that hour (`ok` says so, exactly, in milliseconds).
import { MIN, clip, segmentsIn, union, type Interval, type Segment, type Slot } from './shiftTime'

const round1 = (n: number) => Math.round(n * 10) / 10
const mins = (ms: number) => round1(ms / MIN)
const sumMs = (segs: Segment[]) => segs.reduce((n, s) => n + (s.end - s.start), 0)
const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))]

/** Rejects whose reason names a tool or an insert go in the "tool & insert rej qty" column */
const TOOL_REJECT = /tool|insert/i

// ── Operator form ────────────────────────────────────────────────────────────

export interface FormLogInfo {
  partNumber: string
  batchNo: string | null
  /** 1st, 2nd … — the operation's place in the batch's routing */
  setup: string | null
  /** Standard time of one piece (routing cycle time), minutes */
  plannedCycleMin: number | null
  /** Planned setting (whole setup), loading + unloading and measuring of one piece — routing */
  plannedSetupMin?: number | null
  plannedLoadMin?: number | null
  plannedMeasureMin?: number | null
}

export interface FormPiece { at: number; status: string; rejectReason: string | null }

export interface OperatorFormRow {
  start: number
  end: number
  isBreak: boolean
  lengthMin: number
  /** Minutes of the hour that have happened (the running hour is cut at now) */
  countedMin: number
  partNumber: string
  batchNo: string
  setup: string
  targetQtyHr: number | null
  actualQty: number
  partRejQty: number
  toolRejQty: number
  reworkQty: number
  /** Standard time of one piece for the part worked in the hour */
  proTimeMin: number | null
  toolChangeMin: number
  loadingMin: number
  settingMin: number
  machineMin: number
  measurementMin: number
  /** Machine stopped with a reason while the operator had no timer — the back sheet's total for the hour */
  ptoMin: number
  // Time the paper form has no column for — kept so a row always adds up
  otherWorkMin: number
  breakMin: number
  notPresentMin: number
  notBookedMin: number
  /** Planned minutes for what was done in the hour (routing × pieces); a time column above its plan shows red */
  plan: { settingMin: number | null; loadingMin: number | null; machineMin: number | null; measurementMin: number | null }
  /** The columns add up to the hour exactly */
  ok: boolean
}

export interface OperatorFormInput {
  slots: Slot[]
  /** classifyOperator().segments */
  segments: Segment[]
  /** Now, or the shift end when it is over */
  effEnd: number
  /** WORK segments carry the time log id as meta */
  logInfo: Map<string, FormLogInfo>
  pieces: FormPiece[]
  /** The operator's machine stops */
  downs: Interval[]
}

export const operatorFormRows = (a: OperatorFormInput): OperatorFormRow[] => {
  const downs = union(a.downs)
  return a.slots.filter(s => s.start < a.effEnd).map((slot): OperatorFormRow => {
    const within = { start: slot.start, end: Math.min(slot.end, a.effEnd) }
    const cut = segmentsIn(a.segments, within)
    const layer = (name: string) => sumMs(cut.filter(s => s.layer === name))
    const act = (names: string[]) => sumMs(cut.filter(s => s.layer === 'WORK' && names.includes(s.label)))

    const toolChange = act(['TOOL_CHANGE'])
    const loading = act(['LOADING', 'UNLOADING'])
    const setting = act(['SETUP', 'FIRST_PIECE'])
    const machine = act(['CYCLE'])
    const measurement = act(['INSPECTION'])
    const otherWork = layer('WORK') - toolChange - loading - setting - machine - measurement

    // A stop only counts where the operator booked nothing; time inside a break or a timer is not counted twice
    const unbooked = cut.filter(s => s.layer === 'UNBOOKED')
    let pto = 0
    for (const u of unbooked) for (const d of downs) { const c = clip(u, d); if (c) pto += c.end - c.start }
    const notBooked = layer('UNBOOKED') - pto
    const breakMs = layer('BREAK') + layer('SCHEDULED_BREAK')
    const notPresent = layer('NOT_ARRIVED') + layer('HANDED_OVER')

    // The part worked in the hour: the job with the most time (others are listed after it)
    const perLog = new Map<string, number>()
    for (const s of cut) if (s.layer === 'WORK') perLog.set(s.meta as string, (perLog.get(s.meta as string) ?? 0) + (s.end - s.start))
    const used = [...perLog.entries()].sort((x, y) => y[1] - x[1]).map(([id]) => a.logInfo.get(id)).filter((l): l is FormLogInfo => !!l)
    const proTime = used[0]?.plannedCycleMin ?? null

    const done = a.pieces.filter(p => p.at >= slot.start && p.at < slot.end)
    const rejected = done.filter(p => p.status === 'REJECTED')
    const toolRej = rejected.filter(p => p.rejectReason && TOOL_REJECT.test(p.rejectReason)).length

    const counted = within.end - within.start
    const rowMs = toolChange + loading + setting + machine + measurement + otherWork + breakMs + notPresent + pto + notBooked
    return {
      start: slot.start, end: slot.end, isBreak: slot.isBreak, lengthMin: mins(slot.end - slot.start), countedMin: mins(counted),
      partNumber: uniq(used.map(l => l.partNumber)).join(' / '), batchNo: uniq(used.map(l => l.batchNo)).join(' / '), setup: uniq(used.map(l => l.setup)).join(' / '),
      targetQtyHr: proTime && proTime > 0 ? round1(60 / proTime) : null,
      actualQty: done.filter(p => p.status === 'OK').length,
      partRejQty: rejected.length - toolRej, toolRejQty: toolRej, reworkQty: done.filter(p => p.status === 'REWORK').length,
      proTimeMin: proTime,
      toolChangeMin: mins(toolChange), loadingMin: mins(loading), settingMin: mins(setting), machineMin: mins(machine), measurementMin: mins(measurement),
      ptoMin: mins(pto), otherWorkMin: mins(otherWork), breakMin: mins(breakMs), notPresentMin: mins(notPresent), notBookedMin: mins(notBooked),
      plan: (() => {
        const pcs = done.filter(p => p.status === 'OK' || p.status === 'REJECTED').length
        const top = used[0]
        const per = (v?: number | null) => (v && pcs ? round1(v * pcs) : null)
        return { settingMin: top?.plannedSetupMin ?? null, loadingMin: per(top?.plannedLoadMin), machineMin: per(proTime), measurementMin: per(top?.plannedMeasureMin) }
      })(),
      ok: rowMs === counted,
    }
  })
}

export interface OperatorFormTotals {
  actualQty: number; partRejQty: number; toolRejQty: number; reworkQty: number
  /** Sum of the standard time column over the hours the machine cut (the paper adds the same column) */
  proTimeMin: number
  toolChangeMin: number; loadingMin: number; settingMin: number; machineMin: number; measurementMin: number; ptoMin: number
  otherWorkMin: number; breakMin: number; notPresentMin: number; notBookedMin: number; totalMin: number
}

export const operatorFormTotals = (rows: OperatorFormRow[]): OperatorFormTotals => {
  const sum = (f: (r: OperatorFormRow) => number) => round1(rows.filter(r => !r.isBreak || f(r) !== 0).reduce((n, r) => n + f(r), 0))
  return {
    actualQty: sum(r => r.actualQty), partRejQty: sum(r => r.partRejQty), toolRejQty: sum(r => r.toolRejQty), reworkQty: sum(r => r.reworkQty),
    proTimeMin: round1(rows.filter(r => !r.isBreak && r.machineMin > 0 && r.proTimeMin).reduce((n, r) => n + (r.proTimeMin ?? 0), 0)),
    toolChangeMin: sum(r => r.toolChangeMin), loadingMin: sum(r => r.loadingMin), settingMin: sum(r => r.settingMin), machineMin: sum(r => r.machineMin),
    measurementMin: sum(r => r.measurementMin), ptoMin: sum(r => r.ptoMin), otherWorkMin: sum(r => r.otherWorkMin), breakMin: sum(r => r.breakMin),
    notPresentMin: sum(r => r.notPresentMin), notBookedMin: sum(r => r.notBookedMin), totalMin: sum(r => r.countedMin),
  }
}

// ── Machine idle / down-time form ────────────────────────────────────────────

export interface MachineFormRow {
  start: number
  end: number
  isBreak: boolean
  lengthMin: number
  countedMin: number
  /** Part and remark written for the hour */
  remark: string
  airFaultMin: number
  powerCutMin: number
  breakdownMin: number
  cuttingOilMin: number
  noLoadMin: number
  scrapRemoveMin: number
  noOperatorMin: number
  /** Every other recorded stop (no material, changeover, waiting inspection, maintenance, urgent, P1, tea …) */
  otherMin: number
  /** The paper's total: the eight columns above */
  totalMin: number
  // Not on the paper form — kept so a row adds up to the hour
  runningMin: number
  breakMin: number
  notRecordedMin: number
  ok: boolean
}

export interface MachineFormInput {
  slots: Slot[]
  /** classifyMachine().segments */
  segments: Segment[]
  effEnd: number
  remarkOf: (slot: Slot) => string
}

const NAMED_STOP: Record<string, 'airFaultMin' | 'powerCutMin' | 'breakdownMin' | 'cuttingOilMin' | 'noLoadMin' | 'scrapRemoveMin' | 'noOperatorMin'> = {
  AIR_FAULT: 'airFaultMin', POWER_CUT: 'powerCutMin', BREAKDOWN: 'breakdownMin', CUTTING_OIL: 'cuttingOilMin',
  NO_LOAD: 'noLoadMin', SCRAP_REMOVE: 'scrapRemoveMin', NO_OPERATOR: 'noOperatorMin',
}

export const machineFormRows = (a: MachineFormInput): MachineFormRow[] =>
  a.slots.filter(s => s.start < a.effEnd).map((slot): MachineFormRow => {
    const within = { start: slot.start, end: Math.min(slot.end, a.effEnd) }
    const cut = segmentsIn(a.segments, within)
    const col = { airFaultMin: 0, powerCutMin: 0, breakdownMin: 0, cuttingOilMin: 0, noLoadMin: 0, scrapRemoveMin: 0, noOperatorMin: 0 }
    let other = 0
    let breakMs = 0
    for (const s of cut) {
      const len = s.end - s.start
      if (s.layer === 'NO_OPERATOR') col.noOperatorMin += len
      else if (s.layer === 'SCHEDULED_BREAK') breakMs += len
      else if (s.layer === 'STOPPED') {
        // The lunch hour is its own line on the form, not a loss
        if (slot.isBreak && s.label === 'LUNCH_BREAK') breakMs += len
        else if (NAMED_STOP[s.label]) col[NAMED_STOP[s.label]] += len
        else other += len
      }
    }
    const running = sumMs(cut.filter(s => s.layer === 'RUNNING'))
    const idle = sumMs(cut.filter(s => s.layer === 'IDLE'))
    const total = col.airFaultMin + col.powerCutMin + col.breakdownMin + col.cuttingOilMin + col.noLoadMin + col.scrapRemoveMin + col.noOperatorMin + other
    const counted = within.end - within.start
    return {
      start: slot.start, end: slot.end, isBreak: slot.isBreak, lengthMin: mins(slot.end - slot.start), countedMin: mins(counted),
      remark: a.remarkOf(slot),
      airFaultMin: mins(col.airFaultMin), powerCutMin: mins(col.powerCutMin), breakdownMin: mins(col.breakdownMin), cuttingOilMin: mins(col.cuttingOilMin),
      noLoadMin: mins(col.noLoadMin), scrapRemoveMin: mins(col.scrapRemoveMin), noOperatorMin: mins(col.noOperatorMin), otherMin: mins(other),
      totalMin: mins(total), runningMin: mins(running), breakMin: mins(breakMs), notRecordedMin: mins(idle),
      ok: total + running + breakMs + idle === counted,
    }
  })

export interface MachineFormTotals {
  airFaultMin: number; powerCutMin: number; breakdownMin: number; cuttingOilMin: number; noLoadMin: number; scrapRemoveMin: number
  noOperatorMin: number; otherMin: number; totalMin: number; runningMin: number; breakMin: number; notRecordedMin: number
}

export const machineFormTotals = (rows: MachineFormRow[]): MachineFormTotals => {
  const sum = (f: (r: MachineFormRow) => number) => round1(rows.reduce((n, r) => n + f(r), 0))
  return {
    airFaultMin: sum(r => r.airFaultMin), powerCutMin: sum(r => r.powerCutMin), breakdownMin: sum(r => r.breakdownMin), cuttingOilMin: sum(r => r.cuttingOilMin),
    noLoadMin: sum(r => r.noLoadMin), scrapRemoveMin: sum(r => r.scrapRemoveMin), noOperatorMin: sum(r => r.noOperatorMin), otherMin: sum(r => r.otherMin),
    totalMin: sum(r => r.totalMin), runningMin: sum(r => r.runningMin), breakMin: sum(r => r.breakMin), notRecordedMin: sum(r => r.notRecordedMin),
  }
}

// Shapes of GET /reports/operator-shift and /reports/machine-hourly (api: modules/reports/shiftReports.ts).
// Times are ISO strings (UTC); the pages show them on the plant's clock (window.timeZone).

export interface ReportWindow {
  shiftName: string
  date: string
  timeZone: string
  start: string
  end: string
  hours: number
  scheduledBreak: { start: string; end: string } | null
  breakFits: boolean
  /** The shift is still running: the report counts up to countedUntil */
  inProgress: boolean
  countedUntil: string
}

export interface ReportCheck { key: string; ok: boolean; text: string; detail?: string }

export interface OperatorShiftReport {
  kind: 'OPERATOR_SHIFT'
  operator: { id: string; code: string; name: string }
  window: ReportWindow
  form: { rows: OperatorFormRow[]; totals: OperatorFormTotals }
  summary: {
    shiftMin: number; workMin: number; breakMin: number; notPresentMin: number; unbookedMin: number; availableMin: number
    utilisationPct: number | null; lossMin: number; lateStartMin: number; arrivedAt: string | null; leftAt: string | null
    piecesOk: number; piecesRejected: number; piecesRework: number; efficiencyPct: number | null; piecesWithoutPlannedCycle: number
  }
  byActivity: { activity: string; minutes: number }[]
  byBreak: { type: string; minutes: number }[]
  jobs: {
    woNo: string | null; itemCode: string | null; operationName: string | null; machineCode: string | null; taskNo: string | null
    plannedSetupMin: number | null; plannedCycleMin: number | null; byActivity: Record<string, number>; totalMin: number; actualSetupMin: number
    piecesOk: number; piecesRejected: number; piecesRework: number
  }[]
  pieces: {
    serialNo: string; result: string; machineCode: string | null; woNo: string | null; operationName: string | null
    startedAt: string; completedAt: string | null; rejectReason: string | null
  }[]
  timeline: {
    start: string; end: string; minutes: number; category: string; label: string
    machineCode: string | null; piece: string | null; workOrder: string | null
  }[]
  breaks: { type: string; start: string; end: string | null; machineRunning: boolean; stopReason: string | null }[]
  downtimes: { machineCode: string | null; reason: string; start: string; end: string | null; notes: string | null }[]
  handovers: {
    kind: string; machineCode: string | null; direction: 'IN' | 'OUT'; endedAt: string | null; startedAt: string
    gapMin: number; midCycle: boolean; notes: string | null
  }[]
  checks: ReportCheck[]
  allChecksOk: boolean
}

export interface MachineHour {
  start: string; end: string; isBreak: boolean; lengthMin: number; countedMin: number
  runningMin: number; stoppedMin: number; noOperatorMin: number; scheduledBreakMin: number; idleMin: number
  utilisationPct: number | null
  byActivity: Record<string, number>
  stopReasons: Record<string, number>
  operators: string[]
  jobs: string[]
  piecesOk: number; piecesRejected: number; piecesRework: number
  pieces: { serialNo: string; result: string; operator: string | null; at: string }[]
  /** Pieces still in the machine at the end of the hour: how long they have been cycling */
  cycling: { serialNo: string | null; sinceMin: number; plannedCycleMin: number | null }[]
  throughBreak: boolean
}

export interface MachineHourlyReport {
  kind: 'MACHINE_HOURLY'
  machine: { id: string; code: string; name: string }
  window: ReportWindow
  form: { rows: MachineFormRow[]; totals: MachineFormTotals }
  summary: {
    shiftMin: number; runningMin: number; stoppedMin: number; noOperatorMin: number; scheduledBreakMin: number; idleMin: number
    runningThroughBreakMin: number; utilisationPct: number | null; piecesOk: number; piecesRejected: number; piecesRework: number
  }
  byActivity: { activity: string; minutes: number }[]
  stopReasons: { reason: string; minutes: number }[]
  hours: MachineHour[]
  operators: string[]
  handovers: {
    kind: string; from: string | null; to: string | null; endedAt: string | null; startedAt: string; gapMin: number; midCycle: boolean; notes: string | null
  }[]
  breaks: { operator: string | null; type: string; start: string; end: string | null; machineRunning: boolean; stopReason: string | null }[]
  downtimes: { reason: string; start: string; end: string | null; notes: string | null }[]
  pieces: { serialNo: string; result: string; operator: string | null; at: string; rejectReason: string | null }[]
  checks: ReportCheck[]
  allChecksOk: boolean
}

// ── The shop's paper forms (the `form` part of both reports) ──

export interface OperatorFormRow {
  start: string; end: string; isBreak: boolean; lengthMin: number; countedMin: number
  partNumber: string; batchNo: string; setup: string
  targetQtyHr: number | null; actualQty: number; partRejQty: number; toolRejQty: number; reworkQty: number
  proTimeMin: number | null
  toolChangeMin: number; loadingMin: number; settingMin: number; machineMin: number; measurementMin: number; ptoMin: number
  otherWorkMin: number; breakMin: number; notPresentMin: number; notBookedMin: number
  /** Planned minutes for the hour's work (routing × pieces): a time over its plan shows red */
  plan?: { settingMin: number | null; loadingMin: number | null; machineMin: number | null; measurementMin: number | null }
  ok: boolean
}
export interface OperatorFormTotals {
  actualQty: number; partRejQty: number; toolRejQty: number; reworkQty: number; proTimeMin: number
  toolChangeMin: number; loadingMin: number; settingMin: number; machineMin: number; measurementMin: number; ptoMin: number
  otherWorkMin: number; breakMin: number; notPresentMin: number; notBookedMin: number; totalMin: number
}

export interface MachineFormRow {
  start: string; end: string; isBreak: boolean; lengthMin: number; countedMin: number; remark: string
  airFaultMin: number; powerCutMin: number; breakdownMin: number; cuttingOilMin: number; noLoadMin: number; scrapRemoveMin: number
  noOperatorMin: number; otherMin: number; totalMin: number
  runningMin: number; breakMin: number; notRecordedMin: number; ok: boolean
}
export interface MachineFormTotals {
  airFaultMin: number; powerCutMin: number; breakdownMin: number; cuttingOilMin: number; noLoadMin: number; scrapRemoveMin: number
  noOperatorMin: number; otherMin: number; totalMin: number; runningMin: number; breakMin: number; notRecordedMin: number
}

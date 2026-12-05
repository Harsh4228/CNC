// Task-based production (docs/production-tasks.md): work order → operations → lots → tasks → pieces.
// API: apps/api/src/modules/production/tasks.queries.ts (reads) and tasks.service.ts (actions).
import type { ActivityType, MachineStatus, MachineType, ProductionLot } from './index'

export type WoMode = 'tasks' | 'legacy'
export type WoStatus = 'PLANNED' | 'RELEASED' | 'IN_PROGRESS' | 'COMPLETED' | 'CLOSED' | 'CANCELLED' | 'ON_HOLD'
export type WoPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT'
/** OPEN = no machine yet */
export type TaskStatus = 'OPEN' | 'ASSIGNED' | 'IN_PROGRESS' | 'PAUSED' | 'DONE' | 'CANCELLED'
/** PENDING = not requested yet; REUSED = same setup as the machine's last task */
export type FirstOffStatus = 'NOT_REQUIRED' | 'PENDING' | 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'OVERRIDDEN' | 'REUSED'
/**
 * A piece at a task. READY = may start (OK at the previous operation); WAITING = not OK there yet;
 * REJECTED_EARLIER = rejected at another operation (ignored here).
 */
export type TaskPieceState = 'READY' | 'WAITING' | 'REJECTED_EARLIER' | 'IN_PROCESS' | 'OK' | 'REJECTED' | 'REWORK' | 'AT_VENDOR'
export type PieceResult = 'OK' | 'REJECTED' | 'REWORK'
export type DowntimeReason =
  | 'BREAKDOWN' | 'NO_MATERIAL' | 'POWER_CUT' | 'CHANGEOVER' | 'WAITING_INSPECTION' | 'NO_OPERATOR' | 'PLANNED_MAINTENANCE' | 'OTHER'
  | 'LUNCH_BREAK' | 'URGENT_JOB' | 'P1_LOT'
  | 'AIR_FAULT' | 'CUTTING_OIL' | 'NO_LOAD' | 'SCRAP_REMOVE'
  // Machine connection: the machine stopped and nobody said why yet
  | 'NOT_GIVEN'

/** A machine pause / stop reason the admin sets up: label shown to the operator, category it counts in on reports */
export interface StopReason {
  label: string
  category: DowntimeReason
  use: 'PAUSE' | 'STOP' | 'BOTH'
  /** Button colour on the tablet; not set = red for a breakdown / power cut, else amber */
  color?: WorkTimer['color']
  /** false = not offered to the operator */
  active?: boolean
}

export type BreakType = 'LUNCH' | 'TEA' | 'WASHROOM' | 'OTHER'
/** Why the machine stopped during a break */
export type BreakStopReason = 'LUNCH_BREAK' | 'NO_OPERATOR' | 'NO_MATERIAL' | 'WAITING_INSPECTION' | 'OTHER'

/** An operator's break (open while endedAt is null) */
export interface OperatorBreak {
  id: string
  operatorId: string
  machineId: string | null
  taskId: string | null
  breakType: BreakType
  startedAt: string
  endedAt: string | null
  machineRunning: boolean
  stopReason: BreakStopReason | null
  notes: string | null
}

export interface StartBreakInput {
  operatorId?: string
  breakType: BreakType
  /** true: the machine keeps cycling; false: it is stopped (stopReason says why) */
  machineRunning: boolean
  stopReason?: BreakStopReason
  startedAt?: string
  notes?: string
}

export interface HandoverInput {
  machineId: string
  taskId?: string
  /** Empty: the first operator of the shift arrived late */
  fromOperatorId?: string
  toOperatorId: string
  kind?: 'OPERATOR_CHANGE' | 'SHIFT_CHANGE'
  /** When the outgoing operator really stopped */
  endedAt?: string
  /** When the incoming operator really started */
  startedAt?: string
  notes?: string
}

/** First-off states that let pieces be recorded OK */
export const FIRST_OFF_CLEARED: FirstOffStatus[] = ['APPROVED', 'OVERRIDDEN', 'REUSED', 'NOT_REQUIRED']

/** The card every task list shows */
export interface TaskSummary {
  /** Highest tool pocket its setup uses (routing); a machine needs at least this many pockets */
  pocketsNeeded?: number | null
  id: string
  taskNo: string
  woId: string
  woNo: string
  woStatus: WoStatus
  itemCode: string | null
  itemName: string | null
  lotId: string
  lotNo: string | null
  /** The operation = job card id */
  operationId: string
  sequence: number
  operationName: string | null
  machineType: string | null
  machine: { id: string; code: string | null; name: string | null } | null
  operator: { id: string; name: string | null } | null
  status: TaskStatus
  queueRank: number
  plannedQty: number
  qtyOk: number
  qtyRejected: number
  qtyRework: number
  readyQty: number
  waitingQty: number
  inProcessQty: number
  atVendorQty: number
  firstOffStatus: FirstOffStatus
  isExternal: boolean
  /** MACHINE | MANUAL (in-house, no machine) | OUTSIDE (vendor) */
  workType?: 'MACHINE' | 'MANUAL' | 'OUTSIDE'
  /** Outside work: days the vendor usually takes */
  vendorDays?: number | null
  /** The operation is held on this work order: nothing new starts here */
  heldAt?: string | null
  holdReason?: string | null
  vendor: { id: string; name: string | null } | null
  dueDate: string | null
  priority: WoPriority
  startedAt: string | null
  completedAt: string | null
}

export interface StateTotals {
  planned: number
  ok: number
  rejected: number
  rework: number
  ready: number
  waiting: number
  inProcess: number
  atVendor: number
}

export interface WorkOrderHeader {
  id: string
  woNo: string
  qty: string
  qtyCompleted: string
  qtyRejected: string
  progressPct: number
  status: WoStatus
  priority: WoPriority
  startDate: string | null
  dueDate: string | null
  notes: string | null
  soItemId: string | null
  salesOrder: { id: string; soNo: string | null } | null
  customer: { id: string; name: string | null } | null
  item: { id: string; code: string | null; name: string | null; drawingNo: string | null }
}

export interface BoardOperation {
  /** job card id */
  id: string
  jcNo: string
  sequence: number
  name: string | null
  machineType: string | null
  isExternal: boolean
  /** MACHINE | MANUAL (in-house, no machine) | OUTSIDE (vendor) */
  workType?: 'MACHINE' | 'MANUAL' | 'OUTSIDE'
  /** Skipped on this work order: out of the route */
  skippedAt?: string | null
  skipReason?: string | null
  /** Held on this work order: nothing new starts there */
  heldAt?: string | null
  holdReason?: string | null
  status: 'PENDING' | 'ASSIGNED' | 'IN_PROGRESS' | 'PAUSED' | 'COMPLETED' | 'ON_HOLD'
  totals: StateTotals
  /** Empty for legacy work orders */
  tasks: TaskSummary[]
}

/** GET /production/work-orders/:id/board */
export interface WorkOrderBoard {
  wo: WorkOrderHeader
  mode: WoMode
  lots: ProductionLot[]
  operations: BoardOperation[]
  /** returned = sent back to the customer part-way (return challan) */
  pieces: { total: number; ok: number; rejected: number; returned: number; open: number }
  /** Pieces OK at the last operation already moved / still available for finished goods (null = legacy) */
  finishedGoods: { moved: number; available: number } | null
}

export interface PieceOpCell {
  state: TaskPieceState
  taskId: string | null
  taskNo: string | null
}

/** GET /production/work-orders/:id/pieces — serial × operation */
export interface PiecesMatrix {
  mode: WoMode
  operations: { id: string; sequence: number; name: string | null; isExternal: boolean }[]
  pieces: {
    id: string
    serialNo: string
    pieceNo: number
    lotId: string
    lotNo: string
    status: 'IN_PROCESS' | 'OK' | 'REJECTED' | 'REWORK' | 'SCRAPPED'
    rejectReason: string | null
    /** keyed by operation (job card) id */
    ops: Record<string, PieceOpCell>
  }[]
}

export interface QueueMachine {
  id: string
  code: string
  name: string
  machineType: MachineType
  status: MachineStatus
  /** Tool pockets (Machines → Tool pockets); null = not set */
  pockets?: number | null
}

/** GET /production/machine-queues */
export interface MachineQueues {
  machines: { machine: QueueMachine; tasks: TaskSummary[] }[]
  /** OPEN tasks without a machine */
  unassigned: TaskSummary[]
}

/** GET /shopfloor/my-queue — machine null = my tasks without a machine yet */
export interface MyQueue {
  machines: { machine: QueueMachine | null; tasks: TaskSummary[] }[]
  canTake: TaskSummary[]
}

export interface TaskPiece {
  id: string
  serialNo: string
  pieceNo: number
  lotId: string
  state: TaskPieceState
  startedAt: string | null
  completedAt: string | null
  rejectReason: string | null
  /** Why the piece cannot be worked on yet — it waits for the setting approval of the first pieces (null = it can) */
  lockedReason?: string | null
  /** One of the trial batch (the first N pieces) */
  inTrial?: boolean
}

/** The trial batch of a task: the first N pieces need setting approval before the others can be made */
export type TrialStatus = 'NOT_REQUIRED' | 'IN_TRIAL' | 'READY_TO_SEND' | 'WAITING' | 'APPROVED' | 'REJECTED'
export interface TaskTrial {
  status: TrialStatus
  qty: number
  made: number
  lockedCount: number
  canSend: boolean
  pieceIds: string[]
  message: string
  approval: { id: string; approvalNo: string; status: string; rejectionReason: string | null } | null
}

/** GET /shopfloor/tasks/:id */
export interface TaskDetail {
  mode: 'tasks'
  task: TaskSummary & {
    notes: string | null
    assignedAt: string | null
    challanNo: string | null
    sentAt: string | null
    sentQty: number
    expectedReturn: string | null
    receivedAt: string | null
  }
  wo: WorkOrderHeader
  item: WorkOrderHeader['item']
  operation: {
    id: string
    jcNo: string
    sequence: number
    status: string
    routingOperationId: string | null
    name: string | null
    operationType: string | null
    machineType: string | null
    setupTimeMin: string | null
    cycleTimeMin: string | null
    workInstructions: string | null
    ncProgramRef: string | null
    /** NC program version this job card runs; DRAFT = prove-out run */
    ncVersion?: number | null
    ncVersionStatus?: string | null
    fixtureCode: string | null
    spindleRpm: number | null
    cuttingSpeedMmin: string | null
    feedMmRev: string | null
    depthOfCutMm: string | null
    coolantType: string | null
    surfaceFinishRa: string | null
    qualityCheckType: string | null
    inspectionFrequency: number | null
    notes: string | null
    drawingNo: string | null
    loadUnloadTimeMin?: string | null
    unloadTimeMin?: string | null
    measureTimeMin?: string | null
    qtyCheckEvery?: number | null
    usualBatch?: number | null
    drawingFile?: string | null
    partDrawingFile?: string | null
    partModelFile?: string | null
    setupSheetFile?: string | null
    fixturePhotoFile?: string | null
    tools: {
      code: string; name: string; toolType: string | null; specification: string | null; quantity: number
      toolPosition: string | null; insertGrade: string | null; lifeRemaining: string | null
    }[]
    gauges: {
      parameter: string; nominalMm: string | null; tolerancePlusMm: string | null; toleranceMinusMm: string | null
      unit: string; checkFrequency: string | null; gaugeCode: string | null; gaugeName: string | null; notes?: string | null
    }[]
  } | null
  firstOff: {
    status: FirstOffStatus
    piece: { id: string; serialNo: string; pieceNo: number } | null
    requestedAt: string | null
    by: { id: string; name: string | null } | null
    at: string | null
    note: string | null
    reusedFrom: { id: string; taskNo: string } | null
    /** Pieces may be recorded OK */
    cleared: boolean
  }
  trial?: TaskTrial
  pieces: TaskPiece[]
  counts: StateTotals & { total: number; rejectedEarlier: number }
  timeline: {
    current: { id: string; activity: ActivityType; label?: string | null; startedAt: string; pieceId: string | null; serialNo: string | null } | null
    minutesByActivity: Partial<Record<ActivityType, number>>
    totalMin: number
    recent: {
      id: string; activity: ActivityType; label?: string | null; startedAt: string; endedAt: string | null; seconds: number
      serialNo: string | null; operatorName: string | null; running: boolean
    }[]
  }
}

/** A timer tap: when (server clock, ISO) and from which browser tab (lib/live LIVE_CLIENT_ID) */
export interface TimerTap { clientAt?: string; clientId?: string }

/** POST /shopfloor/tasks/:id/activity(/stop) — taskChanged: more than the time changed (task resumed, piece started) */
export interface TimerAnswer { timeline: TaskDetail['timeline']; taskChanged: boolean }

/** GET /production/first-off-requests */
export interface FirstOffRequest extends TaskSummary {
  requestedAt: string | null
  piece: { id: string; serialNo: string | null; pieceNo: number | null } | null
  jcNo: string
  itemId: string
  drawingNo: string | null
  routingOperationId: string | null
  /** Trial batch: the setting approval report that decides the task */
  trialQty?: number
  settingApprovalId?: string | null
  approvalNo?: string | null
}

// ── Action results ───────────────────────────────────────────────────────────

export interface ReleaseResult {
  workOrder: { id: string; woNo: string; status: 'RELEASED' }
  jobCards: { id: string; jcNo: string; sequence: number; status: string }[]
  lot: { id: string; lotNo: string; qty: number }
  tasks: { id: string; taskNo: string; jobCardId: string }[]
}

export interface CompleteTaskResult {
  completed: boolean
  id: string
  taskNo: string
  status: TaskStatus
  /** Pieces not done when completed = false (UI asks to split or keep the task open) */
  remainingPieces: number
  splitTo: { id: string; taskNo: string } | null
  message?: string
}

export interface PieceResultResponse {
  changed: number
  /** Already recorded that way (double tap / retry) */
  skipped: number
  result: PieceResult
  ncrNo: string | null
  woStatus?: WoStatus
}

export interface SplitResult {
  task: { id: string; taskNo: string; status: TaskStatus; plannedQty: number }
  from: { id: string; taskNo: string }
  moved: number
}

export interface FinishedGoodsResult {
  created: { id: string; lotNo: string | null; qty: string; status: string }[]
  moved: number
  available: number
}

// ── Live Machine Board ────────────────────────────────────────────────────────

export interface MachineLiveSnapshot {
  machineId: string
  code: string
  name: string
  machineType: string
  currentStatus: MachineStatus
  /** The shift running now (same on every machine); null between shifts */
  shift?: { name: string; startTime: string; endTime: string } | null
  currentTask: {
    taskId: string
    woNo: string
    itemName: string
    itemCode?: string | null
    lotNo?: string | null
    taskNo?: string
    /** Step number (Op 10, 20…) */
    sequence?: number
    operationName: string
    operatorName: string | null
    operatorCode?: string | null
    /** Tool / insert changes booked on this job: corners turned, inserts used up, inserts broken, tools rejected */
    tooling?: { corners: number; insertsUsed: number; broken: number; toolsRejected: number }
    qtyOk: number
    qtyRejected: number
    plannedQty: number
    startedAt: string | null
    /** What is being timed now on the machine: activity (and its button name), piece, who, since when */
    timer?: { activity: string; label: string | null; startedAt: string; pieceNo: number | null; serialNo: string | null; operatorName: string | null } | null
    /** Pieces in process at this job (numbers) */
    piecesInProcess?: number[]
    /** Pieces open on a tablet now (measuring / recording): number + who */
    piecesOpen?: { pieceNo: number | null; name: string }[]
  } | null
  downtime: {
    reasonCategory: string
    startTime: string
    durationMin: number
  } | null
  todayGoodQty: number
  todayRejectQty: number
  /** The machine's own report (machine connection); absent / null when the machine has no connector */
  signal?: import('./machineState').MachineConnectionStatus | null
}

/** GET /shopfloor/tasks/:id/measure-sheet — the tablet's measuring screen */
export interface MeasureSheet {
  dimensions: { id: string; balloonNo: string | null; name: string; feature: string | null; nominal: number | null; lower: number | null; upper: number | null; tolerance: string | null; unit: string; instrument: string | null }[]
  pieces: { id: string; pieceNo: number; serialNo: string; setting: boolean; measuredAt: string | null; measuredBy: string | null; readings: Record<string, { value: number | null; text: string | null; result: string | null }> }[]
}

/** A work timer button of the job screen (Admin → Operator panel) */
export interface WorkTimer {
  label: string
  /** The activity it counts as on reports */
  category: ActivityType
  /** Time is booked on the piece being made */
  perPiece: boolean
  color: 'violet' | 'sky' | 'emerald' | 'teal' | 'amber' | 'orange' | 'rose' | 'slate' | 'indigo' | 'lime'
  active: boolean
}

// ── Tools / inserts rejected on the job screen (api: shopfloor/toolingReject.ts) ──
export type ToolingKind = 'tool' | 'insert'
export interface ToolingOption { kind: ToolingKind; id: string; code: string; name: string; stock: number; onStep: boolean }
export interface TaskTooling { step: ToolingOption[]; results: ToolingOption[] }
export type ToolingRejectReason = 'Broken' | 'Worn out' | 'Chipped' | 'Wrong grade' | 'Other'
export interface ToolingRejectInput { lines: { kind: ToolingKind; id: string; qty: number }[]; reason: ToolingRejectReason; note?: string | null }
export interface ToolingRejectLine { kind: ToolingKind; id: string; code: string; qty: number; balance: number }

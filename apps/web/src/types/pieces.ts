// Types: Piece traceability and operator time.

// ─── Piece traceability & operator time (API: shopfloor/pieceTracking.service.ts, quality/pieceInspection.service.ts) ──

/** What the operator is doing: setup per lot; loading / cycle / unloading / inspection / deburring per piece; losses */
export type ActivityType =
  | 'SETUP' | 'FIRST_PIECE' | 'LOADING' | 'CYCLE' | 'UNLOADING' | 'INSPECTION' | 'DEBURRING' | 'TOOL_CHANGE' | 'WAITING' | 'OTHER'

export interface ProductionLot {
  id: string
  lotNo: string
  qty: number
  status: 'OPEN' | 'IN_PROCESS' | 'COMPLETED' | 'ON_HOLD'
  notes: string | null
  createdAt: string
  materialLotId: string | null
  materialLotNo: string | null
  /** pieces per status, e.g. { IN_PROCESS: 40, OK: 8, REJECTED: 2 } */
  pieceCounts: Record<string, number>
}

/** A piece's state at one operation */
export type PieceState = 'AVAILABLE' | 'IN_PROCESS' | 'OK' | 'REJECTED' | 'REWORK' | 'WAITING_PREVIOUS' | 'REJECTED_EARLIER'

export interface JobPiece {
  id: string
  lotId: string
  pieceNo: number
  serialNo: string
  status: string
  inspectionResult: 'OK' | 'NG' | null
  state: PieceState
  startedAt: string | null
  completedAt: string | null
  rejectReason: string | null
}

export interface RunningActivity {
  id: string
  activity: ActivityType
  pieceId: string | null
  lotId: string | null
  startedAt: string
  serialNo: string | null
  pieceNo: number | null
}

export interface JobPieces {
  jobCardId: string
  previousOperation: { id: string; jcNo: string; operationName: string | null; sequence: number } | null
  lots: ProductionLot[]
  pieces: JobPiece[]
  current: RunningActivity | null
}

export interface JobTimeSummary {
  jobCardId: string
  byActivity: Record<string, { minutes: number; count: number }>
  piecesDone: number
  ok: number
  rejected: number
  actual: {
    setupMin: number
    runMinPerPiece: number | null
    cycleMinPerPiece: number | null
    handlingMinPerPiece: number | null
    lossMin: number
    totalMin: number
  }
  planned: { setupMin: number; cycleMin: number; machineType: string | null } | null
}

export interface JobTimeline {
  logs: {
    id: string; activity: ActivityType; startedAt: string; endedAt: string | null; seconds: number; running: boolean
    endReason: string | null; notes: string | null; pieceNo: number | null; serialNo: string | null; operatorName: string | null
  }[]
  summary: JobTimeSummary
}

export interface TimeAnalysis {
  workOrder: { woNo: string; qty: string; itemCode: string | null; itemName: string | null } | null
  operations: (Partial<JobTimeSummary> & {
    id: string; jcNo: string; sequence: number; status: string; isExternal: boolean; operationName: string | null
    machineName: string | null; external?: boolean
    ratePerHour?: number; actualCost?: number; actualCostPerPiece?: number | null; plannedCostPerPiece?: number | null
  })[]
}

export interface LotOption {
  id: string; lotNo: string; qty: number; status: string; woId: string; woNo: string; itemCode: string | null; itemName: string | null
}

export interface MeasurementUploadResult {
  values: number
  pieces: number
  ng: number
  matchedColumns: number
  unmatchedColumns: string[]
  unknownRows: string[]
}

export interface PieceSearchHit {
  id: string; serialNo: string; status: string; inspectionResult: 'OK' | 'NG' | null; itemCode: string | null
}

export interface PieceHistory {
  piece: {
    id: string; serialNo: string; pieceNo: number; status: string; inspectionResult: 'OK' | 'NG' | null; rejectReason: string | null
    createdAt: string; lotId: string; lotNo: string; lotQty: number; lotStatus: string; woId: string; woNo: string
    itemCode: string | null; itemName: string | null; drawingNo: string | null; materialLotNo: string | null; supplierLotNo: string | null
  }
  operations: {
    jobCardId: string; jcNo: string; sequence: number; isExternal: boolean; operationName: string | null
    status: string | null; startedAt: string | null; completedAt: string | null; rejectReason: string | null
    operatorName: string | null; machineName: string | null
    minutesByActivity: Record<string, number>
    timeline: { activity: ActivityType; startedAt: string; endedAt: string | null; durationSec: string | null }[]
  }[]
  measurements: {
    id: string; balloonNo: string | null; characteristic: string; nominal: string | null
    lowerLimit: number | null; upperLimit: number | null; measured: number | null; measuredText: string | null
    result: 'OK' | 'NG' | 'MARGINAL' | null; unit: string | null; instrument: string | null; source: string; measuredAt: string
  }[]
}

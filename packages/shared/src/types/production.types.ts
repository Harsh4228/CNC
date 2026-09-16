// ─── Enums ────────────────────────────────────────────────────────────────────

export enum WorkOrderStatus {
  PLANNED = 'PLANNED',
  RELEASED = 'RELEASED',
  IN_PROGRESS = 'IN_PROGRESS',
  COMPLETED = 'COMPLETED',
  CLOSED = 'CLOSED',
  CANCELLED = 'CANCELLED',
}

export enum JobCardStatus {
  PENDING = 'PENDING',
  ASSIGNED = 'ASSIGNED',
  IN_PROGRESS = 'IN_PROGRESS',
  PAUSED = 'PAUSED',
  COMPLETED = 'COMPLETED',
  ON_HOLD = 'ON_HOLD',
}

export enum DowntimeCategory {
  BREAKDOWN = 'BREAKDOWN',
  NO_MATERIAL = 'NO_MATERIAL',
  POWER_CUT = 'POWER_CUT',
  CHANGEOVER = 'CHANGEOVER',
  WAITING_INSPECTION = 'WAITING_INSPECTION',
  NO_OPERATOR = 'NO_OPERATOR',
  PLANNED_MAINTENANCE = 'PLANNED_MAINTENANCE',
  OTHER = 'OTHER',
}

export enum JobCardAction {
  START = 'START',
  PAUSE = 'PAUSE',
  RESUME = 'RESUME',
  STOP = 'STOP',
  COMPLETE = 'COMPLETE',
}

export type WoPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT'

// ─── Work Order ───────────────────────────────────────────────────────────────

export interface WorkOrder {
  id: string
  woNo: string
  soId?: string
  itemId: string
  qty: string
  qtyCompleted: string
  qtyRejected: string
  startDate?: string
  dueDate?: string
  priority: WoPriority
  status: WorkOrderStatus
  notes?: string
  createdBy?: string
  createdAt: string
}

// ─── Job Card ─────────────────────────────────────────────────────────────────

export interface JobCard {
  id: string
  jcNo: string
  woId: string
  operationId: string
  routingOperationId?: string
  machineId?: string
  operatorId?: string
  sequence: number
  plannedQty: string
  goodQty: string
  rejectQty: string
  setupTimeActualMin?: string
  status: JobCardStatus
  materialLotId?: string
  isExternal: boolean
  vendorId?: string
  sendDate?: string
  expectedReturn?: string
  qrCode?: string
  startedAt?: string
  completedAt?: string
  createdAt: string
}

// ─── Shopfloor Logs ───────────────────────────────────────────────────────────

export interface JobCardLog {
  id: string
  jobCardId: string
  operatorId: string
  machineId: string
  shiftId: string
  action: JobCardAction
  timestamp: string
  notes?: string
}

export interface PieceLog {
  id: string
  jobCardId: string
  operatorId: string
  shiftId: string
  goodQty: string
  rejectQty: string
  loggedAt: string
}

export interface PieceRejectLog {
  id: string
  pieceLogId: string
  rejectReasonId: string
  qty: string
}

export interface DowntimeLog {
  id: string
  jobCardId?: string
  machineId: string
  operatorId?: string
  shiftId: string
  startTime: string
  endTime?: string
  durationMin?: string
  reasonCategory: DowntimeCategory
  description?: string
  maintenanceTicketId?: string
  createdAt: string
}

export interface ToolConsumptionLog {
  id: string
  jobCardId: string
  toolId: string
  piecesConsumed?: string
  hoursConsumed?: string
  lifeRemainingAfter?: string
  loggedAt: string
}

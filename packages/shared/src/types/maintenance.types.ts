// ─── Enums ────────────────────────────────────────────────────────────────────

export enum TicketType {
  BREAKDOWN = 'BREAKDOWN',
  PREVENTIVE = 'PREVENTIVE',
  PREDICTIVE = 'PREDICTIVE',
  MODIFICATION = 'MODIFICATION',
}

export enum TicketStatus {
  OPEN = 'OPEN',
  IN_PROGRESS = 'IN_PROGRESS',
  ON_HOLD = 'ON_HOLD',
  RESOLVED = 'RESOLVED',
  CLOSED = 'CLOSED',
}

export enum TicketPriority {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
  CRITICAL = 'CRITICAL',
}

export type SparePartTxnType = 'ISSUE' | 'PURCHASE' | 'RETURN' | 'ADJUSTMENT'
export type UtilityReadingType = 'ENERGY_KWH' | 'RUNNING_HOURS'

// ─── Maintenance Ticket ───────────────────────────────────────────────────────

export interface MaintenanceTicket {
  id: string
  ticketNo: string
  machineId: string
  ticketType: TicketType
  reportedBy?: string
  reportedAt: string
  assignedTo?: string
  priority: TicketPriority
  status: TicketStatus
  description: string
  resolution?: string
  downtimeLogId?: string
  createdAt: string
}

export interface MaintenanceWorkLog {
  id: string
  ticketId: string
  technicianId: string
  startTime: string
  endTime?: string
  workDone?: string
  sparePartsUsedJson?: Record<string, unknown>
  notes?: string
}

// ─── Spare Parts ──────────────────────────────────────────────────────────────

export interface SparePart {
  id: string
  code: string
  name: string
  machineId?: string
  unit: string
  quantity: string
  minQuantity?: string
  storageLocation?: string
  unitCost?: string
  supplier?: string
  partNo?: string
  isActive: boolean
}

export interface SparePartTransaction {
  id: string
  sparePartId: string
  maintenanceTicketId?: string
  txnType: SparePartTxnType
  qty: string
  unitCost?: string
  txnDate: string
  createdBy?: string
}

// ─── Machine PM Schedule ──────────────────────────────────────────────────────

export interface MachinePMSchedule {
  id: string
  machineId: string
  pmType: string
  frequencyDays: number
  lastDoneAt?: string
  nextDueAt?: string
  checklistJson?: Record<string, unknown>
  isActive: boolean
}

// ─── Machine Utility Reading ──────────────────────────────────────────────────

export interface MachineUtilityReading {
  id: string
  machineId: string
  readingType: UtilityReadingType
  readingValue: string
  readingDate: string
  readBy?: string
}

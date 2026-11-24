// Types: Quality, tool room and maintenance.
import type { Employee, Gauge, Item, Machine, Tool } from './master'
import type { JobCard } from './operations'

// ─── Quality ─────────────────────────────────────────────────────────────────

export interface Inspection {
  id: string
  inspectionNo: string
  jobCardId?: string
  jobCard?: JobCard
  type: 'FIRST_PIECE' | 'PATROL' | 'FINAL' | 'INCOMING' | 'OUTGOING'
  inspectorId?: string
  inspector?: Employee
  inspectionDate: string
  parameters?: InspectionParameter[]
  status: 'PENDING' | 'IN_PROGRESS' | 'PASSED' | 'FAILED' | 'CONDITIONALLY_PASSED'
  notes?: string
  createdAt: string
}

export interface InspectionParameter {
  id?: string
  name: string
  nominal: number | string
  tolerancePlus: number | string
  toleranceMinus: number | string
  unit?: string
  gaugeId?: string
  actual?: number | string
  result?: 'OK' | 'NG'
  notes?: string
}

export interface NCR {
  id: string
  ncrNo: string
  jobCardId?: string
  jobCard?: JobCard
  inspectionId?: string
  itemId?: string
  item?: Item
  qty: number | string
  rejectReason: string
  defectType?: string
  disposition?: 'USE_AS_IS' | 'REWORK' | 'REPAIR' | 'SCRAP' | 'RETURN_TO_VENDOR'
  dispositionNotes?: string
  capaId?: string
  capa?: CAPA
  status: 'OPEN' | 'DISPOSITIONED' | 'REWORK_IN_PROGRESS' | 'CLOSED'
  raisedBy?: string
  closedBy?: string
  createdAt: string
  closedAt?: string
}

export interface CAPA {
  id: string
  capaNo: string
  ncrId?: string
  complaintId?: string
  rootCause: string
  rootCauseMethod?: string
  responsibleId?: string
  responsible?: Employee
  dueDate: string
  status: 'OPEN' | 'IN_PROGRESS' | 'EFFECTIVENESS_REVIEW' | 'CLOSED'
  actions?: CAPAAction[]
  effectivenessReview?: string
  closedAt?: string
  createdAt: string
}

export interface CAPAAction {
  id?: string
  action: string
  responsible?: string
  dueDate?: string
  completed?: boolean
  completedAt?: string
}

// ─── Tool Room ───────────────────────────────────────────────────────────────

export interface ToolIssue {
  id: string
  toolId: string
  tool?: Tool
  jobCardId?: string
  jobCard?: JobCard
  operatorId?: string
  operator?: Employee
  issuedAt: string
  returnedAt?: string
  conditionAtReturn?: string
  lifeConsumed?: number
  status: 'ISSUED' | 'RETURNED' | 'LOST'
}

export interface GaugeCalibrationLog {
  id: string
  gaugeId: string
  gauge?: Gauge
  calibratedBy?: string
  calibrationDate: string
  validUntil: string
  certificateNumber?: string
  result: 'PASS' | 'FAIL' | 'ADJUSTED'
  agency?: string
  notes?: string
  createdAt: string
}

export interface FixtureAsset {
  id: string
  code: string
  name: string
  assetType: 'DIE' | 'MOLD' | 'FIXTURE' | 'JIG' | 'TEMPLATE'
  ownership: 'INTERNAL' | 'CUSTOMER'
  customerId?: string
  currentLocation?: string
  status: 'AVAILABLE' | 'IN_USE' | 'MAINTENANCE' | 'RETIRED'
  lastUsedAt?: string
  nextMaintenanceDue?: string
  notes?: string
}

// ─── Maintenance ─────────────────────────────────────────────────────────────

export interface MaintenanceTicket {
  id: string
  ticketNo: string
  machineId: string
  machine?: Machine
  ticketType: 'BREAKDOWN' | 'PREVENTIVE' | 'PREDICTIVE' | 'MODIFICATION'
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
  status: 'OPEN' | 'IN_PROGRESS' | 'ON_HOLD' | 'RESOLVED' | 'CLOSED'
  description: string
  reportedBy?: string
  reportedAt?: string
  assignedTo?: string
  resolution?: string
  workLogs?: MaintenanceWorkLog[]
  createdAt: string
}

export interface MaintenanceWorkLog {
  id: string
  ticketId: string
  technicianId?: string
  technician?: Employee
  startTime: string
  endTime?: string
  workDone?: string
  notes?: string
}

export interface PMSchedule {
  id: string
  machineId: string
  machine?: Machine
  machineName?: string
  pmType: string
  frequencyDays: number
  lastDoneAt?: string
  nextDueAt?: string
  isActive: boolean
  isOverdue?: boolean
  daysUntilDue?: number | null
  /** DAYS (calendar) or RUNNING_HOURS (hours the machine ran) */
  basis?: 'DAYS' | 'RUNNING_HOURS'
  frequencyHours?: number | null
  /** Running-hours schedules: hours since the last PM and where they come from */
  hours?: { hoursRun: number; hoursLeft: number; everyHours: number; percentUsed: number; isOverdue: boolean; isDueSoon: boolean; source: 'MACHINE' | 'TABLET' } | null
}

export interface SparePart {
  id: string
  partNo?: string
  name: string
  machineId?: string
  unit: string
  quantity: number
  minQuantity: number
  storageLocation?: string
  unitCost?: number
  supplier?: string
  isActive?: boolean
}

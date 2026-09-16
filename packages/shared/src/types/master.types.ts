// ─── Enums ────────────────────────────────────────────────────────────────────

export type VendorType = 'MATERIAL' | 'SERVICE' | 'BOTH'
export type MachineType = 'VMC' | 'VTL' | 'LATHE' | 'DRILLING' | 'GRINDING' | 'EDM' | 'WELDING' | 'INSPECTION' | 'OTHER'
export type MachineStatus = 'RUNNING' | 'IDLE' | 'BREAKDOWN' | 'MAINTENANCE' | 'OFFLINE'
export type OperationType = 'MACHINING' | 'INSPECTION' | 'QUALITY_CHECK' | 'EXTERNAL' | 'DEBURRING' | 'ASSEMBLY'
export type MaterialType = 'RAW_MATERIAL' | 'CONSUMABLE' | 'SPARE_PART'
export type ToolLifeUnit = 'HOURS' | 'PIECES'
export type CalibrationStatus = 'VALID' | 'OVERDUE' | 'IN_CALIBRATION'

// ─── Customer ────────────────────────────────────────────────────────────────

export interface Customer {
  id: string
  code: string
  name: string
  contactPerson?: string
  phone?: string
  email?: string
  address?: string
  city?: string
  state?: string
  gstNumber?: string
  creditTermsDays: number
  isActive: boolean
  notes?: string
  createdAt: string
  updatedAt: string
}

// ─── Vendor ──────────────────────────────────────────────────────────────────

export interface Vendor {
  id: string
  code: string
  name: string
  contactPerson?: string
  phone?: string
  email?: string
  address?: string
  gstNumber?: string
  vendorType: VendorType
  rating?: number
  leadTimeDays?: number
  paymentTerms?: string
  isActive: boolean
  createdAt: string
}

// ─── Employee & Certifications ────────────────────────────────────────────────

export interface Employee {
  id: string
  code: string
  name: string
  userId?: string
  department?: string
  designation?: string
  shiftId?: string
  dateOfJoining?: string
  phone?: string
  email?: string
  aadharNo?: string
  bankAccount?: string
  ifsc?: string
  isActive: boolean
  createdAt: string
}

export interface EmployeeCertification {
  id: string
  employeeId: string
  machineId?: string
  operationId?: string
  certifiedAt: string
  expiryDate?: string
  notes?: string
}

// ─── Machine & PM Schedule ───────────────────────────────────────────────────

export interface Machine {
  id: string
  code: string
  name: string
  machineType: MachineType
  manufacturer?: string
  model?: string
  serialNo?: string
  yearOfManufacture?: number
  capacityJson?: Record<string, unknown>
  location?: string
  shiftCapacityHours?: string
  currentStatus: MachineStatus
  purchaseDate?: string
  warrantyExpiry?: string
  amcExpiry?: string
  depreciationRate?: string
  energyRatingKw?: string
  isActive: boolean
  createdAt: string
}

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

// ─── Shift ───────────────────────────────────────────────────────────────────

export interface Shift {
  id: string
  name: string
  startTime: string
  endTime: string
  breakMinutes: number
  isActive: boolean
}

// ─── Item, Routing, Operations ──────────────────────────────────────────────

export interface Item {
  id: string
  code: string
  name: string
  description?: string
  category?: string
  drawingNo?: string
  materialSpec?: string
  weightKg?: string
  unit: string
  customerId?: string
  isActive: boolean
  createdAt: string
}

export interface ItemRouting {
  id: string
  itemId: string
  revision: number
  isActive: boolean
  approvedBy?: string
  approvedAt?: string
  createdBy?: string
  createdAt: string
}

export interface Operation {
  id: string
  code: string
  name: string
  description?: string
  operationType: OperationType
  isActive: boolean
}

export interface RoutingOperation {
  id: string
  routingId: string
  sequence: number
  operationId: string
  machineType?: string
  setupTimeMin?: string
  cycleTimeMin?: string
  isExternal: boolean
  vendorId?: string
  notes?: string
}

export interface OperationTool {
  id: string
  routingOperationId: string
  toolId: string
  quantity: number
  expectedLifePieces?: number
}

// ─── Material & BOM ──────────────────────────────────────────────────────────

export interface Material {
  id: string
  code: string
  name: string
  materialType: MaterialType
  unit: string
  minStockQty?: string
  reorderQty?: string
  unitCost?: string
  isActive: boolean
}

export interface ItemBom {
  id: string
  itemId: string
  materialId: string
  quantityPerPiece: string
  unit: string
  notes?: string
}

// ─── Tool ────────────────────────────────────────────────────────────────────

export interface Tool {
  id: string
  code: string
  name: string
  toolType?: string
  specification?: string
  lifeUnit: ToolLifeUnit
  totalLife?: string
  currentLifeRemaining?: string
  costPerUnit?: string
  isActive: boolean
}

// ─── Gauge ───────────────────────────────────────────────────────────────────

export interface Gauge {
  id: string
  code: string
  name: string
  gaugeType?: string
  rangeMin?: string
  rangeMax?: string
  leastCount?: string
  storageLocation?: string
  calibrationFrequencyDays?: number
  lastCalibratedAt?: string
  nextCalibrationDue?: string
  certificateNo?: string
  calibrationStatus: CalibrationStatus
  isActive: boolean
}

// ─── Reject Reason ───────────────────────────────────────────────────────────

export interface RejectReason {
  id: string
  code: string
  description: string
  category: string
  isActive: boolean
}

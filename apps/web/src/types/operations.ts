// Types: Production (job cards), procurement and stores.
import type { Customer, Employee, Item, Machine, Material, Operation, Vendor } from './master'
import type { SalesOrder } from './sales'

// ─── Production ──────────────────────────────────────────────────────────────

export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
export type WorkOrderStatus =
  | 'PLANNED'
  | 'RELEASED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'ON_HOLD'

export interface WorkOrder {
  id: string
  woNo: string
  soId?: string
  salesOrder?: SalesOrder
  itemId: string
  item?: Item
  customer?: Customer
  routingId?: string
  qty: number | string
  qtyCompleted: number | string
  qtyRejected: number | string
  startDate?: string
  dueDate?: string
  priority: Priority
  status: WorkOrderStatus
  notes?: string
  jobCards?: JobCard[]
  createdAt: string
  /** Sales Order line the work order was made for */
  soItemId?: string | null
  /** 'legacy' = released before tasks existed: job-card screens (types/production.ts) */
  mode?: 'tasks' | 'legacy'
}

export type JobCardStatus =
  | 'PENDING'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'PAUSED'
  | 'COMPLETED'
  | 'ON_HOLD'

export interface JobCard {
  id: string
  jcNo: string
  woId: string
  workOrder?: WorkOrder
  routingOperationId?: string
  operationId: string
  operation?: Operation
  sequence: number
  machineId?: string
  machine?: Machine
  operatorId?: string
  operator?: Employee
  plannedQty: number | string
  goodQty: number | string
  rejectQty: number | string
  startedAt?: string
  completedAt?: string
  status: JobCardStatus
  timeLogs?: TimeLog[]
  pieceLogs?: PieceLog[]
  notes?: string
  createdAt: string
}

export interface TimeLog {
  id: string
  jobCardId: string
  event: 'START' | 'PAUSE' | 'RESUME' | 'COMPLETE'
  timestamp: string
  reason?: string
  description?: string
  createdBy?: string
}

export interface PieceLog {
  id: string
  jobCardId: string
  goodQty: number
  rejectQty: number
  rejectReasons?: string[]
  notes?: string
  loggedAt: string
  operatorId: string
  operator?: Employee
}

// ─── Procurement ─────────────────────────────────────────────────────────────

export interface PurchaseOrder {
  id: string
  poNo: string
  vendorId: string
  vendor?: Vendor
  type: 'MATERIAL' | 'SERVICE' | 'CAPITAL'
  poDate: string
  expectedDelivery?: string
  amount?: number
  taxAmount?: number
  totalAmount?: number
  status: 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'SENT' | 'PARTIAL' | 'RECEIVED' | 'CLOSED' | 'CANCELLED'
  items?: POItem[]
  notes?: string
  approvedBy?: string
  approvedAt?: string
  createdAt: string
}

export interface POItem {
  id: string
  poId: string
  materialId?: string
  material?: Material
  description: string
  quantity: number | string
  receivedQty?: number | string
  unit: string
  unitPrice: number | string
  taxRate?: number | string
  lineTotal?: number | string
}

export interface GRN {
  id: string
  grnNo: string
  poId: string
  purchaseOrder?: PurchaseOrder
  vendor?: Vendor
  receivedDate: string
  receivedBy?: string
  items?: GRNItem[]
  status: 'DRAFT' | 'SUBMITTED' | 'QC_PENDING' | 'ACCEPTED' | 'REJECTED'
  notes?: string
  createdAt: string
}

export interface GRNItem {
  id: string
  grnId: string
  poItemId?: string
  poItem?: POItem
  receivedQty: number | string
  acceptedQty?: number | string
  rejectedQty?: number | string
  lotNumber?: string
  expiryDate?: string
  storageLocation?: string
  rejectionReason?: string
}

// ─── Stores ──────────────────────────────────────────────────────────────────

export interface StockItem {
  id: string
  materialId: string
  material?: Material
  currentStock: number | string
  reservedStock?: number | string
  availableStock?: number | string
  unit: string
  status: 'OK' | 'OUT' | 'EXCESS'
  lastUpdated?: string
}

export interface MaterialLot {
  id: string
  lotNo: string
  materialId: string
  grId: string | null
  qtyReceived: string
  qtyAvailable: string
  unit: string
  supplierLotNo: string | null
  expiryDate: string | null
  storageLocation: string | null
  status: 'AVAILABLE' | 'DEPLETED' | 'QUARANTINE' | 'REJECTED'
  createdAt: string
  material?: Material | null
  grnNo?: string | null
}

export interface MaterialIssuance {
  id: string
  issueNumber: string
  jobCardId?: string
  jobCard?: JobCard
  woId?: string
  workOrder?: WorkOrder
  materialId: string
  material?: Material
  lotId?: string
  lot?: MaterialLot
  quantity: number | string
  unit: string
  issuedTo?: string
  issuedBy?: string
  issuedAt: string
  purpose?: string
}

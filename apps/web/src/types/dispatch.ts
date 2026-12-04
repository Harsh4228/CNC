// Types: Dispatch, finance, HR and safety.
import type { Customer, Employee, Item, Machine } from './master'
import type { SalesOrder } from './sales'

// ─── Dispatch ────────────────────────────────────────────────────────────────

export interface FinishedGood {
  id: string
  woId: string
  jobCardId?: string
  itemId: string
  lotNo?: string
  qty: number | string
  inspectionId?: string
  storageLocation?: string
  /** RETURNED = finished pieces sent back to the customer on a return challan */
  status: 'AVAILABLE' | 'ON_HOLD' | 'DISPATCHED' | 'SCRAPPED' | 'RETURNED'
  receivedAt: string
}

export interface DispatchNote {
  id: string
  dnNo: string
  customerId?: string
  customer?: Customer
  soId: string
  salesOrder?: SalesOrder
  dispatchDate: string
  vehicleNo?: string
  driverName?: string
  driverContact?: string
  transporter?: string
  courierName?: string
  trackingNumber?: string
  lrNumber?: string
  deliveryAddress?: string
  remarks?: string
  status: 'PENDING' | 'DISPATCHED' | 'DELIVERED' | 'RETURNED'
  items?: DispatchItem[]
  createdAt: string
}

export interface DispatchItem {
  id: string
  dnId: string
  itemId: string
  item?: Item
  woId?: string
  fgId?: string
  lotNumber?: string
  quantity: number | string
  unit?: string
}

export interface Invoice {
  id: string
  invNo: string
  customerId: string
  customer?: Customer
  soId?: string
  salesOrder?: SalesOrder
  dnId?: string
  dispatchNote?: DispatchNote
  invoiceDate: string
  dueDate: string
  subtotal?: number | string
  taxRate?: number | string
  taxAmount?: number | string
  discount?: number | string
  totalAmount: number | string
  paidAmount?: number | string
  balanceDue?: number | string
  status: 'DRAFT' | 'SENT' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE' | 'CANCELLED'
  notes?: string
  createdAt: string
}

export interface Payment {
  id: string
  invoiceId: string
  invoice?: Invoice
  amount: number | string
  paymentDate: string
  paymentMode: 'BANK_TRANSFER' | 'CHEQUE' | 'UPI' | 'CASH' | 'DD'
  reference?: string
  bankName?: string
  createdAt: string
}

// ─── Finance ─────────────────────────────────────────────────────────────────

export interface ARInvoice extends Invoice {
  daysOverdue?: number
  agingBucket?: '0-30' | '31-60' | '61-90' | '90+'
}

// ─── HR ──────────────────────────────────────────────────────────────────────

export interface TrainingRecord {
  id: string
  employeeId: string
  employee?: Employee
  trainingName: string
  type: 'SAFETY' | 'TECHNICAL' | 'QUALITY' | 'SOFT_SKILLS' | 'COMPLIANCE' | 'INDUCTION'
  trainer?: string
  trainingDate: string
  validTill?: string
  score?: number
  status: 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'EXPIRED'
  remarks?: string
  createdAt?: string
}

export interface EmployeeProductivity {
  employeeId: string
  employeeCode?: string
  employeeName?: string
  department?: string
  employee?: Employee
  goodQty?: number
  rejectQty?: number
  actualTimeMin?: number
  efficiencyPct?: number
  jobCount?: number
  period?: string
}

export interface Incentive {
  id: string
  employeeId: string
  employeeName?: string | null
  employeeCode?: string | null
  periodFrom: string
  periodTo: string
  // Amounts are pay data: omitted by the API for roles outside ADMIN / HR
  baseAmount?: number | string
  efficiencyBonus?: number | string
  qualityBonus?: number | string
  totalAmount?: number | string
  status: 'DRAFT' | 'APPROVED' | 'PAID'
  approvedBy?: string
  createdAt: string
}

// ─── Safety ──────────────────────────────────────────────────────────────────

export interface SafetyIncident {
  id: string
  incidentNo: string
  incidentType: string
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
  description: string
  occurredAt: string
  reportedBy?: string
  correctiveAction?: string
  machineId?: string
  machine?: Machine
  employeeId?: string
  employee?: Employee
  status: 'OPEN' | 'INVESTIGATING' | 'CLOSED'
  closedAt?: string
  createdAt: string
}

export interface SafetyDocument {
  id: string
  docType: string
  docNo?: string
  title: string
  validFrom?: string
  validUntil?: string
  isActive: boolean
  filePath?: string
  issuedBy?: string
  notes?: string
  createdAt: string
}

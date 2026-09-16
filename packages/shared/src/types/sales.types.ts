// ─── Enums ────────────────────────────────────────────────────────────────────

export enum RFQStatus {
  OPEN = 'OPEN',
  QUOTED = 'QUOTED',
  ACCEPTED = 'ACCEPTED',
  REJECTED = 'REJECTED',
  CANCELLED = 'CANCELLED',
}

export enum QuotationStatus {
  DRAFT = 'DRAFT',
  SENT = 'SENT',
  ACCEPTED = 'ACCEPTED',
  REJECTED = 'REJECTED',
  EXPIRED = 'EXPIRED',
}

export enum SalesOrderStatus {
  OPEN = 'OPEN',
  IN_PROGRESS = 'IN_PROGRESS',
  DISPATCHED = 'DISPATCHED',
  INVOICED = 'INVOICED',
  CLOSED = 'CLOSED',
  CANCELLED = 'CANCELLED',
}

export type ComplaintSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
export type ComplaintStatus = 'OPEN' | 'IN_PROGRESS' | 'CLOSED'

// ─── RFQ ─────────────────────────────────────────────────────────────────────

export interface RFQ {
  id: string
  rfqNo: string
  customerId: string
  receivedDate: string
  requiredBy?: string
  status: RFQStatus
  notes?: string
  createdBy?: string
  createdAt: string
}

export interface RFQItem {
  id: string
  rfqId: string
  itemId: string
  qty: string
  drawingNo?: string
  notes?: string
}

// ─── Quotation ────────────────────────────────────────────────────────────────

export interface Quotation {
  id: string
  quotNo: string
  rfqId?: string
  customerId: string
  validUntil?: string
  status: QuotationStatus
  totalAmount?: string
  discountPct?: string
  taxPct?: string
  notes?: string
  createdBy?: string
  createdAt: string
}

export interface QuotationItem {
  id: string
  quotationId: string
  itemId: string
  qty: string
  materialCost?: string
  machineCost?: string
  toolingCost?: string
  overheadPct?: string
  marginPct?: string
  unitPrice?: string
  totalPrice?: string
}

// ─── Sales Order ──────────────────────────────────────────────────────────────

export interface SalesOrder {
  id: string
  soNo: string
  customerId: string
  quotationId?: string
  customerPoNo?: string
  soDate: string
  deliveryDate?: string
  status: SalesOrderStatus
  notes?: string
  createdBy?: string
  createdAt: string
}

export interface SOItem {
  id: string
  soId: string
  itemId: string
  qty: string
  qtyDispatched: string
  unitPrice: string
  drawingRev?: string
  deliveryDate?: string
}

// ─── Customer Complaint ───────────────────────────────────────────────────────

export interface CustomerComplaint {
  id: string
  complaintNo: string
  customerId: string
  soId?: string
  dispatchNoteId?: string
  complaintDate: string
  description: string
  severity: ComplaintSeverity
  status: ComplaintStatus
  rootCause?: string
  correctiveAction?: string
  closedAt?: string
  createdAt: string
}

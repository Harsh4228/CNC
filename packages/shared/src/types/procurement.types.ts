// ─── Enums ────────────────────────────────────────────────────────────────────

export enum POType {
  MATERIAL = 'MATERIAL',
  SERVICE = 'SERVICE',
  SUBCONTRACT = 'SUBCONTRACT',
}

export enum POStatus {
  DRAFT = 'DRAFT',
  SENT = 'SENT',
  PARTIAL = 'PARTIAL',
  RECEIVED = 'RECEIVED',
  CLOSED = 'CLOSED',
  CANCELLED = 'CANCELLED',
}

// ─── Purchase Order ───────────────────────────────────────────────────────────

export interface PurchaseOrder {
  id: string
  poNo: string
  vendorId: string
  poType: POType
  status: POStatus
  poDate: string
  expectedDelivery?: string
  totalAmount?: string
  taxAmount?: string
  notes?: string
  createdBy?: string
  createdAt: string
}

export interface POItem {
  id: string
  poId: string
  materialId?: string
  description?: string
  qty: string
  qtyReceived: string
  unitPrice: string
  taxPct?: string
  jobCardId?: string
  notes?: string
}

// ─── Goods Receipt ────────────────────────────────────────────────────────────

export interface GoodsReceipt {
  id: string
  grnNo: string
  poId: string
  vendorId: string
  receivedDate: string
  vehicleNo?: string
  challanNo?: string
  notes?: string
  createdBy?: string
  createdAt: string
}

export interface GRItem {
  id: string
  grId: string
  poItemId: string
  qtyReceived: string
  qtyAccepted?: string
  qtyRejected?: string
  rejectionReason?: string
  lotId?: string
}

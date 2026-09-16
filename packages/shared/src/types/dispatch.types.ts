// ─── Enums ────────────────────────────────────────────────────────────────────

export enum InvoiceStatus {
  DRAFT = 'DRAFT',
  SENT = 'SENT',
  PARTIALLY_PAID = 'PARTIALLY_PAID',
  PAID = 'PAID',
  OVERDUE = 'OVERDUE',
  CANCELLED = 'CANCELLED',
}

export enum PaymentMode {
  CASH = 'CASH',
  CHEQUE = 'CHEQUE',
  NEFT = 'NEFT',
  RTGS = 'RTGS',
  UPI = 'UPI',
}

export type FGStatus = 'AVAILABLE' | 'DISPATCHED' | 'SCRAPPED'
export type DNStatus = 'DRAFT' | 'DISPATCHED' | 'DELIVERED'

// ─── Finished Goods ───────────────────────────────────────────────────────────

export interface FinishedGoods {
  id: string
  woId: string
  jobCardId?: string
  itemId: string
  lotNo?: string
  qty: string
  inspectionId?: string
  storageLocation?: string
  receivedAt: string
  status: FGStatus
}

// ─── Dispatch Note ────────────────────────────────────────────────────────────

export interface DispatchNote {
  id: string
  dnNo: string
  soId: string
  customerId: string
  dispatchDate?: string
  transporter?: string
  vehicleNo?: string
  lrNo?: string
  ewayBillNo?: string
  status: DNStatus
  totalQty?: string
  notes?: string
  createdBy?: string
  createdAt: string
}

export interface DispatchItem {
  id: string
  dnId: string
  soItemId: string
  finishedGoodsId: string
  itemId: string
  qty: string
}

// ─── Invoice ──────────────────────────────────────────────────────────────────

export interface Invoice {
  id: string
  invNo: string
  soId: string
  dnId?: string
  customerId: string
  invoiceDate: string
  dueDate?: string
  subtotal: string
  taxAmount: string
  discountAmount: string
  totalAmount: string
  paidAmount: string
  status: InvoiceStatus
  notes?: string
  createdBy?: string
  createdAt: string
}

export interface InvoiceItem {
  id: string
  invoiceId: string
  soItemId?: string
  itemId: string
  description?: string
  qty: string
  unitPrice: string
  taxPct?: string
  amount: string
}

// ─── Payment ──────────────────────────────────────────────────────────────────

export interface Payment {
  id: string
  invoiceId: string
  paymentDate: string
  amount: string
  paymentMode: PaymentMode
  referenceNo?: string
  notes?: string
  createdBy?: string
}

// Types: Sales: RFQs, quotations, costing, sales orders, complaints.
import type { Customer } from './master'

// ─── Sales ───────────────────────────────────────────────────────────────────

export type RFQStatus = 'OPEN' | 'QUOTED' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED'

export interface RFQ {
  id: string
  rfqNo: string
  customerId: string
  customer?: { id: string; name: string; code: string }
  receivedDate: string
  requiredBy?: string
  status: RFQStatus
  items?: RFQItem[]
  notes?: string
  createdAt: string
}

export interface RFQItem {
  id: string
  rfqId: string
  itemId: string
  item?: { name: string; code: string; drawingNo?: string }
  qty: string | number
  /** Pieces per setup for quoting (null = qty) */
  lotSize?: number | null
  drawingNo?: string
  notes?: string
}

export type QuotationStatus = 'DRAFT' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'SUPERSEDED'
export type LostReason = 'PRICE' | 'DELIVERY' | 'TECHNICAL' | 'NO_RESPONSE' | 'OTHER'

export interface QuotationRevision {
  id: string
  quotNo: string
  revisionNo: number
  status: QuotationStatus
  validUntil?: string | null
  totalAmount?: string | null
  createdAt: string
}

export interface Quotation {
  id: string
  quotNo: string
  rfqId?: string
  customerId: string
  customer?: { id: string; name: string; code: string }
  validUntil?: string
  /** Effective status (DRAFT / SENT past validity reads EXPIRED) */
  status: QuotationStatus
  storedStatus?: QuotationStatus
  revisionNo?: number
  rootQuotationId?: string | null
  totalAmount?: string | number
  discountPct?: string | number
  taxPct?: string | number
  notes?: string
  paymentTerms?: string | null
  deliveryTerms?: string | null
  freightTerms?: string | null
  otherTerms?: string | null
  lostReason?: LostReason | null
  lostNote?: string | null
  competitorPrice?: string | null
  items?: QuotationItem[]
  /** Detail only */
  revisions?: QuotationRevision[]
  isLatestRevision?: boolean
  /** Why it can't be sent / accepted right now */
  blockers?: string[]
  summary?: {
    subtotal: number; discountPct: number; discountAmount: number; taxableAmount: number
    taxPct: number; taxAmount: number; grandTotal: number
  }
  createdAt: string
}

/** Per-operation cost build-up frozen on a quotation line (see API sales.types.ts) */
export interface OperationCostLine {
  routingOperationId: string
  sequence: number
  operationCode: string | null
  operationName: string | null
  machineType: string | null
  rate: number | null
  /** LABOUR = hand work at the shop labour rate */
  rateSource: 'FIXED' | 'AVERAGE' | 'LABOUR' | 'MACHINE' | 'NONE' | null
  setupRate?: number | null
  setupMin: number
  cycleMin: number
  loadUnloadMin?: number
  setupCost: number
  cycleCost: number
  toolingCost: number
  tools: { toolId: string; code: string | null; name: string | null; quantity: number; costPerUnit: number | null; lifePieces: number | null; costPerPiece: number; cuttingEdges?: number; costPerEdge?: number | null; insert?: { code: string | null; price: number | null; edges: number; piecesPerEdge: number | null; costPerEdge: number | null }; source?: 'LIFE' | 'INSERT' | 'EDGES' | 'DIRECT' | 'HOLDER' | 'MISSING' }[]
  isExternal: boolean
  vendorName: string | null
  externalRate: number | null
  externalRateUnit: 'PIECE' | 'KG' | null
  outsourcingCost: number
  /** Other cost typed on the step, ₹ per piece, and what it is for */
  otherCost?: number
  otherCostNote?: string | null
  /** A shop setup sent to a vendor for now: still costed in the shop here (ideal item) */
  sentOutside?: boolean
  actual: { cycleMin: number | null; setupMin: number | null; jobs: number; pieces: number } | null
}

export interface CostBreakdown {
  qty: number
  lotSize: number
  weightKg: number | null
  material: { materialId: string; code: string | null; name: string | null; qtyPerPiece: number; unit: string; unitCost: number | null; cost: number; fromItemWeight?: boolean }[]
  /** Job-work item: customer-supplied material, priced on this handling charge instead */
  jobWork?: { handlingCharge: number | null } | null
  /** Machining scrap per piece (input − finish weight) and what it sells for — info only, never in the price */
  metalScrap?: { inputKg: number; finishKg: number; scrapKg: number; scrapPct: number; scrapRate: number | null; scrapValue: number | null; materialId?: string; materialName?: string | null } | null
  operations: OperationCostLine[]
  scrap: { pct: number; source: 'HISTORY' | 'DEFAULT'; pieces: number }
  /** Shop overhead on the in-house machine time (absent on older lines) */
  overhead?: { perMachineHour: number; minutesPerPiece: number; cost: number } | null
  routing: { id: string; status: 'APPROVED' | 'DRAFT' } | null
  warnings: string[]
  /** Missing inputs that leave the price too low (subset of warnings) */
  gaps?: string[]
}

/** Price build-up of one piece (POST /sales/quotations/calculate, GET /master/items/:id/cost) */
export interface PriceLine {
  qty: number
  materialCost: number; machineCost: number; toolingCost: number; outsourcingCost: number; handlingCost: number; otherCost: number
  scrapPct: number; overheadPct: number; marginPct: number; packingPct: number
  freightCost: number; nreCost: number
  baseCost: number; scrapAmount: number; overheadAmount: number; nrePerPiece: number
  exWorksPrice: number; packingAmount: number; marginAmount: number
  calculatedUnitPrice: number; unitPrice: number; totalPrice: number; isOverride: boolean
  overheadCost?: number | null
}

/** GET /master/items/:id/cost */
export interface PieceCost {
  breakdown: CostBreakdown
  isEstimate: boolean
  drawingNo: string | null
  drawingRevision: string | null
  /** The drawing revision whose routing was costed */
  drawingRevisionId: string | null
  price: PriceLine
  /** Every drawing revision with a routing kept for it (isCurrent = the item's active routing) */
  revisions: { id: string; revision: string; drawingNo: string; isCurrent: boolean; approved: boolean }[]
}

/** GET /sales/quotations/:id/document — what the customer receives */
export interface QuotationDocument {
  quotation: { quotNo: string; status: QuotationStatus; revisionNo: number; date: string; validUntil: string | null; rfqNo: string | null; notes: string | null }
  company: { name: string; gstNumber: string | null; address: string | null; phone: string | null; email: string | null; logoUrl: string | null }
  customer: { name: string; code: string; address: string | null; state: string | null; gstNumber: string | null; contactPerson: string | null; phone: string | null; email: string | null }
  lines: { sr: number; itemCode: string; description: string; customerPartNo: string | null; drawingNo: string | null; drawingRevision: string | null; qty: number; unitPrice: number; totalPrice: number }[]
  summary: { subtotal: number; discountPct: number; discountAmount: number; taxableAmount: number; taxPct: number; taxAmount: number; grandTotal: number }
  terms: { payment: string | null; delivery: string | null; freight: string | null; other: string | null }
}


/** GET /sales/quotations/estimate — routing cost of one piece (see API quoteCosting.ts) */
export interface ItemCostEstimate {
  materialCost: number
  machineCost: number
  toolingCost: number
  outsourcingCost: number
  /** Job-work items: handling charge per piece (their material is the customer's) */
  handlingCost: number
  scrapPct: number
  /** Overhead ₹/pc from Shop costs × machine time; null = no shop costs entered */
  overheadCost: number | null
  lotSize: number
  routingId: string | null
  isEstimate: boolean
  drawingRevisionId: string | null
  drawingNo: string | null
  drawingRevision: string | null
  breakdown?: CostBreakdown
}
export interface QuotationLineCheck {
  needsReview: boolean
  isEstimate: boolean
  drawingChanged: boolean
  routingChanged: boolean
  currentDrawingRevision: string | null
  warnings: string[]
}

export interface QuotationItem {
  id: string
  quotationId: string
  itemId: string
  item?: { name: string; code: string }
  qty: string | number
  lotSize?: number | null
  materialCost?: string | number
  machineCost?: string | number
  toolingCost?: string | number
  outsourcingCost?: string | number
  handlingCost?: string | number
  otherCost?: string | number
  scrapPct?: string | number
  nreCost?: string | number
  overheadPct?: string | number
  /** Overhead ₹/pc from Shop costs; null = overheadPct of the cost */
  overheadCost?: string | number | null
  marginPct?: string | number
  packingPct?: string | number
  freightCost?: string | number
  unitPrice?: string | number
  totalPrice?: string | number
  routingId?: string | null
  drawingRevisionId?: string | null
  drawingNo?: string | null
  drawingRevision?: string | null
  isEstimate?: boolean
  costBreakdown?: CostBreakdown | null
  costedAt?: string | null
  check?: QuotationLineCheck
}

export type SOStatus = 'OPEN' | 'IN_PROGRESS' | 'DISPATCHED' | 'INVOICED' | 'CLOSED' | 'CANCELLED'

export interface SalesOrder {
  id: string
  soNo: string
  customerId: string
  customer?: { id: string; name: string; gstNumber?: string }
  quotationId?: string
  customerPoNo?: string
  soDate: string
  deliveryDate?: string
  status: SOStatus
  items?: SOItem[]
  totalAmount?: string | number
  notes?: string
  createdAt: string
}

export interface SOItem {
  id: string
  soId: string
  itemId: string
  item?: { name: string; code: string; drawingNumber?: string }
  qty: string | number
  qtyDispatched?: string | number
  unitPrice: string | number
  drawingRev?: string
  deliveryDate?: string
}

export interface Complaint {
  id: string
  complaintNo: string
  customerId: string
  customer?: Customer
  soId?: string
  type: string
  description: string
  severity: string
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED'
  complaintDate: string
  closedDate?: string
  rootCause?: string
  correctiveAction?: string
  createdAt: string
}

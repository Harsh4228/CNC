// API calls: Dispatch, invoices and finance. Import from '@/lib/api', not from this file.
import api from './client'
import type { TableCapabilities } from '@/components/shared/tableQuery'

// ─── Dispatch ─────────────────────────────────────────────────────────────────

export const dispatchApi = {
  /** Everything that left the shop: dispatch notes, return challans, scrap sales, job-work challans */
  getOutward: (params?: Record<string, unknown>) => api.get('/dispatch/outward', { params }).then((r) => r.data),
  // Finished Goods
  getFinishedGoods: (params?: Record<string, unknown>) =>
    api.get('/dispatch/finished-goods', { params }).then((r) => r.data),
  getFinishedGood: (id: string) =>
    api.get(`/dispatch/finished-goods/${id}`).then((r) => r.data),
  holdFinishedGood: (id: string, reason: string) =>
    api.post(`/dispatch/finished-goods/${id}/hold`, { reason }).then((r) => r.data),
  releaseFinishedGood: (id: string) =>
    api.post(`/dispatch/finished-goods/${id}/release`).then((r) => r.data),

  // Dispatch Notes
  getDispatchNotes: (params?: Record<string, unknown>) =>
    api.get('/dispatch/notes', { params }).then((r) => r.data),
  getDispatchNote: (id: string) =>
    api.get(`/dispatch/notes/${id}`).then((r) => r.data),
  createDispatchNote: (data: unknown) =>
    api.post('/dispatch/notes', data).then((r) => r.data),
  updateDispatchNote: (id: string, data: unknown) =>
    api.put(`/dispatch/notes/${id}`, data).then((r) => r.data),
  markDispatched: (id: string) =>
    api.post(`/dispatch/notes/${id}/dispatch`).then((r) => r.data),
  markDelivered: (id: string) =>
    api.post(`/dispatch/notes/${id}/deliver`).then((r) => r.data),

  // Invoices
  getInvoices: (params?: Record<string, unknown>) =>
    api.get('/dispatch/invoices', { params }).then((r) => r.data),
  getInvoice: (id: string) =>
    api.get(`/dispatch/invoices/${id}`).then((r) => r.data),
  /** Job work with no sales order: the customer's finished goods waiting without an order, per item */
  getJobWorkReady: (customerId: string): Promise<{ itemId: string; code: string; name: string; unit: string | null; qty: number; lastRate: number | null; inwardChallans: string | null }[]> =>
    api.get('/dispatch/job-work/ready', { params: { customerId } }).then((r) => r.data),
  createJobWorkOrder: (data: { customerId: string; customerPoNo?: string; lines: { itemId: string; qty: number; unitPrice: number }[] }): Promise<{ id: string; soNo: string }> =>
    api.post('/dispatch/job-work/orders', data).then((r) => r.data),
  /** The bill for the work done on pieces returned part-way (return challan) */
  /** What the pieces of a batch cost so far per operation reached (+ our material), and the default margin */
  getStageCosts: (woId: string): Promise<StageCosts> => api.get(`/production/work-orders/${woId}/stage-costs`).then((r) => r.data),
  getReturnCost: (returnId: string): Promise<ReturnCost> => api.get(`/dispatch/invoices/from-return/${returnId}/cost`).then((r) => r.data),
  billReturn: (returnId: string, data: { rates: { stage: string; unitPrice: number }[]; taxPct?: number; invoiceDate?: string; notes?: string }): Promise<{ id: string; invNo: string }> =>
    api.post(`/dispatch/invoices/from-return/${returnId}`, data).then((r) => r.data),
  /** Customer-first dispatch: their goods in finished goods, their open order lines, make the note(s), print data */
  getReadyGoods: (customerId: string, includeStock = false): Promise<ReadyGood[]> =>
    api.get('/dispatch/notes/ready-goods', { params: { customerId, includeStock: includeStock ? 'true' : 'false' } }).then((r) => r.data),
  getOpenOrderLines: (customerId: string): Promise<OpenOrderLine[]> => api.get('/dispatch/notes/open-order-lines', { params: { customerId } }).then((r) => r.data),
  createQuickDispatch: (data: unknown): Promise<{ notes: { id: string; dnNo: string; status: string }[]; orderMade: boolean }> =>
    api.post('/dispatch/notes/quick', data).then((r) => r.data),
  getDispatchNotePrint: (id: string) => api.get(`/dispatch/notes/${id}/print`).then((r) => r.data),
  createInvoice: (data: unknown) =>
    api.post('/dispatch/invoices', data).then((r) => r.data),
  updateInvoice: (id: string, data: unknown) =>
    api.put(`/dispatch/invoices/${id}`, data).then((r) => r.data),
  sendInvoice: (id: string) =>
    api.post(`/dispatch/invoices/${id}/send`).then((r) => r.data),
  cancelInvoice: (id: string, reason: string) =>
    api.post(`/dispatch/invoices/${id}/cancel`, { reason }).then((r) => r.data),
  recordPayment: (data: unknown) =>
    api.post('/dispatch/invoices/payments', data).then((r) => r.data),

  // Credit notes (to customers, against an invoice)
  getCreditNotes: (params?: Record<string, unknown>) =>
    api.get('/dispatch/credit-notes', { params }).then((r) => r.data),
  getCreditNote: (id: string) =>
    api.get(`/dispatch/credit-notes/${id}`).then((r) => r.data),
  /** A credit note made from our return challan of a batch: the customer's invoices with that item, pieces left */
  getCreditNoteFromReturn: (returnId: string): Promise<{
    returnId: string; returnNo: string; customerId: string; itemId: string; returned: number; left: number; reason: string
    invoices: { id: string; invNo: string }[]
  }> => api.get('/dispatch/credit-notes/from-return', { params: { returnId } }).then((r) => r.data),
  /** Case 3: a batch's spoilt customer material (pieces we spoilt, already paid, left) and the invoices with the item */
  getCreditNoteFromLoss: (woId: string): Promise<{
    woId: string; woNo: string; customerId: string; customerName: string | null; itemId: string; itemCode: string
    spoiled: number; paid: number; left: number; invoices: { id: string; invNo: string }[]
  }> => api.get('/dispatch/credit-notes/from-loss', { params: { woId } }).then((r) => r.data),
  /** Batches with spoilt customer material not fully paid back yet */
  getLossBatches: (customerId?: string): Promise<{ woId: string; woNo: string; itemCode: string; itemName: string; customerName: string | null; spoiled: number; paid: number; left: number }[]> =>
    api.get('/dispatch/credit-notes/loss-batches', { params: customerId ? { customerId } : {} }).then((r) => r.data),
  getCreditableLines: (invoiceId: string) =>
    api.get('/dispatch/credit-notes/invoice-lines', { params: { invoiceId } }).then((r) => r.data),
  createCreditNote: (data: unknown) =>
    api.post('/dispatch/credit-notes', data).then((r) => r.data),
  issueCreditNote: (id: string) =>
    api.post(`/dispatch/credit-notes/${id}/issue`, {}).then((r) => r.data),
  cancelCreditNote: (id: string, reason?: string) =>
    api.post(`/dispatch/credit-notes/${id}/cancel`, { reason: reason || null }).then((r) => r.data),

  // Customer returns (goods sent back against a dispatch note)
  getCustomerReturns: (params?: Record<string, unknown>) =>
    api.get('/dispatch/customer-returns', { params }).then((r) => r.data),
  getCustomerReturn: (id: string) =>
    api.get(`/dispatch/customer-returns/${id}`).then((r) => r.data),
  getReturnableLines: (dnId: string) =>
    api.get('/dispatch/customer-returns/dispatch-lines', { params: { dnId } }).then((r) => r.data),
  createCustomerReturn: (data: unknown) =>
    api.post('/dispatch/customer-returns', data).then((r) => r.data),
  decideCustomerReturn: (id: string, lines: { id: string; okQty: number; reworkQty: number; scrapQty: number; replaceQty: number }[]) =>
    api.post(`/dispatch/customer-returns/${id}/decide`, { lines }).then((r) => r.data),

  // E-invoice / e-way bill: government JSON out, the portal's answer back in
  getEinvoiceJson: (kind: 'invoices' | 'credit-notes', id: string) =>
    api.get(`/dispatch/${kind}/${id}/einvoice`).then((r) => r.data),
  getEwayBillJson: (id: string) =>
    api.get(`/dispatch/invoices/${id}/eway-bill`).then((r) => r.data),
  saveIrn: (kind: 'invoices' | 'credit-notes', id: string, data: { response?: string; irn?: string; ackNo?: string; ackDate?: string }) =>
    api.post(`/dispatch/${kind}/${id}/irn`, data).then((r) => r.data),
  markIrnCancelled: (id: string, reason?: string) =>
    api.post(`/dispatch/invoices/${id}/irn/cancel`, { reason: reason || null }).then((r) => r.data),
}

// ─── Finance ──────────────────────────────────────────────────────────────────

export type PaymentMode = 'CASH' | 'CHEQUE' | 'NEFT' | 'RTGS' | 'UPI'
export interface CustomerCreditRow { customerId: string; customerName: string; credit: number; invoiceCount: number }
export interface CustomerCreditMove {
  id: string; batchId: string; kind: 'APPLIED' | 'REFUNDED'; amount: string; moveDate: string; paymentMode: PaymentMode | null
  referenceNo: string | null; notes: string | null; cancelledAt: string | null; fromInvNo: string; toInvNo: string | null
}
export interface CustomerCredit {
  customerId: string; customerName: string; credit: number
  sources: { invoiceId: string; invNo: string; invoiceDate: string; credit: number }[]
  openInvoices: { id: string; invNo: string; invoiceDate: string; dueDate: string | null; balanceDue: number }[]
  moves: CustomerCreditMove[]
}

export type VendorBillStatus = 'OPEN' | 'PARTIALLY_PAID' | 'PAID' | 'CANCELLED'
export interface VendorBillRow {
  id: string; billNo: string; vendorBillNo: string; vendorId: string; vendorName: string; billDate: string; dueDate: string | null
  status: VendorBillStatus; totalAmount: string; paidAmount: string; debitedAmount: string; adjustedAmount: string
  balanceDue: number; isOverdue: boolean; daysOverdue: number
}
export interface PayablesPage {
  items: VendorBillRow[]; total: number; page: number; pageSize: number; totalPages: number
  tableCapabilities?: TableCapabilities
  summary: {
    totalPayable: number; openCount: number; overdueCount: number; overdueAmount: number; vendorCredit: number
    ageing: { bucket: string; label: string; amount: number }[]
  }
}
export interface BillableGrn { id: string; grnNo: string; receivedDate: string; challanNo: string | null; poId: string | null; poNo: string | null; linesToBill: number }
export interface BillableGrnLine {
  /** Rejected on the receipt and not on any debit note yet: the bill form says to make one */
  rejectedNotDebited?: number
  id: string; poItemId: string | null; materialId: string | null; itemId: string | null; unit: string | null; hsnCode: string | null
  description: string; qtyReceived: number; qtyRejected: number; billedQty: number; billableQty: number; unitPrice: number | null; taxPct: number
}
export interface VendorBillDetail {
  id: string; billNo: string; vendorBillNo: string; vendorId: string; vendorName: string; vendorGstNumber: string | null
  billDate: string; dueDate: string | null; poId: string | null; poNo: string | null; grId: string | null; grnNo: string | null
  subtotal: string; taxAmount: string; cgstAmount: string; sgstAmount: string; igstAmount: string; roundOff: string; totalAmount: string
  paidAmount: string; debitedAmount: string; adjustedAmount: string; status: VendorBillStatus; notes: string | null
  createdAt: string; cancelledAt: string | null; balanceDue: number; isOverdue: boolean
  items: { id: string; lineNo: number; description: string; hsnCode: string | null; unit: string | null; qty: string; unitPrice: string; taxPct: string; amount: string }[]
  payments: { id: string; paymentDate: string; amount: string; paymentMode: PaymentMode; referenceNo: string | null; notes: string | null }[]
  debitNotes: { id: string; noteNo: string; noteDate: string; reason: string; totalAmount: string; status: string }[]
  creditMoves: { id: string; batchId: string; kind: 'APPLIED' | 'REFUNDED'; amount: string; moveDate: string; fromNo: string; toNo: string | null; direction: 'IN' | 'OUT' }[]
}
export interface VendorCreditRow { vendorId: string; vendorName: string; credit: number; billCount: number }
export interface VendorCredit {
  vendorId: string; vendorName: string; credit: number
  sources: { billId: string; billNo: string; vendorBillNo: string; billDate: string; credit: number }[]
  openBills: { id: string; billNo: string; vendorBillNo: string; billDate: string; dueDate: string | null; balanceDue: number }[]
  moves: { id: string; batchId: string; kind: 'APPLIED' | 'REFUNDED'; amount: string; moveDate: string; paymentMode: PaymentMode | null; referenceNo: string | null; notes: string | null; cancelledAt: string | null; fromNo: string; toNo: string | null }[]
}

export const financeApi = {
  /** Tally import file (XML) for a period; the server remembers the ledger names */
  exportTally: (data: unknown) =>
    api.post('/finance/export/tally', data, { responseType: 'blob' }).then((r) => ({ blob: r.data as Blob, vouchers: Number(r.headers['x-voucher-count'] ?? 0) })),
  getTallyLedgers: () =>
    api.get('/finance/export/tally/ledgers').then((r) => r.data),
  getReceivables: (params?: Record<string, unknown>) =>
    api.get('/finance/ar', { params }).then((r) => r.data),
  getARSummary: () =>
    api.get('/finance/ar/summary').then((r) => r.data),
  getARAgeing: () =>
    api.get('/finance/ar/ageing').then((r) => r.data),
  recordPayment: (data: unknown) =>
    api.post('/finance/ar/payments', data).then((r) => r.data),
  // Credit customers have with us (a credit note issued after they paid): used on another invoice, or refunded
  getCustomerCredits: (): Promise<{ items: CustomerCreditRow[]; total: number }> =>
    api.get('/finance/ar/credits').then((r) => r.data),
  getCustomerCredit: (customerId: string): Promise<CustomerCredit> =>
    api.get(`/finance/ar/credits/${customerId}`).then((r) => r.data),
  applyCustomerCredit: (data: { customerId: string; toInvoiceId: string; amount: number; notes?: string }) =>
    api.post('/finance/ar/credits/apply', data).then((r) => r.data),
  refundCustomerCredit: (data: { customerId: string; amount: number; moveDate: string; paymentMode: PaymentMode; referenceNo?: string; notes?: string }) =>
    api.post('/finance/ar/credits/refund', data).then((r) => r.data),
  undoCustomerCredit: (batchId: string, reason?: string) =>
    api.post(`/finance/ar/credits/moves/${batchId}/cancel`, { reason: reason || null }).then((r) => r.data),
  // Accounts payable: vendors' bills, payments to vendors, what vendors owe us back after a debit note
  getPayables: (params?: Record<string, unknown>): Promise<PayablesPage> =>
    api.get('/finance/ap', { params }).then((r) => r.data),
  getBillableGrns: (vendorId: string): Promise<BillableGrn[]> =>
    api.get('/finance/ap/grns', { params: { vendorId } }).then((r) => r.data),
  getBillGrnLines: (grId: string): Promise<{ grn: { id: string; grnNo: string; vendorId: string; poId: string | null; poNo: string | null; challanNo: string | null }; lines: BillableGrnLine[] }> =>
    api.get('/finance/ap/grn-lines', { params: { grId } }).then((r) => r.data),
  createVendorBill: (data: unknown): Promise<{ id: string; billNo: string }> =>
    api.post('/finance/ap/bills', data).then((r) => r.data),
  getVendorBill: (id: string): Promise<VendorBillDetail> =>
    api.get(`/finance/ap/bills/${id}`).then((r) => r.data),
  payVendorBill: (id: string, data: { amount: number; paymentDate: string; paymentMode: PaymentMode; referenceNo?: string; notes?: string }) =>
    api.post(`/finance/ap/bills/${id}/payments`, data).then((r) => r.data),
  cancelVendorBill: (id: string, reason?: string) =>
    api.post(`/finance/ap/bills/${id}/cancel`, { reason: reason || null }).then((r) => r.data),
  getVendorCredits: (): Promise<{ items: VendorCreditRow[]; total: number }> =>
    api.get('/finance/ap/credits').then((r) => r.data),
  getVendorCredit: (vendorId: string): Promise<VendorCredit> =>
    api.get(`/finance/ap/credits/${vendorId}`).then((r) => r.data),
  applyVendorCredit: (data: { vendorId: string; toBillId: string; amount: number; notes?: string }) =>
    api.post('/finance/ap/credits/apply', data).then((r) => r.data),
  refundVendorCredit: (data: { vendorId: string; amount: number; moveDate: string; paymentMode: PaymentMode; referenceNo?: string; notes?: string }) =>
    api.post('/finance/ap/credits/refund', data).then((r) => r.data),
  undoVendorCredit: (batchId: string, reason?: string) =>
    api.post(`/finance/ap/credits/moves/${batchId}/cancel`, { reason: reason || null }).then((r) => r.data),
  getCostAnalysis: (params?: Record<string, unknown>) =>
    api.get('/finance/cost-analysis', { params }).then((r) => r.data),
  getCostReport: (params?: Record<string, unknown>) =>
    api.get('/finance/cost-analysis/report', { params }).then((r) => r.data),
  exportReport: (type: string, params?: Record<string, unknown>) =>
    api.get(`/finance/export/${type}`, { params, responseType: 'blob' }).then((r) => r.data),
  // Shop costs (salaries, rent, power…) → overhead per day / hour / minute / machine hour
  getShopCosts: () => api.get('/finance/shop-costs').then((r) => r.data),
  getShopOverhead: () => api.get('/finance/shop-costs/summary').then((r) => r.data),
  createShopCost: (data: unknown) => api.post('/finance/shop-costs', data).then((r) => r.data),
  updateShopCost: (id: string, data: unknown) => api.put(`/finance/shop-costs/${id}`, data).then((r) => r.data),
  deleteShopCost: (id: string) => api.delete(`/finance/shop-costs/${id}`).then((r) => r.data),
  updateShopCalendar: (data: unknown) => api.put('/finance/shop-costs/calendar', data).then((r) => r.data),
}

/** What the pieces of a return challan cost so far, per stage (actual time × machine rate, + our own material) */
export interface ReturnCost {
  returnNo: string
  marginPct: number
  material: { code: string | null; kgPerPiece: number; ratePerKg: number; perPiece: number } | null
  lines: { stage: string; qty: number; breakdown: { seq: number; name: string; perPiece: number | null; outside: boolean }[]; machiningPerPiece: number; materialPerPiece: number; costPerPiece: number; missing: string[] }[]
}

export interface StageCost { breakdown: { seq: number; name: string; perPiece: number | null; outside: boolean }[]; machiningPerPiece: number; materialPerPiece: number; costPerPiece: number; missing: string[] }
export interface StageCosts { own: boolean; marginPct: number; material: ReturnCost['material']; notStarted: StageCost; byJobCard: Record<string, StageCost> }

export interface ReadyGood {
  finishedGoodsId: string; qty: number; batchNo: string | null; location: string | null; movedAt: string
  itemId: string; code: string; name: string; unit: string | null; customerPartNo: string | null; drawingNo: string | null; itemType: string
  woId: string; woNo: string; soItemId: string | null; soNo: string | null; stockItem: boolean; lastRate: number | null
}
export interface OpenOrderLine { soItemId: string; soId: string; soNo: string; customerPoNo: string | null; itemId: string; qty: number; dispatched: number; pending: number; unitPrice: number; onDrafts: number }

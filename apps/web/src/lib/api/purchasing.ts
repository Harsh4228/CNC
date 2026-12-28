// API calls: Procurement, stores and scrap. Import from '@/lib/api', not from this file.
import api, { uploadPhoto } from './client'
import type { MaterialRequest, MaterialRequestReason, MaterialRequestStatus, Paged, RequestMaterialOptions } from '@/types/materialRequests'

// ─── Procurement ──────────────────────────────────────────────────────────────

export const procurementApi = {
  // Purchase RFQs: ask vendors, compare rates, award → draft POs
  getPurchaseRfqs: (params?: Record<string, unknown>) =>
    api.get('/procurement/rfqs', { params }).then((r) => r.data),
  getPurchaseRfq: (id: string) =>
    api.get(`/procurement/rfqs/${id}`).then((r) => r.data),
  createPurchaseRfq: (data: unknown) =>
    api.post('/procurement/rfqs', data).then((r) => r.data),
  addRfqVendor: (id: string, vendorId: string) =>
    api.post(`/procurement/rfqs/${id}/vendors`, { vendorId }).then((r) => r.data),
  saveRfqQuotes: (id: string, data: unknown) =>
    api.put(`/procurement/rfqs/${id}/quotes`, data).then((r) => r.data),
  awardRfq: (id: string, data: unknown) =>
    api.post(`/procurement/rfqs/${id}/award`, data).then((r) => r.data),
  cancelRfq: (id: string) =>
    api.post(`/procurement/rfqs/${id}/cancel`, {}).then((r) => r.data),

  // Purchase Orders
  getPurchaseOrders: (params?: Record<string, unknown>) =>
    api.get('/procurement/purchase-orders', { params }).then((r) => r.data),
  /** The number the next save of this document gets (shown on the form; nothing used up) */
  getNextNumber: (doc: 'PURCHASE_ORDER' | 'GRN' | 'PURCHASE_RFQ' | 'DEBIT_NOTE'): Promise<{ next: string }> =>
    api.get('/procurement/next-number', { params: { doc } }).then((r) => r.data),
  /** The lot numbers a receipt on this vendor's challan will make, one per accepted quantity: LPI4521-001-100 … */
  getLotPreview: (vendorId: string, challanNo: string, qtys: number[]): Promise<{ lots: string[] }> =>
    api.get('/procurement/grn/lot-preview', { params: { vendorId, challanNo, qtys: qtys.join(',') } }).then((r) => r.data),
  getPurchaseOrder: (id: string) =>
    api.get(`/procurement/purchase-orders/${id}`).then((r) => r.data),
  createPurchaseOrder: (data: unknown) =>
    api.post('/procurement/purchase-orders', data).then((r) => r.data),
  updatePurchaseOrder: (id: string, data: unknown) =>
    api.put(`/procurement/purchase-orders/${id}`, data).then((r) => r.data),
  // Line items
  addPoItem: (poId: string, data: unknown) =>
    api.post(`/procurement/purchase-orders/${poId}/items`, data).then((r) => r.data),
  removePoItem: (poId: string, itemId: string) =>
    api.delete(`/procurement/purchase-orders/${poId}/items/${itemId}`).then((r) => r.data),
  // Status transitions
  sendPO: (id: string) =>
    api.post(`/procurement/purchase-orders/${id}/send`).then((r) => r.data),
  cancelPO: (id: string) =>
    api.post(`/procurement/purchase-orders/${id}/cancel`).then((r) => r.data),
  /** Close the whole PO or some lines short — the rest will not come (reason needed while anything is pending) */
  closePO: (id: string, body: { reason?: string; poItemIds?: string[] } = {}) =>
    api.post(`/procurement/purchase-orders/${id}/close`, body).then((r) => r.data),
  /** Change a sent PO: quantity / rate / GST of lines, or new lines (Rev 1, 2 …) */
  amendPO: (id: string, body: { reason: string; lines?: { poItemId: string; qty?: number; unitPrice?: number; taxPct?: number }[]; add?: unknown[] }) =>
    api.post(`/procurement/purchase-orders/${id}/amend`, body).then((r) => r.data),
  receiveGRN: (poId: string, data: unknown) =>
    api.post(`/procurement/purchase-orders/${poId}/receive`, data).then((r) => r.data),

  // GRNs
  /** Receive on the vendor's challan with no PO. */
  receiveDirectGRN: (data: unknown) =>
    api.post('/procurement/grn/direct', data).then((r) => r.data),
  getGRNs: (params?: Record<string, unknown>) =>
    api.get('/procurement/grn', { params }).then((r) => r.data),
  getGRN: (id: string) =>
    api.get(`/procurement/grn/${id}`).then((r) => r.data),

  // Vendor analytics
  getVendorPoHistory: (vendorId: string) =>
    api.get(`/procurement/vendors/${vendorId}/po-history`).then((r) => r.data),
  getVendorPerformance: (vendorId: string) =>
    api.get(`/procurement/vendors/${vendorId}/performance`).then((r) => r.data),

  // Debit notes (to vendors)
  getDebitNotes: (params?: Record<string, unknown>) =>
    api.get('/procurement/debit-notes', { params }).then((r) => r.data),
  getDebitNote: (id: string) =>
    api.get(`/procurement/debit-notes/${id}`).then((r) => r.data),
  /** The vendor's bills (Finance → Payables) a debit note can lower, with room left for notes */
  getDebitableBills: (vendorId: string): Promise<{ id: string; billNo: string; vendorBillNo: string; billDate: string; status: string; totalAmount: string; balanceDue: number; debitRoom: number }[]> =>
    api.get('/procurement/debit-notes/vendor-bills', { params: { vendorId } }).then((r) => r.data),
  /** A debit note filled from our return challan to the vendor (pieces left to debit, PO price, the receipt and bill) */
  /** Case 1: debit note for rejected goods we keep as scrap (no goods go back): filled from the GRN line */
  getDebitNoteFromReject: (kind: 'MATERIAL' | 'ITEM', lineId: string, qty: number): Promise<{
    vendorId: string; grId: string; grnNo: string; vendorBillId: string | null; vendorBillNo: string | null; reason: 'QUALITY_REJECTION'
    line: { grItemId: string; materialId: string | null; itemId: string | null; description: string; hsnCode: string | null; unit: string | null; qty: number; unitPrice: number; taxPct: number }
  }> => api.get('/procurement/debit-notes/from-reject', { params: { kind, lineId, qty } }).then((r) => r.data),
  getDebitNoteFromReturn: (returnId: string): Promise<{
    returnId: string; returnNo: string; vendorId: string; returned: number; left: number; grId: string | null
    vendorBillId: string | null; vendorBillNo: string | null; reason: 'GOODS_RETURNED' | 'QUALITY_REJECTION'
    line: { grItemId: string | null; materialId: string | null; itemId: string | null; description: string; hsnCode: string | null; unit: string | null; qty: number; unitPrice: number; taxPct: number }
  }> => api.get('/procurement/debit-notes/from-return', { params: { returnId } }).then((r) => r.data),
  getDebitableGrnLines: (grId: string) =>
    api.get('/procurement/debit-notes/grn-lines', { params: { grId } }).then((r) => r.data),
  createDebitNote: (data: unknown) =>
    api.post('/procurement/debit-notes', data).then((r) => r.data),
  issueDebitNote: (id: string) =>
    api.post(`/procurement/debit-notes/${id}/issue`, {}).then((r) => r.data),
  cancelDebitNote: (id: string, reason?: string) =>
    api.post(`/procurement/debit-notes/${id}/cancel`, { reason: reason || null }).then((r) => r.data),
}

// ─── Stores ───────────────────────────────────────────────────────────────────

export const scrapApi = {
  // Scrap types (names + reference prices)
  getTypes: () => api.get('/scrap/types').then((r) => r.data),
  createType: (data: unknown) => api.post('/scrap/types', data).then((r) => r.data),
  updateType: (id: string, data: unknown) => api.put(`/scrap/types/${id}`, data).then((r) => r.data),
  // The inventory
  getStock: () => api.get('/scrap/stock').then((r) => r.data),
  getLedger: (params?: Record<string, unknown>) => api.get('/scrap/ledger', { params }).then((r) => r.data),
  adjust: (data: unknown) => api.post('/scrap/adjustments', data).then((r) => r.data),
  // Per sales order: expected against produced
  getOrders: (params?: Record<string, unknown>) => api.get('/scrap/orders', { params }).then((r) => r.data),
  getOrder: (soId: string) => api.get(`/scrap/orders/${soId}`).then((r) => r.data),
  // Sales
  getSales: (params?: Record<string, unknown>) => api.get('/scrap/sales', { params }).then((r) => r.data),
  createSale: (data: unknown) => api.post('/scrap/sales', data).then((r) => r.data),
  /** Vehicle, transporter and e-way bill of a sale (shared by every sale on its invoice) */
  updateSaleLoad: (id: string, data: unknown) => api.put(`/scrap/sales/${id}/load`, data).then((r) => r.data),
}

export const storesApi = {
  // Cutting bars into pieces: plan (bars to take, pieces per bar), cut, history with yield
  planBarCut: (params: { woId?: string; itemId?: string; materialId?: string }) => api.get('/stores/bar-cuts/plan', { params }).then((r) => r.data),
  createBarCut: (data: unknown) => api.post('/stores/bar-cuts', data).then((r) => r.data),
  getBarCuts: (params?: Record<string, unknown>) => api.get('/stores/bar-cuts', { params }).then((r) => r.data),
  // Items that arrive to be machined: vendor challan (own stock) or customer challan (job work)
  receiveItems: (data: unknown) => api.post('/stores/item-receipts', data).then((r) => r.data),
  getItemReceipts: (params?: Record<string, unknown>) => api.get('/stores/item-receipts', { params }).then((r) => r.data),
  getItemReceipt: (id: string) => api.get(`/stores/item-receipts/${id}`).then((r) => r.data),
  getItemLots: (params?: Record<string, unknown>) => api.get('/stores/item-lots', { params }).then((r) => r.data),
  /** One line per item: received, in the store, in production, made OK, rejected (Stores → Stock → Items) */
  getItemStockByItem: (params?: Record<string, unknown>) => api.get('/stores/item-lots/by-item', { params }).then((r) => r.data),
  issueItem: (data: unknown) => api.post('/stores/item-issues', data).then((r) => r.data),
  returnItem: (data: { lotId: string; woId: string; qty: number; reason: string }) => api.post('/stores/item-issues/return', data).then((r) => r.data),
  /** Every batch of an item with all its details (Stores → Stock → item → Batches) */
  getItemBatches: (itemId: string) => api.get(`/stores/item-lots/batches/${itemId}`).then((r) => r.data),
  /** Delete a batch: batch cancelled, its pieces back to their lots */
  deleteBatch: (woId: string, reason: string) => api.post(`/stores/item-lots/batches/${woId}/delete`, { reason }).then((r) => r.data),
  /** Hold a lot (nothing is issued from it) / release it */
  holdItemLot: (lotId: string, reason: string) => api.post(`/stores/item-lots/${lotId}/hold`, { reason }).then((r) => r.data),
  releaseItemLot: (lotId: string) => api.post(`/stores/item-lots/${lotId}/release`, {}).then((r) => r.data),
  /** Customers' material with us longer than 180 days (overdue from 365) */
  getItemLotAgeing: (): Promise<{ warnDays: number; overdueDays: number; lots: { lotId: string; lotNo: string; itemId: string; itemCode: string; itemName: string; unit: string | null; customerName: string | null; challanNo: string; challanDate: string; days: number; inStore: number; inProduction: number; level: 'warning' | 'overdue' }[] }> =>
    api.get('/stores/item-lots/ageing').then((r) => r.data),
  /** Pieces rejected on arrival back to the customer (return challan) */
  returnInwardRejects: (receiptLineId: string, data: unknown) => api.post(`/stores/item-receipt-lines/${receiptLineId}/return-rejected`, data).then((r) => r.data),
  /** The customer's stock, never issued, back to the customer (return challan) */
  /** Rejected at goods receipt and still with us (all: also those fully returned) */
  /** Case 1: bought goods rejected at receipt kept as our scrap (debitVendor: the vendor still pays us back) */
  keepRejectAsScrap: (data: { kind: 'MATERIAL' | 'ITEM'; lineId: string; qty: number; qtyKg: number; scrapTypeId: string; debitVendor: boolean; notes?: string }) =>
    api.post('/stores/rejected-stock/keep-as-scrap', data).then((r) => r.data as { id: string; label: string; qty: number; qtyKg: number; debitVendor: boolean }),
  // Stock overview, reorder levels and physical stock count
  getStockOverview: () => api.get('/stores/stock-overview').then((r) => r.data),
  setReorderLevel: (data: unknown) => api.put('/stores/reorder-levels', data).then((r) => r.data),
  getStockCounts: () => api.get('/stores/stock-counts').then((r) => r.data),
  getStockCount: (id: string) => api.get(`/stores/stock-counts/${id}`).then((r) => r.data),
  createStockCount: (data: unknown) => api.post('/stores/stock-counts', data).then((r) => r.data),
  saveStockCount: (id: string, lines: unknown[]) => api.put(`/stores/stock-counts/${id}/lines`, { lines }).then((r) => r.data),
  postStockCount: (id: string) => api.post(`/stores/stock-counts/${id}/post`, {}).then((r) => r.data),
  cancelStockCount: (id: string) => api.post(`/stores/stock-counts/${id}/cancel`, {}).then((r) => r.data),
  getRejectedStock: (all = false) => api.get('/stores/rejected-stock', { params: all ? { all: '1' } : {} }).then((r) => r.data),
  /** Purchase return: raw material back to the supplier, from a lot or a GRN line's rejected quantity */
  returnMaterialLotToSupplier: (lotId: string, data: unknown) => api.post(`/stores/material-lots/${lotId}/return-to-supplier`, data).then((r) => r.data),
  returnGrnRejects: (grItemId: string, data: unknown) => api.post(`/stores/gr-items/${grItemId}/return-rejected`, data).then((r) => r.data),
  returnLotToCustomer: (lotId: string, data: unknown) => api.post(`/stores/item-lots/${lotId}/return-to-customer`, data).then((r) => r.data),
  adjustItemLot: (lotId: string, delta: number, reason: string) => api.post(`/stores/item-lots/${lotId}/adjust`, { delta, reason }).then((r) => r.data),
  getItemStockLedger: (params?: Record<string, unknown>) => api.get('/stores/item-stock-ledger', { params }).then((r) => r.data),
  getWorkOrderItemReconciliation: (woId: string) => api.get(`/stores/item-stock/work-orders/${woId}`).then((r) => r.data),
  getCustomerItemLedger: (customerId: string) => api.get(`/stores/item-ledger/customers/${customerId}`).then((r) => r.data),
  getStock: (params?: Record<string, unknown>) =>
    api.get('/stores/stock', { params }).then((r) => r.data),
  getMaterialLots: (params?: Record<string, unknown>) =>
    api.get('/stores/lots', { params }).then((r) => r.data),
  getLot: (id: string) =>
    api.get(`/stores/lots/${id}`).then((r) => r.data),
  uploadLotCertificate: (kind: 'material' | 'item', lotId: string, file: File) =>
    uploadPhoto(`/stores/${kind === 'item' ? 'item-lots' : 'lots'}/${lotId}/certificate`, file),
  removeLotCertificate: (kind: 'material' | 'item', lotId: string) =>
    api.delete(`/stores/${kind === 'item' ? 'item-lots' : 'lots'}/${lotId}/certificate`).then((r) => r.data),
  getLotsForMaterial: (materialId: string) =>
    api.get(`/stores/stock/${materialId}/lots`).then((r) => r.data),
  updateLotStatus: (id: string, status: string) =>
    api.put(`/stores/lots/${id}/status`, { status }).then((r) => r.data),
  adjustStock: (id: string, data: unknown) =>
    api.post(`/stores/lots/${id}/adjust`, data).then((r) => r.data),
  getStockLedger: (params?: Record<string, unknown>) =>
    api.get('/stores/ledger', { params }).then((r) => r.data),
  getMaterialIssues: (params?: Record<string, unknown>) =>
    api.get('/stores/issuance', { params }).then((r) => r.data),
  issueMaterial: (data: unknown) =>
    api.post('/stores/issuance', data).then((r) => r.data),
  returnMaterial: (data: unknown) =>
    api.post('/stores/returns', data).then((r) => r.data),
  getIssuesByJobCard: (jobCardId: string) =>
    api.get(`/stores/issuance/by-job/${jobCardId}`).then((r) => r.data),
  // Material requests — operators ask, stores / admin issue (stock comes out) or reject
  getMaterialRequests: (params?: { status?: MaterialRequestStatus; mine?: boolean; search?: string; page?: number; pageSize?: number }): Promise<Paged<MaterialRequest>> =>
    api.get('/stores/material-requests', { params }).then((r) => r.data),
  getMaterialRequestSummary: (mine?: boolean): Promise<Record<MaterialRequestStatus, number>> =>
    api.get('/stores/material-requests/summary', { params: mine ? { mine: 'true' } : undefined }).then((r) => r.data),
  getRequestMaterials: (params: { taskId?: string; search?: string }): Promise<RequestMaterialOptions> =>
    api.get('/stores/material-requests/materials', { params }).then((r) => r.data),
  createMaterialRequest: (data: { taskId: string; materialId: string; qty: number; reason: MaterialRequestReason; notes?: string }): Promise<MaterialRequest> =>
    api.post('/stores/material-requests', data).then((r) => r.data),
  issueMaterialRequest: (id: string, data: { materialId?: string; qty: number; materialLotId?: string | null; note?: string }): Promise<MaterialRequest> =>
    api.post(`/stores/material-requests/${id}/issue`, data).then((r) => r.data),
  rejectMaterialRequest: (id: string, note: string): Promise<MaterialRequest> =>
    api.post(`/stores/material-requests/${id}/reject`, { note }).then((r) => r.data),
  cancelMaterialRequest: (id: string): Promise<MaterialRequest> =>
    api.post(`/stores/material-requests/${id}/cancel`, {}).then((r) => r.data),
  generateLotPieces: (lotId: string) =>
    api.post(`/stores/lots/${lotId}/generate-pieces`).then((r) => r.data),
  getLotPieces: (lotId: string, params?: Record<string, unknown>) =>
    api.get(`/stores/lots/${lotId}/pieces`, { params }).then((r) => r.data),
  getJobCardPieces: (jobCardId: string) =>
    api.get(`/stores/job-cards/${jobCardId}/pieces`).then((r) => r.data),
}

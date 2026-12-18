// API calls: Sales. Import from '@/lib/api', not from this file.
import api from './client'
import type { PieceCost, QuotationDocument, QuoteTerms } from '@/types'

// ─── Sales ────────────────────────────────────────────────────────────────────

export const salesApi = {
  /** Quote items: quick rough quotations for leads */
  getQuickQuotes: (search?: string, page = 1, pageSize = 25) => api.get('/sales/quick-quotes', { params: { search, page, pageSize } }).then((r) => r.data),
  getQuickQuote: (id: string) => api.get(`/sales/quick-quotes/${id}`).then((r) => r.data),
  getQuickQuoteMachines: (): Promise<{ machines: { id: string; code: string; name: string; machineType: string; typeName: string; rate: number | null; setupRate: number | null }[]; marginPct: number; gstPct?: number; labourRate: number | null }> =>
    api.get('/sales/quick-quotes/machines').then((r) => r.data),
  getQuickQuoteChargeNames: (): Promise<{ perPiece: string[]; oneTime: string[] }> => api.get('/sales/quick-quotes/charge-names').then((r) => r.data),
  priceQuickQuote: (data: unknown) => api.post('/sales/quick-quotes/price', data).then((r) => r.data),
  saveQuickQuote: (id: string | null, data: unknown) => (id ? api.put(`/sales/quick-quotes/${id}`, data) : api.post('/sales/quick-quotes', data)).then((r) => r.data),
  convertQuickQuote: (id: string, data: { itemType: 'JOB_WORK' | 'IN_HOUSE'; customerId?: string | null; newCustomer?: boolean }): Promise<{ itemId: string; itemCode: string }> =>
    api.post(`/sales/quick-quotes/${id}/convert`, data).then((r) => r.data),
  deleteQuickQuote: (id: string) => api.delete(`/sales/quick-quotes/${id}`).then((r) => r.data),
  getQuickQuotePrint: (id: string) => api.get(`/sales/quick-quotes/${id}/print`).then((r) => r.data),
  // Delivery schedules: dated quantities per order line
  getOrderSchedules: (soId: string) =>
    api.get(`/sales/orders/${soId}/schedules`).then((r) => r.data),
  saveOrderSchedule: (soId: string, soItemId: string, lines: { dueDate: string; qty: number; notes: string | null }[]) =>
    api.put(`/sales/orders/${soId}/items/${soItemId}/schedule`, { lines }).then((r) => r.data),
  getDeliverySchedule: (params: { to?: string; state?: string }) =>
    api.get('/sales/delivery-schedule', { params }).then((r) => r.data),

  // RFQs
  getRFQs: (params?: Record<string, unknown>) =>
    api.get('/sales/rfq', { params }).then((r) => r.data),
  getRFQ: (id: string) =>
    api.get(`/sales/rfq/${id}`).then((r) => r.data),
  createRFQ: (data: unknown) =>
    api.post('/sales/rfq', data).then((r) => r.data),
  updateRFQ: (id: string, data: unknown) =>
    api.put(`/sales/rfq/${id}`, data).then((r) => r.data),
  addRfqItems: (id: string, data: unknown) =>
    api.post(`/sales/rfq/${id}/items`, data).then((r) => r.data),
  removeRfqItem: (rfqId: string, itemId: string) =>
    api.delete(`/sales/rfq/${rfqId}/items/${itemId}`).then((r) => r.data),

  // Quotations
  getQuotations: (params?: Record<string, unknown>) =>
    api.get('/sales/quotations', { params }).then((r) => r.data),
  getQuotation: (id: string) =>
    api.get(`/sales/quotations/${id}`).then((r) => r.data),
  createQuotation: (data: unknown) =>
    api.post('/sales/quotations', data).then((r) => r.data),
  createQuotationFromRfq: (rfqId: string) =>
    api.post(`/sales/quotations/from-rfq/${rfqId}`).then((r) => r.data),
  updateQuotation: (id: string, data: unknown) =>
    api.put(`/sales/quotations/${id}`, data).then((r) => r.data),
  sendQuotation: (id: string) =>
    api.post(`/sales/quotations/${id}/send`).then((r) => r.data),
  acceptQuotation: (id: string) =>
    api.post(`/sales/quotations/${id}/accept`).then((r) => r.data),
  /** Lost: { reason: PRICE|DELIVERY|TECHNICAL|NO_RESPONSE|OTHER, note?, competitorPrice? } */
  rejectQuotation: (id: string, data: unknown) =>
    api.post(`/sales/quotations/${id}/reject`, data).then((r) => r.data),
  /** New revision R(n+1); the current one becomes SUPERSEDED */
  reviseQuotation: (id: string) =>
    api.post(`/sales/quotations/${id}/revise`).then((r) => r.data),
  /** Re-cost every routing-costed line from today's rates / routing / tools */
  recostQuotation: (id: string) =>
    api.post(`/sales/quotations/${id}/recost`).then((r) => r.data),
  /** Routing cost build-up of an item for a qty / lot size (preview) */
  estimateItem: (params: { itemId: string; qty: number; lotSize?: number }) =>
    api.get('/sales/quotations/estimate', { params }).then((r) => r.data),
  /** Piece cost + suggested price of an item from its routing (needs costing.view) */
  itemCost: (itemId: string, params: { qty: number; lotSize?: number; revisionId?: string }): Promise<PieceCost> =>
    api.get(`/master/items/${itemId}/cost`, { params }).then((r) => r.data),
  /** The customer's quotation: prices and terms only */
  quotationDocument: (id: string): Promise<QuotationDocument> =>
    api.get(`/sales/quotations/${id}/document`).then((r) => r.data),
  getQuoteTerms: (): Promise<QuoteTerms> => api.get('/sales/quote-terms').then((r) => r.data),
  updateQuoteTerms: (data: Partial<QuoteTerms>): Promise<QuoteTerms> => api.put('/sales/quote-terms', data).then((r) => r.data),
  getCostingSettings: () =>
    api.get('/sales/costing-settings').then((r) => r.data),
  updateCostingSettings: (data: unknown) =>
    api.put('/sales/costing-settings', data).then((r) => r.data),
  addQuotationItem: (id: string, data: unknown) =>
    api.post(`/sales/quotations/${id}/items`, data).then((r) => r.data),
  updateQuotationItem: (quotId: string, itemId: string, data: unknown) =>
    api.put(`/sales/quotations/${quotId}/items/${itemId}`, data).then((r) => r.data),
  removeQuotationItem: (quotId: string, itemId: string) =>
    api.delete(`/sales/quotations/${quotId}/items/${itemId}`).then((r) => r.data),
  /** Server-side pricing preview for a quotation line (nothing is saved) */
  calculateQuotationItem: (data: unknown) =>
    api.post('/sales/quotations/calculate', data).then((r) => r.data),

  // Sales Orders
  getOrders: (params?: Record<string, unknown>) =>
    api.get('/sales/orders', { params }).then((r) => r.data),
  getOrder: (id: string) =>
    api.get(`/sales/orders/${id}`).then((r) => r.data),
  createOrder: (data: unknown) =>
    api.post('/sales/orders', data).then((r) => r.data),
  updateOrder: (id: string, data: unknown) =>
    api.put(`/sales/orders/${id}`, data).then((r) => r.data),
  cancelOrder: (id: string) =>
    api.post(`/sales/orders/${id}/cancel`).then((r) => r.data),
  closeOrder: (id: string) =>
    api.post(`/sales/orders/${id}/close`).then((r) => r.data),
  addSoItem: (id: string, data: unknown) =>
    api.post(`/sales/orders/${id}/items`, data).then((r) => r.data),
  removeSoItem: (soId: string, itemId: string) =>
    api.delete(`/sales/orders/${soId}/items/${itemId}`).then((r) => r.data),

  // Complaints
  getComplaints: (params?: Record<string, unknown>) =>
    api.get('/sales/complaints', { params }).then((r) => r.data),
  getComplaint: (id: string) =>
    api.get(`/sales/complaints/${id}`).then((r) => r.data),
  createComplaint: (data: unknown) =>
    api.post('/sales/complaints', data).then((r) => r.data),
  updateComplaint: (id: string, data: unknown) =>
    api.put(`/sales/complaints/${id}`, data).then((r) => r.data),
  closeComplaint: (id: string) =>
    api.post(`/sales/complaints/${id}/close`).then((r) => r.data),
}

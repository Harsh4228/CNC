import { Request, Response, NextFunction } from 'express'
import { salesService } from './sales.service'
import { success, paginated } from '@/utils/response'
import { redact, RedactRules } from '@/utils/visibility'
import type { ListParams } from './sales.validators'

// Internal cost build-up and margins on quotations are costing.view only;
// unitPrice / totalPrice / totals are customer-facing and stay visible to sales roles.
const QUOTE_COST_FIELDS = [
  'materialCost', 'machineCost', 'toolingCost', 'outsourcingCost', 'otherCost', 'scrapPct', 'nreCost',
  'overheadPct', 'marginPct', 'baseCost', 'scrapAmount', 'overheadAmount', 'nrePerPiece',
  'calculatedUnitPrice', 'marginAmount',
] as const
const quotationLineRules: RedactRules = { cost: QUOTE_COST_FIELDS, costOnly: ['costBreakdown'] }
const estimateRules: RedactRules = { costOnly: ['materialCost', 'machineCost', 'toolingCost', 'outsourcingCost', 'breakdown'] }
const quotationRules: RedactRules = { nested: { items: quotationLineRules } }

export const salesController = {
  // ── RFQ ────────────────────────────────────────────────────────────────────
  listRfqs: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await salesService.listRfqs(req.query as unknown as ListParams)
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  getRfq: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.getRfq(req.params.id))
    } catch (err) { next(err) }
  },

  createRfq: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.createRfq(req.body, req.user!.userId), 'RFQ created', 201)
    } catch (err) { next(err) }
  },

  updateRfq: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.updateRfq(req.params.id, req.body), 'RFQ updated')
    } catch (err) { next(err) }
  },

  addRfqItems: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.addRfqItems(req.params.id, req.body), 'RFQ items added', 201)
    } catch (err) { next(err) }
  },

  removeRfqItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await salesService.removeRfqItem(req.params.id, req.params.itemId)
      success(res, null, 'RFQ item removed')
    } catch (err) { next(err) }
  },

  // ── QUOTATIONS ─────────────────────────────────────────────────────────────
  listQuotations: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await salesService.listQuotations(req.query as unknown as ListParams)
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  getQuotation: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const quot = await salesService.getQuotation(req.params.id)
      success(res, redact(req.user?.role, quot, quotationRules))
    } catch (err) { next(err) }
  },

  createQuotation: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.createQuotation(req.body, req.user!.userId), 'Quotation created', 201)
    } catch (err) { next(err) }
  },

  updateQuotation: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.updateQuotation(req.params.id, req.body), 'Quotation updated')
    } catch (err) { next(err) }
  },

  createQuotationFromRfq: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const quot = await salesService.createQuotationFromRfq(req.params.rfqId, req.user!.userId)
      success(res, quot, 'Quotation created from RFQ', 201)
    } catch (err) { next(err) }
  },

  sendQuotation: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.sendQuotation(req.params.id), 'Quotation sent')
    } catch (err) { next(err) }
  },

  acceptQuotation: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const so = await salesService.acceptQuotation(req.params.id, req.user!.userId)
      success(res, so, 'Quotation accepted, Sales Order created', 201)
    } catch (err) { next(err) }
  },

  rejectQuotation: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.rejectQuotation(req.params.id, req.body), 'Quotation marked lost')
    } catch (err) { next(err) }
  },

  reviseQuotation: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const quot = await salesService.reviseQuotation(req.params.id, req.user!.userId)
      success(res, quot, `Revision ${quot.quotNo} created`, 201)
    } catch (err) { next(err) }
  },

  recostQuotation: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await salesService.recostQuotation(req.params.id)
      success(res, result, `${result.recosted} line(s) recalculated`)
    } catch (err) { next(err) }
  },

  calculateQuotationItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, redact(req.user?.role, await salesService.calculateQuotationItem(req.body), quotationLineRules))
    } catch (err) { next(err) }
  },

  /** GET /quotations/estimate?itemId=&qty=&lotSize= — routing cost build-up of an item. */
  estimateItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { itemId, qty, lotSize } = req.query as unknown as { itemId: string; qty: number; lotSize?: number }
      const estimate = await salesService.estimateItem(itemId, qty, lotSize)
      success(res, redact(req.user?.role, estimate, estimateRules))
    } catch (err) { next(err) }
  },

  getCostingSettings: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.getCostingSettings())
    } catch (err) { next(err) }
  },

  updateCostingSettings: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.updateCostingSettings(req.body, req.user!.userId), 'Costing settings saved')
    } catch (err) { next(err) }
  },

  getQuoteTerms: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.getQuoteTerms())
    } catch (err) { next(err) }
  },

  updateQuoteTerms: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.updateQuoteTerms(req.body, req.user!.userId), 'Quotation terms saved')
    } catch (err) { next(err) }
  },

  /** Piece cost of an item (routes: costing.view — no redaction needed) */
  pieceCost: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { qty, lotSize } = req.query as unknown as { qty: number; lotSize?: number }
      success(res, await salesService.pieceCost(req.params.id, qty, lotSize))
    } catch (err) { next(err) }
  },

  /** The customer's quotation (prices and terms only) */
  quotationDocument: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.quotationDocument(req.params.id))
    } catch (err) { next(err) }
  },

  addQuotationItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const item = await salesService.addQuotationItem(req.params.id, req.body)
      success(res, redact(req.user?.role, item, quotationLineRules), 'Quotation item added', 201)
    } catch (err) { next(err) }
  },

  updateQuotationItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const item = await salesService.updateQuotationItem(req.params.id, req.params.itemId, req.body)
      success(res, redact(req.user?.role, item, quotationLineRules), 'Quotation item updated')
    } catch (err) { next(err) }
  },

  removeQuotationItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await salesService.removeQuotationItem(req.params.id, req.params.itemId)
      success(res, null, 'Quotation item removed')
    } catch (err) { next(err) }
  },

  // ── SALES ORDERS ───────────────────────────────────────────────────────────
  listSalesOrders: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await salesService.listSalesOrders(req.query as unknown as ListParams)
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  getSalesOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.getSalesOrder(req.params.id))
    } catch (err) { next(err) }
  },

  createSalesOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.createSalesOrder(req.body, req.user!.userId), 'Sales order created', 201)
    } catch (err) { next(err) }
  },

  updateSalesOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.updateSalesOrder(req.params.id, req.body), 'Sales order updated')
    } catch (err) { next(err) }
  },

  cancelSalesOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.cancelSalesOrder(req.params.id), 'Sales order cancelled')
    } catch (err) { next(err) }
  },

  closeSalesOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.closeSalesOrder(req.params.id), 'Sales order closed')
    } catch (err) { next(err) }
  },

  addSoItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.addSoItem(req.params.id, req.body), 'SO item added', 201)
    } catch (err) { next(err) }
  },

  removeSoItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await salesService.removeSoItem(req.params.id, req.params.itemId)
      success(res, null, 'SO item removed')
    } catch (err) { next(err) }
  },

  // ── COMPLAINTS ─────────────────────────────────────────────────────────────
  listComplaints: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await salesService.listComplaints(req.query as unknown as ListParams)
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  getComplaint: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.getComplaint(req.params.id))
    } catch (err) { next(err) }
  },

  createComplaint: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.createComplaint(req.body), 'Complaint created', 201)
    } catch (err) { next(err) }
  },

  updateComplaint: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.updateComplaint(req.params.id, req.body), 'Complaint updated')
    } catch (err) { next(err) }
  },

  closeComplaint: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await salesService.closeComplaint(req.params.id), 'Complaint closed')
    } catch (err) { next(err) }
  },
}

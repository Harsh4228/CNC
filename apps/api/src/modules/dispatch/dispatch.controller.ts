import { Request, Response, NextFunction } from 'express'
import { dispatchService } from './dispatch.service'
import { success, paginated } from '@/utils/response'
import type { FinishedGoodsListQuery, DispatchNoteListQuery, InvoiceListQuery } from './dispatch.validators'

// Invoice routes are limited to ADMIN / MANAGER / FINANCE (= COST_ROLES), so prices and totals
// need no further redaction here. Dispatch notes and finished goods carry no money fields.

export const dispatchController = {
  // ── FINISHED GOODS ─────────────────────────────────────────────────────────
  listFinishedGoods: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dispatchService.listFinishedGoods(req.query as unknown as FinishedGoodsListQuery))
    } catch (err) { next(err) }
  },

  getFinishedGood: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dispatchService.getFinishedGood(req.params.id))
    } catch (err) { next(err) }
  },

  holdFinishedGood: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dispatchService.holdFinishedGood(req.params.id, req.body.reason), 'Finished goods put on hold')
    } catch (err) { next(err) }
  },

  releaseFinishedGood: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dispatchService.releaseFinishedGood(req.params.id), 'Finished goods released')
    } catch (err) { next(err) }
  },

  createFinishedGoods: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dispatchService.createFinishedGoods(req.body), 'Finished goods received', 201)
    } catch (err) { next(err) }
  },

  // ── DISPATCH NOTES ─────────────────────────────────────────────────────────
  listDispatchNotes: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await dispatchService.listDispatchNotes(req.query as unknown as DispatchNoteListQuery)
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  createDispatchNote: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dispatchService.createDispatchNote(req.body, req.user!.userId), 'Dispatch note created', 201)
    } catch (err) { next(err) }
  },

  getDispatchNote: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dispatchService.getDispatchNote(req.params.id))
    } catch (err) { next(err) }
  },

  updateDispatchNote: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dispatchService.updateDispatchNote(req.params.id, req.body), 'Dispatch note updated')
    } catch (err) { next(err) }
  },

  dispatch: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dispatchService.dispatch(req.params.id), 'Goods dispatched')
    } catch (err) { next(err) }
  },

  deliver: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dispatchService.deliver(req.params.id), 'Marked as delivered')
    } catch (err) { next(err) }
  },

  // ── INVOICES ───────────────────────────────────────────────────────────────
  createInvoice: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dispatchService.createInvoiceFromDispatchNote(req.body, req.user!.userId), 'Invoice created', 201)
    } catch (err) { next(err) }
  },

  listInvoices: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { items, total, page, pageSize, summary } = await dispatchService.listInvoices(req.query as unknown as InvoiceListQuery)
      success(res, { items, total, page, pageSize, limit: pageSize, totalPages: Math.ceil(total / pageSize), summary })
    } catch (err) { next(err) }
  },

  getInvoice: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dispatchService.getInvoice(req.params.id))
    } catch (err) { next(err) }
  },

  updateInvoice: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dispatchService.updateInvoice(req.params.id, req.body), 'Invoice updated')
    } catch (err) { next(err) }
  },

  sendInvoice: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dispatchService.sendInvoice(req.params.id), 'Invoice sent')
    } catch (err) { next(err) }
  },

  cancelInvoice: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dispatchService.cancelInvoice(req.params.id, req.body.reason), 'Invoice cancelled')
    } catch (err) { next(err) }
  },

  /** Handles both /invoices/:id/record-payment and /invoices/payments (invoiceId in the body). */
  recordPayment: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { invoiceId: bodyInvoiceId, ...payment } = req.body
      const invoiceId = req.params.id ?? bodyInvoiceId
      success(res, await dispatchService.recordPayment(invoiceId, payment, req.user!.userId), 'Payment recorded', 201)
    } catch (err) { next(err) }
  },
}

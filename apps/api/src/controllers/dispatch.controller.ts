import { Request, Response, NextFunction } from 'express'
import { dispatchService } from '../services/dispatch.service'
import { success, paginated } from '../utils/response'

export const dispatchController = {
  async listFinishedGoods(req: Request, res: Response, next: NextFunction) {
    try {
      const goods = await dispatchService.listFinishedGoods(req.query.status as string)
      success(res, goods)
    } catch (err) { next(err) }
  },

  async getFinishedGood(req: Request, res: Response, next: NextFunction) {
    try {
      const fg = await dispatchService.getFinishedGood(req.params.id)
      success(res, fg)
    } catch (err) { next(err) }
  },

  async holdFinishedGood(req: Request, res: Response, next: NextFunction) {
    try {
      const fg = await dispatchService.holdFinishedGood(req.params.id, req.body.reason)
      success(res, fg, 'Finished goods put on hold')
    } catch (err) { next(err) }
  },

  async releaseFinishedGood(req: Request, res: Response, next: NextFunction) {
    try {
      const fg = await dispatchService.releaseFinishedGood(req.params.id)
      success(res, fg, 'Finished goods released')
    } catch (err) { next(err) }
  },

  async createFinishedGoods(req: Request, res: Response, next: NextFunction) {
    try {
      const fg = await dispatchService.createFinishedGoods(req.body)
      success(res, fg, 'Finished goods received', 201)
    } catch (err) { next(err) }
  },

  async listDispatchNotes(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await dispatchService.listDispatchNotes({ page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 20 })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async createDispatchNote(req: Request, res: Response, next: NextFunction) {
    try {
      const dn = await dispatchService.createDispatchNote(req.body, req.user!.userId)
      success(res, dn, 'Dispatch note created', 201)
    } catch (err) { next(err) }
  },

  async getDispatchNote(req: Request, res: Response, next: NextFunction) {
    try {
      const dn = await dispatchService.getDispatchNote(req.params.id)
      success(res, dn)
    } catch (err) { next(err) }
  },

  async updateDispatchNote(req: Request, res: Response, next: NextFunction) {
    try {
      const dn = await dispatchService.updateDispatchNote(req.params.id, req.body)
      success(res, dn, 'Dispatch note updated')
    } catch (err) { next(err) }
  },

  async dispatch(req: Request, res: Response, next: NextFunction) {
    try {
      const dn = await dispatchService.dispatch(req.params.id)
      success(res, dn, 'Goods dispatched')
    } catch (err) { next(err) }
  },

  async createInvoice(req: Request, res: Response, next: NextFunction) {
    try {
      const invoice = await dispatchService.createInvoiceFromDispatchNote(req.body.dnId, req.user!.userId)
      success(res, invoice, 'Invoice created', 201)
    } catch (err) { next(err) }
  },

  async listInvoices(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await dispatchService.listInvoices({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        status: req.query.status as string,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getInvoice(req: Request, res: Response, next: NextFunction) {
    try {
      const invoice = await dispatchService.getInvoice(req.params.id)
      success(res, invoice)
    } catch (err) { next(err) }
  },

  async updateInvoice(req: Request, res: Response, next: NextFunction) {
    try {
      const invoice = await dispatchService.updateInvoice(req.params.id, req.body)
      success(res, invoice, 'Invoice updated')
    } catch (err) { next(err) }
  },

  async sendInvoice(req: Request, res: Response, next: NextFunction) {
    try {
      const invoice = await dispatchService.sendInvoice(req.params.id)
      success(res, invoice, 'Invoice sent')
    } catch (err) { next(err) }
  },

  async cancelInvoice(req: Request, res: Response, next: NextFunction) {
    try {
      const invoice = await dispatchService.cancelInvoice(req.params.id, req.body.reason)
      success(res, invoice, 'Invoice cancelled')
    } catch (err) { next(err) }
  },

  async recordPayment(req: Request, res: Response, next: NextFunction) {
    try {
      // Supports both /invoices/:id/record-payment and /invoices/payments (body has invoiceId)
      const invoiceId = req.params.id ?? req.body.invoiceId
      const payment = await dispatchService.recordPayment(invoiceId, req.body, req.user!.userId)
      success(res, payment, 'Payment recorded', 201)
    } catch (err) { next(err) }
  },
}

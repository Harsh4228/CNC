import { Router } from 'express'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, emptyObject, finishedGoodsListQuery, createFinishedGoodsSchema, holdFinishedGoodSchema,
  dispatchNoteListQuery, createDispatchNoteSchema, updateDispatchNoteSchema,
  invoiceListQuery, createInvoiceSchema, updateInvoiceSchema, cancelInvoiceSchema,
  recordPaymentSchema, recordPaymentWithInvoiceSchema,
  creditNoteListQuery, creditNoteInvoiceQuery, creditNoteFromReturnQuery, creditNoteFromLossQuery, lossBatchesQuery, createCreditNoteSchema, cancelNoteSchema,
  customerReturnListQuery, returnDispatchQuery, createCustomerReturnSchema, decideCustomerReturnSchema, saveIrnSchema,
  jobWorkReadyQuery, createJobWorkOrderSchema, billReturnSchema,
  readyGoodsQuery, quickDispatchSchema,
} from './dispatch.validation'
import { finishedGoodsController as fg } from './controllers/finishedGoods.controller'
import { dispatchNoteController as dispatchNote } from './controllers/dispatchNote.controller'
import { invoiceController as invoice } from './controllers/invoice.controller'
import { creditNoteController as creditNote } from './controllers/creditNote.controller'
import { customerReturnController as customerReturn } from './controllers/customerReturn.controller'
import { einvoiceController as einvoice } from './controllers/einvoice.controller'
import { billReturn, createJobWorkOrder, jobWorkReady, returnCost } from './jobWorkBilling'
import { createQuick, notePrintData, openOrderLines, readyGoods } from './quickDispatch'
import { success } from '@/utils/response'
import { outwardRegister, OUTWARD_KINDS } from './outwardRegister'
import { z } from 'zod'

const router = Router()

// Permission groups (Admin → Roles & Permissions). Customers use /portal — never the internal dispatch API.
const STAFF = requireInternal
const DISPATCH_WRITE = requirePermission('dispatch.edit')
const FG_CREATE = requirePermission('dispatch.fg_create')
// Finished goods / dispatch notes: the dispatch screens' permission (or the right to change them)
const DISPATCH_READ = requirePermission('dispatch.view', 'dispatch.edit', 'dispatch.fg_create')
// Invoices carry prices and totals: reads need finance.view, changes finance.edit
const FINANCE = requirePermission('finance.view')
const FINANCE_WRITE = requirePermission('finance.edit')

// FINISHED GOODS
// Everything that left the shop in one list: dispatch notes, return challans, scrap sales, job-work challans
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-28')
router.get('/outward', DISPATCH_READ, validate({ query: z.object({ from: day.optional(), to: day.optional(), kind: z.enum(OUTWARD_KINDS).optional() }) }), (req, res, next) => {
  outwardRegister(req.query as { from?: string; to?: string; kind?: (typeof OUTWARD_KINDS)[number] }).then(r => success(res, r)).catch(next)
})
router.get('/finished-goods', DISPATCH_READ, validate({ query: finishedGoodsListQuery }), fg.list)
router.post('/finished-goods', FG_CREATE, validate({ body: createFinishedGoodsSchema }), fg.create)
router.get('/finished-goods/:id', DISPATCH_READ, validate({ params: idParams }), fg.get)
router.post('/finished-goods/:id/hold', DISPATCH_WRITE, validate({ params: idParams, body: holdFinishedGoodSchema }), fg.hold)
router.post('/finished-goods/:id/release', DISPATCH_WRITE, validate({ params: idParams, body: emptyObject }), fg.release)

// DISPATCH NOTES (both /dispatch-notes and the /notes aliases used by the web client)
for (const base of ['/dispatch-notes', '/notes']) {
  router.get(base, DISPATCH_READ, validate({ query: dispatchNoteListQuery }), dispatchNote.list)
  // Customer-first dispatch: what is ready for them, their open order lines, make the note(s), print
  router.get(`${base}/ready-goods`, DISPATCH_READ, validate({ query: readyGoodsQuery }), (req, res, next) => {
    readyGoods(String(req.query.customerId), req.query.includeStock === 'true').then(r => success(res, r)).catch(next)
  })
  router.get(`${base}/open-order-lines`, DISPATCH_READ, validate({ query: jobWorkReadyQuery }), (req, res, next) => {
    openOrderLines(String(req.query.customerId)).then(r => success(res, r)).catch(next)
  })
  router.post(`${base}/quick`, DISPATCH_WRITE, validate({ body: quickDispatchSchema }), (req, res, next) => {
    createQuick(req.body, req.user?.userId ?? null).then(r => success(res, r, r.notes.length > 1 ? `${r.notes.length} dispatch notes made (one per order)` : `Dispatch note ${r.notes[0].dnNo} made`, 201)).catch(next)
  })
  router.get(`${base}/:id/print`, DISPATCH_READ, validate({ params: idParams }), (req, res, next) => {
    notePrintData(req.params.id).then(r => success(res, r)).catch(next)
  })
  router.post(base, DISPATCH_WRITE, validate({ body: createDispatchNoteSchema }), dispatchNote.create)
  router.get(`${base}/:id`, DISPATCH_READ, validate({ params: idParams }), dispatchNote.get)
  router.put(`${base}/:id`, DISPATCH_WRITE, validate({ params: idParams, body: updateDispatchNoteSchema }), dispatchNote.update)
  router.post(`${base}/:id/dispatch`, DISPATCH_WRITE, validate({ params: idParams, body: emptyObject }), dispatchNote.dispatch)
  router.post(`${base}/:id/deliver`, DISPATCH_WRITE, validate({ params: idParams, body: emptyObject }), dispatchNote.deliver)
}

// INVOICES
router.post('/invoices', FINANCE_WRITE, validate({ body: createInvoiceSchema }), invoice.create)
// Job work with no sales order: make the order from the customer's finished goods, then dispatch as usual
router.get('/job-work/ready', DISPATCH_READ, validate({ query: jobWorkReadyQuery }), (req, res, next) => {
  jobWorkReady(String(req.query.customerId)).then(r => success(res, r)).catch(next)
})
router.post('/job-work/orders', DISPATCH_WRITE, validate({ body: createJobWorkOrderSchema }), (req, res, next) => {
  createJobWorkOrder(req.body, req.user?.userId ?? null).then(r => success(res, r, `Order ${r.soNo} made — dispatch against it now`, 201)).catch(next)
})
// The bill for the work done on pieces returned part-way (return challan)
router.get('/invoices/from-return/:id/cost', FINANCE, validate({ params: idParams }), (req, res, next) => {
  returnCost(req.params.id).then(r => success(res, r)).catch(next)
})
router.post('/invoices/from-return/:id', FINANCE_WRITE, validate({ params: idParams, body: billReturnSchema }), (req, res, next) => {
  billReturn(req.params.id, req.body, req.user?.userId ?? null).then(r => success(res, r, `Invoice ${r.invNo} made (draft)`, 201)).catch(next)
})
router.get('/invoices', FINANCE, validate({ query: invoiceListQuery }), invoice.list)
router.post('/invoices/payments', FINANCE_WRITE, validate({ body: recordPaymentWithInvoiceSchema }), invoice.recordPayment)
router.get('/invoices/:id', FINANCE, validate({ params: idParams }), invoice.get)
router.put('/invoices/:id', FINANCE_WRITE, validate({ params: idParams, body: updateInvoiceSchema }), invoice.update)
router.post('/invoices/:id/send', FINANCE_WRITE, validate({ params: idParams, body: emptyObject }), invoice.send)
router.post('/invoices/:id/cancel', FINANCE_WRITE, validate({ params: idParams, body: cancelInvoiceSchema }), invoice.cancel)
router.post('/invoices/:id/record-payment', FINANCE_WRITE, validate({ params: idParams, body: recordPaymentSchema }), invoice.recordPayment)

// CREDIT NOTES (to customers, against an invoice) — money documents: finance permissions like invoices
router.get('/credit-notes', FINANCE, validate({ query: creditNoteListQuery }), creditNote.list)
router.get('/credit-notes/invoice-lines', FINANCE, validate({ query: creditNoteInvoiceQuery }), creditNote.invoiceLines)
router.get('/credit-notes/from-return', FINANCE, validate({ query: creditNoteFromReturnQuery }), creditNote.fromReturn)
router.get('/credit-notes/from-loss', FINANCE, validate({ query: creditNoteFromLossQuery }), creditNote.fromLoss)
router.get('/credit-notes/loss-batches', FINANCE, validate({ query: lossBatchesQuery }), creditNote.lossBatches)
router.post('/credit-notes', FINANCE_WRITE, validate({ body: createCreditNoteSchema }), creditNote.create)
router.get('/credit-notes/:id', FINANCE, validate({ params: idParams }), creditNote.get)
router.post('/credit-notes/:id/issue', FINANCE_WRITE, validate({ params: idParams, body: emptyObject }), creditNote.issue)
router.post('/credit-notes/:id/cancel', FINANCE_WRITE, validate({ params: idParams, body: cancelNoteSchema }), creditNote.cancel)

// E-INVOICE / E-WAY BILL (government JSON files out, the portal's answer back in)
router.get('/invoices/:id/einvoice', FINANCE, validate({ params: idParams }), einvoice.invoiceJson)
router.get('/invoices/:id/eway-bill', FINANCE, validate({ params: idParams }), einvoice.invoiceEwayJson)
router.post('/invoices/:id/irn', FINANCE_WRITE, validate({ params: idParams, body: saveIrnSchema }), einvoice.saveInvoiceIrn)
router.post('/invoices/:id/irn/cancel', FINANCE_WRITE, validate({ params: idParams, body: cancelNoteSchema }), einvoice.cancelInvoiceIrn)
router.get('/credit-notes/:id/einvoice', FINANCE, validate({ params: idParams }), einvoice.creditNoteJson)
router.post('/credit-notes/:id/irn', FINANCE_WRITE, validate({ params: idParams, body: saveIrnSchema }), einvoice.saveCreditNoteIrn)

// CUSTOMER RETURNS — goods back from a customer; stock and scrap move, so dispatch permissions
router.get('/customer-returns', DISPATCH_READ, validate({ query: customerReturnListQuery }), customerReturn.list)
router.get('/customer-returns/dispatch-lines', DISPATCH_READ, validate({ query: returnDispatchQuery }), customerReturn.dispatchLines)
router.post('/customer-returns', DISPATCH_WRITE, validate({ body: createCustomerReturnSchema }), customerReturn.create)
router.get('/customer-returns/:id', DISPATCH_READ, validate({ params: idParams }), customerReturn.get)
router.post('/customer-returns/:id/decide', DISPATCH_WRITE, validate({ params: idParams, body: decideCustomerReturnSchema }), customerReturn.decide)

export default router

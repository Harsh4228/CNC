import { Router } from 'express'
import { dispatchController } from './dispatch.controller'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, emptyObject, finishedGoodsListQuery, createFinishedGoodsSchema, holdFinishedGoodSchema,
  dispatchNoteListQuery, createDispatchNoteSchema, updateDispatchNoteSchema,
  invoiceListQuery, createInvoiceSchema, updateInvoiceSchema, cancelInvoiceSchema,
  recordPaymentSchema, recordPaymentWithInvoiceSchema,
} from './dispatch.validators'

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
router.get('/finished-goods', DISPATCH_READ, validate({ query: finishedGoodsListQuery }), dispatchController.listFinishedGoods)
router.post('/finished-goods', FG_CREATE, validate({ body: createFinishedGoodsSchema }), dispatchController.createFinishedGoods)
router.get('/finished-goods/:id', DISPATCH_READ, validate({ params: idParams }), dispatchController.getFinishedGood)
router.post('/finished-goods/:id/hold', DISPATCH_WRITE, validate({ params: idParams, body: holdFinishedGoodSchema }), dispatchController.holdFinishedGood)
router.post('/finished-goods/:id/release', DISPATCH_WRITE, validate({ params: idParams, body: emptyObject }), dispatchController.releaseFinishedGood)

// DISPATCH NOTES (both /dispatch-notes and the /notes aliases used by the web client)
for (const base of ['/dispatch-notes', '/notes']) {
  router.get(base, DISPATCH_READ, validate({ query: dispatchNoteListQuery }), dispatchController.listDispatchNotes)
  router.post(base, DISPATCH_WRITE, validate({ body: createDispatchNoteSchema }), dispatchController.createDispatchNote)
  router.get(`${base}/:id`, DISPATCH_READ, validate({ params: idParams }), dispatchController.getDispatchNote)
  router.put(`${base}/:id`, DISPATCH_WRITE, validate({ params: idParams, body: updateDispatchNoteSchema }), dispatchController.updateDispatchNote)
  router.post(`${base}/:id/dispatch`, DISPATCH_WRITE, validate({ params: idParams, body: emptyObject }), dispatchController.dispatch)
  router.post(`${base}/:id/deliver`, DISPATCH_WRITE, validate({ params: idParams, body: emptyObject }), dispatchController.deliver)
}

// INVOICES
router.post('/invoices', FINANCE_WRITE, validate({ body: createInvoiceSchema }), dispatchController.createInvoice)
router.get('/invoices', FINANCE, validate({ query: invoiceListQuery }), dispatchController.listInvoices)
router.post('/invoices/payments', FINANCE_WRITE, validate({ body: recordPaymentWithInvoiceSchema }), dispatchController.recordPayment)
router.get('/invoices/:id', FINANCE, validate({ params: idParams }), dispatchController.getInvoice)
router.put('/invoices/:id', FINANCE_WRITE, validate({ params: idParams, body: updateInvoiceSchema }), dispatchController.updateInvoice)
router.post('/invoices/:id/send', FINANCE_WRITE, validate({ params: idParams, body: emptyObject }), dispatchController.sendInvoice)
router.post('/invoices/:id/cancel', FINANCE_WRITE, validate({ params: idParams, body: cancelInvoiceSchema }), dispatchController.cancelInvoice)
router.post('/invoices/:id/record-payment', FINANCE_WRITE, validate({ params: idParams, body: recordPaymentSchema }), dispatchController.recordPayment)

export default router

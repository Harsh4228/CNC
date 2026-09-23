import { Router } from 'express'
import { dispatchController } from './dispatch.controller'
import { requireAny } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, emptyObject, finishedGoodsListQuery, createFinishedGoodsSchema, holdFinishedGoodSchema,
  dispatchNoteListQuery, createDispatchNoteSchema, updateDispatchNoteSchema,
  invoiceListQuery, createInvoiceSchema, updateInvoiceSchema, cancelInvoiceSchema,
  recordPaymentSchema, recordPaymentWithInvoiceSchema,
} from './dispatch.validators'

const router = Router()

// Role groups. Customers use /portal — never the internal dispatch API.
const STAFF = requireAny('ADMIN', 'MANAGER', 'OPERATOR', 'QUALITY', 'STORE_KEEPER', 'FINANCE', 'HR', 'SAFETY')
const DISPATCH_WRITE = requireAny('ADMIN', 'MANAGER')
const FG_CREATE = requireAny('ADMIN', 'MANAGER', 'QUALITY')
// Invoices carry prices and totals — ADMIN / MANAGER / FINANCE only (reads and writes)
const FINANCE = requireAny('ADMIN', 'MANAGER', 'FINANCE')

// FINISHED GOODS
router.get('/finished-goods', STAFF, validate({ query: finishedGoodsListQuery }), dispatchController.listFinishedGoods)
router.post('/finished-goods', FG_CREATE, validate({ body: createFinishedGoodsSchema }), dispatchController.createFinishedGoods)
router.get('/finished-goods/:id', STAFF, validate({ params: idParams }), dispatchController.getFinishedGood)
router.post('/finished-goods/:id/hold', DISPATCH_WRITE, validate({ params: idParams, body: holdFinishedGoodSchema }), dispatchController.holdFinishedGood)
router.post('/finished-goods/:id/release', DISPATCH_WRITE, validate({ params: idParams, body: emptyObject }), dispatchController.releaseFinishedGood)

// DISPATCH NOTES (both /dispatch-notes and the /notes aliases used by the web client)
for (const base of ['/dispatch-notes', '/notes']) {
  router.get(base, STAFF, validate({ query: dispatchNoteListQuery }), dispatchController.listDispatchNotes)
  router.post(base, DISPATCH_WRITE, validate({ body: createDispatchNoteSchema }), dispatchController.createDispatchNote)
  router.get(`${base}/:id`, STAFF, validate({ params: idParams }), dispatchController.getDispatchNote)
  router.put(`${base}/:id`, DISPATCH_WRITE, validate({ params: idParams, body: updateDispatchNoteSchema }), dispatchController.updateDispatchNote)
  router.post(`${base}/:id/dispatch`, DISPATCH_WRITE, validate({ params: idParams, body: emptyObject }), dispatchController.dispatch)
  router.post(`${base}/:id/deliver`, DISPATCH_WRITE, validate({ params: idParams, body: emptyObject }), dispatchController.deliver)
}

// INVOICES
router.post('/invoices', FINANCE, validate({ body: createInvoiceSchema }), dispatchController.createInvoice)
router.get('/invoices', FINANCE, validate({ query: invoiceListQuery }), dispatchController.listInvoices)
router.post('/invoices/payments', FINANCE, validate({ body: recordPaymentWithInvoiceSchema }), dispatchController.recordPayment)
router.get('/invoices/:id', FINANCE, validate({ params: idParams }), dispatchController.getInvoice)
router.put('/invoices/:id', FINANCE, validate({ params: idParams, body: updateInvoiceSchema }), dispatchController.updateInvoice)
router.post('/invoices/:id/send', FINANCE, validate({ params: idParams, body: emptyObject }), dispatchController.sendInvoice)
router.post('/invoices/:id/cancel', FINANCE, validate({ params: idParams, body: cancelInvoiceSchema }), dispatchController.cancelInvoice)
router.post('/invoices/:id/record-payment', FINANCE, validate({ params: idParams, body: recordPaymentSchema }), dispatchController.recordPayment)

export default router

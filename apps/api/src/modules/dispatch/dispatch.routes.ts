import { Router } from 'express'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, emptyObject, finishedGoodsListQuery, createFinishedGoodsSchema, holdFinishedGoodSchema,
  dispatchNoteListQuery, createDispatchNoteSchema, updateDispatchNoteSchema,
  invoiceListQuery, createInvoiceSchema, updateInvoiceSchema, cancelInvoiceSchema,
  recordPaymentSchema, recordPaymentWithInvoiceSchema,
} from './dispatch.validation'
import { finishedGoodsController as fg } from './controllers/finishedGoods.controller'
import { dispatchNoteController as dispatchNote } from './controllers/dispatchNote.controller'
import { invoiceController as invoice } from './controllers/invoice.controller'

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
router.get('/finished-goods', DISPATCH_READ, validate({ query: finishedGoodsListQuery }), fg.list)
router.post('/finished-goods', FG_CREATE, validate({ body: createFinishedGoodsSchema }), fg.create)
router.get('/finished-goods/:id', DISPATCH_READ, validate({ params: idParams }), fg.get)
router.post('/finished-goods/:id/hold', DISPATCH_WRITE, validate({ params: idParams, body: holdFinishedGoodSchema }), fg.hold)
router.post('/finished-goods/:id/release', DISPATCH_WRITE, validate({ params: idParams, body: emptyObject }), fg.release)

// DISPATCH NOTES (both /dispatch-notes and the /notes aliases used by the web client)
for (const base of ['/dispatch-notes', '/notes']) {
  router.get(base, DISPATCH_READ, validate({ query: dispatchNoteListQuery }), dispatchNote.list)
  router.post(base, DISPATCH_WRITE, validate({ body: createDispatchNoteSchema }), dispatchNote.create)
  router.get(`${base}/:id`, DISPATCH_READ, validate({ params: idParams }), dispatchNote.get)
  router.put(`${base}/:id`, DISPATCH_WRITE, validate({ params: idParams, body: updateDispatchNoteSchema }), dispatchNote.update)
  router.post(`${base}/:id/dispatch`, DISPATCH_WRITE, validate({ params: idParams, body: emptyObject }), dispatchNote.dispatch)
  router.post(`${base}/:id/deliver`, DISPATCH_WRITE, validate({ params: idParams, body: emptyObject }), dispatchNote.deliver)
}

// INVOICES
router.post('/invoices', FINANCE_WRITE, validate({ body: createInvoiceSchema }), invoice.create)
router.get('/invoices', FINANCE, validate({ query: invoiceListQuery }), invoice.list)
router.post('/invoices/payments', FINANCE_WRITE, validate({ body: recordPaymentWithInvoiceSchema }), invoice.recordPayment)
router.get('/invoices/:id', FINANCE, validate({ params: idParams }), invoice.get)
router.put('/invoices/:id', FINANCE_WRITE, validate({ params: idParams, body: updateInvoiceSchema }), invoice.update)
router.post('/invoices/:id/send', FINANCE_WRITE, validate({ params: idParams, body: emptyObject }), invoice.send)
router.post('/invoices/:id/cancel', FINANCE_WRITE, validate({ params: idParams, body: cancelInvoiceSchema }), invoice.cancel)
router.post('/invoices/:id/record-payment', FINANCE_WRITE, validate({ params: idParams, body: recordPaymentSchema }), invoice.recordPayment)

export default router

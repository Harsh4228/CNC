import { Router } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, poItemParams, poListQuery, createPoSchema, updatePoSchema, poItemSchema,
  receivePoSchema, receiveDirectSchema, grnListQuery, emptyBody,
  debitNoteListQuery, debitNoteGrnQuery, noteFromReturnQuery, noteFromRejectQuery, debitNoteVendorBillsQuery, createDebitNoteSchema, cancelDebitNoteSchema,
  purchaseRfqListQuery, createPurchaseRfqSchema, addRfqVendorSchema, saveRfqQuotesSchema, awardRfqSchema,
  nextNumberQuery, lotPreviewQuery,
} from './procurement.validation'
import { success } from '@/utils/response'
import { peekNumber } from '@/utils/numberSequence'
import { grnLotPreview } from './controllers/grn.controller'
import { purchaseOrderController as po } from './controllers/purchaseOrder.controller'
import { poChangesController as poChanges, closePoSchema, amendPoSchema } from './poChanges'
import { grnController as grn } from './controllers/grn.controller'
import { vendorAnalyticsController as vendorAnalytics } from './controllers/vendorAnalytics.controller'
import { debitNoteController as debitNote } from './controllers/debitNote.controller'
import { purchaseRfqController as purchaseRfq } from './controllers/purchaseRfq.controller'

const router = Router()

// Reads expose purchase prices → procurement staff + finance only (previously any authenticated user)
const readers = requirePermission('procurement.view')
const editors = requirePermission('procurement.edit')
const approvers = requirePermission('procurement.approve')

// ─── FORM PREVIEWS ───────────────────────────────────────────────────────────
// The number the next save gets (shown on the form; nothing used up) and the lot numbers a receipt will make
router.get('/next-number', editors, validate({ query: nextNumberQuery }), async (req, res, next) => {
  try { success(res, { next: await peekNumber((req.query as { doc: string }).doc) }) } catch (err) { next(err) }
})
router.get('/grn/lot-preview', editors, validate({ query: lotPreviewQuery }), async (req, res, next) => {
  try {
    const q = req.query as unknown as { vendorId: string; challanNo: string; qtys: number[] }
    success(res, await grnLotPreview(q.vendorId, q.challanNo, q.qtys))
  } catch (err) { next(err) }
})

// ─── PURCHASE ORDERS ─────────────────────────────────────────────────────────

router.get('/purchase-orders', readers, validate({ query: poListQuery }), po.list)
router.post('/purchase-orders', editors, validate({ body: createPoSchema }), po.create)
router.get('/purchase-orders/:id', readers, validate({ params: idParams }), po.get)
router.put('/purchase-orders/:id', editors, validate({ params: idParams, body: updatePoSchema }), po.update)

// Line item management (DRAFT only)
router.post('/purchase-orders/:id/items', editors, validate({ params: idParams, body: poItemSchema }), po.addItem)
router.delete('/purchase-orders/:id/items/:itemId', editors, validate({ params: poItemParams }), po.removeItem)

// Status transitions
router.post('/purchase-orders/:id/send', approvers, validate({ params: idParams, body: emptyBody }), po.send)
router.post('/purchase-orders/:id/cancel', approvers, validate({ params: idParams, body: emptyBody }), po.cancel)
// Close the whole PO or some lines short (the rest will not come), with the reason; amend a sent PO (Rev 1, 2 …)
router.post('/purchase-orders/:id/close', approvers, validate({ params: idParams, body: closePoSchema }), poChanges.close)
router.post('/purchase-orders/:id/amend', approvers, validate({ params: idParams, body: amendPoSchema }), poChanges.amend)
router.post('/purchase-orders/:id/receive', editors, validate({ params: idParams, body: receivePoSchema }), grn.receive)

// ─── GOODS RECEIPTS ───────────────────────────────────────────────────────────

// Receipt on the vendor's challan with no PO
router.post('/grn/direct', editors, validate({ body: receiveDirectSchema }), grn.receiveDirect)
router.get('/grn', readers, validate({ query: grnListQuery }), grn.list)
router.get('/grn/:id', readers, validate({ params: idParams }), grn.get)

// ─── VENDOR ANALYTICS ────────────────────────────────────────────────────────

router.get('/vendors/:id/po-history', readers, validate({ params: idParams }), vendorAnalytics.poHistory)
router.get('/vendors/:id/performance', readers, validate({ params: idParams }), vendorAnalytics.performance)

// ─── DEBIT NOTES (to vendors) ────────────────────────────────────────────────
router.get('/debit-notes', readers, validate({ query: debitNoteListQuery }), debitNote.list)
router.get('/debit-notes/grn-lines', readers, validate({ query: debitNoteGrnQuery }), debitNote.grnLines)
router.get('/debit-notes/from-return', readers, validate({ query: noteFromReturnQuery }), debitNote.fromReturn)
router.get('/debit-notes/from-reject', readers, validate({ query: noteFromRejectQuery }), debitNote.fromReject)
router.get('/debit-notes/vendor-bills', readers, validate({ query: debitNoteVendorBillsQuery }), debitNote.vendorBills)
router.post('/debit-notes', editors, validate({ body: createDebitNoteSchema }), debitNote.create)
router.get('/debit-notes/:id', readers, validate({ params: idParams }), debitNote.get)
router.post('/debit-notes/:id/issue', approvers, validate({ params: idParams, body: emptyBody }), debitNote.issue)
router.post('/debit-notes/:id/cancel', approvers, validate({ params: idParams, body: cancelDebitNoteSchema }), debitNote.cancel)

// ─── PURCHASE RFQs (ask vendors, compare, award → draft POs) ─────────────────
router.get('/rfqs', readers, validate({ query: purchaseRfqListQuery }), purchaseRfq.list)
router.post('/rfqs', editors, validate({ body: createPurchaseRfqSchema }), purchaseRfq.create)
router.get('/rfqs/:id', readers, validate({ params: idParams }), purchaseRfq.get)
router.post('/rfqs/:id/vendors', editors, validate({ params: idParams, body: addRfqVendorSchema }), purchaseRfq.addVendor)
router.put('/rfqs/:id/quotes', editors, validate({ params: idParams, body: saveRfqQuotesSchema }), purchaseRfq.saveQuotes)
router.post('/rfqs/:id/award', editors, validate({ params: idParams, body: awardRfqSchema }), purchaseRfq.award)
router.post('/rfqs/:id/cancel', editors, validate({ params: idParams, body: emptyBody }), purchaseRfq.cancel)

export default router

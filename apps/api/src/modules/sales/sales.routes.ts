import { Router } from 'express'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, emptyObject, rfqItemParams, rfqIdParams, quotationItemParams, soItemParams,
  rfqListQuery, createRfqSchema, updateRfqSchema, addRfqItemsSchema,
  quotationListQuery, createQuotationSchema, updateQuotationSchema,
  calculateQuotationItemSchema, createQuotationItemSchema, updateQuotationItemSchema,
  rejectQuotationSchema, estimateQuerySchema, updateCostingSettingsSchema, quoteTermsSchema,
  salesOrderListQuery, createSalesOrderSchema, updateSalesOrderSchema, addSoItemSchema,
  complaintListQuery, createComplaintSchema, updateComplaintSchema, saveScheduleSchema, scheduleReportQuery,
  quickQuoteSchema, quickQuoteListQuery, convertQuickQuoteSchema,
} from './sales.validation'
import { rfqController as rfq } from './controllers/rfq.controller'
import { quotationController as quotation } from './controllers/quotation.controller'
import { quotationItemController as quotationItem } from './controllers/quotationItem.controller'
import { costingSettingsController as costing } from './controllers/costingSettings.controller'
import { salesOrderController as salesOrder } from './controllers/salesOrder.controller'
import { complaintController as complaint } from './controllers/complaint.controller'
import { deliveryScheduleController as schedule } from './controllers/deliverySchedule.controller'

import { chargeNames, convertQuickQuote, deleteQuickQuote, getQuickQuote, listQuickQuotes, priceOnly, priceQuote, quickQuoteDefaults, quickQuotePrint, quoteMachines, saveQuickQuote } from './quickQuotes'
import { canSeeCosts } from '@/utils/visibility'
import { success } from '@/utils/response'

const router = Router()

// Permission groups (Admin → Roles & Permissions). Customers use /portal — never the internal sales API.
const SALES_READ = requirePermission('sales.view')
const SALES_WRITE = requirePermission('sales.edit')
// Production planners pick an SO from the list when raising batches (no prices in the list).
const STAFF = requireInternal
const COMPLAINT_READ = requirePermission('complaints.view')
const COMPLAINT_WRITE = requirePermission('complaints.edit')

// RFQ
router.get('/rfq', SALES_READ, validate({ query: rfqListQuery }), rfq.list)
router.post('/rfq', SALES_WRITE, validate({ body: createRfqSchema }), rfq.create)
router.get('/rfq/:id', SALES_READ, validate({ params: idParams }), rfq.get)
router.put('/rfq/:id', SALES_WRITE, validate({ params: idParams, body: updateRfqSchema }), rfq.update)
router.post('/rfq/:id/items', SALES_WRITE, validate({ params: idParams, body: addRfqItemsSchema }), rfq.addItems)
router.delete('/rfq/:id/items/:itemId', SALES_WRITE, validate({ params: rfqItemParams }), rfq.removeItem)

// QUOTATIONS
// Quote items: quick rough quotations for leads (temporary parts, not in the item master)
router.get('/quick-quotes', SALES_READ, validate({ query: quickQuoteListQuery }), (req, res, next) => { listQuickQuotes(req.query.search as string | undefined, Number(req.query.page ?? 1), Number(req.query.pageSize ?? 25)).then(r => success(res, r)).catch(next) })
router.get('/quick-quotes/machines', SALES_READ, validate({ query: emptyObject }), (req, res, next) => { Promise.all([quoteMachines(), quickQuoteDefaults()]).then(([m, d]) => success(res, canSeeCosts(req.user?.role) ? { machines: m, ...d } : { machines: m.map(x => ({ ...x, rate: null, setupRate: null })), marginPct: d.marginPct, gstPct: d.gstPct, labourRate: null })).catch(next) })
router.get('/quick-quotes/charge-names', SALES_READ, validate({ query: emptyObject }), (_req, res, next) => { chargeNames().then(r => success(res, r)).catch(next) })
router.post('/quick-quotes/price', SALES_READ, validate({ body: quickQuoteSchema }), (req, res, next) => { priceQuote(req.body, req.body.steps).then(r => success(res, canSeeCosts(req.user?.role) ? r : priceOnly({ priced: r }).priced)).catch(next) })
router.post('/quick-quotes', SALES_WRITE, validate({ body: quickQuoteSchema }), (req, res, next) => { saveQuickQuote(null, req.body, req.user?.userId ?? null).then(r => success(res, canSeeCosts(req.user?.role) ? r : priceOnly(r), `${r.quoteNo} saved`, 201)).catch(next) })
router.get('/quick-quotes/:id', SALES_READ, validate({ params: idParams }), (req, res, next) => { getQuickQuote(req.params.id).then(r => success(res, canSeeCosts(req.user?.role) ? r : priceOnly(r))).catch(next) })
router.get('/quick-quotes/:id/print', SALES_READ, validate({ params: idParams }), (req, res, next) => { quickQuotePrint(req.params.id).then(r => success(res, r)).catch(next) })
router.put('/quick-quotes/:id', SALES_WRITE, validate({ params: idParams, body: quickQuoteSchema }), (req, res, next) => { saveQuickQuote(req.params.id, req.body, req.user?.userId ?? null).then(r => success(res, canSeeCosts(req.user?.role) ? r : priceOnly(r), `${r.quoteNo} saved`)).catch(next) })
// The lead is won: the quote item becomes a real item with a draft routing (needs master data rights too)
router.post('/quick-quotes/:id/convert', SALES_WRITE, requirePermission('items.edit'), validate({ params: idParams, body: convertQuickQuoteSchema }), (req, res, next) => {
  convertQuickQuote(req.params.id, req.body, req.user?.userId ?? null).then(r => success(res, r, `Item ${r.itemCode} made`, 201)).catch(next)
})
router.delete('/quick-quotes/:id', SALES_WRITE, validate({ params: idParams }), (req, res, next) => { deleteQuickQuote(req.params.id, req.user?.userId ?? null).then(() => success(res, null, 'Deleted')).catch(next) })
router.get('/quotations', SALES_READ, validate({ query: quotationListQuery }), quotation.list)
router.post('/quotations', SALES_WRITE, validate({ body: createQuotationSchema }), quotation.create)
router.post('/quotations/calculate', SALES_WRITE, validate({ body: calculateQuotationItemSchema }), quotationItem.calculate)
router.get('/quotations/estimate', SALES_READ, validate({ query: estimateQuerySchema }), quotationItem.estimate)
router.post('/quotations/from-rfq/:rfqId', SALES_WRITE, validate({ params: rfqIdParams, body: emptyObject }), quotation.createFromRfq)
// What the customer receives (print / save as PDF): prices and terms, never internal costs
router.get('/quotations/:id/document', SALES_READ, validate({ params: idParams }), quotation.document)
router.get('/quotations/:id', SALES_READ, validate({ params: idParams }), quotation.get)
router.put('/quotations/:id', SALES_WRITE, validate({ params: idParams, body: updateQuotationSchema }), quotation.update)
router.post('/quotations/:id/send', SALES_WRITE, validate({ params: idParams, body: emptyObject }), quotation.send)
router.post('/quotations/:id/accept', SALES_WRITE, validate({ params: idParams, body: emptyObject }), quotation.accept)
router.post('/quotations/:id/reject', SALES_WRITE, validate({ params: idParams, body: rejectQuotationSchema }), quotation.reject)
router.post('/quotations/:id/revise', SALES_WRITE, validate({ params: idParams, body: emptyObject }), quotation.revise)
router.post('/quotations/:id/recost', SALES_WRITE, validate({ params: idParams, body: emptyObject }), quotationItem.recost)
router.post('/quotations/:id/items', SALES_WRITE, validate({ params: idParams, body: createQuotationItemSchema }), quotationItem.add)
router.put('/quotations/:id/items/:itemId', SALES_WRITE, validate({ params: quotationItemParams, body: updateQuotationItemSchema }), quotationItem.update)
router.delete('/quotations/:id/items/:itemId', SALES_WRITE, validate({ params: quotationItemParams }), quotationItem.remove)

// COSTING SETTINGS (shop defaults: utilization, validity days, scrap, overhead, margin)
router.get('/costing-settings', SALES_READ, validate({ query: emptyObject }), costing.getCostingSettings)
router.put('/costing-settings', SALES_WRITE, validate({ body: updateCostingSettingsSchema }), costing.updateCostingSettings)
// Default terms printed on new quotations
router.get('/quote-terms', SALES_READ, costing.getQuoteTerms)
router.put('/quote-terms', SALES_WRITE, validate({ body: quoteTermsSchema }), costing.updateQuoteTerms)

// SALES ORDERS
router.get('/orders', STAFF, validate({ query: salesOrderListQuery }), salesOrder.list)
router.post('/orders', SALES_WRITE, validate({ body: createSalesOrderSchema }), salesOrder.create)
router.get('/orders/:id', SALES_READ, validate({ params: idParams }), salesOrder.get)
router.put('/orders/:id', SALES_WRITE, validate({ params: idParams, body: updateSalesOrderSchema }), salesOrder.update)
router.post('/orders/:id/cancel', SALES_WRITE, validate({ params: idParams, body: emptyObject }), salesOrder.cancel)
router.post('/orders/:id/close', SALES_WRITE, validate({ params: idParams, body: emptyObject }), salesOrder.close)
router.post('/orders/:id/items', SALES_WRITE, validate({ params: idParams, body: addSoItemSchema }), salesOrder.addItem)
router.delete('/orders/:id/items/:itemId', SALES_WRITE, validate({ params: soItemParams }), salesOrder.removeItem)

// DELIVERY SCHEDULES (dated quantities per order line; dispatches cover the earliest first)
router.get('/orders/:id/schedules', SALES_READ, validate({ params: idParams }), schedule.ofOrder)
router.put('/orders/:id/items/:itemId/schedule', SALES_WRITE, validate({ params: soItemParams, body: saveScheduleSchema }), schedule.save)
router.get('/delivery-schedule', SALES_READ, validate({ query: scheduleReportQuery }), schedule.report)

// COMPLAINTS
router.get('/complaints', COMPLAINT_READ, validate({ query: complaintListQuery }), complaint.list)
router.post('/complaints', COMPLAINT_READ, validate({ body: createComplaintSchema }), complaint.create)
router.get('/complaints/:id', COMPLAINT_READ, validate({ params: idParams }), complaint.get)
router.put('/complaints/:id', COMPLAINT_WRITE, validate({ params: idParams, body: updateComplaintSchema }), complaint.update)
router.post('/complaints/:id/close', COMPLAINT_WRITE, validate({ params: idParams, body: emptyObject }), complaint.close)

export default router

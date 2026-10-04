import { Router } from 'express'
import { salesController } from './sales.controller'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, emptyObject, rfqItemParams, rfqIdParams, quotationItemParams, soItemParams,
  rfqListQuery, createRfqSchema, updateRfqSchema, addRfqItemsSchema,
  quotationListQuery, createQuotationSchema, updateQuotationSchema,
  calculateQuotationItemSchema, createQuotationItemSchema, updateQuotationItemSchema,
  rejectQuotationSchema, estimateQuerySchema, updateCostingSettingsSchema, quoteTermsSchema,
  salesOrderListQuery, createSalesOrderSchema, updateSalesOrderSchema, addSoItemSchema,
  complaintListQuery, createComplaintSchema, updateComplaintSchema,
} from './sales.validators'

const router = Router()

// Permission groups (Admin → Roles & Permissions). Customers use /portal — never the internal sales API.
const SALES_READ = requirePermission('sales.view')
const SALES_WRITE = requirePermission('sales.edit')
// Production planners pick an SO from the list when raising work orders (no prices in the list).
const STAFF = requireInternal
const COMPLAINT_READ = requirePermission('complaints.view')
const COMPLAINT_WRITE = requirePermission('complaints.edit')

// RFQ
router.get('/rfq', SALES_READ, validate({ query: rfqListQuery }), salesController.listRfqs)
router.post('/rfq', SALES_WRITE, validate({ body: createRfqSchema }), salesController.createRfq)
router.get('/rfq/:id', SALES_READ, validate({ params: idParams }), salesController.getRfq)
router.put('/rfq/:id', SALES_WRITE, validate({ params: idParams, body: updateRfqSchema }), salesController.updateRfq)
router.post('/rfq/:id/items', SALES_WRITE, validate({ params: idParams, body: addRfqItemsSchema }), salesController.addRfqItems)
router.delete('/rfq/:id/items/:itemId', SALES_WRITE, validate({ params: rfqItemParams }), salesController.removeRfqItem)

// QUOTATIONS
router.get('/quotations', SALES_READ, validate({ query: quotationListQuery }), salesController.listQuotations)
router.post('/quotations', SALES_WRITE, validate({ body: createQuotationSchema }), salesController.createQuotation)
router.post('/quotations/calculate', SALES_WRITE, validate({ body: calculateQuotationItemSchema }), salesController.calculateQuotationItem)
router.get('/quotations/estimate', SALES_READ, validate({ query: estimateQuerySchema }), salesController.estimateItem)
router.post('/quotations/from-rfq/:rfqId', SALES_WRITE, validate({ params: rfqIdParams, body: emptyObject }), salesController.createQuotationFromRfq)
// What the customer receives (print / save as PDF): prices and terms, never internal costs
router.get('/quotations/:id/document', SALES_READ, validate({ params: idParams }), salesController.quotationDocument)
router.get('/quotations/:id', SALES_READ, validate({ params: idParams }), salesController.getQuotation)
router.put('/quotations/:id', SALES_WRITE, validate({ params: idParams, body: updateQuotationSchema }), salesController.updateQuotation)
router.post('/quotations/:id/send', SALES_WRITE, validate({ params: idParams, body: emptyObject }), salesController.sendQuotation)
router.post('/quotations/:id/accept', SALES_WRITE, validate({ params: idParams, body: emptyObject }), salesController.acceptQuotation)
router.post('/quotations/:id/reject', SALES_WRITE, validate({ params: idParams, body: rejectQuotationSchema }), salesController.rejectQuotation)
router.post('/quotations/:id/revise', SALES_WRITE, validate({ params: idParams, body: emptyObject }), salesController.reviseQuotation)
router.post('/quotations/:id/recost', SALES_WRITE, validate({ params: idParams, body: emptyObject }), salesController.recostQuotation)
router.post('/quotations/:id/items', SALES_WRITE, validate({ params: idParams, body: createQuotationItemSchema }), salesController.addQuotationItem)
router.put('/quotations/:id/items/:itemId', SALES_WRITE, validate({ params: quotationItemParams, body: updateQuotationItemSchema }), salesController.updateQuotationItem)
router.delete('/quotations/:id/items/:itemId', SALES_WRITE, validate({ params: quotationItemParams }), salesController.removeQuotationItem)

// COSTING SETTINGS (shop defaults: utilization, validity days, scrap, overhead, margin)
router.get('/costing-settings', SALES_READ, validate({ query: emptyObject }), salesController.getCostingSettings)
router.put('/costing-settings', SALES_WRITE, validate({ body: updateCostingSettingsSchema }), salesController.updateCostingSettings)
// Default terms printed on new quotations
router.get('/quote-terms', SALES_READ, salesController.getQuoteTerms)
router.put('/quote-terms', SALES_WRITE, validate({ body: quoteTermsSchema }), salesController.updateQuoteTerms)

// SALES ORDERS
router.get('/orders', STAFF, validate({ query: salesOrderListQuery }), salesController.listSalesOrders)
router.post('/orders', SALES_WRITE, validate({ body: createSalesOrderSchema }), salesController.createSalesOrder)
router.get('/orders/:id', SALES_READ, validate({ params: idParams }), salesController.getSalesOrder)
router.put('/orders/:id', SALES_WRITE, validate({ params: idParams, body: updateSalesOrderSchema }), salesController.updateSalesOrder)
router.post('/orders/:id/cancel', SALES_WRITE, validate({ params: idParams, body: emptyObject }), salesController.cancelSalesOrder)
router.post('/orders/:id/close', SALES_WRITE, validate({ params: idParams, body: emptyObject }), salesController.closeSalesOrder)
router.post('/orders/:id/items', SALES_WRITE, validate({ params: idParams, body: addSoItemSchema }), salesController.addSoItem)
router.delete('/orders/:id/items/:itemId', SALES_WRITE, validate({ params: soItemParams }), salesController.removeSoItem)

// COMPLAINTS
router.get('/complaints', COMPLAINT_READ, validate({ query: complaintListQuery }), salesController.listComplaints)
router.post('/complaints', COMPLAINT_READ, validate({ body: createComplaintSchema }), salesController.createComplaint)
router.get('/complaints/:id', COMPLAINT_READ, validate({ params: idParams }), salesController.getComplaint)
router.put('/complaints/:id', COMPLAINT_WRITE, validate({ params: idParams, body: updateComplaintSchema }), salesController.updateComplaint)
router.post('/complaints/:id/close', COMPLAINT_WRITE, validate({ params: idParams, body: emptyObject }), salesController.closeComplaint)

export default router

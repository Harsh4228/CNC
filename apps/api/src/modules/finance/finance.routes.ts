import { Router } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  soIdParams, arListQuery, recordPaymentSchema, costReportQuery, tallyExportSchema, noQuery,
  createShopCostSchema, updateShopCostSchema, shopCostIdParams, shopCalendarSchema,
  customerIdParams, creditBatchParams, applyCreditSchema, refundCreditSchema, cancelCreditMoveSchema,
  apListQuery, apGrnsQuery, apGrnLinesQuery, createVendorBillSchema, vendorPaymentSchema, cancelVendorBillSchema,
  vendorIdParams, applyVendorCreditSchema, refundVendorCreditSchema,
} from './finance.validation'
import { idParams } from '@/utils/validation'
import { payablesController as payables } from './controllers/payables.controller'
import { vendorCreditController as vendorCredit } from './controllers/vendorCredit.controller'
import { customerCreditController as credit } from './controllers/customerCredit.controller'
import { receivableController as receivable } from './controllers/receivable.controller'
import { costAnalysisController as costAnalysis } from './controllers/costAnalysis.controller'
import { tallyExportController as tallyExport } from './controllers/tallyExport.controller'
import { shopCostController as shopCost } from './controllers/shopCost.controller'

const router = Router()

// All finance data is cost-sensitive: finance.view to read, finance.edit to record payments
const financeStaff = requirePermission('finance.view')

router.get('/ar', financeStaff, validate({ query: arListQuery }), receivable.list)
router.get('/ar/ageing', financeStaff, validate({ query: noQuery }), receivable.getAgeing)
router.get('/ar/overdue', financeStaff, validate({ query: noQuery }), receivable.getOverdue)
router.get('/ar/summary', financeStaff, validate({ query: noQuery }), costAnalysis.getRevenueSummary)
router.post('/ar/payments', requirePermission('finance.edit'), validate({ body: recordPaymentSchema }), receivable.recordPayment)
// Credit customers have with us (a credit note issued after they paid): used on another invoice, or refunded
router.get('/ar/credits', financeStaff, validate({ query: noQuery }), credit.list)
router.post('/ar/credits/apply', requirePermission('finance.edit'), validate({ body: applyCreditSchema }), credit.apply)
router.post('/ar/credits/refund', requirePermission('finance.edit'), validate({ body: refundCreditSchema }), credit.refund)
router.post('/ar/credits/moves/:batchId/cancel', requirePermission('finance.edit'), validate({ params: creditBatchParams, body: cancelCreditMoveSchema }), credit.cancel)
router.get('/ar/credits/:customerId', financeStaff, validate({ params: customerIdParams, query: noQuery }), credit.get)

// Accounts payable: vendors' bills, payments to vendors, and what vendors owe us back after a debit note
const financeEditors = requirePermission('finance.edit')
router.get('/ap', financeStaff, validate({ query: apListQuery }), payables.list)
router.get('/ap/grns', financeStaff, validate({ query: apGrnsQuery }), payables.grns)
router.get('/ap/grn-lines', financeStaff, validate({ query: apGrnLinesQuery }), payables.grnLines)
router.post('/ap/bills', financeEditors, validate({ body: createVendorBillSchema }), payables.create)
router.get('/ap/bills/:id', financeStaff, validate({ params: idParams, query: noQuery }), payables.get)
router.post('/ap/bills/:id/payments', financeEditors, validate({ params: idParams, body: vendorPaymentSchema }), payables.pay)
router.post('/ap/bills/:id/cancel', financeEditors, validate({ params: idParams, body: cancelVendorBillSchema }), payables.cancel)
router.get('/ap/credits', financeStaff, validate({ query: noQuery }), vendorCredit.list)
router.post('/ap/credits/apply', financeEditors, validate({ body: applyVendorCreditSchema }), vendorCredit.apply)
router.post('/ap/credits/refund', financeEditors, validate({ body: refundVendorCreditSchema }), vendorCredit.refund)
router.post('/ap/credits/moves/:batchId/cancel', financeEditors, validate({ params: creditBatchParams, body: cancelCreditMoveSchema }), vendorCredit.cancel)
router.get('/ap/credits/:vendorId', financeStaff, validate({ params: vendorIdParams, query: noQuery }), vendorCredit.get)
// The Finance › Revenue Summary page (CostAnalysis.tsx) reads the revenue-summary shape from this path
router.get('/cost-analysis', financeStaff, validate({ query: noQuery }), costAnalysis.getRevenueSummary)
router.get('/cost-analysis/order/:soId', financeStaff, validate({ params: soIdParams }), costAnalysis.getForOrder)
router.get('/cost-analysis/report', financeStaff, validate({ query: costReportQuery }), costAnalysis.getReport)
router.post('/export/tally', requirePermission('finance.export'), validate({ body: tallyExportSchema }), tallyExport.exportXml)
router.get('/export/tally/ledgers', requirePermission('finance.export'), validate({ query: noQuery }), tallyExport.ledgers)

// Shop costs (salaries, rent, power…) → overhead per day / hour / minute and per machine hour.
// The summary is also read by the dashboard card and quotes (costing.view).
router.get('/shop-costs', financeStaff, validate({ query: noQuery }), shopCost.list)
router.get('/shop-costs/summary', requirePermission('finance.view', 'costing.view'), validate({ query: noQuery }), shopCost.summary)
router.post('/shop-costs', requirePermission('finance.edit'), validate({ body: createShopCostSchema }), shopCost.create)
router.put('/shop-costs/calendar', requirePermission('finance.edit'), validate({ body: shopCalendarSchema }), shopCost.updateCalendar)
router.put('/shop-costs/:id', requirePermission('finance.edit'), validate({ params: shopCostIdParams, body: updateShopCostSchema }), shopCost.update)
router.delete('/shop-costs/:id', requirePermission('finance.edit'), validate({ params: shopCostIdParams }), shopCost.remove)

export default router

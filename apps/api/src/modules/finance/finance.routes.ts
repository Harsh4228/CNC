import { Router } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  soIdParams, arListQuery, recordPaymentSchema, costReportQuery, tallyExportSchema, noQuery,
  createShopCostSchema, updateShopCostSchema, shopCostIdParams, shopCalendarSchema,
  customerIdParams, creditBatchParams, applyCreditSchema, refundCreditSchema, cancelCreditMoveSchema,
} from './finance.validation'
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

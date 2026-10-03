import { Router } from 'express'
import { financeController } from './finance.controller'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  soIdParams, arListQuery, recordPaymentSchema, costReportQuery, tallyExportSchema, noQuery,
} from './finance.validators'

const router = Router()

// All finance data is cost-sensitive: finance.view to read, finance.edit to record payments
const financeStaff = requirePermission('finance.view')

router.get('/ar', financeStaff, validate({ query: arListQuery }), financeController.getAccountsReceivable)
router.get('/ar/ageing', financeStaff, validate({ query: noQuery }), financeController.getReceivablesAgeing)
router.get('/ar/overdue', financeStaff, validate({ query: noQuery }), financeController.getOverdueInvoices)
router.get('/ar/summary', financeStaff, validate({ query: noQuery }), financeController.getRevenueSummary)
router.post('/ar/payments', requirePermission('finance.edit'), validate({ body: recordPaymentSchema }), financeController.recordPayment)
// The Finance › Revenue Summary page (CostAnalysis.tsx) reads the revenue-summary shape from this path
router.get('/cost-analysis', financeStaff, validate({ query: noQuery }), financeController.getRevenueSummary)
router.get('/cost-analysis/order/:soId', financeStaff, validate({ params: soIdParams }), financeController.getCostAnalysisForOrder)
router.get('/cost-analysis/report', financeStaff, validate({ query: costReportQuery }), financeController.getCostReport)
router.post('/export/tally', requirePermission('finance.export'), validate({ body: tallyExportSchema }), financeController.exportTally)

export default router

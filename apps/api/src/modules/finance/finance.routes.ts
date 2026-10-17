import { Router } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  soIdParams, arListQuery, recordPaymentSchema, costReportQuery, tallyExportSchema, noQuery,
} from './finance.validation'
import { receivableController as receivable } from './controllers/receivable.controller'
import { costAnalysisController as costAnalysis } from './controllers/costAnalysis.controller'
import { tallyExportController as tallyExport } from './controllers/tallyExport.controller'

const router = Router()

// All finance data is cost-sensitive: finance.view to read, finance.edit to record payments
const financeStaff = requirePermission('finance.view')

router.get('/ar', financeStaff, validate({ query: arListQuery }), receivable.list)
router.get('/ar/ageing', financeStaff, validate({ query: noQuery }), receivable.getAgeing)
router.get('/ar/overdue', financeStaff, validate({ query: noQuery }), receivable.getOverdue)
router.get('/ar/summary', financeStaff, validate({ query: noQuery }), costAnalysis.getRevenueSummary)
router.post('/ar/payments', requirePermission('finance.edit'), validate({ body: recordPaymentSchema }), receivable.recordPayment)
// The Finance › Revenue Summary page (CostAnalysis.tsx) reads the revenue-summary shape from this path
router.get('/cost-analysis', financeStaff, validate({ query: noQuery }), costAnalysis.getRevenueSummary)
router.get('/cost-analysis/order/:soId', financeStaff, validate({ params: soIdParams }), costAnalysis.getForOrder)
router.get('/cost-analysis/report', financeStaff, validate({ query: costReportQuery }), costAnalysis.getReport)
router.post('/export/tally', requirePermission('finance.export'), validate({ body: tallyExportSchema }), tallyExport.exportXml)

export default router

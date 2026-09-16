import { Router } from 'express'
import { financeController } from '../controllers/finance.controller'
import { requireAny } from '../middleware/rbac'

const router = Router()

router.get('/ar', requireAny('ADMIN', 'MANAGER', 'FINANCE'), financeController.getAccountsReceivable)
router.get('/ar/overdue', requireAny('ADMIN', 'MANAGER', 'FINANCE'), financeController.getOverdueInvoices)
router.get('/ar/summary', requireAny('ADMIN', 'MANAGER', 'FINANCE'), financeController.getRevenueSummary)
router.get('/ar/ageing', requireAny('ADMIN', 'MANAGER', 'FINANCE'), financeController.getAccountsReceivable)
router.post('/ar/payments', requireAny('ADMIN', 'MANAGER', 'FINANCE'), financeController.recordPayment)
router.get('/cost-analysis/order/:soId', requireAny('ADMIN', 'MANAGER', 'FINANCE'), financeController.getCostAnalysisForOrder)
router.get('/cost-analysis', requireAny('ADMIN', 'MANAGER', 'FINANCE'), financeController.getRevenueSummary)
router.get('/cost-analysis/report', requireAny('ADMIN', 'MANAGER', 'FINANCE'), financeController.getCostReport)
router.get('/revenue-summary', requireAny('ADMIN', 'MANAGER', 'FINANCE'), financeController.getRevenueSummary)
router.post('/export/tally', requireAny('ADMIN', 'FINANCE'), financeController.exportTally)
router.get('/export/:type', requireAny('ADMIN', 'FINANCE'), financeController.getRevenueSummary)

export default router

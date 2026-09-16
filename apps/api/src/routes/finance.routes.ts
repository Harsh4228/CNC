import { Router } from 'express'
import { financeController } from '../controllers/finance.controller'
import { requireAny } from '../middleware/rbac'

const router = Router()

router.get('/ar', requireAny('ADMIN', 'MANAGER', 'FINANCE'), financeController.getAccountsReceivable)
router.get('/ar/overdue', requireAny('ADMIN', 'MANAGER', 'FINANCE'), financeController.getOverdueInvoices)
router.get('/ar/summary', requireAny('ADMIN', 'MANAGER', 'FINANCE'), financeController.getRevenueSummary)
router.post('/ar/payments', requireAny('ADMIN', 'MANAGER', 'FINANCE'), financeController.recordPayment)
router.get('/cost-analysis', requireAny('ADMIN', 'MANAGER', 'FINANCE'), financeController.getCostReport)
router.get('/cost-analysis/order/:soId', requireAny('ADMIN', 'MANAGER', 'FINANCE'), financeController.getCostAnalysisForOrder)
router.get('/cost-analysis/report', requireAny('ADMIN', 'MANAGER', 'FINANCE'), financeController.getCostReport)
router.post('/export/tally', requireAny('ADMIN', 'FINANCE'), financeController.exportTally)

export default router

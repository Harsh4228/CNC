import { Router } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { oeeQuery, detailQuery, operatorShiftQuery, machineHourlyQuery, myShiftQuery } from './reports.validation'
import { oeeController as oee } from './controllers/oee.controller'
import { detailController as detail } from './controllers/detail.controller'
import { shiftReportController as shiftReport } from './controllers/shiftReport.controller'
import { productionTimeController, productionTimeQuery } from './productionTime'
import { manualTimeController, manualTasksQuery, manualTimeBody } from './manualTime'

const router = Router()

// Reports and their drill-downs: report viewers, and quality / production staff who read the same numbers
const viewer = requirePermission('reports.view', 'quality.view', 'production.view')

router.get('/oee', viewer, validate({ query: oeeQuery }), oee.report)

// GET /reports/detail?from=<ISO>&to=<ISO>&machineId&operatorId&jobCardId&woId&rejectsOnly&reason&downtimeReason&include
router.get('/detail', viewer, validate({ query: detailQuery }), detail.list)

// Operator shift report and machine hourly report (JSON, or format=xlsx for Excel)
// Operator time by item / lot / batch / piece / operator (job timers)
router.get('/production-time', viewer, validate({ query: productionTimeQuery }), productionTimeController.list)
// Fill an operator's time afterwards (panel not used): supervisors only
router.get('/manual-time/tasks', requirePermission('production.edit'), validate({ query: manualTasksQuery }), manualTimeController.tasks)
router.post('/manual-time', requirePermission('production.edit'), validate({ body: manualTimeBody }), manualTimeController.save)
router.get('/operator-shift', viewer, validate({ query: operatorShiftQuery }), shiftReport.operator)
// The operator's own report on the shop-floor screen (operators do not hold reports.view)
router.get('/my-shift', requirePermission('shopfloor.operate'), validate({ query: myShiftQuery }), shiftReport.mine)
router.get('/machine-hourly', viewer, validate({ query: machineHourlyQuery }), shiftReport.machine)

export default router

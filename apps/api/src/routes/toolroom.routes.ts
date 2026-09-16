import { Router } from 'express'
import { toolroomController } from '../controllers/toolroom.controller'
import { requireAny } from '../middleware/rbac'

const router = Router()

router.get('/tools', toolroomController.listTools)
router.post('/tools/:id/issue', requireAny('ADMIN', 'MANAGER'), toolroomController.issueTool)
router.post('/tools/:id/return', requireAny('ADMIN', 'MANAGER'), toolroomController.returnTool)
router.get('/tools/:id/usage-history', toolroomController.getToolUsageHistory)

router.get('/gauges', toolroomController.listGauges)
router.get('/gauges/overdue', toolroomController.getOverdueGauges)
router.get('/gauges/due-calibrations', toolroomController.getOverdueGauges)
router.post('/gauges/:id/issue', requireAny('ADMIN', 'MANAGER', 'QUALITY'), toolroomController.issueGauge)
router.post('/gauges/:id/return', requireAny('ADMIN', 'MANAGER', 'QUALITY'), toolroomController.returnGauge)
router.post('/gauges/:id/calibrate', requireAny('ADMIN', 'MANAGER', 'QUALITY'), toolroomController.calibrateGauge)
router.post('/gauges/:id/calibration', requireAny('ADMIN', 'MANAGER', 'QUALITY'), toolroomController.calibrateGauge)

router.get('/fixture-assets', toolroomController.listFixtureAssets)
router.post('/fixture-assets', requireAny('ADMIN', 'MANAGER'), toolroomController.createFixtureAsset)
router.put('/fixture-assets/:id', requireAny('ADMIN', 'MANAGER'), toolroomController.updateFixtureAsset)
router.post('/fixture-assets/:id/maintenance', requireAny('ADMIN', 'MANAGER'), toolroomController.addFixtureMaintenance)
// Aliases used by frontend
router.get('/fixtures', toolroomController.listFixtureAssets)
router.post('/fixtures', requireAny('ADMIN', 'MANAGER'), toolroomController.createFixtureAsset)
router.get('/fixtures/:id', toolroomController.getFixtureAsset)
router.put('/fixtures/:id', requireAny('ADMIN', 'MANAGER'), toolroomController.updateFixtureAsset)
router.delete('/fixtures/:id', requireAny('ADMIN', 'MANAGER'), toolroomController.deleteFixtureAsset)
router.post('/fixtures/:id/maintenance', requireAny('ADMIN', 'MANAGER'), toolroomController.addFixtureMaintenance)
// Tool issues (frontend uses /toolroom/issues as resource)
router.get('/issues', toolroomController.listToolIssues)
router.post('/issues', requireAny('ADMIN', 'MANAGER'), toolroomController.createToolIssue)
router.post('/issues/:id/return', requireAny('ADMIN', 'MANAGER'), toolroomController.returnToolIssue)
router.get('/gauge-issues', toolroomController.listGaugeIssues)
router.get('/calibration-logs', toolroomController.listCalibrationLogs)
// Operation tools (used by operator to see required tools for a routing operation)
router.get('/operations/:id/tools', toolroomController.getOperationTools)

export default router

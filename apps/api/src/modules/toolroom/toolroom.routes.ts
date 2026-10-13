import { Router } from 'express'
import { toolroomController } from './toolroom.controller'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, emptyObject,
  listToolsQuery, issueToolBody, returnToolBody, createToolIssueBody, returnToolIssueBody, listToolIssuesQuery,
  listGaugesQuery, issueGaugeBody, returnGaugeBody, calibrateGaugeBody, listGaugeIssuesQuery, listCalibrationLogsQuery,
  listFixturesQuery, createFixtureBody, updateFixtureBody, fixtureMaintenanceBody,
} from './toolroom.validators'

const router = Router()

const TOOLROOM = requirePermission('toolroom.edit')
const GAUGE_WRITERS = requirePermission('toolroom.gauges')
// Tool room screens (web: toolroom pages need toolroom.view) — the operator lookup below stays open to all staff
const TOOLROOM_READ = requirePermission('toolroom.view', 'toolroom.edit', 'toolroom.gauges')

// Tools
router.get('/tools', TOOLROOM_READ, validate({ query: listToolsQuery }), toolroomController.listTools)
router.post('/tools/:id/issue', TOOLROOM, validate({ params: idParams, body: issueToolBody }), toolroomController.issueTool)
router.post('/tools/:id/return', TOOLROOM, validate({ params: idParams, body: returnToolBody }), toolroomController.returnTool)
router.get('/tools/:id/usage-history', TOOLROOM_READ, validate({ params: idParams }), toolroomController.getToolUsageHistory)

// Gauges
router.get('/gauges', TOOLROOM_READ, validate({ query: listGaugesQuery }), toolroomController.listGauges)
router.get('/gauges/overdue', TOOLROOM_READ, validate({ query: emptyObject }), toolroomController.getOverdueGauges)
router.get('/gauges/due-calibrations', TOOLROOM_READ, validate({ query: emptyObject }), toolroomController.getDueCalibrations)
router.post('/gauges/:id/issue', GAUGE_WRITERS, validate({ params: idParams, body: issueGaugeBody }), toolroomController.issueGauge)
router.post('/gauges/:id/return', GAUGE_WRITERS, validate({ params: idParams, body: returnGaugeBody }), toolroomController.returnGauge)
router.post('/gauges/:id/calibrate', GAUGE_WRITERS, validate({ params: idParams, body: calibrateGaugeBody }), toolroomController.calibrateGauge)
router.post('/gauges/:id/calibration', GAUGE_WRITERS, validate({ params: idParams, body: calibrateGaugeBody }), toolroomController.calibrateGauge)

// Fixture assets
router.get('/fixture-assets', TOOLROOM_READ, validate({ query: listFixturesQuery }), toolroomController.listFixtureAssets)
router.post('/fixture-assets', TOOLROOM, validate({ body: createFixtureBody }), toolroomController.createFixtureAsset)
router.put('/fixture-assets/:id', TOOLROOM, validate({ params: idParams, body: updateFixtureBody }), toolroomController.updateFixtureAsset)
router.post('/fixture-assets/:id/maintenance', TOOLROOM, validate({ params: idParams, body: fixtureMaintenanceBody }), toolroomController.addFixtureMaintenance)
// Aliases used by frontend
router.get('/fixtures', TOOLROOM_READ, validate({ query: listFixturesQuery }), toolroomController.listFixtureAssets)
router.post('/fixtures', TOOLROOM, validate({ body: createFixtureBody }), toolroomController.createFixtureAsset)
router.get('/fixtures/:id', TOOLROOM_READ, validate({ params: idParams }), toolroomController.getFixtureAsset)
router.put('/fixtures/:id', TOOLROOM, validate({ params: idParams, body: updateFixtureBody }), toolroomController.updateFixtureAsset)
router.delete('/fixtures/:id', TOOLROOM, validate({ params: idParams }), toolroomController.deleteFixtureAsset)
router.post('/fixtures/:id/maintenance', TOOLROOM, validate({ params: idParams, body: fixtureMaintenanceBody }), toolroomController.addFixtureMaintenance)

// Tool issues (frontend uses /toolroom/issues as resource)
router.get('/issues', TOOLROOM_READ, validate({ query: listToolIssuesQuery }), toolroomController.listToolIssues)
router.post('/issues', TOOLROOM, validate({ body: createToolIssueBody }), toolroomController.createToolIssue)
router.post('/issues/:id/return', TOOLROOM, validate({ params: idParams, body: returnToolIssueBody }), toolroomController.returnToolIssue)
router.get('/gauge-issues', TOOLROOM_READ, validate({ query: listGaugeIssuesQuery }), toolroomController.listGaugeIssues)
router.get('/calibration-logs', TOOLROOM_READ, validate({ query: listCalibrationLogsQuery }), toolroomController.listCalibrationLogs)

// Operation tools (used by operator to see required tools for a routing operation)
router.get('/operations/:id/tools', requireInternal, validate({ params: idParams }), toolroomController.getOperationTools)

export default router

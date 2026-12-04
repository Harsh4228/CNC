import { Router } from 'express'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, emptyObject,
  toolingParams, receiveToolingBody, issueToolingBody, countToolingBody, scrapToolingBody, toolingSettingsBody,
  listToolsQuery, issueToolBody, returnToolBody, createToolIssueBody, returnToolIssueBody, listToolIssuesQuery,
  listGaugesQuery, issueGaugeBody, returnGaugeBody, calibrateGaugeBody, listGaugeIssuesQuery, listCalibrationLogsQuery,
  listFixturesQuery, createFixtureBody, updateFixtureBody, fixtureMaintenanceBody,
  listInsertIssuesQuery, returnInsertIssueBody, sendCalibrationBody,
} from './toolroom.validation'
import { toolController as tool } from './controllers/tool.controller'
import { toolingStockController as toolingStock } from './controllers/toolingStock.controller'
import { toolingUsageController as toolingUsage, usageQuery } from './toolingUsage'
import { insertIssueController as insertIssue } from './insertIssues'
import { toolingConsumptionController as consumption, consumptionQuery } from './toolingConsumption'
import { toolIssueController as toolIssue } from './controllers/toolIssue.controller'
import { gaugeController as gauge } from './controllers/gauge.controller'
import { gaugeIssueController as gaugeIssue } from './controllers/gaugeIssue.controller'
import { calibrationLogController as calibrationLog } from './controllers/calibrationLog.controller'
import { fixtureController as fixture } from './controllers/fixture.controller'

const router = Router()

const TOOLROOM = requirePermission('toolroom.edit')
const GAUGE_WRITERS = requirePermission('toolroom.gauges')
// Tool room screens (web: toolroom pages need toolroom.view) — the operator lookup below stays open to all staff
const TOOLROOM_READ = requirePermission('toolroom.view', 'toolroom.edit', 'toolroom.gauges')

// Tools
router.get('/tools', TOOLROOM_READ, validate({ query: listToolsQuery }), tool.list)
router.post('/tools/:id/issue', TOOLROOM, validate({ params: idParams, body: issueToolBody }), tool.issue)
router.post('/tools/:id/return', TOOLROOM, validate({ params: idParams, body: returnToolBody }), tool.return)
router.get('/tools/:id/usage-history', TOOLROOM_READ, validate({ params: idParams }), tool.getUsageHistory)

// Tooling stock: one list of tools and inserts, and every movement of them
// Insert issue register: who holds inserts, and the good / used ones handed back
router.get('/insert-issues', TOOLROOM_READ, validate({ query: listInsertIssuesQuery }), insertIssue.list)
router.post('/insert-issues/:id/return', TOOLROOM, validate({ params: idParams, body: returnInsertIssueBody }), insertIssue.return)
// Tooling usage: all movements, what is on the machines, the operators' changes (read only)
router.get('/usage/movements', TOOLROOM_READ, validate({ query: usageQuery }), toolingUsage.movements)
router.get('/usage/on-machines', TOOLROOM_READ, validate({ query: emptyObject }), toolingUsage.onMachines)
router.get('/usage/changes', TOOLROOM_READ, validate({ query: usageQuery }), toolingUsage.changes)
// Tooling consumption: every tool / insert used up with when, who, item, machine and cost (cost viewers only)
router.get('/consumption', TOOLROOM_READ, validate({ query: consumptionQuery }), consumption.list)
router.get('/stock', TOOLROOM_READ, validate({ query: emptyObject }), toolingStock.list)
router.get('/stock/:kind/:id/ledger', TOOLROOM_READ, validate({ params: toolingParams }), toolingStock.ledger)
router.post('/stock/:kind/:id/receive', TOOLROOM, validate({ params: toolingParams, body: receiveToolingBody }), toolingStock.receive)
router.post('/stock/:kind/:id/issue', TOOLROOM, validate({ params: toolingParams, body: issueToolingBody }), toolingStock.issue)
router.post('/stock/:kind/:id/count', TOOLROOM, validate({ params: toolingParams, body: countToolingBody }), toolingStock.count)
router.post('/stock/:kind/:id/scrap', TOOLROOM, validate({ params: toolingParams, body: scrapToolingBody }), toolingStock.scrap)
router.put('/stock/:kind/:id/settings', TOOLROOM, validate({ params: toolingParams, body: toolingSettingsBody }), toolingStock.settings)

// Gauges
router.get('/gauges', TOOLROOM_READ, validate({ query: listGaugesQuery }), gauge.list)
router.get('/gauges/overdue', TOOLROOM_READ, validate({ query: emptyObject }), gauge.getOverdue)
router.get('/gauges/due-calibrations', TOOLROOM_READ, validate({ query: emptyObject }), gauge.getDueCalibrations)
router.post('/gauges/:id/issue', GAUGE_WRITERS, validate({ params: idParams, body: issueGaugeBody }), gauge.issue)
router.post('/gauges/:id/return', GAUGE_WRITERS, validate({ params: idParams, body: returnGaugeBody }), gauge.return)
router.post('/gauges/:id/send-calibration', GAUGE_WRITERS, validate({ params: idParams, body: sendCalibrationBody }), gauge.sendForCalibration)
router.post('/gauges/:id/calibrate', GAUGE_WRITERS, validate({ params: idParams, body: calibrateGaugeBody }), gauge.calibrate)
router.post('/gauges/:id/calibration', GAUGE_WRITERS, validate({ params: idParams, body: calibrateGaugeBody }), gauge.calibrate)

// Fixture assets
router.get('/fixture-assets', TOOLROOM_READ, validate({ query: listFixturesQuery }), fixture.list)
router.post('/fixture-assets', TOOLROOM, validate({ body: createFixtureBody }), fixture.create)
router.put('/fixture-assets/:id', TOOLROOM, validate({ params: idParams, body: updateFixtureBody }), fixture.update)
router.post('/fixture-assets/:id/maintenance', TOOLROOM, validate({ params: idParams, body: fixtureMaintenanceBody }), fixture.addMaintenance)
// Aliases used by frontend
router.get('/fixtures', TOOLROOM_READ, validate({ query: listFixturesQuery }), fixture.list)
router.post('/fixtures', TOOLROOM, validate({ body: createFixtureBody }), fixture.create)
router.get('/fixtures/:id', TOOLROOM_READ, validate({ params: idParams }), fixture.get)
router.put('/fixtures/:id', TOOLROOM, validate({ params: idParams, body: updateFixtureBody }), fixture.update)
router.delete('/fixtures/:id', TOOLROOM, validate({ params: idParams }), fixture.remove)
router.post('/fixtures/:id/maintenance', TOOLROOM, validate({ params: idParams, body: fixtureMaintenanceBody }), fixture.addMaintenance)

// Tool issues (frontend uses /toolroom/issues as resource)
router.get('/issues', TOOLROOM_READ, validate({ query: listToolIssuesQuery }), toolIssue.list)
router.post('/issues', TOOLROOM, validate({ body: createToolIssueBody }), toolIssue.create)
router.post('/issues/:id/return', TOOLROOM, validate({ params: idParams, body: returnToolIssueBody }), toolIssue.return)
router.get('/gauge-issues', TOOLROOM_READ, validate({ query: listGaugeIssuesQuery }), gaugeIssue.list)
router.get('/calibration-logs', TOOLROOM_READ, validate({ query: listCalibrationLogsQuery }), calibrationLog.list)

// Operation tools (used by operator to see required tools for a routing operation)
router.get('/operations/:id/tools', requireInternal, validate({ params: idParams }), tool.getOperationTools)

export default router

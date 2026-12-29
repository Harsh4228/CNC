// Quality Desk: Stock Check (items, lots, reject pieces from a lot) and Production Check (batches, pieces by setup,
// readings, results). Mounted under /quality (staff only).
import { Router } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, itemIdParams, stockItemsQuery, lotPiecesBody, lotRestoreBody, lotReworkBody, lotColumnQuery, lotReadingsBody, lotHoldBody, batchListQuery, setupParams, columnQuery, readingsBody, changeBody,
} from './qcDesk.validation'
import { emptyObject } from '@/utils/validation'
import { qcDeskController as desk } from './controllers/qcDesk.controller'

const router = Router()

const QA = requirePermission('quality.edit')
/** Looked at by quality, production and the shop floor */
const view = requirePermission('quality.view', 'production.view', 'shopfloor.view')

// Stock Check
router.get('/desk/stock/items', view, validate({ query: stockItemsQuery }), desk.items)
router.get('/desk/stock/items/:itemId/lots', view, validate({ params: itemIdParams }), desk.lots)
router.get('/desk/stock/lots/:id/sheet', view, validate({ params: idParams }), desk.lotSheet)
router.get('/desk/stock/lots/:id/column', view, validate({ params: idParams, query: lotColumnQuery }), desk.lotColumn)
router.get('/desk/stock/pieces/:id', view, validate({ params: idParams }), desk.lotPiece)
router.post('/desk/stock/readings', QA, validate({ body: lotReadingsBody }), desk.lotReadings)
router.post('/desk/stock/pieces/reject', QA, validate({ body: lotPiecesBody }), desk.rejectPieces)
router.post('/desk/stock/pieces/restore', QA, validate({ body: lotRestoreBody }), desk.restorePieces)
router.post('/desk/stock/pieces/rework', QA, validate({ body: lotReworkBody }), desk.reworkPieces)
router.get('/desk/production/pieces/:id/journey', view, validate({ params: idParams }), desk.journey)
router.post('/desk/stock/lots/:id/hold', QA, validate({ params: idParams, body: lotHoldBody }), desk.hold)
router.post('/desk/stock/lots/:id/release', QA, validate({ params: idParams, body: emptyObject }), desk.release)

// Production Check
router.get('/desk/production/batches', view, validate({ query: batchListQuery }), desk.batches)
router.get('/desk/production/lots/:id/grid', view, validate({ params: idParams }), desk.grid)
router.get('/desk/production/lots/:id/column', view, validate({ params: idParams, query: columnQuery }), desk.column)
router.get('/desk/production/pieces/:id/setups/:jobCardId', view, validate({ params: setupParams }), desk.setup)
router.post('/desk/production/readings', QA, validate({ body: readingsBody }), desk.readings)
router.post('/desk/production/change', QA, validate({ body: changeBody }), desk.change)

export default router

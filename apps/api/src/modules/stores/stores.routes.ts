import { Router } from 'express'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, materialIdParams, jobCardIdParams, stockQuery, lotListQuery, lotStatusSchema, adjustStockSchema,
  lotPiecesQuery, ledgerQuery, issueListQuery, issueMaterialSchema, returnMaterialSchema, emptyBody, noQuery,
} from './stores.validation'
import { stockController as stock } from './controllers/stock.controller'
import { lotController as lot } from './controllers/lot.controller'
import { pieceController as piece } from './controllers/piece.controller'
import { ledgerController as ledger } from './controllers/ledger.controller'
import { issueController as issue } from './controllers/issue.controller'

const router = Router()

// Reads: any internal staff role (previously any authenticated user, incl. CUSTOMER portal accounts)
const staff = requireInternal
const storeKeepers = requirePermission('stores.edit')

// Stock overview (paginated, with material join)
router.get('/stock', staff, validate({ query: stockQuery }), stock.list)
router.get('/stock/:materialId/lots', staff, validate({ params: materialIdParams }), stock.materialLots)
router.get('/low-stock', staff, validate({ query: noQuery }), stock.lowStock)

// Material lots
router.get('/lots', staff, validate({ query: lotListQuery }), lot.list)
router.get('/lots/:id', staff, validate({ params: idParams }), lot.get)
router.put('/lots/:id/status', storeKeepers, validate({ params: idParams, body: lotStatusSchema }), lot.updateStatus)
router.post('/lots/:id/adjust', storeKeepers, validate({ params: idParams, body: adjustStockSchema }), lot.adjust)

// Piece-level traceability
router.post('/lots/:id/generate-pieces', storeKeepers, validate({ params: idParams, body: emptyBody }), piece.generate)
router.get('/lots/:id/pieces', staff, validate({ params: idParams, query: lotPiecesQuery }), piece.listByLot)
router.get('/job-cards/:jobCardId/pieces', staff, validate({ params: jobCardIdParams }), piece.listByJobCard)

// Stock ledger / transaction history
router.get('/ledger', staff, validate({ query: ledgerQuery }), ledger.list)

// Material issuance
router.get('/issuance', staff, validate({ query: issueListQuery }), issue.list)
router.post('/issuance', requirePermission('stores.issue'), validate({ body: issueMaterialSchema }), issue.create)
router.post('/returns', storeKeepers, validate({ body: returnMaterialSchema }), issue.returnMaterial)
router.get('/issuance/by-job/:jobCardId', staff, validate({ params: jobCardIdParams }), issue.listByJobCard)

export default router

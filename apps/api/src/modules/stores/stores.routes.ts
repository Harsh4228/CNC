import { Router } from 'express'
import { storesController } from './stores.controller'
import { requireAny } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, materialIdParams, jobCardIdParams, stockQuery, lotListQuery, lotStatusSchema, adjustStockSchema,
  lotPiecesQuery, ledgerQuery, issueListQuery, issueMaterialSchema, returnMaterialSchema, emptyBody, noQuery,
} from './stores.validators'

const router = Router()

// Reads: any internal staff role (previously any authenticated user, incl. CUSTOMER portal accounts)
const staff = requireAny('ADMIN', 'MANAGER', 'OPERATOR', 'QUALITY', 'STORE_KEEPER', 'FINANCE', 'HR', 'SAFETY')
const storeKeepers = requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER')

// Stock overview (paginated, with material join)
router.get('/stock', staff, validate({ query: stockQuery }), storesController.getCurrentStock)
router.get('/stock/:materialId/lots', staff, validate({ params: materialIdParams }), storesController.getMaterialLots)
router.get('/low-stock', staff, validate({ query: noQuery }), storesController.getLowStockMaterials)

// Material lots
router.get('/lots', staff, validate({ query: lotListQuery }), storesController.listMaterialLots)
router.get('/lots/:id', staff, validate({ params: idParams }), storesController.getLot)
router.put('/lots/:id/status', storeKeepers, validate({ params: idParams, body: lotStatusSchema }), storesController.updateLotStatus)
router.post('/lots/:id/adjust', storeKeepers, validate({ params: idParams, body: adjustStockSchema }), storesController.adjustStock)

// Piece-level traceability
router.post('/lots/:id/generate-pieces', storeKeepers, validate({ params: idParams, body: emptyBody }), storesController.generateLotPieces)
router.get('/lots/:id/pieces', staff, validate({ params: idParams, query: lotPiecesQuery }), storesController.getLotPieces)
router.get('/job-cards/:jobCardId/pieces', staff, validate({ params: jobCardIdParams }), storesController.getJobCardPieces)

// Stock ledger / transaction history
router.get('/ledger', staff, validate({ query: ledgerQuery }), storesController.getStockLedger)

// Material issuance
router.get('/issuance', staff, validate({ query: issueListQuery }), storesController.listMaterialIssues)
router.post('/issuance', requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER', 'OPERATOR'), validate({ body: issueMaterialSchema }), storesController.issueMaterial)
router.post('/returns', storeKeepers, validate({ body: returnMaterialSchema }), storesController.returnMaterial)
router.get('/issuance/by-job/:jobCardId', staff, validate({ params: jobCardIdParams }), storesController.getIssuesByJobCard)

export default router

import { Router } from 'express'
import { storesController } from '../controllers/stores.controller'
import { requireAny } from '../middleware/rbac'

const router = Router()

// Stock overview (paginated, with material join)
router.get('/stock', storesController.getCurrentStock)
router.get('/stock/:materialId/lots', storesController.getMaterialLots)
router.get('/low-stock', storesController.getLowStockMaterials)

// Material lots
router.get('/lots', storesController.listMaterialLots)
router.get('/lots/:id', storesController.getLot)
router.put('/lots/:id/status', requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER'), storesController.updateLotStatus)
router.post('/lots/:id/adjust', requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER'), storesController.adjustStock)

// Piece-level traceability
router.post('/lots/:id/generate-pieces', requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER'), storesController.generateLotPieces)
router.get('/lots/:id/pieces', storesController.getLotPieces)
router.get('/job-cards/:jobCardId/pieces', storesController.getJobCardPieces)

// Stock ledger / transaction history
router.get('/ledger', storesController.getStockLedger)

// Material issuance
router.get('/issuance', storesController.listMaterialIssues)
router.post('/issuance', requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER', 'OPERATOR'), storesController.issueMaterial)
router.post('/returns', requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER'), storesController.returnMaterial)
router.get('/issuance/by-job/:jobCardId', storesController.getIssuesByJobCard)

export default router

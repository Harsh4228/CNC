import { Router } from 'express'
import { procurementController } from '../controllers/procurement.controller'
import { requireAny } from '../middleware/rbac'

const router = Router()

// ─── PURCHASE ORDERS ─────────────────────────────────────────────────────────

router.get('/purchase-orders', procurementController.listPurchaseOrders)
router.post('/purchase-orders', requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER'), procurementController.createPurchaseOrder)
router.get('/purchase-orders/:id', procurementController.getPurchaseOrder)
router.put('/purchase-orders/:id', requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER'), procurementController.updatePurchaseOrder)

// Line item management (DRAFT only)
router.post('/purchase-orders/:id/items', requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER'), procurementController.addPoItem)
router.delete('/purchase-orders/:id/items/:itemId', requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER'), procurementController.removePoItem)

// Status transitions
router.post('/purchase-orders/:id/send', requireAny('ADMIN', 'MANAGER'), procurementController.sendPurchaseOrder)
router.post('/purchase-orders/:id/cancel', requireAny('ADMIN', 'MANAGER'), procurementController.cancelPurchaseOrder)
router.post('/purchase-orders/:id/close', requireAny('ADMIN', 'MANAGER'), procurementController.closePurchaseOrder)
router.post('/purchase-orders/:id/receive', requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER'), procurementController.receivePurchaseOrder)

// ─── GOODS RECEIPTS ───────────────────────────────────────────────────────────

router.get('/grn', procurementController.listGrns)
router.get('/grn/:id', procurementController.getGrn)

// ─── VENDOR ANALYTICS ────────────────────────────────────────────────────────

router.get('/vendors/:id/po-history', procurementController.getVendorPoHistory)
router.get('/vendors/:id/performance', procurementController.getVendorPerformance)

export default router

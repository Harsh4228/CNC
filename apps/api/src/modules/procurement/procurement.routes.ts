import { Router } from 'express'
import { procurementController } from './procurement.controller'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, poItemParams, poListQuery, createPoSchema, updatePoSchema, poItemSchema,
  receivePoSchema, grnListQuery, emptyBody,
} from './procurement.validators'

const router = Router()

// Reads expose purchase prices → procurement staff + finance only (previously any authenticated user)
const readers = requirePermission('procurement.view')
const editors = requirePermission('procurement.edit')
const approvers = requirePermission('procurement.approve')

// ─── PURCHASE ORDERS ─────────────────────────────────────────────────────────

router.get('/purchase-orders', readers, validate({ query: poListQuery }), procurementController.listPurchaseOrders)
router.post('/purchase-orders', editors, validate({ body: createPoSchema }), procurementController.createPurchaseOrder)
router.get('/purchase-orders/:id', readers, validate({ params: idParams }), procurementController.getPurchaseOrder)
router.put('/purchase-orders/:id', editors, validate({ params: idParams, body: updatePoSchema }), procurementController.updatePurchaseOrder)

// Line item management (DRAFT only)
router.post('/purchase-orders/:id/items', editors, validate({ params: idParams, body: poItemSchema }), procurementController.addPoItem)
router.delete('/purchase-orders/:id/items/:itemId', editors, validate({ params: poItemParams }), procurementController.removePoItem)

// Status transitions
router.post('/purchase-orders/:id/send', approvers, validate({ params: idParams, body: emptyBody }), procurementController.sendPurchaseOrder)
router.post('/purchase-orders/:id/cancel', approvers, validate({ params: idParams, body: emptyBody }), procurementController.cancelPurchaseOrder)
router.post('/purchase-orders/:id/close', approvers, validate({ params: idParams, body: emptyBody }), procurementController.closePurchaseOrder)
router.post('/purchase-orders/:id/receive', editors, validate({ params: idParams, body: receivePoSchema }), procurementController.receivePurchaseOrder)

// ─── GOODS RECEIPTS ───────────────────────────────────────────────────────────

router.get('/grn', readers, validate({ query: grnListQuery }), procurementController.listGrns)
router.get('/grn/:id', readers, validate({ params: idParams }), procurementController.getGrn)

// ─── VENDOR ANALYTICS ────────────────────────────────────────────────────────

router.get('/vendors/:id/po-history', readers, validate({ params: idParams }), procurementController.getVendorPoHistory)
router.get('/vendors/:id/performance', readers, validate({ params: idParams }), procurementController.getVendorPerformance)

export default router

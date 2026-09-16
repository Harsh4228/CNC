import { Router } from 'express'
import { salesController } from '../controllers/sales.controller'
import { requireAny } from '../middleware/rbac'

const router = Router()

// RFQ
router.get('/rfq', salesController.listRfqs)
router.post('/rfq', requireAny('ADMIN', 'MANAGER'), salesController.createRfq)
router.get('/rfq/:id', salesController.getRfq)
router.put('/rfq/:id', requireAny('ADMIN', 'MANAGER'), salesController.updateRfq)
router.post('/rfq/:id/items', requireAny('ADMIN', 'MANAGER'), salesController.addRfqItems)
router.delete('/rfq/:id/items/:itemId', requireAny('ADMIN', 'MANAGER'), salesController.removeRfqItem)

// QUOTATIONS
router.get('/quotations', salesController.listQuotations)
router.post('/quotations', requireAny('ADMIN', 'MANAGER'), salesController.createQuotation)
router.post('/quotations/from-rfq/:rfqId', requireAny('ADMIN', 'MANAGER'), salesController.createQuotationFromRfq)
router.get('/quotations/:id', salesController.getQuotation)
router.put('/quotations/:id', requireAny('ADMIN', 'MANAGER'), salesController.updateQuotation)
router.post('/quotations/:id/send', requireAny('ADMIN', 'MANAGER'), salesController.sendQuotation)
router.post('/quotations/:id/accept', requireAny('ADMIN', 'MANAGER'), salesController.acceptQuotation)
router.post('/quotations/:id/reject', requireAny('ADMIN', 'MANAGER'), salesController.rejectQuotation)
router.post('/quotations/:id/items', requireAny('ADMIN', 'MANAGER'), salesController.addQuotationItem)
router.put('/quotations/:id/items/:itemId', requireAny('ADMIN', 'MANAGER'), salesController.updateQuotationItem)
router.delete('/quotations/:id/items/:itemId', requireAny('ADMIN', 'MANAGER'), salesController.removeQuotationItem)

// SALES ORDERS
router.get('/orders', salesController.listSalesOrders)
router.post('/orders', requireAny('ADMIN', 'MANAGER'), salesController.createSalesOrder)
router.get('/orders/:id', salesController.getSalesOrder)
router.put('/orders/:id', requireAny('ADMIN', 'MANAGER'), salesController.updateSalesOrder)
router.post('/orders/:id/cancel', requireAny('ADMIN', 'MANAGER'), salesController.cancelSalesOrder)
router.post('/orders/:id/close', requireAny('ADMIN', 'MANAGER'), salesController.closeSalesOrder)
router.post('/orders/:id/items', requireAny('ADMIN', 'MANAGER'), salesController.addSoItem)
router.delete('/orders/:id/items/:itemId', requireAny('ADMIN', 'MANAGER'), salesController.removeSoItem)

// COMPLAINTS
router.get('/complaints', salesController.listComplaints)
router.post('/complaints', salesController.createComplaint)
router.get('/complaints/:id', salesController.getComplaint)
router.put('/complaints/:id', requireAny('ADMIN', 'MANAGER', 'QUALITY'), salesController.updateComplaint)
router.post('/complaints/:id/close', requireAny('ADMIN', 'MANAGER', 'QUALITY'), salesController.closeComplaint)

export default router

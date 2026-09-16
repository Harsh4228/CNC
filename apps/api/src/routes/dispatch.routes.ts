import { Router } from 'express'
import { dispatchController } from '../controllers/dispatch.controller'
import { requireAny } from '../middleware/rbac'

const router = Router()

router.get('/finished-goods', dispatchController.listFinishedGoods)
router.post('/finished-goods', requireAny('ADMIN', 'MANAGER', 'QUALITY'), dispatchController.createFinishedGoods)
router.get('/finished-goods/:id', dispatchController.getFinishedGood)
router.post('/finished-goods/:id/hold', requireAny('ADMIN', 'MANAGER'), dispatchController.holdFinishedGood)
router.post('/finished-goods/:id/release', requireAny('ADMIN', 'MANAGER'), dispatchController.releaseFinishedGood)

router.get('/dispatch-notes', dispatchController.listDispatchNotes)
router.post('/dispatch-notes', requireAny('ADMIN', 'MANAGER'), dispatchController.createDispatchNote)
router.get('/dispatch-notes/:id', dispatchController.getDispatchNote)
router.put('/dispatch-notes/:id', requireAny('ADMIN', 'MANAGER'), dispatchController.updateDispatchNote)
router.post('/dispatch-notes/:id/dispatch', requireAny('ADMIN', 'MANAGER'), dispatchController.dispatch)
// Aliases used by frontend
router.get('/notes', dispatchController.listDispatchNotes)
router.post('/notes', requireAny('ADMIN', 'MANAGER'), dispatchController.createDispatchNote)
router.get('/notes/:id', dispatchController.getDispatchNote)
router.put('/notes/:id', requireAny('ADMIN', 'MANAGER'), dispatchController.updateDispatchNote)
router.post('/notes/:id/dispatch', requireAny('ADMIN', 'MANAGER'), dispatchController.dispatch)
router.post('/notes/:id/deliver', requireAny('ADMIN', 'MANAGER'), dispatchController.dispatch)

router.post('/invoices', requireAny('ADMIN', 'MANAGER', 'FINANCE'), dispatchController.createInvoice)
router.get('/invoices', dispatchController.listInvoices)
router.post('/invoices/payments', requireAny('ADMIN', 'MANAGER', 'FINANCE'), dispatchController.recordPayment)
router.get('/invoices/:id', dispatchController.getInvoice)
router.put('/invoices/:id', requireAny('ADMIN', 'MANAGER', 'FINANCE'), dispatchController.updateInvoice)
router.post('/invoices/:id/send', requireAny('ADMIN', 'MANAGER', 'FINANCE'), dispatchController.sendInvoice)
router.post('/invoices/:id/cancel', requireAny('ADMIN', 'MANAGER', 'FINANCE'), dispatchController.cancelInvoice)
router.post('/invoices/:id/record-payment', requireAny('ADMIN', 'MANAGER', 'FINANCE'), dispatchController.recordPayment)

export default router

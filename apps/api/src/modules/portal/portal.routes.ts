import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { authController as auth } from './controllers/auth.controller'
import { orderController as order } from './controllers/order.controller'
import { invoiceController as invoice } from './controllers/invoice.controller'
import { complaintController as complaint } from './controllers/complaint.controller'
import { authenticate } from '@/middleware/auth'
import { requireAny } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { portalAuthSchema, portalQuery, portalComplaintSchema, soParams } from './portal.validation'

const router = Router()

// /portal is mounted without the global authenticate middleware, so it is applied here.
// Only CUSTOMER users (and ADMIN, for preview with ?customerId=) may use the portal.
const PORTAL_USER = [authenticate, requireAny('CUSTOMER', 'ADMIN')]

// Brute-force protection for the access-token login
const portalAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many attempts, please try again in 15 minutes' },
})

router.post('/auth', portalAuthLimiter, validate({ body: portalAuthSchema }), auth.authenticate)
router.get('/orders', ...PORTAL_USER, validate({ query: portalQuery }), order.getOrders)
router.get('/orders/:soId', ...PORTAL_USER, validate({ params: soParams, query: portalQuery }), order.getOrderDetails)
router.get('/orders/:soId/tracking', ...PORTAL_USER, validate({ params: soParams, query: portalQuery }), order.getOrderTracking)
router.get('/invoices', ...PORTAL_USER, validate({ query: portalQuery }), invoice.getInvoices)
router.post('/complaints', ...PORTAL_USER, validate({ query: portalQuery, body: portalComplaintSchema }), complaint.raiseComplaint)

export default router

import { Router } from 'express'
import { authenticate } from '../middleware/auth'

import authRoutes from './auth.routes'
import masterRoutes from './master.routes'
import engineeringRoutes from './engineering.routes'
import salesRoutes from './sales.routes'
import procurementRoutes from './procurement.routes'
import storesRoutes from './stores.routes'
import productionRoutes from './production.routes'
import shopfloorRoutes from './shopfloor.routes'
import qualityRoutes from './quality.routes'
import toolroomRoutes from './toolroom.routes'
import maintenanceRoutes from './maintenance.routes'
import dispatchRoutes from './dispatch.routes'
import financeRoutes from './finance.routes'
import hrRoutes from './hr.routes'
import safetyRoutes from './safety.routes'
import dashboardRoutes from './dashboard.routes'
import notificationsRoutes from './notifications.routes'
import portalRoutes from './portal.routes'
import adminRoutes from './admin.routes'

const router = Router()

// Health check
router.get('/health', (_req, res) => {
  res.json({ success: true, data: { status: 'ok', timestamp: new Date().toISOString() } })
})

// Auth (no authenticate middleware on auth itself)
router.use('/auth', authRoutes)

// All protected routes
router.use('/master', authenticate, masterRoutes)
router.use('/engineering', authenticate, engineeringRoutes)
router.use('/sales', authenticate, salesRoutes)
router.use('/procurement', authenticate, procurementRoutes)
router.use('/stores', authenticate, storesRoutes)
router.use('/production', authenticate, productionRoutes)
router.use('/shopfloor', authenticate, shopfloorRoutes)
router.use('/quality', authenticate, qualityRoutes)
router.use('/toolroom', authenticate, toolroomRoutes)
router.use('/maintenance', authenticate, maintenanceRoutes)
router.use('/dispatch', authenticate, dispatchRoutes)
router.use('/finance', authenticate, financeRoutes)
router.use('/hr', authenticate, hrRoutes)
router.use('/safety', authenticate, safetyRoutes)
router.use('/dashboard', authenticate, dashboardRoutes)
router.use('/notifications', authenticate, notificationsRoutes)

// Customer portal (has its own auth)
router.use('/portal', portalRoutes)

// Admin management
router.use('/admin', authenticate, adminRoutes)

export default router

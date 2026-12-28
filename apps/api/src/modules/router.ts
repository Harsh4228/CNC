import { Router } from 'express'
import { authenticate } from '@/middleware/auth'
import { requireInternal } from '@/middleware/rbac'
import { tableQueryRouteGuard } from '@/middleware/tableQueryRoutes'

import authRoutes from './auth/auth.routes'
import masterRoutes from './master/master.routes'
import engineeringRoutes from './engineering/engineering.routes'
import ballooningRoutes from './ballooning/ballooning.routes'
import tagsRoutes from './tags/tags.routes'
import camRoutes from './cam/cam.routes'
import camToolRoutes from './cam/camTools.routes'
import camFixtureRoutes from './cam/camFixtures.routes'
import camMachineRoutes from './cam/camMachines.routes'
import camSetupRoutes from './cam/camSetups.routes'
import camListRoutes from './cam/camLists.routes'
import salesRoutes from './sales/sales.routes'
import procurementRoutes from './procurement/procurement.routes'
import storesRoutes from './stores/stores.routes'
import scrapRoutes from './scrap/scrap.routes'
import productionRoutes from './production/production.routes'
import shopfloorRoutes from './shopfloor/shopfloor.routes'
import qualityRoutes from './quality/quality.routes'
import pieceInspectionRoutes from './quality/pieceInspection.routes'
import pieceDecisionRoutes from './quality/pieceDecision.routes'
import qcDeskRoutes from './quality/qcDesk.routes'
import toolroomRoutes from './toolroom/toolroom.routes'
import maintenanceRoutes from './maintenance/maintenance.routes'
import dispatchRoutes from './dispatch/dispatch.routes'
import financeRoutes from './finance/finance.routes'
import hrRoutes from './hr/hr.routes'
import safetyRoutes from './safety/safety.routes'
import dashboardRoutes from './dashboard/dashboard.routes'
import notificationsRoutes from './notifications/notifications.routes'
import portalRoutes from './portal/portal.routes'
import adminRoutes from './admin/admin.routes'
import accessRoutes from './access/access.routes'
import reportsRoutes from './reports/reports.routes'
import searchRoutes from './search/search.routes'
import platformRoutes from '@/platform/platform.routes'
import { connectorRoutes, machineConnectRoutes } from './machineConnect/machineConnect.routes'
import machineStateRoutes from './machineState/machineState.routes'
import { staffRoutes as chatQuotesStaffRoutes, peerRoutes as chatLinkPeerRoutes } from './chatQuotes/chatQuotes.routes'
import chatFilesRoutes from './chatQuotes/chatFiles.routes'
import { tenantContext, requireModule } from '@/platform/tenantMiddleware'
import { announceChanges } from '@/middleware/liveChanges'
import { loadCompanyClock } from '@/services/companyClock'

const router = Router()

// Health check
router.get('/health', (_req, res) => {
  res.json({ success: true, data: { status: 'ok', timestamp: new Date().toISOString() } })
})

// Platform: company sign-up (public) and the super admin panel — not inside any company
router.use('/platform', platformRoutes)

// Drawings and quotation PDFs straight between the CellMate app and the MES: the signed ticket names the company
router.use('/chat-files', chatFilesRoutes)

// Everything below belongs to one company: its database, files, live events and modules (platform/context.ts)
router.use(tenantContext)
// The company's own time zone (Admin → Settings), for every date / shift / month boundary below
router.use(loadCompanyClock)
// Everything live: every successful change is announced to the company's open screens (middleware/liveChanges)
router.use(announceChanges)

// Auth (no authenticate middleware on auth itself)
router.use('/auth', authRoutes)

// The SpindleIQ Connector on a shop PC: no user login — it proves its machine with that machine's key
router.use('/connector', connectorRoutes)

// The company's CellMate chat server: no user login — every call is signed with the link key (docs/chat-quotes.md)
router.use('/chat-link', requireModule('chat_quotes'), chatLinkPeerRoutes)

// Staff-only modules: authenticated AND not a CUSTOMER login. Customers only ever reach /portal.
const staff = [authenticate, requireInternal, tableQueryRouteGuard]

// Roles & permissions (Admin → Roles & Permissions)
router.use('/access', ...staff, accessRoutes)
router.use('/master', ...staff, masterRoutes)
router.use('/engineering', ...staff, engineeringRoutes)
router.use('/ballooning', ...staff, ballooningRoutes)
router.use('/tags', ...staff, tagsRoutes)
router.use('/cam/tool-library', ...staff, camToolRoutes)
router.use('/cam/fixtures', ...staff, camFixtureRoutes)
router.use('/cam/machines', ...staff, camMachineRoutes)
router.use('/cam/setups', ...staff, camSetupRoutes)
router.use('/cam/operation-lists', ...staff, camListRoutes)
router.use('/cam', ...staff, camRoutes)
router.use('/sales', ...staff, salesRoutes)
// Chat quotations: the CellMate connection and the quote requests sent from chat
router.use('/chat-quotes', ...staff, chatQuotesStaffRoutes)
router.use('/procurement', ...staff, procurementRoutes)
router.use('/stores', ...staff, storesRoutes)
router.use('/scrap', ...staff, scrapRoutes)
router.use('/production', ...staff, productionRoutes)
router.use('/shopfloor', ...staff, shopfloorRoutes)
// Machine connection: connector keys per machine, live machine state (modules/machineConnect)
router.use('/machine-connect', ...staff, machineConnectRoutes)
// Machine connection module: state history, part count check, limits, stop reasons (docs/machine-rules.md)
router.use('/machine-connect', ...staff, requireModule('machine_connect'), machineStateRoutes)
router.use('/quality', ...staff, qualityRoutes)
router.use('/quality', ...staff, pieceInspectionRoutes)
router.use('/quality', ...staff, pieceDecisionRoutes)
router.use('/quality', ...staff, qcDeskRoutes)
router.use('/toolroom', ...staff, toolroomRoutes)
router.use('/maintenance', ...staff, maintenanceRoutes)
router.use('/dispatch', ...staff, dispatchRoutes)
router.use('/finance', ...staff, financeRoutes)
router.use('/hr', ...staff, hrRoutes)
router.use('/safety', ...staff, safetyRoutes)
router.use('/dashboard', ...staff, dashboardRoutes)
// Reports: OEE per machine-day and drill-down to the entries behind every number
router.use('/reports', ...staff, reportsRoutes)
router.use('/notifications', ...staff, notificationsRoutes)
// Top bar search (Ctrl+K): any record by number, code or name, limited to what the role may open
router.use('/search', ...staff, searchRoutes)

// Customer portal (has its own auth)
router.use('/portal', requireModule('portal'), portalRoutes)

// Admin management
router.use('/admin', ...staff, adminRoutes)

export default router

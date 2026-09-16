import { createBrowserRouter, Navigate } from 'react-router-dom'
import { Suspense, lazy } from 'react'
import { RootLayout } from '@/layouts/RootLayout'
import { AuthLayout } from '@/layouts/AuthLayout'
import { AppLayout } from '@/layouts/AppLayout'
import { OperatorLayout } from '@/layouts/OperatorLayout'
import { PortalLayout } from '@/layouts/PortalLayout'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { ProtectedRoute } from '@/components/shared/ProtectedRoute'
import { ErrorBoundary } from '@/components/shared/ErrorBoundary'

// ─── Suspense wrapper ─────────────────────────────────────────────────────────

const PageLoader = () => (
  <div className="flex h-[60vh] items-center justify-center">
    <LoadingSpinner size="lg" />
  </div>
)

function lazy_page(factory: () => Promise<{ default: React.ComponentType }>) {
  const LazyComp = lazy(factory) as React.ComponentType
  return (
    <ErrorBoundary>
      <Suspense fallback={<PageLoader />}>
        <LazyComp />
      </Suspense>
    </ErrorBoundary>
  )
}

// ─── Page imports ─────────────────────────────────────────────────────────────

// Auth
const Login        = lazy(() => import('@/pages/auth/Login'))
const Profile      = lazy(() => import('@/pages/auth/Profile'))

// Error Pages
const NotFound     = lazy(() => import('@/pages/errors/NotFound'))
const Forbidden    = lazy(() => import('@/pages/errors/Forbidden'))

// Dashboard
const ManagementDashboard = lazy(() => import('@/pages/dashboard/ManagementDashboard'))
const OwnerDashboard      = lazy(() => import('@/pages/dashboard/OwnerDashboard'))

// Master
const Customers      = lazy(() => import('@/pages/master/Customers'))
const CustomerDetail = lazy(() => import('@/pages/master/CustomerDetail'))
const Vendors        = lazy(() => import('@/pages/master/Vendors'))
const VendorDetail   = lazy(() => import('@/pages/master/VendorDetail'))
const Employees      = lazy(() => import('@/pages/master/Employees'))
const EmployeeDetail = lazy(() => import('@/pages/master/EmployeeDetail'))
const Machines       = lazy(() => import('@/pages/master/Machines'))
const MachineDetail  = lazy(() => import('@/pages/master/MachineDetail'))
const Items          = lazy(() => import('@/pages/master/Items'))
const ItemDetail     = lazy(() => import('@/pages/master/ItemDetail'))
const Operations     = lazy(() => import('@/pages/master/Operations'))
const Routings       = lazy(() => import('@/pages/master/Routings'))
const RoutingDetail  = lazy(() => import('@/pages/master/RoutingDetail'))
const Materials      = lazy(() => import('@/pages/master/Materials'))
const Tools          = lazy(() => import('@/pages/master/Tools'))
const Gauges         = lazy(() => import('@/pages/master/Gauges'))

// Sales
const RFQList          = lazy(() => import('@/pages/sales/RFQList'))
const RFQDetail        = lazy(() => import('@/pages/sales/RFQDetail'))
const QuotationList    = lazy(() => import('@/pages/sales/QuotationList'))
const QuotationDetail  = lazy(() => import('@/pages/sales/QuotationDetail'))
const SalesOrderList   = lazy(() => import('@/pages/sales/SalesOrderList'))
const SalesOrderDetail = lazy(() => import('@/pages/sales/SalesOrderDetail'))
const Complaints       = lazy(() => import('@/pages/sales/Complaints'))

// Engineering
const Drawings    = lazy(() => import('@/pages/engineering/Drawings'))
const NCPrograms  = lazy(() => import('@/pages/engineering/NCPrograms'))
const PPAP        = lazy(() => import('@/pages/engineering/PPAP'))

// Procurement
const PurchaseOrders      = lazy(() => import('@/pages/procurement/PurchaseOrders'))
const PurchaseOrderDetail = lazy(() => import('@/pages/procurement/PurchaseOrderDetail'))
const GoodsReceipt        = lazy(() => import('@/pages/procurement/GoodsReceipt'))
const ProcurementVendors  = lazy(() => import('@/pages/procurement/Vendors'))

// Stores
const Stock           = lazy(() => import('@/pages/stores/Stock'))
const MaterialLots    = lazy(() => import('@/pages/stores/MaterialLots'))
const MaterialIssuance = lazy(() => import('@/pages/stores/MaterialIssuance'))

// Production
const WorkOrders      = lazy(() => import('@/pages/production/WorkOrders'))
const WorkOrderDetail = lazy(() => import('@/pages/production/WorkOrderDetail'))
const JobCards        = lazy(() => import('@/pages/production/JobCards'))
const JobCardDetail   = lazy(() => import('@/pages/production/JobCardDetail'))
const Scheduling      = lazy(() => import('@/pages/production/Scheduling'))

// Shopfloor
const OperatorHome          = lazy(() => import('@/pages/shopfloor/OperatorHome'))
const JobExecution          = lazy(() => import('@/pages/shopfloor/JobExecution'))
const OperatorMaterial      = lazy(() => import('@/pages/shopfloor/OperatorMaterial'))
const OperatorQuality       = lazy(() => import('@/pages/shopfloor/OperatorQuality'))
const OperatorMaintenance   = lazy(() => import('@/pages/shopfloor/OperatorMaintenance'))
const DailyProductionReport = lazy(() => import('@/pages/shopfloor/DailyProductionReport'))
const MachineDowntimeReport = lazy(() => import('@/pages/shopfloor/MachineDowntimeReport'))

// Quality
const Inspections           = lazy(() => import('@/pages/quality/Inspections'))
const NCRList               = lazy(() => import('@/pages/quality/NCRList'))
const NCRDetail             = lazy(() => import('@/pages/quality/NCRDetail'))
const CAPAList              = lazy(() => import('@/pages/quality/CAPAList'))
const PieceWiseInspection   = lazy(() => import('@/pages/quality/PieceWiseInspection'))
const SettingApprovalReport = lazy(() => import('@/pages/quality/SettingApprovalReport'))

// Tool Room
const ToolCrib         = lazy(() => import('@/pages/toolroom/ToolCrib'))
const GaugeCalibration = lazy(() => import('@/pages/toolroom/GaugeCalibration'))
const FixtureAssets    = lazy(() => import('@/pages/toolroom/FixtureAssets'))

// Maintenance
const MaintenanceTickets      = lazy(() => import('@/pages/maintenance/MaintenanceTickets'))
const MaintenanceTicketDetail = lazy(() => import('@/pages/maintenance/MaintenanceTicketDetail'))
const PMSchedule              = lazy(() => import('@/pages/maintenance/PMSchedule'))
const SpareParts              = lazy(() => import('@/pages/maintenance/SpareParts'))

// Dispatch
const FinishedGoods  = lazy(() => import('@/pages/dispatch/FinishedGoods'))
const DispatchNotes  = lazy(() => import('@/pages/dispatch/DispatchNotes'))
const Invoices       = lazy(() => import('@/pages/dispatch/Invoices'))

// Finance
const AccountsReceivable = lazy(() => import('@/pages/finance/AccountsReceivable'))
const CostAnalysis       = lazy(() => import('@/pages/finance/CostAnalysis'))

// HR
const EmployeeProductivity = lazy(() => import('@/pages/hr/EmployeeProductivity'))
const IncentiveCalculation = lazy(() => import('@/pages/hr/IncentiveCalculation'))
const TrainingRecords      = lazy(() => import('@/pages/hr/TrainingRecords'))

// Safety
const SafetyIncidents = lazy(() => import('@/pages/safety/SafetyIncidents'))
const SafetyDocuments = lazy(() => import('@/pages/safety/SafetyDocuments'))

// Reports
const OEEReport          = lazy(() => import('@/pages/reports/OEEReport'))
const OrderProgress      = lazy(() => import('@/pages/reports/OrderProgress'))
const QualityReport      = lazy(() => import('@/pages/reports/QualityReport'))
const TraceabilityReport = lazy(() => import('@/pages/reports/TraceabilityReport'))
const CostReport         = lazy(() => import('@/pages/reports/CostReport'))

// Portal
const PortalLogin  = lazy(() => import('@/pages/portal/PortalLogin'))
const PortalOrders = lazy(() => import('@/pages/portal/PortalOrders'))

// Admin
const UserManagement = lazy(() => import('@/pages/admin/UserManagement'))
const AuditLogs      = lazy(() => import('@/pages/admin/AuditLogs'))
const TenantSettings = lazy(() => import('@/pages/admin/TenantSettings'))

// ─── Router ───────────────────────────────────────────────────────────────────

// Shorthand for wrapping a lazy element
const lp = lazy_page

export const router = createBrowserRouter([
  {
    element: <RootLayout />,
    children: [
      // ── Public auth routes ──────────────────────────────────────────────
      {
        path: '/login',
        element: <AuthLayout />,
        children: [{ index: true, element: lp(() => import('@/pages/auth/Login')) }],
      },

      // ── Customer portal ─────────────────────────────────────────────────
      {
        path: '/portal',
        element: <PortalLayout />,
        children: [
          { path: 'login',  element: lp(() => import('@/pages/portal/PortalLogin')) },
          {
            path: 'orders',
            element: (
              <ProtectedRoute roles={['CUSTOMER']}>
                {lp(() => import('@/pages/portal/PortalOrders'))}
              </ProtectedRoute>
            ),
          },
        ],
      },

      // ── Shopfloor / Operator (dedicated tablet UI) ───────────────────────
      {
        path: '/shopfloor',
        element: <OperatorLayout />,
        children: [
          {
            index: true,
            element: (
              <ProtectedRoute roles={['OPERATOR', 'ADMIN', 'MANAGER']}>
                {lp(() => import('@/pages/shopfloor/OperatorHome'))}
              </ProtectedRoute>
            ),
          },
          {
            path: 'job/:id',
            element: (
              <ProtectedRoute roles={['OPERATOR', 'ADMIN', 'MANAGER']}>
                {lp(() => import('@/pages/shopfloor/JobExecution'))}
              </ProtectedRoute>
            ),
          },
          {
            path: 'material',
            element: (
              <ProtectedRoute roles={['OPERATOR', 'ADMIN', 'MANAGER']}>
                {lp(() => import('@/pages/shopfloor/OperatorMaterial'))}
              </ProtectedRoute>
            ),
          },
          {
            path: 'quality',
            element: (
              <ProtectedRoute roles={['OPERATOR', 'ADMIN', 'MANAGER']}>
                {lp(() => import('@/pages/shopfloor/OperatorQuality'))}
              </ProtectedRoute>
            ),
          },
          {
            path: 'issues',
            element: (
              <ProtectedRoute roles={['OPERATOR', 'ADMIN', 'MANAGER']}>
                {lp(() => import('@/pages/shopfloor/OperatorMaintenance'))}
              </ProtectedRoute>
            ),
          },
        ],
      },

      // ── Error pages (accessible without auth) ────────────────────────────
      { path: '/403', element: lp(() => import('@/pages/errors/Forbidden')) },
      { path: '/404', element: lp(() => import('@/pages/errors/NotFound')) },

      // ── Main application ─────────────────────────────────────────────────
      {
        path: '/',
        element: <AppLayout />,
        children: [
          { index: true, element: <Navigate to="/dashboard" replace /> },

          // Profile (any authenticated user)
          { path: 'profile', element: lp(() => import('@/pages/auth/Profile')) },

          // Dashboard
          {
            path: 'dashboard',
            element: (
              <ProtectedRoute module="dashboard">
                {lp(() => import('@/pages/dashboard/ManagementDashboard'))}
              </ProtectedRoute>
            ),
          },
          {
            path: 'dashboard/owner',
            element: (
              <ProtectedRoute roles={['ADMIN', 'MANAGER']}>
                {lp(() => import('@/pages/dashboard/OwnerDashboard'))}
              </ProtectedRoute>
            ),
          },

          // ── Master Data ────────────────────────────────────────────────
          {
            path: 'master/customers',
            element: <ProtectedRoute module="master/customers">{lp(() => import('@/pages/master/Customers'))}</ProtectedRoute>,
          },
          {
            path: 'master/customers/:id',
            element: <ProtectedRoute module="master/customers">{lp(() => import('@/pages/master/CustomerDetail'))}</ProtectedRoute>,
          },
          {
            path: 'master/vendors',
            element: <ProtectedRoute module="master/vendors">{lp(() => import('@/pages/master/Vendors'))}</ProtectedRoute>,
          },
          {
            path: 'master/vendors/:id',
            element: <ProtectedRoute module="master/vendors">{lp(() => import('@/pages/master/VendorDetail'))}</ProtectedRoute>,
          },
          {
            path: 'master/employees',
            element: <ProtectedRoute module="master/employees">{lp(() => import('@/pages/master/Employees'))}</ProtectedRoute>,
          },
          {
            path: 'master/employees/:id',
            element: <ProtectedRoute module="master/employees">{lp(() => import('@/pages/master/EmployeeDetail'))}</ProtectedRoute>,
          },
          {
            path: 'master/machines',
            element: <ProtectedRoute module="master/machines">{lp(() => import('@/pages/master/Machines'))}</ProtectedRoute>,
          },
          {
            path: 'master/machines/:id',
            element: <ProtectedRoute module="master/machines">{lp(() => import('@/pages/master/MachineDetail'))}</ProtectedRoute>,
          },
          {
            path: 'master/items',
            element: <ProtectedRoute module="master/items">{lp(() => import('@/pages/master/Items'))}</ProtectedRoute>,
          },
          {
            path: 'master/items/:id',
            element: <ProtectedRoute module="master/items">{lp(() => import('@/pages/master/ItemDetail'))}</ProtectedRoute>,
          },
          {
            path: 'master/operations',
            element: <ProtectedRoute module="master/operations">{lp(() => import('@/pages/master/Operations'))}</ProtectedRoute>,
          },
          {
            path: 'master/routings',
            element: <ProtectedRoute module="master/routings">{lp(() => import('@/pages/master/Routings'))}</ProtectedRoute>,
          },
          {
            path: 'master/routings/:id',
            element: <ProtectedRoute module="master/routings">{lp(() => import('@/pages/master/RoutingDetail'))}</ProtectedRoute>,
          },
          {
            path: 'master/materials',
            element: <ProtectedRoute module="master/materials">{lp(() => import('@/pages/master/Materials'))}</ProtectedRoute>,
          },
          {
            path: 'master/tools',
            element: <ProtectedRoute module="master/tools">{lp(() => import('@/pages/master/Tools'))}</ProtectedRoute>,
          },
          {
            path: 'master/gauges',
            element: <ProtectedRoute module="master/gauges">{lp(() => import('@/pages/master/Gauges'))}</ProtectedRoute>,
          },

          // ── Sales ──────────────────────────────────────────────────────
          { path: 'sales/rfq',              element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/RFQList'))}</ProtectedRoute> },
          { path: 'sales/rfq/:id',          element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/RFQDetail'))}</ProtectedRoute> },
          { path: 'sales/quotations',        element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/QuotationList'))}</ProtectedRoute> },
          { path: 'sales/quotations/:id',    element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/QuotationDetail'))}</ProtectedRoute> },
          { path: 'sales/orders',            element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/SalesOrderList'))}</ProtectedRoute> },
          { path: 'sales/orders/:id',        element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/SalesOrderDetail'))}</ProtectedRoute> },
          { path: 'sales/complaints',        element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/Complaints'))}</ProtectedRoute> },

          // ── Engineering ────────────────────────────────────────────────
          { path: 'engineering/drawings',   element: <ProtectedRoute module="engineering">{lp(() => import('@/pages/engineering/Drawings'))}</ProtectedRoute> },
          { path: 'engineering/nc-programs',element: <ProtectedRoute module="engineering">{lp(() => import('@/pages/engineering/NCPrograms'))}</ProtectedRoute> },
          { path: 'engineering/ppap',        element: <ProtectedRoute module="engineering">{lp(() => import('@/pages/engineering/PPAP'))}</ProtectedRoute> },

          // ── Procurement ────────────────────────────────────────────────
          { path: 'procurement/purchase-orders',     element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/PurchaseOrders'))}</ProtectedRoute> },
          { path: 'procurement/purchase-orders/:id', element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/PurchaseOrderDetail'))}</ProtectedRoute> },
          { path: 'procurement/grn',                 element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/GoodsReceipt'))}</ProtectedRoute> },
          { path: 'procurement/vendors',             element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/Vendors'))}</ProtectedRoute> },

          // ── Stores ─────────────────────────────────────────────────────
          { path: 'stores/stock',     element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/Stock'))}</ProtectedRoute> },
          { path: 'stores/lots',      element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/MaterialLots'))}</ProtectedRoute> },
          { path: 'stores/issuance',  element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/MaterialIssuance'))}</ProtectedRoute> },
          { path: 'stores/ledger',    element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/StockLedger'))}</ProtectedRoute> },

          // ── Production ─────────────────────────────────────────────────
          { path: 'production/work-orders',     element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/WorkOrders'))}</ProtectedRoute> },
          { path: 'production/work-orders/:id', element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/WorkOrderDetail'))}</ProtectedRoute> },
          { path: 'production/job-cards',       element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/JobCards'))}</ProtectedRoute> },
          { path: 'production/job-cards/:id',   element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/JobCardDetail'))}</ProtectedRoute> },
          { path: 'production/scheduling',      element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/Scheduling'))}</ProtectedRoute> },

          // ── Quality ────────────────────────────────────────────────────
          { path: 'quality/inspections',      element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/Inspections'))}</ProtectedRoute> },
          { path: 'quality/piece-inspection', element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/PieceWiseInspection'))}</ProtectedRoute> },
          { path: 'quality/setting-approval', element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/SettingApprovalReport'))}</ProtectedRoute> },
          { path: 'quality/ncr',              element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/NCRList'))}</ProtectedRoute> },
          { path: 'quality/ncr/:id',          element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/NCRDetail'))}</ProtectedRoute> },
          { path: 'quality/capa',             element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/CAPAList'))}</ProtectedRoute> },

          // ── Tool Room ──────────────────────────────────────────────────
          { path: 'toolroom/crib',     element: <ProtectedRoute module="toolroom">{lp(() => import('@/pages/toolroom/ToolCrib'))}</ProtectedRoute> },
          { path: 'toolroom/gauges',   element: <ProtectedRoute module="toolroom">{lp(() => import('@/pages/toolroom/GaugeCalibration'))}</ProtectedRoute> },
          { path: 'toolroom/fixtures', element: <ProtectedRoute module="toolroom">{lp(() => import('@/pages/toolroom/FixtureAssets'))}</ProtectedRoute> },

          // ── Maintenance ────────────────────────────────────────────────
          { path: 'maintenance/tickets',      element: <ProtectedRoute module="maintenance">{lp(() => import('@/pages/maintenance/MaintenanceTickets'))}</ProtectedRoute> },
          { path: 'maintenance/tickets/:id',  element: <ProtectedRoute module="maintenance">{lp(() => import('@/pages/maintenance/MaintenanceTicketDetail'))}</ProtectedRoute> },
          { path: 'maintenance/pm-schedule',  element: <ProtectedRoute module="maintenance">{lp(() => import('@/pages/maintenance/PMSchedule'))}</ProtectedRoute> },
          { path: 'maintenance/spare-parts',  element: <ProtectedRoute module="maintenance">{lp(() => import('@/pages/maintenance/SpareParts'))}</ProtectedRoute> },

          // ── Dispatch ───────────────────────────────────────────────────
          { path: 'dispatch/finished-goods', element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/FinishedGoods'))}</ProtectedRoute> },
          { path: 'dispatch/notes',          element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/DispatchNotes'))}</ProtectedRoute> },
          { path: 'dispatch/invoices',       element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/Invoices'))}</ProtectedRoute> },

          // ── Finance ────────────────────────────────────────────────────
          { path: 'finance/ar',            element: <ProtectedRoute module="finance">{lp(() => import('@/pages/finance/AccountsReceivable'))}</ProtectedRoute> },
          { path: 'finance/cost-analysis', element: <ProtectedRoute module="finance">{lp(() => import('@/pages/finance/CostAnalysis'))}</ProtectedRoute> },

          // ── HR ─────────────────────────────────────────────────────────
          { path: 'hr/productivity', element: <ProtectedRoute module="hr">{lp(() => import('@/pages/hr/EmployeeProductivity'))}</ProtectedRoute> },
          { path: 'hr/incentives',   element: <ProtectedRoute module="hr">{lp(() => import('@/pages/hr/IncentiveCalculation'))}</ProtectedRoute> },
          { path: 'hr/training',     element: <ProtectedRoute module="hr">{lp(() => import('@/pages/hr/TrainingRecords'))}</ProtectedRoute> },

          // ── Safety ─────────────────────────────────────────────────────
          { path: 'safety/incidents',  element: <ProtectedRoute module="safety">{lp(() => import('@/pages/safety/SafetyIncidents'))}</ProtectedRoute> },
          { path: 'safety/documents',  element: <ProtectedRoute module="safety">{lp(() => import('@/pages/safety/SafetyDocuments'))}</ProtectedRoute> },

          // ── Reports ────────────────────────────────────────────────────
          { path: 'reports/oee',               element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/OEEReport'))}</ProtectedRoute> },
          { path: 'reports/order-progress',    element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/OrderProgress'))}</ProtectedRoute> },
          { path: 'reports/quality',           element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/QualityReport'))}</ProtectedRoute> },
          { path: 'reports/traceability',      element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/TraceabilityReport'))}</ProtectedRoute> },
          { path: 'reports/cost',              element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/CostReport'))}</ProtectedRoute> },
          { path: 'reports/daily-production',  element: <ProtectedRoute module="reports">{lp(() => import('@/pages/shopfloor/DailyProductionReport'))}</ProtectedRoute> },
          { path: 'reports/downtime',          element: <ProtectedRoute module="reports">{lp(() => import('@/pages/shopfloor/MachineDowntimeReport'))}</ProtectedRoute> },

          // ── Admin (ADMIN only) ─────────────────────────────────────────
          {
            path: 'admin/users',
            element: (
              <ProtectedRoute roles={['ADMIN']}>
                {lp(() => import('@/pages/admin/UserManagement'))}
              </ProtectedRoute>
            ),
          },
          {
            path: 'admin/audit-logs',
            element: (
              <ProtectedRoute roles={['ADMIN']}>
                {lp(() => import('@/pages/admin/AuditLogs'))}
              </ProtectedRoute>
            ),
          },
          {
            path: 'admin/settings',
            element: (
              <ProtectedRoute roles={['ADMIN']}>
                {lp(() => import('@/pages/admin/TenantSettings'))}
              </ProtectedRoute>
            ),
          },

          // Catch-all within app layout
          { path: '*', element: lp(() => import('@/pages/errors/NotFound')) },
        ],
      },

      // Global catch-all
      { path: '*', element: lp(() => import('@/pages/errors/NotFound')) },
    ],
  },
])

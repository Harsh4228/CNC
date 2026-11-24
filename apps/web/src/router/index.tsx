import { createBrowserRouter, Navigate, useLocation } from 'react-router-dom'
import { Suspense, lazy } from 'react'
import { RootLayout } from '@/layouts/RootLayout'
import { AuthLayout } from '@/layouts/AuthLayout'
import { AppLayout } from '@/layouts/AppLayout'
import { OperatorLayout } from '@/layouts/OperatorLayout'
import { PortalLayout } from '@/layouts/PortalLayout'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { ProtectedRoute } from '@/components/shared/ProtectedRoute'
import { ErrorBoundary } from '@/components/shared/ErrorBoundary'
import RouteError from '@/pages/errors/RouteError'

// ─── Suspense wrapper ─────────────────────────────────────────────────────────

function PageLoader() {
  return (
    <MachineLoader label="Loading…" className="min-h-[calc(100dvh-10rem)]" />
  )
}

/**
 * The page's error boundary, cleared when the path changes: React keeps the same boundary instance when one
 * route's page replaces another's, so without this an error on one tab would stay on every other tab.
 */
function PageBoundary({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation()
  return <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>
}

function lazy_page(factory: () => Promise<{ default: React.ComponentType }>) {
  const LazyComp = lazy(factory) as React.ComponentType
  return (
    <PageBoundary>
      <Suspense fallback={<PageLoader />}>
        <LazyComp />
      </Suspense>
    </PageBoundary>
  )
}

/** A layout (sidebar, top bar, operator frame) that fails: a friendly page instead of the router's raw one */
const routeError = <RouteError />

// ─── Router ───────────────────────────────────────────────────────────────────

// Shorthand for wrapping a lazy element
const lp = lazy_page

/** /stores/lots?materialId=… → Stock, Material lots tab, same filter */
function LotsRedirect() {
  const { search } = useLocation()
  const materialId = new URLSearchParams(search).get('materialId')
  return <Navigate to={`/stores/stock?tab=lots${materialId ? `&materialId=${encodeURIComponent(materialId)}` : ''}`} replace />
}

export const router = createBrowserRouter([
  {
    element: <RootLayout />,
    errorElement: routeError,
    children: [
      // ── Public marketing homepage ───────────────────────────────────────
      {
        path: '/',
        element: lp(() => import('@/pages/Home')),
      },

      // ── Company sign-up and the super admin panel (outside every company) ──
      { path: '/signup', element: lp(() => import('@/pages/platform/Signup')) },
      { path: '/platform/login', element: lp(() => import('@/pages/platform/PlatformLogin')) },
      { path: '/platform/forgot-password', element: lp(() => import('@/pages/platform/PlatformPassword').then((m) => ({ default: m.PlatformForgotPassword }))) },
      { path: '/platform/reset-password', element: lp(() => import('@/pages/platform/PlatformPassword').then((m) => ({ default: m.PlatformResetPassword }))) },
      // Forgot / reset password (staff): no sign-in needed; the company comes from the address or the code
      { path: '/forgot-password', element: lp(() => import('@/pages/auth/ForgotPassword')) },
      { path: '/reset-password', element: lp(() => import('@/pages/auth/ResetPassword')) },
      {
        path: '/platform',
        element: lp(() => import('@/pages/platform/PlatformLayout')),
        children: [
          { index: true, element: lp(() => import('@/pages/platform/Overview')) },
          { path: 'companies', element: lp(() => import('@/pages/platform/Companies')) },
          { path: 'companies/:id', element: lp(() => import('@/pages/platform/CompanyDetail')) },
          { path: 'admins', element: lp(() => import('@/pages/platform/Admins')) },
          { path: 'activity', element: lp(() => import('@/pages/platform/Activity')) },
          { path: 'branding', element: lp(() => import('@/pages/platform/Branding')) },
          { path: 'settings', element: lp(() => import('@/pages/platform/PlatformSettings')) },
        ],
      },

      // ── Public auth routes ──────────────────────────────────────────────
      {
        path: '/login',
        element: <AuthLayout />,
        children: [{ index: true, element: lp(() => import('@/pages/auth/Login')) }],
      },
      // Forced after logging in with an initial password (the API allows nothing else until it is changed)
      {
        path: '/change-password',
        element: <AuthLayout />,
        children: [{ index: true, element: lp(() => import('@/pages/auth/ChangePassword')) }],
      },

      // ── Tablet / shop-floor PIN login ────────────────────────────────────
      {
        path: '/t',
        children: [
          { path: 'login', element: lp(() => import('@/pages/auth/TabletLogin')) },
        ],
      },

      // ── Live TV floor display (no sidebar; sign in on the TV once, as "shared device") ──
      {
        path: '/live',
        element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/TvDisplay'))}</ProtectedRoute>,
      },

      // ── Customer copy of a quotation: full page without the app frame, for printing / PDF ──
      {
        path: '/dispatch/invoices/:id/print',
        element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/InvoicePrint'))}</ProtectedRoute>,
      },
      {
        path: '/dispatch/credit-notes/:id/print',
        element: <ProtectedRoute module="finance">{lp(() => import('@/pages/dispatch/CreditNotePrint'))}</ProtectedRoute>,
      },
      {
        path: '/procurement/debit-notes/:id/print',
        element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/DebitNotePrint'))}</ProtectedRoute>,
      },
      {
        path: '/production/job-work/:id/print',
        element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/JobWorkChallanPrint'))}</ProtectedRoute>,
      },
      {
        path: '/procurement/rfqs/:id/print',
        element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/PurchaseRfqPrint'))}</ProtectedRoute>,
      },
      {
        path: '/hr/salary/:id/print',
        element: <ProtectedRoute module="hr">{lp(() => import('@/pages/hr/SalaryPrint'))}</ProtectedRoute>,
      },
      {
        path: '/sales/quotations/:id/print',
        element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/QuotationPrint'))}</ProtectedRoute>,
      },

      // ── Customer portal ─────────────────────────────────────────────────
      {
        path: '/portal',
        element: <PortalLayout />,
        errorElement: routeError,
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
        errorElement: routeError,
        children: [
          {
            index: true,
            element: (
              <ProtectedRoute module="shopfloor">
                {lp(() => import('@/pages/shopfloor/OperatorHome'))}
              </ProtectedRoute>
            ),
          },
          {
            // Task-based work (docs/production-tasks.md): one lot at one operation on one machine
            path: 'task/:id',
            element: (
              <ProtectedRoute module="shopfloor">
                {lp(() => import('@/pages/shopfloor/TaskExecution'))}
              </ProtectedRoute>
            ),
          },
          {
            path: 'job/:id',
            element: (
              <ProtectedRoute module="shopfloor">
                {lp(() => import('@/pages/shopfloor/JobExecution'))}
              </ProtectedRoute>
            ),
          },
          {
            path: 'material',
            element: (
              <ProtectedRoute module="shopfloor">
                {lp(() => import('@/pages/shopfloor/OperatorMaterial'))}
              </ProtectedRoute>
            ),
          },
          {
            path: 'quality',
            element: (
              <ProtectedRoute module="shopfloor">
                {lp(() => import('@/pages/shopfloor/OperatorQuality'))}
              </ProtectedRoute>
            ),
          },
          {
            path: 'issues',
            element: (
              <ProtectedRoute module="shopfloor">
                {lp(() => import('@/pages/shopfloor/OperatorMaintenance'))}
              </ProtectedRoute>
            ),
          },
          {
            path: 'report',
            element: (
              <ProtectedRoute module="shopfloor">
                {lp(() => import('@/pages/shopfloor/OperatorMyReport'))}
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
        element: <AppLayout />,
        errorElement: routeError,
        children: [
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
              <ProtectedRoute module="dashboard/owner">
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
            path: 'master/customers/new',
            element: <ProtectedRoute module="master/customers">{lp(() => import('@/pages/master/CustomerForm'))}</ProtectedRoute>,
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
            path: 'master/vendors/new',
            element: <ProtectedRoute module="master/vendors">{lp(() => import('@/pages/master/VendorForm'))}</ProtectedRoute>,
          },
          {
            path: 'master/vendors/:id',
            element: <ProtectedRoute module="master/vendors">{lp(() => import('@/pages/master/VendorDetail'))}</ProtectedRoute>,
          },
          {
            path: 'master/employees',
            // Employees moved to HR
            element: <Navigate to="/hr/employees" replace />,
          },
          {
            path: 'hr/employees/new',
            element: <ProtectedRoute module="hr/employees">{lp(() => import('@/pages/hr/EmployeeFormPage'))}</ProtectedRoute>,
          },
          {
            path: 'hr/employees/:id/edit',
            element: <ProtectedRoute module="hr/employees">{lp(() => import('@/pages/hr/EmployeeFormPage'))}</ProtectedRoute>,
          },
          {
            path: 'hr/employees/:id',
            element: <ProtectedRoute module="hr/employees">{lp(() => import('@/pages/hr/EmployeeDetail'))}</ProtectedRoute>,
          },
          {
            path: 'master/machines',
            element: <ProtectedRoute module="master/machines">{lp(() => import('@/pages/master/Machines'))}</ProtectedRoute>,
          },
          {
            path: 'master/machines/new',
            element: <ProtectedRoute module="master/machines">{lp(() => import('@/pages/master/MachineForm'))}</ProtectedRoute>,
          },
          {
            path: 'master/machines/:id/edit',
            element: <ProtectedRoute module="master/machines">{lp(() => import('@/pages/master/MachineForm'))}</ProtectedRoute>,
          },
          {
            path: 'master/cost-heads/new',
            element: <ProtectedRoute module="master/machines">{lp(() => import('@/pages/master/CostHeadForm'))}</ProtectedRoute>,
          },
          {
            path: 'master/cost-heads/:id/edit',
            element: <ProtectedRoute module="master/machines">{lp(() => import('@/pages/master/CostHeadForm'))}</ProtectedRoute>,
          },
          {
            path: 'master/cost-heads',
            // Cost heads are managed from a tab on the Machines page; keep old links working
            element: <Navigate to="/master/machines?tab=cost-heads" replace />,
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
            path: 'master/items/new',
            element: <ProtectedRoute module="master/items">{lp(() => import('@/pages/master/ItemForm'))}</ProtectedRoute>,
          },
          {
            path: 'master/items/:id',
            element: <ProtectedRoute module="master/items">{lp(() => import('@/pages/master/ItemDetail'))}</ProtectedRoute>,
          },
          {
            path: 'master/operations/new',
            element: <ProtectedRoute module="master/operations">{lp(() => import('@/pages/master/OperationForm'))}</ProtectedRoute>,
          },
          {
            path: 'master/operations/:id/edit',
            element: <ProtectedRoute module="master/operations">{lp(() => import('@/pages/master/OperationForm'))}</ProtectedRoute>,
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
            path: 'master/routings/new',
            element: <ProtectedRoute module="master/routings">{lp(() => import('@/pages/master/RoutingForm'))}</ProtectedRoute>,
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
            path: 'master/materials/new',
            element: <ProtectedRoute module="master/materials">{lp(() => import('@/pages/master/MaterialForm'))}</ProtectedRoute>,
          },
          {
            path: 'master/materials/:id/edit',
            element: <ProtectedRoute module="master/materials">{lp(() => import('@/pages/master/MaterialForm'))}</ProtectedRoute>,
          },
          {
            path: 'master/tools',
            element: <ProtectedRoute module="master/tools">{lp(() => import('@/pages/master/Tools'))}</ProtectedRoute>,
          },
          {
            path: 'master/tools/new',
            element: <ProtectedRoute module="master/tools">{lp(() => import('@/pages/master/Tools'))}</ProtectedRoute>,
          },
          {
            path: 'master/tools/:id/edit',
            element: <ProtectedRoute module="master/tools">{lp(() => import('@/pages/master/Tools'))}</ProtectedRoute>,
          },
          {
            path: 'master/gauges/new',
            element: <ProtectedRoute module="master/gauges">{lp(() => import('@/pages/master/GaugeForm'))}</ProtectedRoute>,
          },
          {
            path: 'master/gauges/:id/edit',
            element: <ProtectedRoute module="master/gauges">{lp(() => import('@/pages/master/GaugeForm'))}</ProtectedRoute>,
          },
          {
            path: 'master/gauges',
            element: <ProtectedRoute module="master/gauges">{lp(() => import('@/pages/master/Gauges'))}</ProtectedRoute>,
          },
          {
            path: 'master/cutting-inserts',
            element: <ProtectedRoute module="master">{lp(() => import('@/pages/master/CuttingInserts'))}</ProtectedRoute>,
          },
          {
            path: 'master/cutting-inserts/new',
            element: <ProtectedRoute module="master">{lp(() => import('@/pages/master/CuttingInserts'))}</ProtectedRoute>,
          },
          {
            path: 'master/cutting-inserts/:id/edit',
            element: <ProtectedRoute module="master">{lp(() => import('@/pages/master/CuttingInserts'))}</ProtectedRoute>,
          },

          // ── Sales ──────────────────────────────────────────────────────
          { path: 'sales/rfq',              element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/RFQList'))}</ProtectedRoute> },
          { path: 'sales/rfq/new',         element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/RFQForm'))}</ProtectedRoute> },
          { path: 'sales/rfq/:id',          element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/RFQDetail'))}</ProtectedRoute> },
          { path: 'sales/quotations',        element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/QuotationList'))}</ProtectedRoute> },
          { path: 'sales/quotations/new',    element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/QuotationForm'))}</ProtectedRoute> },
          { path: 'sales/quotations/:id',    element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/QuotationDetail'))}</ProtectedRoute> },
          { path: 'sales/delivery-schedule', element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/DeliverySchedule'))}</ProtectedRoute> },
          { path: 'sales/orders',            element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/SalesOrderList'))}</ProtectedRoute> },
          { path: 'sales/orders/new',        element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/SalesOrderForm'))}</ProtectedRoute> },
          { path: 'sales/orders/:id',        element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/SalesOrderDetail'))}</ProtectedRoute> },
          { path: 'sales/complaints/new', element: <ProtectedRoute module="sales/complaints">{lp(() => import('@/pages/sales/ComplaintForm'))}</ProtectedRoute> },
          { path: 'sales/complaints',        element: <ProtectedRoute module="sales/complaints">{lp(() => import('@/pages/sales/Complaints'))}</ProtectedRoute> },

          // ── Engineering ────────────────────────────────────────────────
          { path: 'engineering/drawings/new',        element: <ProtectedRoute module="engineering">{lp(() => import('@/pages/engineering/UploadDrawingPage'))}</ProtectedRoute> },
          { path: 'engineering/drawings/:id/edit',   element: <ProtectedRoute module="engineering">{lp(() => import('@/pages/engineering/EditDrawingPage'))}</ProtectedRoute> },
          { path: 'engineering/nc-programs/new',     element: <ProtectedRoute module="engineering">{lp(() => import('@/pages/engineering/NCProgramForm'))}</ProtectedRoute> },
          { path: 'engineering/nc-programs/:programId/versions/:versionId', element: <ProtectedRoute module="engineering">{lp(() => import('@/pages/engineering/NcVersionDetail'))}</ProtectedRoute> },
          { path: 'engineering/ppap/new',            element: <ProtectedRoute module="engineering">{lp(() => import('@/pages/engineering/PPAPForm'))}</ProtectedRoute> },
          { path: 'engineering/drawings',        element: <ProtectedRoute module="engineering">{lp(() => import('@/pages/engineering/Drawings'))}</ProtectedRoute> },
          { path: 'engineering/nc-programs', element: <ProtectedRoute module="engineering">{lp(() => import('@/pages/engineering/NCPrograms'))}</ProtectedRoute> },
          { path: 'engineering/ppap',        element: <ProtectedRoute module="engineering">{lp(() => import('@/pages/engineering/PPAP'))}</ProtectedRoute> },

          // ── Procurement ────────────────────────────────────────────────
          { path: 'procurement/purchase-orders',     element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/PurchaseOrders'))}</ProtectedRoute> },
          { path: 'procurement/purchase-orders/new', element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/PurchaseOrderForm'))}</ProtectedRoute> },
          { path: 'procurement/purchase-orders/:id', element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/PurchaseOrderDetail'))}</ProtectedRoute> },
          { path: 'procurement/grn',                 element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/GoodsReceipt'))}</ProtectedRoute> },
          { path: 'procurement/grn/new',             element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/DirectReceiptForm'))}</ProtectedRoute> },
          { path: 'procurement/rfqs',                element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/PurchaseRfqs'))}</ProtectedRoute> },
          { path: 'procurement/rfqs/new',            element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/PurchaseRfqForm'))}</ProtectedRoute> },
          { path: 'procurement/rfqs/:id',            element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/PurchaseRfqDetail'))}</ProtectedRoute> },
          { path: 'procurement/debit-notes',         element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/DebitNotes'))}</ProtectedRoute> },
          { path: 'procurement/debit-notes/new',     element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/DebitNoteForm'))}</ProtectedRoute> },
          { path: 'procurement/vendors',             element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/Vendors'))}</ProtectedRoute> },
          { path: 'procurement/vendors/new',         element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/VendorForm'))}</ProtectedRoute> },
          { path: 'procurement/vendors/:id/edit',    element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/VendorForm'))}</ProtectedRoute> },

          // ── Stores ─────────────────────────────────────────────────────
          { path: 'stores/stock',     element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/Stock'))}</ProtectedRoute> },
          // Material Lots is now a tab of Stock; the old address keeps working and keeps the ?materialId= filter
          { path: 'stores/lots',      element: <LotsRedirect /> },
          { path: 'stores/item-inward',     element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/ItemInward'))}</ProtectedRoute> },
          { path: 'stores/item-inward/new', element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/ItemInwardForm'))}</ProtectedRoute> },
          // It was briefly under Master Data; those addresses keep working
          { path: 'master/item-inward',     element: <Navigate to="/stores/item-inward" replace /> },
          { path: 'master/item-inward/new', element: <Navigate to="/stores/item-inward/new" replace /> },
          // Item Stock is now the "Items" tab of Stock; keep old bookmarks and links working
          { path: 'stores/item-stock',      element: <Navigate to="/stores/stock?tab=items" replace /> },
          // ── Scrap ──────────────────────────────────────────────────────
          { path: 'scrap/stock',      element: <ProtectedRoute module="scrap">{lp(() => import('@/pages/scrap/ScrapStock'))}</ProtectedRoute> },
          { path: 'scrap/orders',     element: <ProtectedRoute module="scrap">{lp(() => import('@/pages/scrap/ScrapOrders'))}</ProtectedRoute> },
          { path: 'scrap/orders/:id', element: <ProtectedRoute module="scrap">{lp(() => import('@/pages/scrap/ScrapOrderDetail'))}</ProtectedRoute> },
          { path: 'scrap/sales',      element: <ProtectedRoute module="scrap">{lp(() => import('@/pages/scrap/ScrapSales'))}</ProtectedRoute> },
          { path: 'scrap/ledger',     element: <ProtectedRoute module="scrap">{lp(() => import('@/pages/scrap/ScrapLedger'))}</ProtectedRoute> },
          { path: 'scrap/types',      element: <ProtectedRoute module="scrap">{lp(() => import('@/pages/scrap/ScrapTypes'))}</ProtectedRoute> },
          // Item Ledger is now the "Items" tab of Ledger; keep old bookmarks working
          { path: 'stores/item-ledger',     element: <Navigate to="/stores/ledger?tab=items" replace /> },
          { path: 'stores/customer-items',  element: <Navigate to="/stores/stock?tab=items" replace /> },
          { path: 'stores/issuance',  element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/MaterialIssuance'))}</ProtectedRoute> },
          { path: 'stores/requests',  element: <ProtectedRoute module="stores/requests">{lp(() => import('@/pages/stores/MaterialRequests'))}</ProtectedRoute> },
          { path: 'stores/ledger',    element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/Ledger'))}</ProtectedRoute> },

          // ── Production ─────────────────────────────────────────────────
          { path: 'production/work-orders',     element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/WorkOrders'))}</ProtectedRoute> },
          { path: 'production/work-orders/new', element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/WorkOrderNew'))}</ProtectedRoute> },
          { path: 'production/work-orders/:id', element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/WorkOrderDetail'))}</ProtectedRoute> },
          { path: 'production/job-cards',       element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/JobCards'))}</ProtectedRoute> },
          { path: 'production/job-cards/:id',   element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/JobCardDetail'))}</ProtectedRoute> },
          { path: 'production/machine-queues', element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/MachineQueues'))}</ProtectedRoute> },
          { path: 'production/scheduling',      element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/Scheduling'))}</ProtectedRoute> },
          { path: 'production/job-work',        element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/JobWork'))}</ProtectedRoute> },
          { path: 'production/live',            element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/LiveBoard'))}</ProtectedRoute> },

          // ── Quality ────────────────────────────────────────────────────
          { path: 'quality/inspections/new', element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/InspectionForm'))}</ProtectedRoute> },
          { path: 'quality/inspections',      element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/Inspections'))}</ProtectedRoute> },
          { path: 'quality/pieces', element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/PieceRecords'))}</ProtectedRoute> },
          { path: 'quality/piece-inspection/new', element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/PieceWiseInspectionForm'))}</ProtectedRoute> },
          { path: 'quality/piece-inspection', element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/PieceWiseInspection'))}</ProtectedRoute> },
          { path: 'quality/first-off', element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/FirstOffRequests'))}</ProtectedRoute> },
          { path: 'quality/setting-approval/new', element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/SettingApprovalForm'))}</ProtectedRoute> },
          { path: 'quality/setting-approval', element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/SettingApprovalReport'))}</ProtectedRoute> },
          { path: 'quality/ncr',              element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/NCRList'))}</ProtectedRoute> },
          { path: 'quality/ncr/new', element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/NCRForm'))}</ProtectedRoute> },
          { path: 'quality/ncr/:id',          element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/NCRDetail'))}</ProtectedRoute> },
          { path: 'quality/capa/new', element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/CAPAForm'))}</ProtectedRoute> },
          { path: 'quality/capa',             element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/CAPAList'))}</ProtectedRoute> },

          // ── Tool Room ──────────────────────────────────────────────────
          { path: 'toolroom/stock',    element: <ProtectedRoute module="toolroom">{lp(() => import('@/pages/toolroom/ToolingStock'))}</ProtectedRoute> },
          { path: 'toolroom/crib',     element: <ProtectedRoute module="toolroom">{lp(() => import('@/pages/toolroom/ToolCrib'))}</ProtectedRoute> },
          { path: 'toolroom/gauges',   element: <ProtectedRoute module="toolroom">{lp(() => import('@/pages/toolroom/GaugeCalibration'))}</ProtectedRoute> },
          { path: 'toolroom/fixtures', element: <ProtectedRoute module="toolroom">{lp(() => import('@/pages/toolroom/FixtureAssets'))}</ProtectedRoute> },
          { path: 'toolroom/fixtures/new',      element: <ProtectedRoute module="toolroom">{lp(() => import('@/pages/toolroom/FixtureForm'))}</ProtectedRoute> },
          { path: 'toolroom/fixtures/:id/edit', element: <ProtectedRoute module="toolroom">{lp(() => import('@/pages/toolroom/FixtureForm'))}</ProtectedRoute> },

          // ── Maintenance ────────────────────────────────────────────────
          { path: 'maintenance/tickets',      element: <ProtectedRoute module="maintenance">{lp(() => import('@/pages/maintenance/MaintenanceTickets'))}</ProtectedRoute> },
          { path: 'maintenance/tickets/new',  element: <ProtectedRoute module="maintenance">{lp(() => import('@/pages/maintenance/MaintenanceTicketForm'))}</ProtectedRoute> },
          { path: 'maintenance/tickets/:id',  element: <ProtectedRoute module="maintenance">{lp(() => import('@/pages/maintenance/MaintenanceTicketDetail'))}</ProtectedRoute> },
          { path: 'maintenance/pm-schedule',  element: <ProtectedRoute module="maintenance">{lp(() => import('@/pages/maintenance/PMSchedule'))}</ProtectedRoute> },
          { path: 'maintenance/pm-schedule/new', element: <ProtectedRoute module="maintenance">{lp(() => import('@/pages/maintenance/PMScheduleForm'))}</ProtectedRoute> },
          { path: 'maintenance/spare-parts',  element: <ProtectedRoute module="maintenance">{lp(() => import('@/pages/maintenance/SpareParts'))}</ProtectedRoute> },
          { path: 'maintenance/spare-parts/new', element: <ProtectedRoute module="maintenance">{lp(() => import('@/pages/maintenance/SparePartForm'))}</ProtectedRoute> },

          // ── Dispatch ───────────────────────────────────────────────────
          { path: 'dispatch/finished-goods', element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/FinishedGoods'))}</ProtectedRoute> },
          { path: 'dispatch/notes/new', element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/DispatchNoteForm'))}</ProtectedRoute> },
          { path: 'dispatch/notes',          element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/DispatchNotes'))}</ProtectedRoute> },
          { path: 'dispatch/invoices/new', element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/InvoiceForm'))}</ProtectedRoute> },
          { path: 'dispatch/customer-returns',     element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/CustomerReturns'))}</ProtectedRoute> },
          { path: 'dispatch/customer-returns/new', element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/CustomerReturnForm'))}</ProtectedRoute> },
          { path: 'dispatch/customer-returns/:id', element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/CustomerReturnDetail'))}</ProtectedRoute> },
          { path: 'dispatch/credit-notes/new', element: <ProtectedRoute module="finance">{lp(() => import('@/pages/dispatch/CreditNoteForm'))}</ProtectedRoute> },
          { path: 'dispatch/credit-notes',   element: <ProtectedRoute module="finance">{lp(() => import('@/pages/dispatch/CreditNotes'))}</ProtectedRoute> },
          { path: 'dispatch/invoices',       element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/Invoices'))}</ProtectedRoute> },

          // ── Finance ────────────────────────────────────────────────────
          { path: 'finance/ar',            element: <ProtectedRoute module="finance">{lp(() => import('@/pages/finance/AccountsReceivable'))}</ProtectedRoute> },
          { path: 'finance/cost-analysis', element: <ProtectedRoute module="finance">{lp(() => import('@/pages/finance/CostAnalysis'))}</ProtectedRoute> },
          { path: 'finance/tally',         element: <ProtectedRoute module="finance">{lp(() => import('@/pages/finance/TallyExport'))}</ProtectedRoute> },
          { path: 'finance/shop-costs',    element: <ProtectedRoute module="finance">{lp(() => import('@/pages/finance/ShopCosts'))}</ProtectedRoute> },

          // ── HR ─────────────────────────────────────────────────────────
          { path: 'hr/employees',    element: <ProtectedRoute module="hr/employees">{lp(() => import('@/pages/hr/Employees'))}</ProtectedRoute> },
          { path: 'hr/salary',       element: <ProtectedRoute module="hr">{lp(() => import('@/pages/hr/Salary'))}</ProtectedRoute> },
          { path: 'hr/attendance',   element: <ProtectedRoute module="hr">{lp(() => import('@/pages/hr/Attendance'))}</ProtectedRoute> },
          { path: 'hr/productivity', element: <ProtectedRoute module="hr">{lp(() => import('@/pages/hr/EmployeeProductivity'))}</ProtectedRoute> },
          { path: 'hr/incentives',   element: <ProtectedRoute module="hr">{lp(() => import('@/pages/hr/IncentiveCalculation'))}</ProtectedRoute> },
          { path: 'hr/training/new', element: <ProtectedRoute module="hr">{lp(() => import('@/pages/hr/TrainingRecordForm'))}</ProtectedRoute> },
          { path: 'hr/training',     element: <ProtectedRoute module="hr">{lp(() => import('@/pages/hr/TrainingRecords'))}</ProtectedRoute> },

          // ── Safety ─────────────────────────────────────────────────────
          { path: 'safety/incidents',  element: <ProtectedRoute module="safety">{lp(() => import('@/pages/safety/SafetyIncidents'))}</ProtectedRoute> },
          { path: 'safety/incidents/new', element: <ProtectedRoute module="safety">{lp(() => import('@/pages/safety/SafetyIncidentForm'))}</ProtectedRoute> },
          { path: 'safety/documents',  element: <ProtectedRoute module="safety">{lp(() => import('@/pages/safety/SafetyDocuments'))}</ProtectedRoute> },
          { path: 'safety/documents/new', element: <ProtectedRoute module="safety">{lp(() => import('@/pages/safety/SafetyDocumentForm'))}</ProtectedRoute> },

          // ── Reports ────────────────────────────────────────────────────
          { path: 'reports/oee',               element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/OEEReport'))}</ProtectedRoute> },
          { path: 'reports/order-progress',    element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/OrderProgress'))}</ProtectedRoute> },
          { path: 'reports/quality',           element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/QualityReport'))}</ProtectedRoute> },
          { path: 'reports/traceability',      element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/TraceabilityReport'))}</ProtectedRoute> },
          { path: 'reports/cost',              element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/CostReport'))}</ProtectedRoute> },
          { path: 'reports/daily-production',  element: <ProtectedRoute module="reports">{lp(() => import('@/pages/shopfloor/DailyProductionReport'))}</ProtectedRoute> },
          { path: 'reports/downtime',          element: <ProtectedRoute module="reports">{lp(() => import('@/pages/shopfloor/MachineDowntimeReport'))}</ProtectedRoute> },
          { path: 'master/shifts',             element: <ProtectedRoute module="master/shifts">{lp(() => import('@/pages/master/Shifts'))}</ProtectedRoute> },
          { path: 'reports/operator-shift',    element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/OperatorShiftReport'))}</ProtectedRoute> },
          { path: 'reports/machine-hourly',    element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/MachineHourlyReport'))}</ProtectedRoute> },

          // ── Admin (each screen needs its permission — Admin → Roles & Permissions) ──
          {
            path: 'admin/users/new',
            element: <ProtectedRoute module="admin/users">{lp(() => import('@/pages/admin/UserForm'))}</ProtectedRoute>,
          },
          {
            path: 'admin/users/:id/edit',
            element: <ProtectedRoute module="admin/users">{lp(() => import('@/pages/admin/UserForm'))}</ProtectedRoute>,
          },
          {
            path: 'admin/users',
            element: (
              <ProtectedRoute module="admin/users">
                {lp(() => import('@/pages/admin/UserManagement'))}
              </ProtectedRoute>
            ),
          },
          {
            path: 'admin/audit-logs',
            element: (
              <ProtectedRoute module="admin/audit-logs">
                {lp(() => import('@/pages/admin/AuditLogs'))}
              </ProtectedRoute>
            ),
          },
          {
            path: 'admin/settings',
            element: (
              <ProtectedRoute module="admin/settings">
                {lp(() => import('@/pages/admin/TenantSettings'))}
              </ProtectedRoute>
            ),
          },
          {
            path: 'admin/roles',
            element: (
              <ProtectedRoute module="admin/roles">
                {lp(() => import('@/pages/admin/RolesPermissions'))}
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

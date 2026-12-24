import { createBrowserRouter } from 'react-router-dom'
import { RootLayout } from '@/layouts/RootLayout'
import { AuthLayout } from '@/layouts/AuthLayout'
import { ProtectedRoute } from '@/components/shared/ProtectedRoute'
import RouteError from '@/pages/errors/RouteError'
import { lp } from './lazyPage'
import { appRoutes } from './appRoutes'

/** A layout (sidebar, top bar, operator frame) that fails: a friendly page instead of the router's raw one */
const routeError = <RouteError />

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
          { path: 'ai', element: lp(() => import('@/pages/platform/AiBilling')) },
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
        path: '/production/material-returns/:id/print',
        element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/MaterialReturnPrint'))}</ProtectedRoute>,
      },
      {
        // The rough quotation of a quote item, for the lead
        path: '/sales/quick-quotes/:id/print',
        element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/quick/QuickQuotePrint'))}</ProtectedRoute>,
      },
      {
        // The printed dispatch note (company challan layout)
        path: '/dispatch/notes/:id/print',
        element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/DispatchNotePrint'))}</ProtectedRoute>,
      },
      {
        // The same challan from Dispatch → Return Challans and Stores (lot / inward returns)
        path: '/dispatch/return-challans/:id/print',
        element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/production/MaterialReturnPrint'))}</ProtectedRoute>,
      },
      {
        path: '/procurement/grn/:id/print',
        element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/GoodsReceiptPrint'))}</ProtectedRoute>,
      },
      {
        path: '/procurement/purchase-orders/:id/print',
        element: <ProtectedRoute module="procurement">{lp(() => import('@/pages/procurement/PurchaseOrderPrint'))}</ProtectedRoute>,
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
        element: lp(() => import('@/layouts/PortalLayout').then(m => ({ default: m.PortalLayout }))),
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
        element: lp(() => import('@/layouts/OperatorLayout').then(m => ({ default: m.OperatorLayout }))),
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
        element: lp(() => import('@/layouts/AppLayout').then(m => ({ default: m.AppLayout }))),
        errorElement: routeError,
        children: [
          ...appRoutes,
        ],
      },

      // Global catch-all
      { path: '*', element: lp(() => import('@/pages/errors/NotFound')) },
    ],
  },
])

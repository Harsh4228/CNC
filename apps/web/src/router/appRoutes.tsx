// The company app's screens (inside the sidebar layout). Every screen is listed in permissions.ts,
// platform/features.ts and the sidebar too (CONSTITUTION: access layers).
import type { RouteObject } from 'react-router-dom'
import { Navigate } from 'react-router-dom'
import { ProtectedRoute } from '@/components/shared/ProtectedRoute'
import { lp } from './lazyPage'
import { LotsRedirect, CustomerRedirect, ProcurementVendorRedirect } from './RouteParts'

export const appRoutes: RouteObject[] = [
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
    // Customers and vendors are one list (Vendors): old customer addresses open the same page there
    { path: 'master/customers/*', element: <CustomerRedirect /> },
    { path: 'master/customers', element: <CustomerRedirect /> },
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
      path: 'master/outside',
      element: <ProtectedRoute module="master/routings">{lp(() => import('@/pages/master/OutsideWork'))}</ProtectedRoute>,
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
      path: 'master/gauges/:id',
      element: <ProtectedRoute module="master/gauges">{lp(() => import('@/pages/master/GaugeView'))}</ProtectedRoute>,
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
    { path: 'sales/chat-quotes',      element: <ProtectedRoute module="sales/chat-quotes">{lp(() => import('@/pages/sales/chatQuotes/ChatQuotes'))}</ProtectedRoute> },
    { path: 'sales/chat-quotes/:id',  element: <ProtectedRoute module="sales/chat-quotes">{lp(() => import('@/pages/sales/chatQuotes/ChatQuoteDetail'))}</ProtectedRoute> },
    { path: 'sales/quick-quotes',     element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/quick/QuickQuotes'))}</ProtectedRoute> },
    { path: 'sales/quick-quotes/new', element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/quick/QuickQuoteForm'))}</ProtectedRoute> },
    { path: 'sales/quick-quotes/:id', element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/quick/QuickQuoteForm'))}</ProtectedRoute> },
    { path: 'sales/quotations',        element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/QuotationList'))}</ProtectedRoute> },
    { path: 'sales/quotations/new',    element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/QuotationForm'))}</ProtectedRoute> },
    { path: 'sales/quotations/:id',    element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/QuotationDetail'))}</ProtectedRoute> },
    { path: 'sales/delivery-schedule', element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/DeliverySchedule'))}</ProtectedRoute> },
    { path: 'sales/orders',            element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/SalesOrderList'))}</ProtectedRoute> },
    { path: 'sales/orders/new',        element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/SalesOrderForm'))}</ProtectedRoute> },
    { path: 'sales/orders/:id',        element: <ProtectedRoute module="sales">{lp(() => import('@/pages/sales/SalesOrderDetail'))}</ProtectedRoute> },
    { path: 'sales/complaints/new', element: <ProtectedRoute module="sales/complaints">{lp(() => import('@/pages/sales/ComplaintForm'))}</ProtectedRoute> },
    { path: 'sales/complaints',        element: <ProtectedRoute module="sales/complaints">{lp(() => import('@/pages/sales/Complaints'))}</ProtectedRoute> },

    // ── Ballooning (its own module) ──
    { path: 'tags',              element: <ProtectedRoute module="tags">{lp(() => import('@/pages/tags/Tags'))}</ProtectedRoute> },
    { path: 'tags/items/:id',    element: <ProtectedRoute module="tags">{lp(() => import('@/pages/tags/TagItem'))}</ProtectedRoute> },
    { path: 'tags/lots/:id',     element: <ProtectedRoute module="tags">{lp(() => import('@/pages/tags/TagLot'))}</ProtectedRoute> },
    { path: 'tags/batches/:id',  element: <ProtectedRoute module="tags">{lp(() => import('@/pages/tags/TagBatch'))}</ProtectedRoute> },
    { path: 'ballooning',        element: <ProtectedRoute module="ballooning">{lp(() => import('@/pages/ballooning/Ballooning'))}</ProtectedRoute> },
    { path: 'ballooning/:revId', element: <ProtectedRoute module="ballooning">{lp(() => import('@/pages/ballooning/BallooningEditor'))}</ProtectedRoute> },

    // ── CAM: code from 3D models (its own module) ──
    { path: 'cam/tool-library', element: <ProtectedRoute module="cam">{lp(() => import('@/pages/cam/CamToolLibrary'))}</ProtectedRoute> },
    { path: 'cam/fixtures', element: <ProtectedRoute module="cam">{lp(() => import('@/pages/cam/CamFixtures'))}</ProtectedRoute> },
    { path: 'cam/cad',    element: <ProtectedRoute module="cam">{lp(() => import('@/pages/cam/cad/CadParts'))}</ProtectedRoute> },
    { path: 'cam/cad/:id', element: <ProtectedRoute module="cam">{lp(() => import('@/pages/cam/cad/CadModeller'))}</ProtectedRoute> },
    { path: 'cam',        element: <ProtectedRoute module="cam">{lp(() => import('@/pages/cam/CamModels'))}</ProtectedRoute> },
    { path: 'cam/:revId', element: <ProtectedRoute module="cam">{lp(() => import('@/pages/cam/CamJob'))}</ProtectedRoute> },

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
    // Vendors are kept in Master → Vendors only (one list, customers included)
    { path: 'procurement/vendors/*',           element: <ProcurementVendorRedirect /> },
    { path: 'procurement/vendors',             element: <ProcurementVendorRedirect /> },

    // ── Stores ─────────────────────────────────────────────────────
    { path: 'stores/stock/item/:itemId', element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/ItemStockDetail'))}</ProtectedRoute> },
    { path: 'stores/stock/item/:itemId/batches', element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/ItemBatches'))}</ProtectedRoute> },
    { path: 'stores/overview',  element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/StockOverview'))}</ProtectedRoute> },
    { path: 'stores/counts/:id', element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/StockCountDetail'))}</ProtectedRoute> },
    { path: 'stores/counts',    element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/StockCounts'))}</ProtectedRoute> },
    { path: 'stores/stock',     element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/Stock'))}</ProtectedRoute> },
    // Material Lots is now a tab of Stock; the old address keeps working and keeps the ?materialId= filter
    { path: 'stores/lots',      element: <LotsRedirect /> },
    // Item Inward is now Goods Receipt without a PO (the client's items for job work)
    { path: 'stores/item-inward',     element: <Navigate to="/procurement/grn" replace /> },
    { path: 'stores/item-inward/new', element: <Navigate to="/procurement/grn/new" replace /> },
    // It was briefly under Master Data; those addresses keep working
    { path: 'master/item-inward',     element: <Navigate to="/procurement/grn" replace /> },
    { path: 'master/item-inward/new', element: <Navigate to="/procurement/grn/new" replace /> },
    // Item Stock is now the "Items" tab of Stock; keep old bookmarks and links working
    { path: 'stores/item-stock',      element: <Navigate to="/stores/stock?tab=items" replace /> },
    // ── Scrap ──────────────────────────────────────────────────────
    { path: 'scrap/stock',      element: <ProtectedRoute module="scrap">{lp(() => import('@/pages/scrap/ScrapStock'))}</ProtectedRoute> },
    { path: 'scrap/orders',     element: <ProtectedRoute module="scrap">{lp(() => import('@/pages/scrap/ScrapOrders'))}</ProtectedRoute> },
    { path: 'scrap/orders/:id', element: <ProtectedRoute module="scrap">{lp(() => import('@/pages/scrap/ScrapOrderDetail'))}</ProtectedRoute> },
    // Scrap is sold on a tax invoice, so selling lives with the other outward documents in Dispatch
    { path: 'scrap/sales',      element: <Navigate to="/dispatch/scrap-sales" replace /> },
    { path: 'scrap/ledger',     element: <ProtectedRoute module="scrap">{lp(() => import('@/pages/scrap/ScrapLedger'))}</ProtectedRoute> },
    { path: 'scrap/types',      element: <ProtectedRoute module="scrap">{lp(() => import('@/pages/scrap/ScrapTypes'))}</ProtectedRoute> },
    // Item Ledger is now the "Items" tab of Ledger; keep old bookmarks working
    { path: 'stores/item-ledger',     element: <Navigate to="/stores/ledger?tab=items" replace /> },
    { path: 'stores/customer-items',  element: <Navigate to="/stores/stock?tab=items" replace /> },
    { path: 'stores/bar-cut',  element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/CutBars'))}</ProtectedRoute> },
    { path: 'stores/issuance',  element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/MaterialIssuance'))}</ProtectedRoute> },
    { path: 'stores/requests',  element: <ProtectedRoute module="stores/requests">{lp(() => import('@/pages/stores/MaterialRequests'))}</ProtectedRoute> },
    { path: 'stores/ledger',    element: <ProtectedRoute module="stores">{lp(() => import('@/pages/stores/Ledger'))}</ProtectedRoute> },

    // ── Production ─────────────────────────────────────────────────
    { path: 'production/work-orders',     element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/WorkOrders'))}</ProtectedRoute> },
    { path: 'production/work-orders/item/:itemId', element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/WorkOrdersOfItem'))}</ProtectedRoute> },
    { path: 'production/work-orders/new', element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/WorkOrderNew'))}</ProtectedRoute> },
    { path: 'production/work-orders/:id', element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/WorkOrderDetail'))}</ProtectedRoute> },
    { path: 'production/job-cards',       element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/JobCards'))}</ProtectedRoute> },
    { path: 'production/job-cards/:id',   element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/JobCardDetail'))}</ProtectedRoute> },
    { path: 'production/machine-queues', element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/MachineQueues'))}</ProtectedRoute> },
    { path: 'production/scheduling',      element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/Scheduling'))}</ProtectedRoute> },
    { path: 'production/job-work',        element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/JobWork'))}</ProtectedRoute> },
    { path: 'production/live',            element: <ProtectedRoute module="production">{lp(() => import('@/pages/production/LiveBoard'))}</ProtectedRoute> },

    // ── Quality ────────────────────────────────────────────────────
    { path: 'quality/spc', element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/SpcReport'))}</ProtectedRoute> },
    { path: 'quality/inspections/new', element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/InspectionForm'))}</ProtectedRoute> },
    { path: 'quality/inspections',      element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/Inspections'))}</ProtectedRoute> },
    { path: 'quality/pieces', element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/PieceRecords'))}</ProtectedRoute> },
    { path: 'quality/stock-check', element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/StockCheck'))}</ProtectedRoute> },
    { path: 'quality/production-check', element: <ProtectedRoute module="quality">{lp(() => import('@/pages/quality/ProductionCheck'))}</ProtectedRoute> },
    // Piece Decisions and the Rework queue are now Production Check (old links and bookmarks keep working)
    { path: 'quality/decisions', element: <Navigate to="/quality/production-check" replace /> },
    { path: 'quality/rework', element: <Navigate to="/quality/production-check?state=rework" replace /> },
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
    // Tooling: one page per job — shelf stock, usage at the machines, inserts issued, tools issued
    { path: 'toolroom/stock',    element: <ProtectedRoute module="toolroom">{lp(() => import('@/pages/toolroom/ToolingStock'))}</ProtectedRoute> },
    { path: 'toolroom/usage',    element: <ProtectedRoute module="toolroom">{lp(() => import('@/pages/toolroom/ToolingUsage'))}</ProtectedRoute> },
    { path: 'toolroom/insert-issues', element: <ProtectedRoute module="toolroom">{lp(() => import('@/pages/toolroom/InsertIssues'))}</ProtectedRoute> },
    { path: 'toolroom/crib',     element: <ProtectedRoute module="toolroom">{lp(() => import('@/pages/toolroom/ToolCrib'))}</ProtectedRoute> },
    { path: 'toolroom/consumption', element: <ProtectedRoute module="toolroom">{lp(() => import('@/pages/toolroom/ToolingConsumption'))}</ProtectedRoute> },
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
    { path: 'dispatch/return-challans', element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/ReturnChallans'))}</ProtectedRoute> },
    { path: 'dispatch/customer-returns',     element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/CustomerReturns'))}</ProtectedRoute> },
    { path: 'dispatch/customer-returns/new', element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/CustomerReturnForm'))}</ProtectedRoute> },
    { path: 'dispatch/customer-returns/:id', element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/CustomerReturnDetail'))}</ProtectedRoute> },
    { path: 'dispatch/credit-notes/new', element: <ProtectedRoute module="finance">{lp(() => import('@/pages/dispatch/CreditNoteForm'))}</ProtectedRoute> },
    { path: 'dispatch/credit-notes',   element: <ProtectedRoute module="finance">{lp(() => import('@/pages/dispatch/CreditNotes'))}</ProtectedRoute> },
    { path: 'dispatch/invoices',       element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/Invoices'))}</ProtectedRoute> },
    { path: 'dispatch/outward',        element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/OutwardRegister'))}</ProtectedRoute> },
    { path: 'dispatch/rejects',        element: <ProtectedRoute module="dispatch">{lp(() => import('@/pages/dispatch/RejectsReturns'))}</ProtectedRoute> },
    { path: 'dispatch/scrap-sales',    element: <ProtectedRoute module="scrap">{lp(() => import('@/pages/dispatch/ScrapSales'))}</ProtectedRoute> },

    // ── Finance ────────────────────────────────────────────────────
    { path: 'finance/ar',            element: <ProtectedRoute module="finance">{lp(() => import('@/pages/finance/AccountsReceivable'))}</ProtectedRoute> },
    { path: 'finance/ap',            element: <ProtectedRoute module="finance">{lp(() => import('@/pages/finance/AccountsPayable'))}</ProtectedRoute> },
    { path: 'finance/ap/new',        element: <ProtectedRoute module="finance">{lp(() => import('@/pages/finance/VendorBillForm'))}</ProtectedRoute> },
    { path: 'finance/ap/:id',        element: <ProtectedRoute module="finance">{lp(() => import('@/pages/finance/VendorBillDetail'))}</ProtectedRoute> },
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
    { path: 'hr/training/:id/edit', element: <ProtectedRoute module="hr">{lp(() => import('@/pages/hr/TrainingRecordForm'))}</ProtectedRoute> },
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
    { path: 'reports/production-time',   element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/ProductionTimeReport'))}</ProtectedRoute> },
    { path: 'reports/operator-shift',    element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/OperatorShiftReport'))}</ProtectedRoute> },
    { path: 'reports/setting-approval',  element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/SettingApprovalReportPage'))}</ProtectedRoute> },
    { path: 'reports/in-process',        element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/InProcessReportPage'))}</ProtectedRoute> },
    { path: 'reports/final-inspection',  element: <ProtectedRoute module="reports">{lp(() => import('@/pages/reports/FinalInspectionReportPage'))}</ProtectedRoute> },
    { path: 'reports/inspection',        element: <Navigate to="/reports/final-inspection" replace /> },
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
      path: 'admin/ai-usage',
      element: <ProtectedRoute module="admin/settings">{lp(() => import('@/pages/admin/AiUsage'))}</ProtectedRoute>,
    },
    {
      path: 'admin/cellmate',
      element: <ProtectedRoute module="admin/cellmate">{lp(() => import('@/pages/admin/CellMateLink'))}</ProtectedRoute>,
    },
    {
      path: 'admin/operator-panel',
      element: <ProtectedRoute module="admin/settings">{lp(() => import('@/pages/admin/OperatorPanelSettings'))}</ProtectedRoute>,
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
]

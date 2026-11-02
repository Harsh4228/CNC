import React, { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  LayoutDashboard, Users, Truck, UserCheck, Settings2, Package, Workflow,
  Boxes, Wrench, Gauge, Clock, ShoppingCart, FileText, DraftingCompass,
  Code2, ClipboardCheck, ShoppingBag, ReceiptText, Warehouse, Factory,
  CalendarDays, CheckSquare, AlertTriangle, Hammer, Clipboard, Send,
  Receipt, DollarSign, BarChart3, UserCog, Shield, ChevronDown,
  ChevronRight, Cog, Layers, TrendingUp, BookOpen, AlertCircle, Cpu,
  Zap, Box, KeyRound, Fingerprint, ListOrdered, BadgeCheck, Wallet, ClipboardList,
} from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { storesApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { usePermissions } from '@/hooks/usePermissions'
import { BrandLogo } from '@/components/shared/BrandLogo'

interface NavItem {
  label: string
  href?: string
  icon: React.ElementType
  children?: NavItem[]
  module?: string
  /** Show a live count next to the label */
  badge?: 'material-requests'
}

const navItems: NavItem[] = [
  { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard, module: 'dashboard' },
  {
    label: 'Master Data', icon: Settings2, module: 'master',
    children: [
      { label: 'Customers', href: '/master/customers', icon: Users, module: 'master/customers' },
      { label: 'Vendors', href: '/master/vendors', icon: Truck, module: 'master/vendors' },
      { label: 'Machines', href: '/master/machines', icon: Cpu, module: 'master/machines' },
      { label: 'Items', href: '/master/items', icon: Package, module: 'master/items' },
      { label: 'Operations', href: '/master/operations', icon: Cog, module: 'master/operations' },
      { label: 'Routings', href: '/master/routings', icon: Workflow, module: 'master/routings' },
      { label: 'Materials', href: '/master/materials', icon: Boxes, module: 'master/materials' },
      { label: 'Tools', href: '/master/tools', icon: Wrench, module: 'master/tools' },
      { label: 'Gauges', href: '/master/gauges', icon: Gauge, module: 'master/gauges' },
      { label: 'Shifts', href: '/master/shifts', icon: Clock, module: 'master/shifts' },
    ],
  },
  {
    label: 'Sales', icon: ShoppingCart, module: 'sales-group',
    children: [
      { label: 'RFQ', href: '/sales/rfq', icon: FileText, module: 'sales' },
      { label: 'Quotations', href: '/sales/quotations', icon: Receipt, module: 'sales' },
      { label: 'Sales Orders', href: '/sales/orders', icon: ShoppingCart, module: 'sales' },
      { label: 'Complaints', href: '/sales/complaints', icon: AlertTriangle, module: 'sales/complaints' },
    ],
  },
  {
    label: 'Engineering', icon: DraftingCompass, module: 'engineering',
    children: [
      { label: 'Drawings', href: '/engineering/drawings', icon: DraftingCompass, module: 'engineering' },
      { label: 'NC Programs', href: '/engineering/nc-programs', icon: Code2, module: 'engineering' },
      { label: 'PPAP', href: '/engineering/ppap', icon: ClipboardCheck, module: 'engineering' },
    ],
  },
  {
    label: 'Procurement', icon: ShoppingBag, module: 'procurement',
    children: [
      { label: 'Purchase Orders', href: '/procurement/purchase-orders', icon: ReceiptText, module: 'procurement' },
      { label: 'Goods Receipt', href: '/procurement/grn', icon: Truck, module: 'procurement' },
      { label: 'Vendors', href: '/procurement/vendors', icon: Users, module: 'procurement' },
    ],
  },
  {
    label: 'Stores', icon: Warehouse, module: 'stores-group',
    children: [
      { label: 'Stock', href: '/stores/stock', icon: Box, module: 'stores' },
      { label: 'Material Lots', href: '/stores/lots', icon: Layers, module: 'stores' },
      { label: 'Item Inward', href: '/stores/item-inward', icon: Truck, module: 'stores' },
      { label: 'Item Stock', href: '/stores/item-stock', icon: Package, module: 'stores' },
      { label: 'Customer Items', href: '/stores/customer-items', icon: Users, module: 'stores' },
      { label: 'Item Ledger', href: '/stores/item-ledger', icon: BookOpen, module: 'stores' },
      { label: 'Material Requests', href: '/stores/requests', icon: ClipboardList, module: 'stores/requests', badge: 'material-requests' },
      { label: 'Issuance', href: '/stores/issuance', icon: Send, module: 'stores' },
      { label: 'Stock Ledger', href: '/stores/ledger', icon: Receipt, module: 'stores' },
    ],
  },
  {
    label: 'Scrap', icon: Layers, module: 'scrap',
    children: [
      { label: 'Scrap Stock', href: '/scrap/stock', icon: Box, module: 'scrap' },
      { label: 'By Sales Order', href: '/scrap/orders', icon: ListOrdered, module: 'scrap' },
      { label: 'Sell Scrap', href: '/scrap/sales', icon: DollarSign, module: 'scrap' },
      { label: 'Scrap Ledger', href: '/scrap/ledger', icon: BookOpen, module: 'scrap' },
      { label: 'Scrap Types', href: '/scrap/types', icon: Settings2, module: 'scrap' },
    ],
  },
  {
    label: 'Production', icon: Factory, module: 'production',
    children: [
      { label: 'Work Orders', href: '/production/work-orders', icon: Clipboard, module: 'production' },
      { label: 'Job Cards', href: '/production/job-cards', icon: FileText, module: 'production' },
      { label: 'Machine Queues', href: '/production/machine-queues', icon: ListOrdered, module: 'production' },
      { label: 'Scheduling', href: '/production/scheduling', icon: CalendarDays, module: 'production' },
    ],
  },
  {
    label: 'Quality', icon: CheckSquare, module: 'quality',
    children: [
      { label: 'Inspections', href: '/quality/inspections', icon: ClipboardCheck, module: 'quality' },
      { label: 'Piece-Wise Insp.', href: '/quality/piece-inspection', icon: Layers, module: 'quality' },
      { label: 'First-off Requests', href: '/quality/first-off', icon: BadgeCheck, module: 'quality' },
      { label: 'Piece Records', href: '/quality/pieces', icon: Fingerprint, module: 'quality' },
      { label: 'Setting Approval', href: '/quality/setting-approval', icon: CheckSquare, module: 'quality' },
      { label: 'NCR', href: '/quality/ncr', icon: AlertTriangle, module: 'quality' },
      { label: 'CAPA', href: '/quality/capa', icon: BookOpen, module: 'quality' },
    ],
  },
  {
    label: 'Tool Room', icon: Wrench, module: 'toolroom',
    children: [
      { label: 'Tool Crib', href: '/toolroom/crib', icon: Wrench, module: 'toolroom' },
      { label: 'Gauges', href: '/toolroom/gauges', icon: Gauge, module: 'toolroom' },
      { label: 'Fixture Assets', href: '/toolroom/fixtures', icon: Hammer, module: 'toolroom' },
    ],
  },
  {
    label: 'Maintenance', icon: Hammer, module: 'maintenance',
    children: [
      { label: 'Tickets', href: '/maintenance/tickets', icon: AlertCircle, module: 'maintenance' },
      { label: 'PM Schedule', href: '/maintenance/pm-schedule', icon: CalendarDays, module: 'maintenance' },
      { label: 'Spare Parts', href: '/maintenance/spare-parts', icon: Cog, module: 'maintenance' },
    ],
  },
  {
    label: 'Dispatch', icon: Send, module: 'dispatch',
    children: [
      { label: 'Finished Goods', href: '/dispatch/finished-goods', icon: Box, module: 'dispatch' },
      { label: 'Dispatch Notes', href: '/dispatch/notes', icon: FileText, module: 'dispatch' },
      { label: 'Invoices', href: '/dispatch/invoices', icon: Receipt, module: 'dispatch' },
    ],
  },
  {
    label: 'Finance', icon: DollarSign, module: 'finance',
    children: [
      { label: 'Accounts Receivable', href: '/finance/ar', icon: DollarSign, module: 'finance' },
      { label: 'Cost Analysis', href: '/finance/cost-analysis', icon: BarChart3, module: 'finance' },
      { label: 'Shop Costs', href: '/finance/shop-costs', icon: Wallet, module: 'finance' },
    ],
  },
  {
    label: 'HR', icon: UserCog, module: 'hr/employees',
    children: [
      { label: 'Employees', href: '/hr/employees', icon: UserCheck, module: 'hr/employees' },
      { label: 'Productivity', href: '/hr/productivity', icon: TrendingUp, module: 'hr' },
      { label: 'Incentives', href: '/hr/incentives', icon: DollarSign, module: 'hr' },
      { label: 'Training', href: '/hr/training', icon: BookOpen, module: 'hr' },
    ],
  },
  {
    label: 'Safety', icon: Shield, module: 'safety',
    children: [
      { label: 'Incidents', href: '/safety/incidents', icon: AlertTriangle, module: 'safety' },
      { label: 'Documents', href: '/safety/documents', icon: FileText, module: 'safety' },
    ],
  },
  {
    label: 'Reports', icon: BarChart3, module: 'reports',
    children: [
      { label: 'OEE', href: '/reports/oee', icon: Zap, module: 'reports' },
      { label: 'Order Progress', href: '/reports/order-progress', icon: TrendingUp, module: 'reports' },
      { label: 'Quality', href: '/reports/quality', icon: CheckSquare, module: 'reports' },
      { label: 'Traceability', href: '/reports/traceability', icon: Layers, module: 'reports' },
      { label: 'Cost', href: '/reports/cost', icon: DollarSign, module: 'reports' },
      { label: 'Daily Production', href: '/reports/daily-production', icon: Factory, module: 'reports' },
      { label: 'Downtime', href: '/reports/downtime', icon: Clock, module: 'reports' },
      { label: 'Operator Shift', href: '/reports/operator-shift', icon: UserCheck, module: 'reports' },
      { label: 'Machine Hourly', href: '/reports/machine-hourly', icon: Gauge, module: 'reports' },
    ],
  },
  {
    label: 'Admin', icon: UserCog, module: 'admin',
    children: [
      { label: 'User Management', href: '/admin/users', icon: Users, module: 'admin/users' },
      { label: 'Roles & Permissions', href: '/admin/roles', icon: KeyRound, module: 'admin/roles' },
      { label: 'Audit Logs', href: '/admin/audit-logs', icon: BookOpen, module: 'admin/audit-logs' },
      { label: 'Settings', href: '/admin/settings', icon: Cog, module: 'admin/settings' },
    ],
  },
]

interface SidebarProps {
  collapsed?: boolean
  onToggle?: () => void
  /** Below md the sidebar is a drawer: shown only while this is true. From md up it is always shown. */
  mobileOpen?: boolean
}

function NavItemComponent({ item, depth = 0 }: { item: NavItem; depth?: number }) {
  const location = useLocation()
  const { canAccess } = usePermissions()
  const [expanded, setExpanded] = useState(() => {
    if (!item.children) return false
    return item.children.some((child) => child.href && location.pathname.startsWith(child.href))
  })

  if (item.module && !canAccess(item.module)) return null

  const isActive = item.href ? location.pathname === item.href : false
  const isChildActive = item.children?.some((c) => c.href && location.pathname.startsWith(c.href))

  if (item.children) {
    return (
      <div>
        <button
          onClick={() => setExpanded(!expanded)}
          className={cn(
            'flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
            'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
            isChildActive && 'text-slate-900'
          )}
        >
          <item.icon className="h-4 w-4 shrink-0 text-slate-400" />
          <span className="flex-1 text-left">{item.label}</span>
          {expanded
            ? <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            : <ChevronRight className="h-3.5 w-3.5 text-slate-400" />}
        </button>
        {expanded && (
          <div className="ml-4 mt-0.5 space-y-0.5 border-l border-slate-200 pl-3">
            {item.children.map((child) => (
              <NavItemComponent key={child.href || child.label} item={child} depth={depth + 1} />
            ))}
          </div>
        )}
      </div>
    )
  }

  if (depth === 0) {
    return (
      <Link
        to={item.href!}
        className={cn(
          'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
          'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
          isActive && 'bg-slate-100 text-slate-900'
        )}
      >
        <item.icon className="h-4 w-4 shrink-0" />
        <span>{item.label}</span>
      </Link>
    )
  }

  return (
    <Link
      to={item.href!}
      className={cn(
        'flex items-center gap-2 rounded px-2 py-1.5 text-sm transition-colors',
        'text-slate-500 hover:bg-slate-100 hover:text-slate-900',
        isActive && 'bg-slate-100 text-slate-900 font-medium'
      )}
    >
      <item.icon className="h-3.5 w-3.5 shrink-0" />
      <span className="flex-1">{item.label}</span>
      {item.badge === 'material-requests' && <PendingRequestsBadge />}
    </Link>
  )
}

/** Pending material requests from the shop floor (stores menu) */
function PendingRequestsBadge() {
  const { data } = useQuery({
    queryKey: ['material-request-summary', 'all'],
    queryFn: () => storesApi.getMaterialRequestSummary(),
    refetchInterval: 30_000,
  })
  const n = data?.PENDING ?? 0
  if (!n) return null
  return <span className="rounded-full bg-amber-500 px-1.5 text-[11px] font-bold leading-5 text-white tabular-nums">{n}</span>
}

export function Sidebar({ collapsed, mobileOpen = false }: SidebarProps) {
  return (
    <aside
      className={cn(
        'fixed left-0 top-0 z-30 flex h-screen flex-col bg-white border-r border-slate-200 transition-all duration-300 md:z-20 md:translate-x-0',
        // Phone drawer: slides in over the page (above its dim overlay)
        mobileOpen ? 'translate-x-0' : '-translate-x-full',
        collapsed ? 'w-0 overflow-hidden' : 'w-64'
      )}
    >
      <div className="flex h-16 shrink-0 items-center border-b border-slate-200 px-4">
        <BrandLogo className="h-12" />
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-3 space-y-0.5">
        {navItems.map((item) => (
          <NavItemComponent key={item.href || item.label} item={item} />
        ))}
      </div>
    </aside>
  )
}

import React, { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  Axis3d, CircleDot, Tags, LayoutDashboard, Users, Truck, UserCheck, Settings2, Package,
  Boxes, Wrench, Grip, Gauge, Clock, ShoppingCart, FileText, DraftingCompass, Calculator,
  Code2, ClipboardCheck, ShoppingBag, ReceiptText, Warehouse, Factory,
  CalendarDays, CheckSquare, AlertTriangle, Hammer, Clipboard, Send, LineChart,
  Receipt, DollarSign, HandCoins, BarChart3, UserCog, Shield, ChevronDown,
  Cog, Layers, TrendingUp, BookOpen, AlertCircle, Cpu, Sparkles,
  Zap, Box, KeyRound, Fingerprint, PackageCheck, ListOrdered, BadgeCheck, Wallet, Monitor,
  PanelLeftClose, PanelLeftOpen, ClipboardList, X, CalendarCheck, Undo2, Download, History, Scissors, QrCode, MessagesSquare,
} from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { storesApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { usePermissions, useHiddenPath } from '@/hooks/usePermissions'
import { useBrand } from '@/lib/brand'
import { BrandLogo } from './BrandLogo'
import { SIDEBAR_CLOSED, SIDEBAR_COLLAPSE_AT, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, clampSidebarWidth } from './sidebarSize'

interface NavItem {
  label: string
  href?: string
  icon: React.ElementType
  children?: NavItem[]
  module?: string
  badge?: 'material-requests'
}

interface NavGroup {
  label: string
  items: NavItem[]
}

const navGroups: NavGroup[] = [
  {
    label: '',
    items: [
      { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard, module: 'dashboard' },
    ],
  },
  {
    label: 'Setup',
    items: [
      {
        label: 'Master Data', icon: Settings2, module: 'master',
        children: [
          { label: 'Vendors',         href: '/master/vendors',        icon: Truck,         module: 'master/vendors' },
          { label: 'Machines',        href: '/master/machines',       icon: Cpu,           module: 'master/machines' },
          { label: 'Items',           href: '/master/items',          icon: Package,       module: 'master/items' },
          { label: 'Operations',      href: '/master/operations',     icon: Cog,           module: 'master/operations' },
          { label: 'Materials',       href: '/master/materials',      icon: Boxes,         module: 'master/materials' },
          { label: 'Tools',           href: '/master/tools',          icon: Wrench,        module: 'master/tools' },
          { label: 'Inserts',         href: '/master/cutting-inserts',icon: Layers,        module: 'master' },
          { label: 'Instruments & Gauges', href: '/master/gauges',         icon: Gauge,         module: 'master/gauges' },
          { label: 'Shifts',          href: '/master/shifts',         icon: Clock,         module: 'master/shifts' },
        ],
      },
      // Quick rough quotations for leads: one click, right under the masters
      { label: 'Quick Quote', href: '/sales/quick-quotes', icon: Calculator, module: 'sales' },
      { label: 'Ballooning', href: '/ballooning', icon: CircleDot, module: 'ballooning' },
      { label: 'Tags', href: '/tags', icon: Tags, module: 'tags' },
      {
        label: 'CAM', icon: Axis3d, module: 'cam',
        children: [
          { label: 'CAM workspace', href: '/cam',               icon: Axis3d, module: 'cam' },
          { label: 'Tool library',  href: '/cam/tool-library',  icon: Wrench, module: 'cam' },
          { label: 'Fixtures',      href: '/cam/fixtures',      icon: Grip,   module: 'cam' },
        ],
      },
    ],
  },
  {
    label: 'Business',
    items: [
      {
        label: 'Sales', icon: ShoppingCart, module: 'sales-group',
        children: [
          { label: 'RFQ',          href: '/sales/rfq',         icon: FileText,      module: 'sales' },
          { label: 'Chat quotes',  href: '/sales/chat-quotes', icon: MessagesSquare, module: 'sales/chat-quotes' },
          { label: 'Quotations',   href: '/sales/quotations',  icon: Receipt,       module: 'sales' },
          { label: 'Sales Orders', href: '/sales/orders',      icon: ShoppingCart,  module: 'sales' },
          { label: 'Delivery Schedule', href: '/sales/delivery-schedule', icon: CalendarDays, module: 'sales' },
          { label: 'Complaints',   href: '/sales/complaints',  icon: AlertTriangle, module: 'sales/complaints' },
        ],
      },
      {
        label: 'Purchase', icon: ShoppingBag, module: 'procurement',
        children: [
          { label: 'Purchase RFQs',   href: '/procurement/rfqs',            icon: ClipboardList, module: 'procurement' },
          { label: 'Purchase Orders', href: '/procurement/purchase-orders', icon: ReceiptText, module: 'procurement' },
          { label: 'Goods Receipt',   href: '/procurement/grn',             icon: Truck,       module: 'procurement' },
          { label: 'Debit Notes',     href: '/procurement/debit-notes',     icon: FileText,    module: 'procurement' },
        ],
      },
      {
        label: 'Engineering', icon: DraftingCompass, module: 'engineering',
        children: [
          { label: 'Drawings',    href: '/engineering/drawings',    icon: DraftingCompass, module: 'engineering' },
          { label: 'NC Programs', href: '/engineering/nc-programs', icon: Code2,           module: 'engineering' },
          { label: 'PPAP',        href: '/engineering/ppap',        icon: ClipboardCheck,  module: 'engineering' },
        ],
      },
    ],
  },
  {
    label: 'Operations',
    items: [
      {
        label: 'Production', icon: Factory, module: 'production',
        children: [
          { label: 'Live Board',      href: '/production/live',           icon: Monitor,      module: 'production' },
          { label: 'Batches',     href: '/production/work-orders',    icon: Clipboard,    module: 'production' },
          { label: 'Job Cards',       href: '/production/job-cards',      icon: FileText,     module: 'production' },
          { label: 'Machine Queues',  href: '/production/machine-queues', icon: ListOrdered,  module: 'production' },
          { label: 'Scheduling',      href: '/production/scheduling',     icon: CalendarDays, module: 'production' },
          { label: 'Job Work',        href: '/production/job-work',       icon: Truck,        module: 'production' },
        ],
      },
      {
        label: 'Stores', icon: Warehouse, module: 'stores-group',
        children: [
          { label: 'Overview', href: '/stores/overview', icon: LayoutDashboard, module: 'stores' },
          { label: 'Stock',    href: '/stores/stock',    icon: Box,     module: 'stores' },
          { label: 'Stock Count', href: '/stores/counts', icon: ClipboardCheck, module: 'stores' },
          { label: 'Material Requests', href: '/stores/requests', icon: ClipboardList, module: 'stores/requests', badge: 'material-requests' },
          { label: 'Cut Bars', href: '/stores/bar-cut', icon: Scissors, module: 'stores' },
          { label: 'Issuance', href: '/stores/issuance', icon: Send,    module: 'stores' },
          { label: 'Ledger',   href: '/stores/ledger',   icon: Receipt, module: 'stores' },
        ],
      },
      {
        label: 'Scrap', icon: Layers, module: 'scrap',
        children: [
          { label: 'Scrap Stock',  href: '/scrap/stock',  icon: Box,          module: 'scrap' },
          { label: 'By Sales Order',href: '/scrap/orders', icon: ListOrdered,  module: 'scrap' },
          { label: 'Scrap Ledger', href: '/scrap/ledger', icon: BookOpen,     module: 'scrap' },
          { label: 'Scrap Types',  href: '/scrap/types',  icon: Settings2,    module: 'scrap' },
        ],
      },
    ],
  },
  {
    label: 'Quality & Shop',
    items: [
      {
        label: 'Quality', icon: CheckSquare, module: 'quality',
        children: [
          { label: 'Inspections',      href: '/quality/inspections',       icon: ClipboardCheck, module: 'quality' },
          { label: 'Piece-Wise Insp.', href: '/quality/piece-inspection',  icon: Layers,         module: 'quality' },
          { label: 'First-off',        href: '/quality/first-off',         icon: BadgeCheck,     module: 'quality' },
          { label: 'Piece Records',    href: '/quality/pieces',            icon: Fingerprint,    module: 'quality' },
          { label: 'Stock Check',      href: '/quality/stock-check',       icon: PackageCheck,   module: 'quality' },
          { label: 'Production Check', href: '/quality/production-check',  icon: BadgeCheck,     module: 'quality' },
          { label: 'Setting Approval', href: '/quality/setting-approval',  icon: CheckSquare,    module: 'quality' },
          { label: 'SPC / Cpk',        href: '/quality/spc',               icon: LineChart,      module: 'quality' },
          { label: 'NCR',              href: '/quality/ncr',               icon: AlertTriangle,  module: 'quality' },
          { label: 'CAPA',             href: '/quality/capa',              icon: BookOpen,       module: 'quality' },
        ],
      },
      {
        label: 'Tool Room', icon: Wrench, module: 'toolroom',
        children: [
          // In the order the work happens: what is on the shelf → what the machines used → what people hold
          { label: 'Tool & insert stock', href: '/toolroom/stock',    icon: Boxes,   module: 'toolroom' },
          { label: 'Usage at machines',   href: '/toolroom/usage',    icon: History, module: 'toolroom' },
          { label: 'Inserts issued',      href: '/toolroom/insert-issues', icon: Undo2, module: 'toolroom' },
          { label: 'Tools issued',        href: '/toolroom/crib',     icon: Wrench,  module: 'toolroom' },
          { label: 'Tooling consumption', href: '/toolroom/consumption', icon: BarChart3, module: 'toolroom' },
          { label: 'Instrument calibration', href: '/toolroom/gauges',   icon: Gauge,   module: 'toolroom' },
          { label: 'Fixture Assets',  href: '/toolroom/fixtures', icon: Hammer,  module: 'toolroom' },
        ],
      },
      {
        label: 'Maintenance', icon: Hammer, module: 'maintenance',
        children: [
          { label: 'Tickets',     href: '/maintenance/tickets',    icon: AlertCircle,  module: 'maintenance' },
          { label: 'PM Schedule', href: '/maintenance/pm-schedule',icon: CalendarDays, module: 'maintenance' },
          { label: 'Spare Parts', href: '/maintenance/spare-parts',icon: Cog,          module: 'maintenance' },
        ],
      },
    ],
  },
  {
    label: 'Dispatch, Finance & HR',
    items: [
      {
        label: 'Dispatch', icon: Send, module: 'dispatch',
        children: [
          { label: 'Finished Goods', href: '/dispatch/finished-goods', icon: Box,      module: 'dispatch' },
          { label: 'Outward Register', href: '/dispatch/outward',      icon: ListOrdered, module: 'dispatch' },
          { label: 'Dispatch Notes', href: '/dispatch/notes',          icon: FileText, module: 'dispatch' },
          { label: 'Invoices',       href: '/dispatch/invoices',       icon: Receipt,  module: 'dispatch' },
          { label: 'Scrap Sales',    href: '/dispatch/scrap-sales',    icon: DollarSign, module: 'scrap' },
          { label: 'Rejects & Returns', href: '/dispatch/rejects',      icon: Undo2,    module: 'dispatch' },
          { label: 'Return Challans', href: '/dispatch/return-challans', icon: FileText, module: 'dispatch' },
          { label: 'Customer Returns', href: '/dispatch/customer-returns', icon: Undo2,  module: 'dispatch' },
          { label: 'Credit Notes',   href: '/dispatch/credit-notes',   icon: ReceiptText, module: 'finance' },
        ],
      },
      {
        label: 'Finance', icon: DollarSign, module: 'finance',
        children: [
          { label: 'Accounts Receivable', href: '/finance/ar',            icon: DollarSign, module: 'finance' },
          { label: 'Accounts Payable',    href: '/finance/ap',            icon: HandCoins,  module: 'finance' },
          { label: 'Cost Analysis',       href: '/finance/cost-analysis', icon: BarChart3,  module: 'finance' },
          { label: 'Shop Costs',          href: '/finance/shop-costs',    icon: Wallet,     module: 'finance' },
          { label: 'Tally Export',        href: '/finance/tally',         icon: Download,   module: 'finance' },
        ],
      },
      {
        label: 'HR', icon: UserCog, module: 'hr/employees',
        children: [
          { label: 'Employees',   href: '/hr/employees',   icon: UserCheck,  module: 'hr/employees' },
          { label: 'Attendance',  href: '/hr/attendance',  icon: CalendarCheck, module: 'hr' },
          { label: 'Salary',      href: '/hr/salary',      icon: Wallet,     module: 'hr' },
          { label: 'Productivity',href: '/hr/productivity', icon: TrendingUp, module: 'hr' },
          { label: 'Incentives',  href: '/hr/incentives',  icon: DollarSign, module: 'hr' },
          { label: 'Training',    href: '/hr/training',    icon: BookOpen,   module: 'hr' },
        ],
      },
      {
        label: 'Safety', icon: Shield, module: 'safety',
        children: [
          { label: 'Incidents', href: '/safety/incidents', icon: AlertTriangle, module: 'safety' },
          { label: 'Documents', href: '/safety/documents', icon: FileText,      module: 'safety' },
        ],
      },
    ],
  },
  {
    label: 'Insights & Settings',
    items: [
      {
        label: 'Reports', icon: BarChart3, module: 'reports',
        children: [
          // Most used first: the shift and hourly sheets, then the inspection reports
          { label: 'Operator Shift',   href: '/reports/operator-shift',   icon: UserCheck,  module: 'reports' },
          { label: 'Machine Hourly',   href: '/reports/machine-hourly',   icon: Gauge,      module: 'reports' },
          { label: 'Production Time',  href: '/reports/production-time',  icon: Clock,      module: 'reports' },
          { label: 'Setting Approval', href: '/reports/setting-approval', icon: ClipboardCheck, module: 'reports' },
          { label: 'In-process Inspection', href: '/reports/in-process',  icon: ClipboardCheck, module: 'reports' },
          { label: 'Final Inspection', href: '/reports/final-inspection', icon: ClipboardCheck, module: 'reports' },
          { label: 'Daily Production', href: '/reports/daily-production', icon: Factory,    module: 'reports' },
          { label: 'Downtime',         href: '/reports/downtime',         icon: Clock,      module: 'reports' },
          { label: 'OEE',              href: '/reports/oee',              icon: Zap,        module: 'reports' },
          { label: 'Order Progress',   href: '/reports/order-progress',   icon: TrendingUp, module: 'reports' },
          { label: 'Quality',          href: '/reports/quality',          icon: CheckSquare,module: 'reports' },
          { label: 'Traceability',     href: '/reports/traceability',     icon: Layers,     module: 'reports' },
          { label: 'Cost',             href: '/reports/cost',             icon: DollarSign, module: 'reports' },
        ],
      },
      {
        label: 'Admin', icon: UserCog, module: 'admin',
        children: [
          { label: 'User Management',    href: '/admin/users',       icon: Users,    module: 'admin/users' },
          { label: 'Roles & Permissions',href: '/admin/roles',       icon: KeyRound, module: 'admin/roles' },
          { label: 'Audit Logs',         href: '/admin/audit-logs',  icon: BookOpen, module: 'admin/audit-logs' },
          { label: 'Settings',           href: '/admin/settings',    icon: Cog,      module: 'admin/settings' },
          { label: 'Operator panel',     href: '/admin/operator-panel', icon: Monitor, module: 'admin/settings' },
          { label: 'AI usage',           href: '/admin/ai-usage',    icon: Sparkles, module: 'admin/settings' },
          { label: 'CellMate',           href: '/admin/cellmate',    icon: QrCode,   module: 'admin/cellmate' },
        ],
      },
    ],
  },
]

/** Every screen of the menu, flat (the top bar search lists them as "Pages") */
export const navPages = (): { label: string; group: string; href: string; module?: string; icon: React.ElementType }[] =>
  navGroups.flatMap(g => g.items.flatMap(item => item.children
    ? item.children.filter(c => c.href).map(c => ({ label: c.label, group: item.label, href: c.href ?? '', module: c.module ?? item.module, icon: c.icon }))
    : item.href ? [{ label: item.label, group: g.label, href: item.href, module: item.module, icon: item.icon }] : []))

/* ── NavItem ─────────────────────────────────────────── */
function activeGroupForPath(pathname: string) {
  return navGroups.flatMap((group) => group.items).find((item) =>
    item.children?.some((child) =>
      child.href && (pathname === child.href || pathname.startsWith(`${child.href}/`)),
    ),
  )?.label ?? null
}

function NavItemComponent({
  item,
  depth = 0,
  collapsed,
  onExpand,
  expandedGroup,
  onGroupToggle,
}: {
  item: NavItem
  depth?: number
  collapsed: boolean
  onExpand?: () => void
  expandedGroup: string | null
  onGroupToggle: (label: string, forceOpen?: boolean) => void
}) {
  const location = useLocation()
  const { canAccess } = usePermissions()
  const hiddenPath = useHiddenPath()
  const expanded = expandedGroup === item.label

  if (item.module && !canAccess(item.module)) return null
  // Features the company does not have; a group left with nothing to open disappears too
  if (hiddenPath(item.href)) return null
  if (item.children && !item.children.some((c) => !hiddenPath(c.href) && (!c.module || canAccess(c.module)))) return null

  const isActive = item.href ? location.pathname === item.href : false
  const isChildActive = item.children?.some((c) => c.href && location.pathname.startsWith(c.href))

  if (item.children) {
    return (
      <div>
        <button
          onClick={() => {
            if (collapsed) onExpand?.()
            onGroupToggle(item.label, collapsed)
          }}
          aria-label={item.label}
          aria-expanded={!collapsed && expanded}
          title={collapsed ? item.label : undefined}
          className={cn(
            'flex w-full items-center gap-2.5 px-2.5 py-2 text-[15px] 2xl:text-base font-medium rounded-lg transition-all duration-150',
            isChildActive
              ? 'text-white bg-white/15'
              : 'text-white hover:bg-white/10',
            collapsed && 'justify-center px-0',
          )}
        >
          <item.icon className="h-[19px] w-[19px] shrink-0" />
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
              <ChevronDown className={cn(
                'h-4 w-4 text-white/80 transition-transform duration-200',
                expanded && '-rotate-180',
              )} />
            </>
          )}
        </button>
        {expanded && !collapsed && (
            <div className="nav-group-open overflow-hidden">
              <div className="ml-2.5 mt-0.5 mb-1 border-l border-white/12 pl-3 space-y-0.5">
                {item.children.map((child) => (
                  <NavItemComponent
                    key={child.href || child.label}
                    item={child}
                    depth={depth + 1}
                    collapsed={false}
                    expandedGroup={expandedGroup}
                    onGroupToggle={onGroupToggle}
                  />
                ))}
              </div>
            </div>
          )}
      </div>
    )
  }

  if (depth === 0) {
    return (
      <Link
        to={item.href!}
        aria-current={isActive ? 'page' : undefined}
        title={collapsed ? item.label : undefined}
        className={cn(
          'flex items-center gap-2.5 px-2.5 py-2 text-[15px] 2xl:text-base font-medium rounded-lg transition-all duration-150',
          isActive ? 'bg-white/20 text-white' : 'text-white hover:bg-white/10',
          collapsed && 'justify-center px-0',
        )}
      >
        <item.icon className="h-[19px] w-[19px] shrink-0" />
        {!collapsed && <span className="min-w-0 truncate">{item.label}</span>}
      </Link>
    )
  }

  return (
    <Link
      to={item.href!}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        'flex items-center gap-2 py-1.5 pl-1.5 pr-2 text-sm 2xl:text-[15px] rounded-md transition-all duration-150',
        isActive
          ? 'bg-white/15 text-white font-semibold border-l-2 border-white'
          : 'text-white/90 hover:text-white hover:bg-white/10',
      )}
    >
      <item.icon className={cn('h-4 w-4 shrink-0', isActive ? 'opacity-100' : 'opacity-80')} />
      <span className="min-w-0 flex-1 truncate" title={item.label}>{item.label}</span>
      {item.badge === 'material-requests' && <PendingRequestsBadge />}
    </Link>
  )
}

function PendingRequestsBadge() {
  const { data } = useQuery({
    queryKey: ['material-request-summary', 'all'],
    queryFn: () => storesApi.getMaterialRequestSummary(),
    refetchInterval: 30_000,
  })
  const n = data?.PENDING ?? 0
  if (!n) return null
  return <span className="rounded-full bg-amber-500 px-1.5 text-2xs font-bold leading-5 text-white tabular-nums">{n}</span>
}

/* ── Sidebar ─────────────────────────────────────────── */
interface SidebarProps {
  collapsed: boolean
  onToggle: () => void
  mobileOpen?: boolean
  /** Open width in px (sidebarSize.ts); changed by dragging the edge */
  width?: number
  onWidthChange?: (width: number) => void
}

/** Past the widest width the edge still moves, but only a little: it feels held, not stuck */
const followPointer = (w: number) => (w > SIDEBAR_MAX ? SIDEBAR_MAX + (w - SIDEBAR_MAX) * 0.2 : Math.max(SIDEBAR_CLOSED, w))

export function Sidebar({ collapsed: collapsedProp, onToggle, mobileOpen = false, width = SIDEBAR_DEFAULT, onWidthChange }: SidebarProps) {
  // While dragging: is the edge in the "fold to icons" zone? (the width itself goes straight to the CSS variable)
  const [dragFolded, setDragFolded] = useState<boolean | null>(null)
  const collapsed = dragFolded ?? collapsedProp
  const { pathname } = useLocation()
  const [expandedGroup, setExpandedGroup] = useState(() => activeGroupForPath(pathname))
  const { name: displayName, logoUrl } = useBrand('company')

  useEffect(() => {
    setExpandedGroup(activeGroupForPath(pathname))
  }, [pathname])

  const toggleGroup = (label: string, forceOpen = false) => {
    setExpandedGroup((current) => !forceOpen && current === label ? null : label)
  }

  // The menu keeps its place. When the PAGE changes, the current page is scrolled into view (only as far as needed). When you
  // open a group yourself, the group is shown whole (or its header at the top if it is longer than the menu), and the list
  // never jumps to the current page that may sit far below.
  const navRef = useRef<HTMLDivElement>(null)
  const seenPath = useRef<string | null>(null)
  useEffect(() => {
    const t = window.setTimeout(() => {
      const nav = navRef.current
      if (!nav) return
      const pageChanged = seenPath.current !== pathname
      seenPath.current = pathname
      if (pageChanged) {
        nav.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' })
        return
      }
      const group = nav.querySelector<HTMLElement>('[aria-expanded="true"]')?.parentElement
      if (!group) return
      const n = nav.getBoundingClientRect(); const g = group.getBoundingClientRect()
      if (g.top < n.top) nav.scrollTop += g.top - n.top - 8
      else if (g.bottom > n.bottom) nav.scrollTop += Math.min(g.bottom - n.bottom + 8, g.top - n.top - 8)
    }, 220)
    return () => window.clearTimeout(t)
  }, [expandedGroup, pathname])

  // Drag the right edge like in other apps: the menu (and the page beside it) follows the pointer and stays at the
  // width you let go at (200–400 px). Past the fold point (140 px) it folds to icons; from icons, drag out to open.
  // While dragging, only the CSS variable changes (no re-render of the pages); the width is saved on release.
  const drag = useRef<{ x: number; startW: number; moved: boolean; shell: HTMLElement | null } | null>(null)
  const setLiveWidth = (shell: HTMLElement | null, px: number) => shell?.style.setProperty('--sidebar-w', `${px}px`)
  const onEdgeDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, startW: collapsedProp ? SIDEBAR_CLOSED : width, moved: false, shell: e.currentTarget.closest<HTMLElement>('[data-app-shell]') }
  }
  const onEdgeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    if (!d.moved && Math.abs(dx) < 3) return
    if (!d.moved) { d.moved = true; d.shell?.setAttribute('data-sidebar-resizing', '') }
    const live = followPointer(d.startW + dx)
    setLiveWidth(d.shell, live)
    const folded = live < SIDEBAR_COLLAPSE_AT
    setDragFolded((f) => (f === folded ? f : folded))
  }
  const onEdgeUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    drag.current = null
    setDragFolded(null)
    if (!d?.moved) return
    d.shell?.removeAttribute('data-sidebar-resizing')
    const end = d.startW + (e.clientX - d.x)
    if (end < SIDEBAR_COLLAPSE_AT) {
      setLiveWidth(d.shell, SIDEBAR_CLOSED)
      if (!collapsedProp) onToggle()
      return
    }
    const next = clampSidebarWidth(end)
    setLiveWidth(d.shell, next)
    onWidthChange?.(next)
    if (collapsedProp) onToggle()
  }
  const nudge = (delta: number) => {
    const next = clampSidebarWidth(width + delta)
    onWidthChange?.(next)
  }

  return (
    <aside data-app-menu
      id="app-sidebar"
      aria-label="Main navigation"
      className={cn(
        // Layers (index.css): over the page and the top bar's level on desktop; on a phone, open, above its dark backdrop
        'fixed left-0 top-0 z-[45] flex h-dvh flex-col bg-sidebar border-r border-white/10 md:z-40 md:translate-x-0',
        // Following the pointer: no animation; let go: glide to open / closed
        // Follows --sidebar-w (AppLayout); no animation while the edge is dragged ([data-sidebar-resizing], index.css)
        'sidebar-follow overflow-hidden transition-[width,transform] duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none',
        mobileOpen ? 'translate-x-0 w-64' : '-translate-x-full w-64 md:w-[var(--sidebar-w)]',
      )}
    >
      {/* Brand + hamburger */}
      <div className={cn(
        'flex h-16 shrink-0 items-center border-b border-white/10 transition-all',
        collapsed ? 'justify-center px-0' : 'gap-2 px-3',
      )}>
        {/* Logo → home */}
        <Link to="/" className={cn('flex items-center gap-2.5 flex-1 min-w-0', collapsed && 'flex-none')}>
          <BrandLogo variant="mark" src={logoUrl ?? null} name={displayName} className="h-9 w-9 rounded-lg bg-white p-1" />
          {!collapsed && (
            <div className="leading-tight min-w-0">
              <p className="text-[15px] font-semibold text-white truncate">{displayName}</p>
              <p className="text-2xs text-white/75 tracking-wider uppercase">Manufacturing ERP</p>
            </div>
          )}
        </Link>

        {/* Hamburger toggle */}
        {!collapsed && (
          <button
            onClick={onToggle}
            className="shrink-0 p-1.5 rounded-md text-white/80 hover:text-white hover:bg-white/10 transition-colors"
            title={mobileOpen ? 'Close navigation' : 'Collapse sidebar'}
            aria-controls="app-sidebar"
            aria-expanded={true}
          >
            {mobileOpen ? <X className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        )}
      </div>

      {/* Expand button when collapsed */}
      {collapsed && (
        <button
          onClick={onToggle}
          className="mx-auto mt-2 p-2 rounded-md text-white/80 hover:text-white hover:bg-white/10 transition-colors"
          title="Expand sidebar"
          aria-controls="app-sidebar"
          aria-expanded={false}
        >
          <PanelLeftOpen className="h-4 w-4" />
        </button>
      )}

      {/* Nav scroll area — no scrollbar */}
      <div
        ref={navRef}
        className="sidebar-nav flex-1 overflow-y-auto overscroll-contain py-3 space-y-5"
        style={{ scrollbarWidth: 'none' }}
      >
        <style>{`.sidebar-nav::-webkit-scrollbar { display: none; }`}</style>
        {navGroups.map((group) => {
          // Check if any item in this group is accessible
          return (
            <div key={group.label}>
              {group.label && !collapsed && (
                <p className="mb-1.5 truncate px-3 text-2xs font-semibold uppercase tracking-widest text-white/60">
                  {group.label}
                </p>
              )}
              <div className={cn('space-y-0.5', collapsed ? 'px-2' : 'px-2')}>
                {group.items.map((item) => (
                  <NavItemComponent
                    key={item.href || item.label}
                    item={item}
                    collapsed={collapsed}
                    onExpand={onToggle}
                    expandedGroup={expandedGroup}
                    onGroupToggle={toggleGroup}
                  />
                ))}
              </div>
            </div>
          )
        })}
      </div>

      {/* Drag handle on the right edge (desktop) */}
      {!mobileOpen && (
        <div role="separator" aria-orientation="vertical" aria-controls="app-sidebar" tabIndex={0}
          aria-label={collapsedProp ? 'Drag right to open the sidebar' : 'Drag to resize the sidebar; drag far left to fold it'}
          aria-valuenow={collapsedProp ? SIDEBAR_CLOSED : width} aria-valuemin={SIDEBAR_MIN} aria-valuemax={SIDEBAR_MAX}
          title={collapsedProp ? 'Drag right to open' : 'Drag to resize · drag far left to fold · double-click: normal width'}
          onDoubleClick={() => { onWidthChange?.(SIDEBAR_DEFAULT); if (collapsedProp) onToggle() }}
          onPointerDown={onEdgeDown} onPointerMove={onEdgeMove} onPointerUp={onEdgeUp} onPointerCancel={onEdgeUp}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle() }
            else if (!collapsedProp && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); nudge(e.key === 'ArrowLeft' ? -16 : 16) }
            else if (collapsedProp && e.key === 'ArrowRight') { e.preventDefault(); onToggle() }
          }}
          className="group absolute -right-1.5 top-0 hidden h-full w-3 cursor-col-resize touch-none md:block focus-visible:outline-none">
          <span aria-hidden="true" className="absolute left-1/2 top-0 h-full w-0.5 -translate-x-1/2 bg-transparent transition-colors group-hover:bg-white/40 group-focus-visible:bg-white/60 group-active:bg-white/60" />
        </div>
      )}
    </aside>
  )
}

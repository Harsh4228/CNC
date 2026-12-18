import { StatTile, StatTileRow } from '@/components/sales/DocBlocks'
import { portalSummary } from '@/components/sales/docLogic'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { LogOut, Package, CheckCircle, Truck, Factory } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import api from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { formatDate, formatCurrency } from '@/lib/utils'
import { BrandLogo } from '@/components/shared/BrandLogo'
import { MachineLoader } from '@/components/shared/MachineLoader'

interface PortalOrderItem {
  id: string
  itemCode: string
  itemName: string
  qty: number
  qtyDispatched: number
  unitPrice?: number
  deliveryDate: string
}

interface PortalOrder {
  id: string
  soNo: string
  poNumber: string
  soDate: string
  deliveryDate: string
  status: string
  items: PortalOrderItem[]
  /** Computed by the API */
  totalQty: number
  dispatchedQty: number
  dispatchPct: number
  operations: {
    name: string
    status: string
    completedQty: number
    plannedQty: number
  }[]
  dispatchHistory: {
    dnNo: string
    date: string
    qty: number
    transporter: string
  }[]
}

const STATUS_CONFIG: Record<string, { label: string; icon: React.ComponentType<any>; color: string }> = {
  OPEN: { label: 'Order Received', icon: Package, color: 'text-blue-600' },
  IN_PROGRESS: { label: 'In Production', icon: Factory, color: 'text-purple-600' },
  DISPATCHED: { label: 'Dispatched', icon: Truck, color: 'text-orange-600' },
  INVOICED: { label: 'Invoiced', icon: CheckCircle, color: 'text-green-600' },
  CLOSED: { label: 'Completed', icon: CheckCircle, color: 'text-green-700' },
}

function OrderCard({ order }: { order: PortalOrder }) {
  const [expanded, setExpanded] = useState(false)
  const config = STATUS_CONFIG[order.status] || STATUS_CONFIG.OPEN
  const StatusIcon = config.icon
  const totalQty = order.totalQty ?? 0
  const dispatchedQty = order.dispatchedQty ?? 0
  const progressPct = order.dispatchPct ?? 0

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="break-all text-base font-mono">{order.soNo}</CardTitle>
              <Badge variant="outline" className="max-w-full truncate text-xs">{order.poNumber ? `PO ${order.poNumber}` : 'No PO number'}</Badge>
            </div>
            <div className="mt-0.5 text-sm text-muted-foreground">
              Ordered {formatDate(order.soDate)} · Due <span className="font-medium text-foreground">{formatDate(order.deliveryDate)}</span>
            </div>
          </div>
          <div className={`flex shrink-0 items-center gap-1.5 ${config.color}`}>
            <StatusIcon className="h-4 w-4" />
            <span className="text-sm font-medium">{config.label}</span>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Items */}
        <div className="space-y-2">
          {order.items.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md bg-muted/50 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1 basis-48">
                <span className="break-words font-medium">{item.itemName}</span>
                <span className="ml-1 break-all text-xs text-muted-foreground">({item.itemCode})</span>
              </div>
              <div className="shrink-0 text-right">
                <div className="font-medium">
                  <span className="text-green-600">{item.qtyDispatched}</span>/{item.qty} pcs
                </div>
                {item.unitPrice != null && (
                  <div className="text-xs text-muted-foreground">{formatCurrency(item.unitPrice)}/pc</div>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Dispatch progress */}
        <div className="space-y-1">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Sent to you so far</span>
            <span>{dispatchedQty}/{totalQty} pcs ({progressPct}%)</span>
          </div>
          <Progress value={progressPct} className="h-2" />
        </div>

        {/* Production progress (expandable) */}
        <Button variant="ghost" size="sm" onClick={() => setExpanded(!expanded)} className="w-full">
          {expanded ? 'Hide' : 'Show'} production steps and deliveries
        </Button>

        {expanded && (
          <div className="space-y-3">
            {order.operations.length > 0 && (
              <div>
                <div className="text-xs font-medium text-muted-foreground mb-2 uppercase tracking-wide">Production Operations</div>
                <div className="space-y-1.5">
                  {order.operations.map((op, i) => (
                    <div key={i} className="flex items-center gap-3 text-sm">
                      <div className={`w-2 h-2 rounded-full flex-shrink-0 ${
                        op.status === 'COMPLETED' ? 'bg-green-500' :
                        op.status === 'IN_PROGRESS' ? 'bg-blue-500' : 'bg-gray-300'
                      }`} />
                      <span className="flex-1">{op.name}</span>
                      <span className="text-muted-foreground text-xs">{op.completedQty}/{op.plannedQty} pcs</span>
                      <Badge variant="outline" className="text-xs">{op.status.replace('_', ' ')}</Badge>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {order.dispatchHistory.length > 0 && (
              <div>
                <Separator className="my-2" />
                <div className="text-xs font-medium text-muted-foreground mb-2 uppercase tracking-wide">Dispatch History</div>
                <div className="space-y-1">
                  {order.dispatchHistory.map((d, i) => (
                    <div key={i} className="flex items-center justify-between text-sm">
                      <div>
                        <span className="font-mono text-xs">{d.dnNo}</span>
                        <span className="text-muted-foreground ml-2 text-xs">{formatDate(d.date)}</span>
                      </div>
                      <div className="text-right text-xs">
                        <div className="font-medium">{d.qty} pcs</div>
                        <div className="text-muted-foreground">{d.transporter}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export default function PortalOrders() {
  const navigate = useNavigate()
  const { user, isAuthenticated, logout } = useAuth()
  const [customer, setCustomer] = useState<any>(null)

  useEffect(() => {
    // The API resolves the customer from the signed CUSTOMER token — nothing is sent from here.
    if (!isAuthenticated) { navigate('/portal/login'); return }
    try {
      const cust = sessionStorage.getItem('portal-customer')
      setCustomer(cust ? JSON.parse(cust) : { name: user?.name ?? user?.email })
    } catch {
      setCustomer({ name: user?.name ?? user?.email })
    }
  }, [navigate, isAuthenticated, user])

  const { data, isLoading } = useQuery({
    queryKey: ['portal-orders'],
    queryFn: () => api.get('/portal/orders').then((r) => r.data),
    enabled: isAuthenticated,
  })

  const orders: PortalOrder[] = data?.items || []
  const summary = portalSummary(orders)

  const handleLogout = async () => {
    sessionStorage.removeItem('portal-customer')
    await logout()
    navigate('/portal/login')
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="bg-card border-b sticky top-0 z-10">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <BrandLogo className="h-9 max-w-[160px]" />
            <span className="h-8 w-px shrink-0 bg-slate-200" />
            <div className="min-w-0">
              <div className="font-semibold text-sm">Order Tracking Portal</div>
              {customer && <div className="text-xs text-muted-foreground">{customer.name}</div>}
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={handleLogout}>
            <LogOut className="h-4 w-4 mr-1" /> Sign Out
          </Button>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-6 space-y-4">
        <div>
          <h2 className="text-lg font-semibold">Your orders</h2>
          <p className="text-sm text-muted-foreground">Where each order stands, and what has been delivered to you.</p>
        </div>

        {!isLoading && orders.length > 0 && (
          <StatTileRow>
            <StatTile label="Orders">{summary.orders}</StatTile>
            <StatTile label="Still open">{summary.open}</StatTile>
            <StatTile label="Pieces to come">{summary.pending.toLocaleString()}</StatTile>
            <StatTile label="Late" tone={summary.late ? 'danger' : 'good'} hint={summary.late ? 'Past the due date' : 'Nothing late'}>{summary.late}</StatTile>
          </StatTileRow>
        )}

        {isLoading && (
          <div className="text-center py-12 text-muted-foreground">
            <MachineLoader label="Loading orders..." />
          </div>
        )}

        {!isLoading && orders.length === 0 && (
          <Card>
            <CardContent className="pt-8 pb-8 text-center text-muted-foreground">
              <Package className="h-12 w-12 mx-auto mb-3 opacity-20" />
              <p className="font-medium text-foreground">No active orders right now.</p>
              <p className="mt-1 text-sm">New orders show up here as soon as they are entered. If one is missing, ask your account manager.</p>
            </CardContent>
          </Card>
        )}

        {orders.map((order) => (
          <OrderCard key={order.id} order={order} />
        ))}
      </main>

      <footer className="text-center text-xs text-muted-foreground py-6">
        This is a read-only view of your order status. For queries, contact your account manager.
      </footer>
    </div>
  )
}

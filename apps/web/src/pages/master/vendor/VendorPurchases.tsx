// Vendor page, purchase side: pending POs, PO and GRN history and supplier performance. The sales side (parts,
// quotes, orders, dispatches, invoices) is on the same page — customers and vendors are one record.
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { StatusBadge, StarRating } from '@/components/shared/StatusBadge'
import { DataTable } from '@/components/shared/DataTable'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { TabsContent } from '@/components/ui/tabs'
import { masterApi } from '@/lib/api'
import { formatDate, formatCurrency } from '@/lib/utils'

export const VENDOR_TYPE_LABELS: Record<string, string> = {
  MATERIAL: 'Material Supplier',
  SERVICE: 'Service Provider',
  BOTH: 'Material & Service',
}

const money = (v: unknown) => (v === undefined || v === null ? '—' : formatCurrency(Number(v)))

/** Purchase orders, goods receipts and the supplier summary of one vendor */
export function useVendorPurchases(id: string) {
  const po = useQuery({ queryKey: ['vendor-pos', id], queryFn: () => masterApi.getVendorPOs(id), enabled: !!id })
  const grn = useQuery({ queryKey: ['vendor-grns', id], queryFn: () => masterApi.getVendorGRNs(id), enabled: !!id })
  // Spend / value fields are absent for roles without cost access
  const { data: summary } = useQuery({ queryKey: ['vendor-summary', id], queryFn: () => masterApi.getVendorSummary(id), enabled: !!id })
  const pos: any[] = Array.isArray(po.data) ? po.data : (po.data?.items ?? [])
  const grns: any[] = Array.isArray(grn.data) ? grn.data : (grn.data?.items ?? [])
  return {
    po, grn, pos, grns,
    pendingPos: pos.filter((p: any) => p.isPending),
    deliveredCount: Number(summary?.deliveredCount ?? 0),
    onTimeCount: Number(summary?.onTimeCount ?? 0),
    onTimeDeliveryPct: Number(summary?.onTimeDeliveryPct ?? 0),
    overdueCount: Number(summary?.overdueCount ?? 0),
    statusCounts: (summary?.statusCounts ?? {}) as Record<string, number>,
    totalSpend: summary?.totalSpend as unknown,
    pendingValue: summary?.pendingValue as unknown,
  }
}
export type VendorPurchases = ReturnType<typeof useVendorPurchases>

const poColumns: ColumnDef<any>[] = [
  { accessorKey: 'poNo', header: 'PO#', cell: ({ getValue }) => <span className="font-mono text-xs font-semibold">{getValue() as string}</span> },
  { accessorKey: 'poDate', header: 'Date', cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' } },
  {
    accessorKey: 'expectedDelivery', header: 'Expected',
    cell: ({ getValue }) => {
      const v = getValue() as string
      if (!v) return '-'
      return <span className={new Date(v) < new Date() ? 'text-red-600 font-medium' : ''}>{formatDate(v)}</span>
    },
  },
  { accessorKey: 'poType', header: 'Type', cell: ({ getValue }) => <span className="text-xs">{getValue() as string}</span>, meta: { filterType: 'select' } },
  { accessorKey: 'totalAmount', header: 'Amount', cell: ({ getValue }) => money(getValue()), meta: { filterType: 'number' } },
  { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' } },
]

const grnColumns: ColumnDef<any>[] = [
  { accessorKey: 'grnNo', header: 'GRN#', cell: ({ getValue }) => <span className="font-mono text-xs font-semibold">{getValue() as string}</span> },
  { accessorKey: 'receivedDate', header: 'Received', cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' } },
  { accessorKey: 'challanNo', header: 'Challan No', cell: ({ getValue }) => getValue() as string || '-' },
  { accessorKey: 'vehicleNo', header: 'Vehicle No', cell: ({ getValue }) => getValue() as string || '-' },
  { accessorKey: 'notes', header: 'Notes', cell: ({ getValue }) => <span className="text-xs text-muted-foreground">{getValue() as string || '-'}</span> },
]

const pendingColumns: ColumnDef<any>[] = [
  { accessorKey: 'poNo', header: 'PO#', cell: ({ getValue }) => <span className="font-mono text-xs font-semibold">{getValue() as string}</span> },
  { accessorKey: 'poDate', header: 'PO Date', cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' } },
  {
    accessorKey: 'expectedDelivery', header: 'Expected',
    cell: ({ getValue, row }) => {
      const v = getValue() as string
      if (!v) return <span className="text-muted-foreground">-</span>
      const daysLeft = Number(row.original.daysToDelivery ?? 0)
      const overdue = daysLeft < 0
      return (
        <span className={overdue ? 'text-red-600 font-medium' : daysLeft <= 3 ? 'text-amber-600' : ''}>
          {formatDate(v)} {overdue ? `(${Math.abs(daysLeft)}d late)` : daysLeft === 0 ? '(today)' : `(${daysLeft}d)`}
        </span>
      )
    },
  },
  { accessorKey: 'totalAmount', header: 'Value', cell: ({ getValue }) => money(getValue()), meta: { filterType: 'number' } },
  { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' } },
]

/** The purchase tabs' contents; rendered inside the page's <Tabs> */
export function VendorPurchaseTabs({ p, rating, leadTimeDays }: { p: VendorPurchases; rating?: number | null; leadTimeDays?: number | null }) {
  const { po, grn, pos, grns, pendingPos, onTimeDeliveryPct, onTimeCount, deliveredCount, statusCounts, totalSpend } = p
  return (
    <>
      <TabsContent value="pending" className="mt-4">
        <DataTable error={po.error ? String(po.error) : undefined} onRetry={() => { void po.refetch() }} tableId="pages-master-vendor-detail-1"
          columns={pendingColumns} data={pendingPos} emptyMessage="No pending purchase orders" />
      </TabsContent>

      <TabsContent value="po-history" className="mt-4">
        <DataTable error={po.error ? String(po.error) : undefined} onRetry={() => { void po.refetch() }} tableId="pages-master-vendor-detail-2"
          columns={poColumns} data={pos} emptyMessage="No purchase orders found" />
      </TabsContent>

      <TabsContent value="grn-history" className="mt-4">
        <DataTable error={grn.error ? String(grn.error) : undefined} onRetry={() => { void grn.refetch() }} tableId="pages-master-vendor-detail-3"
          columns={grnColumns} data={grns} emptyMessage="No goods receipts found" />
      </TabsContent>

      <TabsContent value="supplier" className="mt-4">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="pt-6 text-center">
              <p className={`text-4xl font-bold ${onTimeDeliveryPct >= 90 ? 'text-green-600' : onTimeDeliveryPct >= 70 ? 'text-amber-600' : 'text-red-600'}`}>
                {onTimeDeliveryPct}%
              </p>
              <p className="text-sm text-muted-foreground mt-1">On-time Delivery</p>
              <p className="text-xs text-muted-foreground">{onTimeCount}/{deliveredCount} orders</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6 text-center">
              <p className="text-4xl font-bold">{pos.length}</p>
              <p className="text-sm text-muted-foreground mt-1">Purchase Orders</p>
              <p className="text-xs text-muted-foreground">{grns.length} GRNs raised</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6 text-center">
              <p className="text-4xl font-bold text-primary">{money(totalSpend)}</p>
              <p className="text-sm text-muted-foreground mt-1">Total Spend</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6 text-center">
              <p className="text-4xl font-bold">{leadTimeDays != null ? `${leadTimeDays}d` : '-'}</p>
              <p className="text-sm text-muted-foreground mt-1">Promised Lead Time</p>
              <div className="mt-2"><StarRating value={rating ?? undefined} /></div>
            </CardContent>
          </Card>
        </div>

        {pos.length > 0 && (
          <Card className="mt-4">
            <CardHeader><CardTitle className="text-sm">Orders by Status</CardTitle></CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                {['DRAFT', 'SENT', 'PARTIAL', 'RECEIVED', 'CLOSED', 'CANCELLED'].map((s) => {
                  const count = statusCounts[s] ?? 0
                  if (count === 0) return null
                  return (
                    <div key={s} className="text-center">
                      <p className="text-2xl font-bold">{count}</p>
                      <StatusBadge status={s} />
                    </div>
                  )
                })}
              </div>
            </CardContent>
          </Card>
        )}
      </TabsContent>
    </>
  )
}

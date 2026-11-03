import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { scrapApi } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'
import { kg, SO_STATUS, type SoScrapStatus } from './scrapUi'

export type OrderRow = {
  soId: string; soNo: string; soStatus: string; customer: string | null
  expectedKg: number; producedKg: number; remainingKg: number; status: SoScrapStatus; gaps: number; expectedValue: number | null
}

/** For each sales order: the scrap it should make from its quantities, what was made, and what is still to come. */
export default function ScrapOrders() {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const navigate = useNavigate()
  const [status, setStatus] = useState<'ALL' | SoScrapStatus>('ALL')

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['scrap-orders', page, search, status],
    queryFn: () => scrapApi.getOrders({ page, pageSize: 20, search, status: status === 'ALL' ? undefined : status }),
  })

  const columns: ColumnDef<OrderRow>[] = [
    {
      id: 'order', header: 'Sales order',
      cell: ({ row: { original: r } }) => <div><p className="font-mono font-medium">{r.soNo}</p><p className="text-xs text-muted-foreground">{r.customer ?? '-'}</p></div>, accessorFn: (record) => [record?.soNo, record?.customer].filter(value => value !== null && value !== undefined).join(' ')},
    { accessorKey: 'expectedKg', header: 'Expected', cell: ({ row: { original: r } }) => (
      <div>{r.gaps > 0 && r.expectedKg === 0 ? <span className="text-muted-foreground">-</span> : kg(r.expectedKg)}
        {r.expectedValue !== null && <p className="text-xs text-muted-foreground">≈ {formatCurrency(r.expectedValue)}</p>}</div>
    ) , meta: { filterType: 'number' }},
    { accessorKey: 'producedKg', header: 'Produced', cell: ({ getValue }) => <span className="font-semibold">{kg(getValue() as number)}</span> , meta: { filterType: 'number' }},
    { accessorKey: 'remainingKg', header: 'Still to come', cell: ({ getValue }) => kg(getValue() as number) , meta: { filterType: 'number' }},
    {
      id: 'progress', header: 'Progress',
      cell: ({ row: { original: r } }) => {
        const pct = r.expectedKg > 0 ? Math.min(100, Math.round((r.producedKg / r.expectedKg) * 100)) : 0
        return (
          <div className="w-32">
            <div className="h-2 overflow-hidden rounded-full bg-muted"><div className={`h-full ${r.status === 'OVER' ? 'bg-blue-500' : 'bg-green-500'}`} style={{ width: `${pct}%` }} /></div>
            <p className="mt-1 text-xs text-muted-foreground">{pct}%</p>
          </div>
        )
      }, accessorFn: (record) => [record?.expectedKg, record?.producedKg].filter(value => value !== null && value !== undefined).join(' ')},
    {
      accessorKey: 'status', header: 'Status',
      cell: ({ row: { original: r } }) => (
        <div className="flex flex-col items-start gap-1">
          <Badge variant={SO_STATUS[r.status].variant} className="whitespace-nowrap text-xs">{SO_STATUS[r.status].label}</Badge>
          {r.gaps > 0 && <span className="flex items-center gap-1 text-xs text-amber-700"><AlertTriangle className="h-3 w-3" />{r.gaps} line{r.gaps > 1 ? 's' : ''} not worked out</span>}
        </div>
      ), meta: { filterType: 'select' }},
  ]

  return (
    <div>
      <PageHeader
        title="Scrap by Sales Order"
        description="Scrap each order should produce, what was produced and what is left"
        breadcrumbs={[{ label: 'Scrap' }, { label: 'By Sales Order' }]}
        actions={
          <Select value={status} onValueChange={(v) => { setStatus(v as typeof status); setPage(1) }}>
            <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All orders</SelectItem>
              {(Object.keys(SO_STATUS) as SoScrapStatus[]).map((s) => <SelectItem key={s} value={s}>{SO_STATUS[s].label}</SelectItem>)}
            </SelectContent>
          </Select>
        }
      />
      <DataTable tableId="pages-scrap-scrap-orders" error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={{ columns: [], search: true }}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        onSearch={(value) => { setSearch(value); setPage(1) }}
        searchable

        searchPlaceholder="Search order or customer..."
        onRowClick={(r: OrderRow) => navigate(`/scrap/orders/${r.soId}`)}
      />
    </div>
  )
}

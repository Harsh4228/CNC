import { DataTable } from '@/components/shared/DataTable'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Badge } from '@/components/ui/badge'
import { scrapApi } from '@/lib/api'
import { formatCurrency, formatDateTime } from '@/lib/utils'
import { kg, SO_STATUS, SOURCE_LABEL, type SoScrapStatus } from './scrapUi'
import type { OrderRow } from './ScrapOrders'

type Line = {
  itemId: string; itemCode: string; itemName: string; qty: number; scrapKgPerPiece: number | null; expectedKg: number | null
  scrapTypeName: string | null; gap: string | null
}
type Produced = { id: string; createdAt: string; qtyKg: string; source: 'MACHINING' | 'REJECTION' | null; pieces: string | null; woNo: string | null; itemCode: string | null; scrapTypeName: string }
type Detail = OrderRow & { lines: Line[]; produced: Produced[] }

const Stat = ({ label, value, tone }: { label: string; value: string; tone?: string }) => (
  <div><p className="text-xs text-muted-foreground">{label}</p><p className={`text-2xl font-bold tabular-nums ${tone ?? ''}`}>{value}</p></div>
)

/** One sales order: what each line should produce, what the work orders actually produced, and what is left. */
export default function ScrapOrderDetail() {
  const { id = '' } = useParams<{ id: string }>()
  const { data, isLoading, isError , error: tableReadError0, refetch: retryReadTable0 } = useQuery<Detail>({ queryKey: ['scrap-order', id], queryFn: () => scrapApi.getOrder(id), enabled: !!id })

  if (isLoading) return <MachineLoader label="Loading scrap order..." />
  if (isError || !data) return <p className="p-6 text-sm text-muted-foreground">No scrap is expected or booked for this order.</p>
  const st = SO_STATUS[data.status as SoScrapStatus]

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Scrap · ${data.soNo}`}
        description={data.customer ?? undefined}
        breadcrumbs={[{ label: 'Scrap' }, { label: 'By Sales Order', href: '/scrap/orders' }, { label: data.soNo }]}
        backHref="/scrap/orders"
        actions={<Badge variant={st.variant}>{st.label}</Badge>}
      />

      <div className="grid grid-cols-2 gap-4 rounded-lg border p-4 md:grid-cols-4">
        <Stat label="Expected" value={kg(data.expectedKg)} />
        <Stat label="Produced" value={kg(data.producedKg)} tone="text-green-600" />
        <Stat label="Still to come" value={kg(data.remainingKg)} tone={data.remainingKg > 0 ? 'text-amber-600' : ''} />
        <Stat label="Expected value" value={data.expectedValue === null ? '-' : formatCurrency(data.expectedValue)} />
      </div>

      <div className="rounded-lg border">
        <p className="border-b px-4 py-2 text-sm font-medium">Expected per order line</p>
        <DataTable<NonNullable<NonNullable<typeof data>['lines']>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-scrap-scrap-order-detail-detail-1" data={data.lines ?? []} columns={[
            {
                id: 'itemName', header: "Item", accessorFn: (l, index) => [l?.itemName, l?.itemCode]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                    const l = row.original;
                    return <div className="px-4 py-2"><p className="font-medium">{l.itemName}</p><p className="font-mono text-xs text-muted-foreground">{l.itemCode}</p></div>;
                }
            },
            {
                id: 'qty', header: "Qty", accessorFn: (l, index) => l?.qty, meta: { filterType: 'number' }, cell: ({ row }) => {
                    const l = row.original;
                    return <div className="px-4 py-2 text-right">{l.qty.toLocaleString('en-IN')}</div>;
                }
            },
            {
                id: 'scrapKgPerPiece', header: "Scrap / piece", accessorFn: (l, index) => l?.scrapKgPerPiece === null ? '-' : `${l?.scrapKgPerPiece} kg`, cell: ({ row }) => {
                    const l = row.original;
                    return <div className="px-4 py-2 text-right">{l.scrapKgPerPiece === null ? '-' : `${l.scrapKgPerPiece} kg`}</div>;
                }
            },
            {
                id: 'expectedKg', header: "Expected", accessorFn: (l, index) => l?.expectedKg === null ? '-' : kg(l?.expectedKg), cell: ({ row }) => {
                    const l = row.original;
                    return <div className="px-4 py-2 text-right font-semibold">{l.expectedKg === null ? '-' : kg(l.expectedKg)}</div>;
                }
            },
            {
                id: 'gap', header: "Scrap type", accessorFn: (l, index) => l?.gap, cell: ({ row }) => {
                    const l = row.original;
                    return <div className="px-4 py-2">{l.gap
                            ? <span className="flex items-center gap-1 text-xs text-amber-700"><AlertTriangle className="h-3 w-3 shrink-0"/>{l.gap}</span>
                            : l.scrapTypeName}</div>;
                }
            }
        ]} />
      </div>

      <div className="rounded-lg border">
        <p className="border-b px-4 py-2 text-sm font-medium">Produced so far</p>
        {data.produced.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">Nothing yet — scrap is booked when a work order of this order completes.</p>
        ) : (
          <DataTable<NonNullable<NonNullable<typeof data>['produced']>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-scrap-scrap-order-detail-detail-2" data={data.produced ?? []} columns={[
              {
                  id: 'createdAt', header: "When", accessorFn: (p, index) => p?.createdAt, meta: { filterType: 'date' }, cell: ({ row }) => {
                      const p = row.original;
                      return <div className="whitespace-nowrap px-4 py-2 text-xs">{formatDateTime(p.createdAt)}</div>;
                  }
              },
              {
                  id: 'woNo', header: "Work order", accessorFn: (p, index) => [p?.woNo, p?.itemCode]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                      const p = row.original;
                      return <div className="px-4 py-2 font-mono text-xs">{p.woNo ?? '-'}<p className="text-muted-foreground">{p.itemCode}</p></div>;
                  }
              },
              {
                  id: 'source', header: "From", accessorFn: (p, index) => [p.source ? SOURCE_LABEL[p.source] : '-', Number(p.pieces)].filter(value => value !== null && value !== undefined).join(' '), cell: ({ row }) => {
                      const p = row.original;
                      return <div className="px-4 py-2 text-xs">{p.source ? SOURCE_LABEL[p.source] : '-'}{p.pieces ? <span className="text-muted-foreground"> · {Number(p.pieces)} pcs</span> : null}</div>;
                  }
              },
              {
                  id: 'scrapTypeName', header: "Scrap type", accessorFn: (p, index) => p?.scrapTypeName, cell: ({ row }) => {
                      const p = row.original;
                      return <div className="px-4 py-2">{p.scrapTypeName}</div>;
                  }
              },
              {
                  id: 'qtyKg', header: "Qty", accessorFn: (p, index) => p?.qtyKg, meta: { filterType: 'number' }, cell: ({ row }) => {
                      const p = row.original;
                      return <div className="px-4 py-2 text-right font-semibold">{kg(p.qtyKg)}</div>;
                  }
              }
          ]} />
        )}
      </div>
    </div>
  )
}

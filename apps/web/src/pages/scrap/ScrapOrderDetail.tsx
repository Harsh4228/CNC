import { useParams, Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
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
  const { data, isLoading, isError } = useQuery<Detail>({ queryKey: ['scrap-order', id], queryFn: () => scrapApi.getOrder(id), enabled: !!id })

  if (isLoading) return <p className="p-6 text-sm text-muted-foreground">Loading...</p>
  if (isError || !data) return <p className="p-6 text-sm text-muted-foreground">No scrap is expected or booked for this order.</p>
  const st = SO_STATUS[data.status as SoScrapStatus]

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Scrap · ${data.soNo}`}
        description={data.customer ?? undefined}
        breadcrumbs={[{ label: 'Scrap' }, { label: 'By Sales Order', href: '/scrap/orders' }, { label: data.soNo }]}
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
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground">
            <th className="px-4 py-2 font-medium">Item</th><th className="px-4 py-2 text-right font-medium">Qty</th>
            <th className="px-4 py-2 text-right font-medium">Scrap / piece</th><th className="px-4 py-2 text-right font-medium">Expected</th><th className="px-4 py-2 font-medium">Scrap type</th>
          </tr></thead>
          <tbody className="divide-y">
            {data.lines.map((l) => (
              <tr key={l.itemId}>
                <td className="px-4 py-2"><p className="font-medium">{l.itemName}</p><p className="font-mono text-xs text-muted-foreground">{l.itemCode}</p></td>
                <td className="px-4 py-2 text-right">{l.qty.toLocaleString('en-IN')}</td>
                <td className="px-4 py-2 text-right">{l.scrapKgPerPiece === null ? '-' : `${l.scrapKgPerPiece} kg`}</td>
                <td className="px-4 py-2 text-right font-semibold">{l.expectedKg === null ? '-' : kg(l.expectedKg)}</td>
                <td className="px-4 py-2">
                  {l.gap
                    ? <span className="flex items-center gap-1 text-xs text-amber-700"><AlertTriangle className="h-3 w-3 shrink-0" />{l.gap}</span>
                    : l.scrapTypeName}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="rounded-lg border">
        <p className="border-b px-4 py-2 text-sm font-medium">Produced so far</p>
        {data.produced.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">Nothing yet — scrap is booked when a work order of this order completes.</p>
        ) : (
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs text-muted-foreground">
              <th className="px-4 py-2 font-medium">When</th><th className="px-4 py-2 font-medium">Work order</th><th className="px-4 py-2 font-medium">From</th>
              <th className="px-4 py-2 font-medium">Scrap type</th><th className="px-4 py-2 text-right font-medium">Qty</th>
            </tr></thead>
            <tbody className="divide-y">
              {data.produced.map((p) => (
                <tr key={p.id}>
                  <td className="whitespace-nowrap px-4 py-2 text-xs">{formatDateTime(p.createdAt)}</td>
                  <td className="px-4 py-2 font-mono text-xs">{p.woNo ?? '-'}<p className="text-muted-foreground">{p.itemCode}</p></td>
                  <td className="px-4 py-2 text-xs">{p.source ? SOURCE_LABEL[p.source] : '-'}{p.pieces ? <span className="text-muted-foreground"> · {Number(p.pieces)} pcs</span> : null}</td>
                  <td className="px-4 py-2">{p.scrapTypeName}</td>
                  <td className="px-4 py-2 text-right font-semibold">{kg(p.qtyKg)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="text-xs text-muted-foreground"><Link to="/scrap/orders" className="underline">Back to all orders</Link></p>
    </div>
  )
}

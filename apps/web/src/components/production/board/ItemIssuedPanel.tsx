import { DataTable } from '@/components/shared/DataTable'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { AlertTriangle } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { storesApi } from '@/lib/api'
import { formatDateTime, formatQty } from '@/lib/utils'

type Recon = {
  workOrder: { id: string; woNo: string; qty: number; unit: string; itemCode: string; itemName: string; status: string }
  issued: number; good: number; rejected: number; open: number; unaccounted: number
  issues: { id: string; qty: string; issuedAt: string; lotNo: string; ownerType: 'OWN' | 'CUSTOMER'; customerName: string | null; challanNo: string; doneBy: string | null }[]
}

const Stat = ({ label, value, tone }: { label: string; value: string; tone?: string }) => (
  <div>
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className={`text-2xl font-bold tabular-nums ${tone ?? ''}`}>{value}</p>
  </div>
)

/** Item stock handed to the work order against what production made: good, rejected, still open — and what is unaccounted for. */
export function ItemIssuedPanel({ woId }: { woId: string }) {
  const { data, isLoading, refetch , error: tableReadError0 } = useQuery<Recon>({
    queryKey: ['wo-item-recon', woId],
    queryFn: () => storesApi.getWorkOrderItemReconciliation(woId),
  })
  if (isLoading) return <MachineLoader label="Loading issued items..." size="sm" />
  if (!data) return (
    <div role="alert" className="space-y-3 p-4 text-sm">
      <p className="text-destructive">Unable to load issued items.</p>
      <Button variant="outline" onClick={() => refetch()}>Try again</Button>
    </div>
  )

  const u = data.workOrder.unit
  const short = data.issued < data.workOrder.qty
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4 rounded-lg border p-4 md:grid-cols-5">
        <Stat label="Work order qty" value={formatQty(data.workOrder.qty, u)} />
        <Stat label="Issued" value={formatQty(data.issued, u)} tone={short ? 'text-amber-600' : ''} />
        <Stat label="Good" value={formatQty(data.good, u)} tone="text-green-600" />
        <Stat label="Rejected" value={formatQty(data.rejected, u)} tone={data.rejected ? 'text-red-600' : ''} />
        <Stat label="Unaccounted" value={formatQty(data.unaccounted, u)} tone={data.unaccounted !== 0 ? 'text-red-600' : ''} />
      </div>

      {short && (
        <p className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Only {formatQty(data.issued, u)} of {formatQty(data.workOrder.qty, u)} issued.{' '}
          <Link to="/stores/stock?tab=items" className="underline">Issue the item from Stores → Stock → Items</Link>
        </p>
      )}
      {data.unaccounted !== 0 && (
        <p className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {data.unaccounted > 0
            ? `${formatQty(data.unaccounted, u)} were issued but are not in production as good, rejected or open.`
            : `Production has ${formatQty(-data.unaccounted, u)} more pieces than were issued.`}
        </p>
      )}

      <div className="max-w-full overflow-x-auto rounded-lg border">
        <p className="border-b px-4 py-2 text-sm font-medium">Issued to this work order</p>
        {data.issues.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">Nothing issued yet.</p>
        ) : (
          <DataTable<NonNullable<NonNullable<typeof data>['issues']>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void refetch() }} tableId="components-production-board-item-issued-panel-detail-1" data={data.issues ?? []} columns={[
              {
                  id: 'issuedAt', header: "When", accessorFn: (i, index) => i?.issuedAt, meta: { filterType: 'date' }, cell: ({ row }) => {
                      const i = row.original;
                      return <div className="whitespace-nowrap px-4 py-2 text-xs">{formatDateTime(i.issuedAt)}</div>;
                  }
              },
              {
                  id: 'lotNo', header: "Lot", accessorFn: (i, index) => [i?.lotNo, i?.challanNo]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                      const i = row.original;
                      return <div className="px-4 py-2 font-mono text-xs">{i.lotNo}<p className="text-muted-foreground">Challan {i.challanNo}</p></div>;
                  }
              },
              {
                  id: 'ownerType', header: "From", accessorFn: (i, index) => i?.customerName, cell: ({ row }) => {
                      const i = row.original;
                      return <div className="px-4 py-2">{i.ownerType === 'CUSTOMER' ? <Badge variant="info" className="whitespace-nowrap text-xs">{i.customerName}</Badge> : <Badge variant="outline" className="text-xs">Own</Badge>}</div>;
                  }
              },
              {
                  id: 'qty', header: "Qty", accessorFn: (i, index) => i?.qty, meta: { filterType: 'number' }, cell: ({ row }) => {
                      const i = row.original;
                      return <div className="px-4 py-2 text-right font-semibold">{formatQty(i.qty, u)}</div>;
                  }
              },
              {
                  id: 'doneBy', header: "By", accessorFn: (i, index) => i?.doneBy, cell: ({ row }) => {
                      const i = row.original;
                      return <div className="px-4 py-2 text-xs">{i.doneBy ?? '-'}</div>;
                  }
              }
          ]} />
        )}
      </div>
    </div>
  )
}

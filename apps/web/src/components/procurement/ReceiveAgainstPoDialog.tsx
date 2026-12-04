// Goods Receipt → Receive against PO: the purchase orders that can be received (sent or part received); picking one
// opens its receive form on the PO's page, where the lines and pending quantities are.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { procurementApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

interface PoRow { id: string; poNo: string; vendorName: string | null; poDate: string; expectedDelivery: string | null; status: string }
const rowsOf = (d: unknown): PoRow[] => (Array.isArray(d) ? d : ((d as { items?: PoRow[] })?.items ?? []))

export function ReceiveAgainstPoDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const sent = useQuery({ queryKey: ['purchase-orders', 'receivable', 'SENT'], queryFn: () => procurementApi.getPurchaseOrders({ status: 'SENT', pageSize: 200 }) })
  const partial = useQuery({ queryKey: ['purchase-orders', 'receivable', 'PARTIAL'], queryFn: () => procurementApi.getPurchaseOrders({ status: 'PARTIAL', pageSize: 200 }) })
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return [...rowsOf(sent.data), ...rowsOf(partial.data)]
      .filter((r) => !q || r.poNo.toLowerCase().includes(q) || (r.vendorName ?? '').toLowerCase().includes(q))
      .sort((a, b) => a.poNo.localeCompare(b.poNo, undefined, { numeric: true }))
  }, [sent.data, partial.data, search])
  const loading = sent.isLoading || partial.isLoading
  return (
    <Modal open onOpenChange={(o) => { if (!o) onClose() }} title="Receive against PO" description="Pick the purchase order the goods came on — its receive form opens with the pending quantities." size="lg">
      <div className="space-y-3">
        <Input autoFocus placeholder="Search PO number or vendor…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search purchase orders" />
        {loading ? <MachineLoader label="Loading purchase orders…" size="sm" />
          : sent.isError || partial.isError ? <p className="text-sm text-destructive">Could not load the purchase orders.</p>
            : !rows.length ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No purchase order is waiting for goods. A PO must be sent to the vendor before it can be received — or use Receive Without PO.
              </p>
            ) : (
              <ul className="max-h-[50vh] divide-y overflow-y-auto rounded-md border">
                {rows.map((r) => (
                  <li key={r.id}>
                    <button type="button" className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted"
                      onClick={() => { onClose(); navigate(`/procurement/purchase-orders/${r.id}?receive=1`) }}>
                      <span className="font-mono font-medium">{r.poNo}</span>
                      <span className="min-w-0 flex-1 truncate text-sm">{r.vendorName ?? '—'}</span>
                      <span className="text-xs text-muted-foreground">{formatDate(r.poDate)}{r.expectedDelivery ? ` · due ${formatDate(r.expectedDelivery)}` : ''}</span>
                      <Badge variant="outline">{r.status === 'PARTIAL' ? 'Part received' : 'Sent'}</Badge>
                    </button>
                  </li>
                ))}
              </ul>
            )}
      </div>
    </Modal>
  )
}

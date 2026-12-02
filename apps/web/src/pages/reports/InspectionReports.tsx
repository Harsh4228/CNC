// Reports → Inspection reports: find a work order by lot no., WO no., item code / name or customer part no., and get its
// setting approval (F QA 11), in-process inspection (F QA 13) and final inspection reports — blank or filled, the
// final one on all pieces or the first N. The reports themselves are the work order board's (InspectionSheetDialog).
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FileText, Search } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InspectionSheetDialog } from '@/components/production/board/InspectionSheetDialog'
import { useDebounce } from '@/hooks/useDebounce'
import { productionApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

interface Row {
  id: string; woNo: string; lotNo: string | null; status: string; qty: string | number; createdAt?: string
  item?: { code?: string; name?: string; customerPartNo?: string | null } | null
}

export default function InspectionReports() {
  const [text, setText] = useState('')
  const q = useDebounce(text.trim(), 300)
  const [open, setOpen] = useState<string | null>(null)
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['inspection-reports-wo', q],
    queryFn: () => productionApi.getWorkOrders({ search: q || undefined, pageSize: 50 }) as Promise<{ items?: Row[] }>,
  })
  const rows = data?.items ?? []

  return (
    <div className="space-y-4">
      <PageHeader title="Inspection reports" description="Setting approval, in-process and final inspection — find the work order by lot, WO no. or item"
        breadcrumbs={[{ label: 'Reports' }, { label: 'Inspection reports' }]} />
      <div className="relative max-w-xl">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input autoFocus value={text} onChange={(e) => setText(e.target.value)} className="pl-9"
          placeholder="Lot no., WO no., item code / name or customer part no." aria-label="Find the work order" />
      </div>

      {isLoading ? <MachineLoader label="Loading work orders..." /> : isError ? (
        <div className="flex items-center justify-between rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
          Could not load the work orders.<Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button>
        </div>
      ) : !rows.length ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">{q ? `No work order matches "${q}".` : 'No work orders yet.'}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Work order</th>
                <th className="px-3 py-2 font-medium">Lot</th>
                <th className="px-3 py-2 font-medium">Item</th>
                <th className="px-3 py-2 text-right font-medium">Qty</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((w) => (
                <tr key={w.id} className="hover:bg-muted/30">
                  <td className="px-3 py-2"><span className="font-mono font-semibold">{w.woNo}</span>{w.createdAt && <span className="block text-xs text-muted-foreground">{formatDate(w.createdAt)}</span>}</td>
                  <td className="px-3 py-2 font-mono">{w.lotNo ?? '—'}</td>
                  <td className="px-3 py-2"><span className="font-mono text-xs">{w.item?.code}</span> <span>{w.item?.name}</span>{w.item?.customerPartNo && <span className="block text-xs text-muted-foreground">{w.item.customerPartNo}</span>}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{Math.round(Number(w.qty))}</td>
                  <td className="px-3 py-2"><StatusBadge status={w.status} /></td>
                  <td className="px-3 py-2 text-right">
                    <Button size="sm" onClick={() => setOpen(w.id)}><FileText className="mr-1.5 h-4 w-4" />Reports</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <InspectionSheetDialog woId={open} open={!!open} onClose={() => setOpen(null)} />
    </div>
  )
}

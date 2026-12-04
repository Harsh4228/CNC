// Goods receipt forms (against a PO and without one): the GRN number this receipt will get and the lot numbers it
// will make — L<vendor prefix><challan no>-001-<qty>, one per accepted line. Read only: numbers are given on save.
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Hash } from 'lucide-react'
import { procurementApi } from '@/lib/api'

/** Waits until typing stops */
function useDebounced<T>(value: T, ms = 400) {
  const [v, setV] = useState(value)
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
  return v
}

export function ReceiptNumbersPreview({ vendorId, challanNo, qtys }: {
  vendorId: string | null | undefined
  challanNo: string | null | undefined
  /** Accepted quantity of each line that makes a lot (above 0) */
  qtys: number[]
}) {
  const challan = useDebounced((challanNo ?? '').trim())
  const accepted = useDebounced(qtys.filter((q) => q > 0).join(','))
  const list = accepted ? accepted.split(',').map(Number) : []
  const grn = useQuery({ queryKey: ['next-number', 'GRN'], queryFn: () => procurementApi.getNextNumber('GRN'), refetchInterval: 30_000 })
  const lot = useQuery({
    queryKey: ['lot-preview', vendorId, challan, accepted],
    queryFn: () => procurementApi.getLotPreview(vendorId!, challan, list),
    enabled: !!vendorId && !!challan && list.length > 0,
  })
  return (
    <div className="space-y-1 rounded-md border bg-muted/40 px-3 py-2 text-sm" aria-live="polite">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Hash className="h-4 w-4 text-muted-foreground" />
        <span>GRN: <b className="font-mono">{grn.data?.next ?? '…'}</b></span>
        <span className="ml-auto text-xs text-muted-foreground">Given when you save</span>
      </div>
      <p>
        Lot{list.length === 1 ? '' : 's'}:{' '}
        {!vendorId ? <span className="text-muted-foreground">pick the vendor</span>
          : !challan ? <span className="text-muted-foreground">enter the challan no. — the lots are named after it</span>
            : !list.length ? <span className="text-muted-foreground">none (nothing accepted)</span>
              : <b className="font-mono">{lot.data?.lots.join(',  ') ?? '…'}</b>}
      </p>
    </div>
  )
}

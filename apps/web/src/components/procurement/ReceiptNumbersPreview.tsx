// Goods receipt forms (against a PO and without one): the GRN number this receipt will get and the lot numbers it
// will make — L-<vendor prefix>-<challan no>-001 … one per accepted line. Read only: numbers are given on save.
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

export function ReceiptNumbersPreview({ vendorId, challanNo, lots }: {
  vendorId: string | null | undefined
  challanNo: string | null | undefined
  /** Lines that make a lot (accepted quantity above 0) */
  lots: number
}) {
  const challan = useDebounced((challanNo ?? '').trim())
  const grn = useQuery({ queryKey: ['next-number', 'GRN'], queryFn: () => procurementApi.getNextNumber('GRN'), refetchInterval: 30_000 })
  const lot = useQuery({
    queryKey: ['lot-preview', vendorId, challan, lots],
    queryFn: () => procurementApi.getLotPreview(vendorId!, challan || undefined, lots),
    enabled: !!vendorId && lots > 0,
  })
  const range = lot.data ? (lot.data.first === lot.data.last ? lot.data.first : `${lot.data.first} … ${lot.data.last.slice(lot.data.last.lastIndexOf('-') + 1)}`) : null
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border bg-muted/40 px-3 py-2 text-sm" aria-live="polite">
      <Hash className="h-4 w-4 text-muted-foreground" />
      <span>GRN: <b className="font-mono">{grn.data?.next ?? '…'}</b></span>
      <span>
        Lot{lots === 1 ? '' : 's'}:{' '}
        {!vendorId ? <span className="text-muted-foreground">pick the vendor</span>
          : lots === 0 ? <span className="text-muted-foreground">none (nothing accepted)</span>
            : <b className="font-mono">{range ?? '…'}</b>}
      </span>
      {!challan && vendorId && lots > 0 && <span className="text-xs text-muted-foreground">No challan no.: the GRN number is used in the lot number</span>}
      <span className="ml-auto text-xs text-muted-foreground">Given when you save</span>
    </div>
  )
}

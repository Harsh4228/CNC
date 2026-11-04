import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Send } from 'lucide-react'
import { FormField } from '@/components/shared/FormField'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { productionApi, storesApi } from '@/lib/api'
import { formatDateTime, formatQty } from '@/lib/utils'
import { ItemIssuedPanel } from './ItemIssuedPanel'

type WoMaterial = {
  woNo: string
  itemCode: string
  startFrom: 'BAR' | 'BOUGHT' | 'CUSTOMER' | null
  material: { id: string; code: string; name: string; unit: string } | null
  needed: number | null
  issued: number
}
type Lot = { id: string; lotNo: string; qtyAvailable: string; unit: string; status: string; supplierLotNo?: string | null }
type Issue = { id: string; issueNo: string; qtyIssued: string; issuedAt: string; lotNo: string | null; material: { unit: string } | null }

/** "Issued vs made": an item that starts from bar is given material; every other item is given item stock. */
export function WorkOrderIssuedPanel({ woId, woStatus, itemId }: { woId: string; woStatus: string; itemId?: string }) {
  const { data, isLoading } = useQuery<WoMaterial>({
    queryKey: ['wo-material', woId],
    queryFn: () => productionApi.getWorkOrderMaterial(woId),
  })
  if (isLoading) return <MachineLoader label="Loading what was issued..." size="sm" />
  if (data?.startFrom !== 'BAR') return <ItemIssuedPanel woId={woId} />
  return <BarIssuedPanel woId={woId} woStatus={woStatus} itemId={itemId} data={data} />
}

function BarIssuedPanel({ woId, woStatus, itemId, data }: { woId: string; woStatus: string; itemId?: string; data: WoMaterial }) {
  const qc = useQueryClient()
  const canIssue = usePermissions().can('stores.issue') && !['CLOSED', 'CANCELLED', 'COMPLETED'].includes(woStatus)
  const { material, needed, issued } = data
  const left = needed === null ? 0 : Math.max(Math.round((needed - issued) * 1000) / 1000, 0)
  const [lotId, setLotId] = useState('')
  const [qty, setQty] = useState('')
  useEffect(() => { setQty(left ? String(left) : '') }, [left])

  const { data: lotsData } = useQuery<Lot[]>({
    queryKey: ['wo-material-lots', material?.id],
    enabled: !!material,
    queryFn: () => storesApi.getLotsForMaterial(material!.id),
  })
  const lots = (lotsData ?? []).filter((l) => l.status === 'AVAILABLE' && Number(l.qtyAvailable) > 0)
  const { data: issuesData } = useQuery<{ items: Issue[] }>({
    queryKey: ['wo-material-issues', woId],
    queryFn: () => storesApi.getMaterialIssues({ woId, pageSize: 100 }),
  })

  const issue = useMutation({
    mutationFn: () => storesApi.issueMaterial({ woId, materialId: material!.id, materialLotId: lotId || null, qtyIssued: qty }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['wo-material', woId] })
      qc.invalidateQueries({ queryKey: ['wo-material-lots'] })
      qc.invalidateQueries({ queryKey: ['wo-material-issues', woId] })
      qc.invalidateQueries({ queryKey: ['material-lots'] })
      qc.invalidateQueries({ queryKey: ['stock'] })
      setLotId('')
      toast({ title: 'Bar issued', description: `${qty} ${material!.unit} of ${material!.code} to ${data.woNo}` })
    },
    onError: (err: { response?: { data?: { message?: string } } }) =>
      toast({ title: 'Not issued', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  if (!material || needed === null) {
    return (
      <div role="alert" className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          {data.itemCode} starts from bar, but its raw material or input weight is missing, so what this work order needs cannot be worked out.
          {itemId && <> Set them on the <Link className="font-medium underline" to={`/master/items/${itemId}`}>item</Link>.</>}
        </p>
      </div>
    )
  }

  const short = issued + 1e-9 < needed
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 rounded-lg border p-4 sm:grid-cols-3">
        <div><p className="text-xs text-muted-foreground">Material</p><p className="font-semibold">{material.name}</p><p className="font-mono text-xs text-muted-foreground">{material.code}</p></div>
        <div><p className="text-xs text-muted-foreground">Needed</p><p className="text-2xl font-bold tabular-nums">{formatQty(needed, material.unit)}</p></div>
        <div><p className="text-xs text-muted-foreground">Issued</p><p className={`text-2xl font-bold tabular-nums ${short ? 'text-amber-600' : 'text-green-600'}`}>{formatQty(issued, material.unit)}</p></div>
      </div>

      {short && woStatus === 'PLANNED' && <p className="text-sm text-amber-700">Issue the bar below: this work order cannot be released until {formatQty(needed, material.unit)} is issued.</p>}

      {canIssue && (
        <div className="grid grid-cols-1 items-end gap-3 rounded-lg border p-4 sm:grid-cols-[minmax(0,1fr)_10rem_auto]">
          <FormField label="Lot" hint="Blank = the oldest lot with enough stock">
            <Select value={lotId || '__oldest__'} onValueChange={(v) => setLotId(v === '__oldest__' ? '' : v)}>
              <SelectTrigger aria-label="Lot"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__oldest__">Oldest lot first</SelectItem>
                {lots.map((l) => <SelectItem key={l.id} value={l.id}>{l.lotNo} · {formatQty(l.qtyAvailable, l.unit)}{l.supplierLotNo ? ` · heat ${l.supplierLotNo}` : ''}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label={`Quantity (${material.unit})`}>
            <Input type="number" min="0" step="any" aria-label="Quantity to issue" value={qty} onChange={(e) => setQty(e.target.value)} />
          </FormField>
          <Button type="button" disabled={issue.isPending || !(Number(qty) > 0)} onClick={() => issue.mutate()}>
            <Send className="mr-2 h-4 w-4" />{issue.isPending ? 'Issuing…' : 'Issue bar'}
          </Button>
        </div>
      )}

      {!!issuesData?.items?.length && (
        <ul className="divide-y rounded-lg border text-sm">
          {issuesData.items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span><span className="font-mono">{i.issueNo}</span> · lot <span className="font-mono">{i.lotNo ?? '—'}</span></span>
              <span className="tabular-nums">{formatQty(i.qtyIssued, i.material?.unit ?? material.unit)}</span>
              <span className="text-xs text-muted-foreground">{formatDateTime(i.issuedAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatTile } from '@/components/shared/StatTile'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { storesApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { formatDateTime } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'

type Line = {
  id: string; kind: string; code: string; name: string; lotNo: string | null; unit: string
  systemQty: number; countedQty: number | null; variance: number | null; note: string | null; adjustedQty: number | null; systemNow: number | null
}
type Detail = {
  count: { id: string; countNo: string; scope: string; status: string; notes: string | null; createdAt: string; postedAt: string | null }
  lines: Line[]
  summary: { lines: number; counted: number; notCounted: number; adjusted: number; over: number; under: number }
}
const n = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 3 })
const KIND: Record<string, string> = { MATERIAL_LOT: 'Raw material', ITEM_LOT: 'Item', SCRAP: 'Scrap' }

/** One stock count: type what was counted next to what the system says; save as you go; post to correct the stock. */
export default function StockCountDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('stores.edit')
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [search, setSearch] = useState('')
  const [onlyDiff, setOnlyDiff] = useState(false)
  const [confirm, setConfirm] = useState<'post' | 'cancel' | null>(null)
  const { data, isLoading, error, refetch } = useQuery<Detail>({ queryKey: ['stock-count', id], queryFn: () => storesApi.getStockCount(id) })

  const open = data?.count.status === 'OPEN'
  const valueOf = (l: Line) => (l.id in typed ? typed[l.id] : l.countedQty === null ? '' : String(l.countedQty))
  const countedOf = (l: Line) => { const v = valueOf(l).trim(); return v === '' ? null : Number(v) }
  const dirty = useMemo(() => (data?.lines ?? []).filter((l) => (l.id in typed && typed[l.id].trim() !== (l.countedQty === null ? '' : String(l.countedQty))) || (l.id in notes && notes[l.id] !== (l.note ?? ''))), [data, typed, notes])

  const shown = useMemo(() => (data?.lines ?? []).filter((l) => {
    const c = countedOf(l)
    if (onlyDiff && (c === null || Math.abs(c - l.systemQty) < 0.0005)) return false
    const q = search.trim().toLowerCase()
    return !q || [l.code, l.name, l.lotNo].some((v) => v?.toLowerCase().includes(q))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [data, search, onlyDiff, typed])

  const refresh = () => { void qc.invalidateQueries({ queryKey: ['stock-count', id] }); void qc.invalidateQueries({ queryKey: ['stock-counts'] }) }
  const save = useMutation({
    mutationFn: () => storesApi.saveStockCount(id, dirty.map((l) => ({ id: l.id, countedQty: valueOf(l).trim() === '' ? null : Number(valueOf(l)), note: (l.id in notes ? notes[l.id] : l.note) || undefined }))),
    onSuccess: () => { toast({ title: 'Counts saved' }); setTyped({}); setNotes({}); refresh() },
    onError: (e: unknown) => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' }),
  })
  const post = useMutation({
    mutationFn: () => storesApi.postStockCount(id),
    onSuccess: (r: { countNo: string; adjusted: number }) => {
      toast({ title: `${r.countNo} posted`, description: `${r.adjusted} line${r.adjusted === 1 ? '' : 's'} corrected` })
      for (const k of ['stock-overview', 'item-lots', 'material-lots', 'scrap-stock', 'stock']) void qc.invalidateQueries({ queryKey: [k] })
      setConfirm(null); refresh()
    },
    onError: (e: unknown) => { setConfirm(null); toast({ title: 'Could not post', description: apiMessage(e), variant: 'destructive' }) },
  })
  const cancel = useMutation({
    mutationFn: () => storesApi.cancelStockCount(id),
    onSuccess: () => { toast({ title: 'Count cancelled' }); setConfirm(null); navigate('/stores/counts') },
    onError: (e: unknown) => { setConfirm(null); toast({ title: 'Could not cancel', description: apiMessage(e), variant: 'destructive' }) },
  })

  if (isLoading) return <MachineLoader label="Loading the count..." />
  if (error || !data) return <p className="text-sm text-destructive">{apiMessage(error) || 'Could not load.'} <button className="underline" onClick={() => { void refetch() }}>Try again</button></p>
  const s = data.summary
  const stale = data.lines.filter((l) => l.systemNow !== null).length

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Stock count ${data.count.countNo}`}
        description={`${data.count.notes ? `${data.count.notes} · ` : ''}made ${formatDateTime(data.count.createdAt)}${data.count.postedAt ? ` · posted ${formatDateTime(data.count.postedAt)}` : ''}`}
        breadcrumbs={[{ label: 'Stores' }, { label: 'Stock Count', href: '/stores/counts' }, { label: data.count.countNo }]}
        actions={<StatusBadge status={open ? 'IN_PROGRESS' : data.count.status} />}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Counted" value={s.counted} unit={`of ${s.lines}`} tone={s.notCounted ? 'warning' : 'success'} />
        <StatTile label="Differences" value={s.adjusted} hint={`${s.over} more than the system · ${s.under} less`} tone={s.adjusted ? 'warning' : 'success'} />
        <StatTile label="Not counted yet" value={s.notCounted} hint="left as they are when posted" />
        <StatTile label={open ? 'Typed, not saved' : 'Corrected'} value={open ? dirty.length : s.adjusted} tone={open && dirty.length ? 'danger' : 'neutral'} />
      </div>

      {open && stale > 0 && (
        <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Stock moved on {stale} line{stale === 1 ? '' : 's'} since the sheet was made (marked "now"). Posting applies your difference to the stock as it is, so those movements are kept.</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Input className="w-72" placeholder="Search code, name or lot…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} />Only differences</label>
        {open && canEdit && (
          <div className="ml-auto flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setConfirm('cancel')}>Cancel count</Button>
            <Button variant="outline" onClick={() => save.mutate()} disabled={!dirty.length || save.isPending}>{save.isPending ? 'Saving...' : `Save counts${dirty.length ? ` (${dirty.length})` : ''}`}</Button>
            <Button onClick={() => setConfirm('post')} disabled={dirty.length > 0 || s.counted === 0}>Post the count</Button>
          </div>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left">
            <tr><th className="px-3 py-2">Stock</th><th className="px-3 py-2">Lot</th><th className="px-3 py-2 text-right">System</th><th className="px-3 py-2 text-right">Counted</th>
              <th className="px-3 py-2 text-right">Difference</th><th className="px-3 py-2">Note</th></tr>
          </thead>
          <tbody className="divide-y">
            {shown.map((l) => {
              const c = countedOf(l)
              const diff = c === null ? null : Math.round((c - l.systemQty) * 1000) / 1000
              return (
                <tr key={l.id} className="align-top">
                  <td className="px-3 py-2"><span className="font-mono font-semibold">{l.code}</span> <span className="text-muted-foreground">{l.name}</span>
                    <p className="text-xs text-muted-foreground">{KIND[l.kind] ?? l.kind}</p></td>
                  <td className="px-3 py-2 font-mono text-xs">{l.lotNo ?? '-'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{n(l.systemQty)} {l.unit}
                    {l.systemNow !== null && <p className="text-xs text-amber-700">now {n(l.systemNow)}</p>}</td>
                  <td className="px-3 py-2 text-right">
                    {open && canEdit
                      ? <Input className="ml-auto h-8 w-28 text-right tabular-nums" type="number" min="0" step="0.001" value={valueOf(l)} onChange={(e) => setTyped((t) => ({ ...t, [l.id]: e.target.value }))} aria-label={`Counted ${l.code} ${l.lotNo ?? ''}`} />
                      : <span className="tabular-nums">{l.countedQty === null ? '-' : n(l.countedQty)}</span>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {diff === null ? <span className="text-muted-foreground">-</span>
                      : <span className={diff === 0 ? 'text-emerald-700' : diff > 0 ? 'font-semibold text-blue-700' : 'font-semibold text-red-700'}>{diff > 0 ? '+' : ''}{n(diff)}</span>}
                  </td>
                  <td className="px-3 py-2">
                    {open && canEdit
                      ? <Input className="h-8" maxLength={200} placeholder={diff ? 'Why (optional)' : ''} value={l.id in notes ? notes[l.id] : l.note ?? ''} onChange={(e) => setNotes((x) => ({ ...x, [l.id]: e.target.value }))} />
                      : <span className="text-xs text-muted-foreground">{l.note}</span>}
                  </td>
                </tr>
              )
            })}
            {!shown.length && <tr><td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">Nothing matches.</td></tr>}
          </tbody>
        </table>
      </div>
      {!open && <p className="text-sm text-muted-foreground">This count is {data.count.status.toLowerCase()}. <Link className="text-primary underline" to="/stores/counts">Back to the counts</Link></p>}

      <Modal open={confirm === 'post'} onOpenChange={(o) => { if (!o) setConfirm(null) }} title={`Post ${data.count.countNo}`}
        footer={<>
          <Button variant="outline" onClick={() => setConfirm(null)}>Not yet</Button>
          <Button onClick={() => post.mutate()} disabled={post.isPending}>{post.isPending ? 'Posting...' : 'Post and correct the stock'}</Button>
        </>}>
        <div className="space-y-2 text-sm">
          <p>{s.adjusted} line{s.adjusted === 1 ? '' : 's'} will be corrected ({s.over} up, {s.under} down), each as an adjustment with the reason "Stock count {data.count.countNo}".</p>
          {s.notCounted > 0 && <p className="text-amber-700">{s.notCounted} line{s.notCounted === 1 ? ' is' : 's are'} not counted and stay as they are.</p>}
          <p className="text-muted-foreground">After posting the count cannot be changed.</p>
        </div>
      </Modal>
      <Modal open={confirm === 'cancel'} onOpenChange={(o) => { if (!o) setConfirm(null) }} title={`Cancel ${data.count.countNo}?`}
        footer={<>
          <Button variant="outline" onClick={() => setConfirm(null)}>Keep counting</Button>
          <Button variant="destructive" onClick={() => cancel.mutate()} disabled={cancel.isPending}>Cancel the count</Button>
        </>}>
        <p className="text-sm">The counted quantities are thrown away. The stock is not changed.</p>
      </Modal>
    </div>
  )
}

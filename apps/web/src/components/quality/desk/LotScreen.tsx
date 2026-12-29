import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Ban, CheckSquare, MoreHorizontal, PauseCircle, PlayCircle, Ruler, Undo2 } from 'lucide-react'
import { StatTile } from '@/components/shared/StatTile'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { cn } from '@/lib/utils'
import { limitsText } from './types'
import { PieceBoxes, BoxLegend, type Box } from './PieceBoxes'
import { LotPieceDialog } from './LotPieceDialog'
import { LotBulkDialog, type BulkAction } from './LotBulkDialog'
import { LotColumnDialog } from './LotColumnDialog'
import { lotBoxTone, LOT_LEGEND, type LotPiece, type LotSheet } from './lotTypes'

type Filter = 'all' | 'ok' | 'rework' | 'rejected' | 'ng' | 'unmeasured'
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' }, { key: 'ok', label: 'OK' }, { key: 'rework', label: 'Rework' }, { key: 'rejected', label: 'Rejected' },
  { key: 'ng', label: 'Out of limits' }, { key: 'unmeasured', label: 'Not measured' },
]
const matches = (p: LotPiece, f: Filter) =>
  f === 'all' ? true : f === 'ok' ? p.status === 'OK' : f === 'rework' ? p.status === 'REWORK' : f === 'rejected' ? p.status === 'REJECTED' : f === 'ng' ? p.ng > 0 : p.read === 0
const num = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(n)

/**
 * Quality → Stock Check, one lot opened: every piece of the lot as a box. Click a box to read or correct its dimensions, reject
 * it, or put it back as OK. "Select pieces" ticks many boxes to reject or put back together. The lot's own actions (hold,
 * release) and what the drawing asks to measure are on the same screen.
 */
export function LotScreen({ lotId, canEdit, onBack, onChanged }: { lotId: string; canEdit: boolean; onBack: () => void; onChanged: () => void }) {
  const qc = useQueryClient()
  const sheet = useQuery<LotSheet>({ queryKey: ['desk-lot-sheet', lotId], queryFn: () => qualityApi.deskLotSheet(lotId) })
  const [filter, setFilter] = useState<Filter>('all')
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [openId, setOpenId] = useState<string | null>(null)
  const [bulk, setBulk] = useState<BulkAction | null>(null)
  const [column, setColumn] = useState(false)
  const [holding, setHolding] = useState(false)

  const d = sheet.data
  const shown = useMemo(() => (d?.pieces ?? []).filter((p) => matches(p, filter)), [d, filter])
  const picked = useMemo(() => (d?.pieces ?? []).filter((p) => selected.has(p.id)), [d, selected])
  const pickedOk = picked.filter((p) => p.status === 'OK')
  const pickedRw = picked.filter((p) => p.status === 'REWORK')
  const pickedBad = picked.filter((p) => p.status === 'REJECTED')
  const pickedAny = picked.filter((p) => p.status !== 'REJECTED')
  const openIdx = shown.findIndex((p) => p.id === openId)
  const openPiece = openIdx >= 0 ? shown[openIdx] : (d?.pieces ?? []).find((p) => p.id === openId) ?? null

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['desk-lot-sheet', lotId] }); void qc.invalidateQueries({ queryKey: ['desk-lot-piece'] })
    void qc.invalidateQueries({ queryKey: ['desk-lot-column'] }); void qc.invalidateQueries({ queryKey: ['rejected-stock'] })
    onChanged()
  }
  const release = useMutation({
    mutationFn: () => qualityApi.deskReleaseLot(lotId),
    onSuccess: () => { toast({ title: 'Released from hold' }); refresh() },
    onError: (e: unknown) => toast({ title: 'Could not release', description: apiMessage(e), variant: 'destructive' }),
  })
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const stopSelecting = () => { setSelecting(false); setSelected(new Set()) }

  const boxes: Box[] = shown.map((p) => ({
    id: p.id, label: p.pieceNo, tone: lotBoxTone(p), flag: p.ng > 0,
    sub: p.status === 'REJECTED' ? 'rejected' : p.status === 'REWORK' ? 'rework' : p.ng > 0 ? `${p.ng} NG` : p.read > 0 ? `${p.read} OK` : '',
    title: `${p.serialNo}${p.rejectReason ? ` · ${p.rejectReason}` : ''}`,
  }))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={onBack}><ArrowLeft className="mr-1 h-4 w-4" />All lots</Button>
        {d && (
          <>
            <p className="min-w-0 text-base font-semibold"><span className="font-mono">{d.lot.lotNo}</span> · <span className="font-mono">{d.lot.itemCode}</span> {d.lot.itemName}</p>
            <StatusBadge status={d.lot.status} />
            <span className="text-sm text-muted-foreground">{d.lot.owner === 'CUSTOMER' ? `Customer: ${d.lot.customer ?? '-'}` : 'Our own stock'}</span>
          </>
        )}
        {d && canEdit && (
          <div className="ml-auto">
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button size="icon" variant="outline" aria-label="Lot actions"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {d.lot.status === 'QUARANTINE'
                  ? <DropdownMenuItem onClick={() => release.mutate()}><PlayCircle className="mr-2 h-4 w-4" />Release the lot from hold</DropdownMenuItem>
                  : <DropdownMenuItem disabled={d.lot.status !== 'AVAILABLE'} onClick={() => setHolding(true)}><PauseCircle className="mr-2 h-4 w-4" />Put the lot on hold</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>
      {d?.lot.holdReason && <p className="rounded-md bg-muted px-3 py-2 text-sm">On hold: {d.lot.holdReason}</p>}
      {sheet.isLoading && <p className="text-sm text-muted-foreground">Opening the lot...</p>}
      {sheet.error && (
        <div className="rounded-md border border-destructive/40 p-4 text-sm"><p className="text-destructive">{apiMessage(sheet.error)}</p><Button className="mt-2" size="sm" variant="outline" onClick={() => { void sheet.refetch() }}>Try again</Button></div>
      )}

      {d && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <StatTile label="Accepted pieces" value={num(d.lot.accepted)} unit={d.lot.unit ?? ''} />
            <StatTile label="In store now" value={num(d.lot.available)} tone="success" hint="not yet in a batch" />
            <StatTile label="In batches" value={num(d.lot.issued)} />
            <StatTile label="Rework · Rejected" value={`${d.totals.rework} · ${d.totals.rejected}`} tone={d.totals.rejected ? 'danger' : d.totals.rework ? 'warning' : 'neutral'} />
            <StatTile label="Out of limits" value={d.totals.outOfLimit} tone={d.totals.outOfLimit ? 'warning' : 'neutral'} hint={`${d.totals.measured} of ${d.totals.pieces} measured`} />
          </div>

          {d.blockedReason && <p className="rounded-md border p-4 text-sm text-muted-foreground">{d.blockedReason}</p>}
          {d.mismatch && (
            <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
              The lot says {num(d.lot.accepted)} accepted but {d.totals.ok} pieces are OK here: a stock count or a correction changed the quantity. Rejecting or putting back pieces still moves the stock one piece at a time.
            </p>
          )}

          {d.pieces.length > 0 && (
            <div className="space-y-3 rounded-lg border p-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap gap-1" role="group" aria-label="Show pieces">
                  {FILTERS.map((f) => (
                    <Button key={f.key} size="sm" variant={filter === f.key ? 'default' : 'outline'} onClick={() => setFilter(f.key)}>
                      {f.label} <span className="ml-1 opacity-70">{d.pieces.filter((p) => matches(p, f.key)).length}</span>
                    </Button>
                  ))}
                </div>
                {canEdit && (
                  <div className="ml-auto flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="outline" disabled={!d.dimensions.length} title={d.dimensions.length ? undefined : 'This item has no dimensions on its drawing yet'} onClick={() => setColumn(true)}>
                      <Ruler className="mr-1 h-4 w-4" />Measure a dimension
                    </Button>
                    <Button size="sm" variant={selecting ? 'default' : 'outline'} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>
                      <CheckSquare className="mr-1 h-4 w-4" />{selecting ? 'Done selecting' : 'Select pieces'}
                    </Button>
                  </div>
                )}
              </div>

              {selecting && (
                <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm">
                  <span className="font-medium">{picked.length} selected</span>
                  <Button size="sm" variant="ghost" onClick={() => setSelected(new Set(shown.map((p) => p.id)))}>Select all shown</Button>
                  <Button size="sm" variant="ghost" disabled={!picked.length} onClick={() => setSelected(new Set())}>Clear</Button>
                  <div className="ml-auto flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={!pickedOk.length || pickedOk.length !== picked.length} onClick={() => setBulk('rework')}>Mark rework {pickedOk.length || ''}</Button>
                    <Button size="sm" variant="outline" disabled={!pickedRw.length || pickedRw.length !== picked.length} onClick={() => setBulk('ok')}>Rework done: OK {pickedRw.length || ''}</Button>
                    <Button size="sm" variant="destructive" disabled={!pickedAny.length || pickedBad.length > 0} onClick={() => setBulk('reject')}><Ban className="mr-1 h-4 w-4" />Reject {pickedAny.length || ''}</Button>
                    <Button size="sm" disabled={!pickedBad.length || pickedAny.length > 0} onClick={() => setBulk('restore')}><Undo2 className="mr-1 h-4 w-4" />Put back {pickedBad.length || ''} as OK</Button>
                  </div>
                  {pickedBad.length > 0 && pickedAny.length > 0 && <p className="w-full text-xs text-muted-foreground">Tick only rejected pieces to put them back, or only pieces still in the lot for the other actions.</p>}
                </div>
              )}

              {boxes.length
                ? <PieceBoxes items={boxes} selecting={selecting} selected={selected} onOpen={setOpenId} onToggle={toggle} />
                : <p className="py-6 text-center text-sm text-muted-foreground">No pieces in this view</p>}
              <BoxLegend items={LOT_LEGEND} />
              {!selecting && <p className="text-xs text-muted-foreground">Click a piece to see its dimensions, correct them, reject it or put it back as OK.</p>}
            </div>
          )}

          {d.dimensions.length > 0 && (
            <div className="rounded-lg border p-4">
              <p className="mb-2 text-sm font-medium">What the drawing asks to measure</p>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1 pr-3">#</th><th className="pr-3">Dimension</th><th className="pr-3">Limits</th><th>Unit</th></tr></thead>
                  <tbody>
                    {d.dimensions.map((x) => (
                      <tr key={x.id} className={cn('border-b last:border-0')}>
                        <td className="py-1 pr-3 font-mono text-xs">{x.balloonNo ?? ''}</td><td className="pr-3">{x.name}</td>
                        <td className="pr-3 font-mono text-xs">{limitsText(x)}</td><td className="text-muted-foreground">{x.unit ?? ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">To change a limit, change the drawing in <Link className="text-primary hover:underline" to="/engineering/drawings">Engineering → Drawings</Link>.</p>
            </div>
          )}
          {!d.dimensions.length && !d.blockedReason && (
            <p className="text-sm text-muted-foreground">This item has no dimensions on its drawing yet. Add them in <Link className="text-primary hover:underline" to="/engineering/drawings">Engineering → Drawings</Link> to measure pieces here.</p>
          )}
        </>
      )}

      {openPiece && d && (
        <LotPieceDialog
          key={openPiece.id} piece={openPiece} canEdit={canEdit} hasNext={openIdx >= 0 && openIdx < shown.length - 1}
          onClose={() => setOpenId(null)}
          onDone={(next) => { refresh(); setOpenId(next && openIdx >= 0 ? shown[openIdx + 1]?.id ?? null : null) }}
        />
      )}
      {bulk && <LotBulkDialog action={bulk} pieces={bulk === 'reject' ? pickedAny : bulk === 'restore' ? pickedBad : bulk === 'rework' ? pickedOk : pickedRw} onClose={() => setBulk(null)} onDone={() => { setBulk(null); stopSelecting(); refresh() }} />}
      {column && d && <LotColumnDialog lotId={lotId} dimensions={d.dimensions} pieces={selecting && picked.length ? picked : shown} onClose={() => setColumn(false)} onDone={() => { setColumn(false); refresh() }} />}
      {holding && <HoldDialog lotId={lotId} onClose={() => setHolding(false)} onDone={() => { setHolding(false); refresh() }} />}
    </div>
  )
}

function HoldDialog({ lotId, onClose, onDone }: { lotId: string; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const save = useMutation({
    mutationFn: () => qualityApi.deskHoldLot(lotId, reason.trim()),
    onSuccess: () => { toast({ title: 'The lot is on hold' }); onDone() },
    onError: (e: unknown) => toast({ title: 'Could not put on hold', description: apiMessage(e), variant: 'destructive' }),
  })
  return (
    <Modal
      open onOpenChange={(o) => { if (!o) onClose() }} title="Put the lot on hold" size="sm"
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button disabled={!reason.trim() || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving...' : 'Put on hold'}</Button>
      </>}
    >
      <FormField label="Why" required hint="Nothing is issued from a lot on hold until it is released.">
        <Input maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </FormField>
    </Modal>
  )
}

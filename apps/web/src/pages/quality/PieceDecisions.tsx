import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, CheckCircle2, Hammer, Ruler, XCircle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { StatTile } from '@/components/shared/StatTile'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { formatDateTime } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'
import type { LotOption } from '@/types'

type Counts = { ok: number; ng: number }
type Piece = {
  id: string; pieceNo: number; serialNo: string; status: string; rejectReason: string | null
  lastOp: { jobCardId: string; name: string; status: string } | null
  process: Counts; final: Counts
  decision: { decision: string; reason: string | null; at: string } | null
  reworkRounds: number; suggestion: 'ACCEPT' | 'REWORK' | 'REJECT' | null
}
type Sheet = {
  lot: { id: string; lotNo: string; qty: number; woNo: string; woStatus: string; itemCode: string | null; itemName: string | null }
  canDecide: boolean; blockedReason: string | null
  route: { id: string; sequence: number; name: string; isExternal: boolean }[]
  pieces: Piece[]
}
type Dimension = {
  id: string; balloonNo: string | null; name: string; unit: string | null; nominal: number | null; lower: number | null; upper: number | null
  process: { measured: number | null; text: string | null; result: string | null } | null
  final: { measured: number | null; text: string | null; result: string | null } | null
  direction: 'OVER' | 'UNDER' | null
}
type Decision = 'ACCEPT' | 'REWORK' | 'REJECT'

const DECISION_TEXT: Record<Decision, { label: string; tone: string }> = {
  ACCEPT: { label: 'Accepted', tone: 'bg-green-100 text-green-800 border-green-200' },
  REWORK: { label: 'Sent for rework', tone: 'bg-amber-100 text-amber-800 border-amber-200' },
  REJECT: { label: 'Rejected', tone: 'bg-red-100 text-red-800 border-red-200' },
}

const judge = (v: string, lower: number | null, upper: number | null): 'OK' | 'NG' | null => {
  if (v.trim() === '' || (lower === null && upper === null)) return null
  const n = Number(v)
  if (!Number.isFinite(n)) return null
  if (lower !== null && n < lower - 1e-9) return 'NG'
  if (upper !== null && n > upper + 1e-9) return 'NG'
  return 'OK'
}
const limitsText = (d: Pick<Dimension, 'lower' | 'upper' | 'nominal'>) =>
  d.lower !== null && d.upper !== null ? `${d.lower} – ${d.upper}` : d.lower !== null ? `min ${d.lower}` : d.upper !== null ? `max ${d.upper}` : d.nominal !== null ? String(d.nominal) : 'OK / NG'
const readingText = (r: Dimension['process']) => (r ? (r.measured !== null ? String(r.measured) : r.text ?? '-') : '-')
const resultBadge = (r: string | null | undefined) =>
  r === 'OK' ? <Badge variant="success">OK</Badge> : r === 'NG' ? <Badge variant="error">NG</Badge> : <span className="text-muted-foreground">-</span>

/**
 * Quality → Piece Decisions. The operator measures at the machine (his readings stay on the piece); the quality team
 * measures every dimension here and decides each piece: accept, send back for rework (to the operation to redo from) or
 * reject. A decision changes the piece exactly as if it had been done on the tablet.
 */
export default function PieceDecisions() {
  const qc = useQueryClient()
  const { can } = usePermissions()
  const mayDecide = can('quality.edit')
  const [params, setParams] = useSearchParams()
  const [lotSearch, setLotSearch] = useState('')
  const lotId = params.get('lot') ?? ''
  const [picked, setPicked] = useState<Piece[]>([])
  const [measuring, setMeasuring] = useState<Piece | null>(null)
  const [deciding, setDeciding] = useState<Decision | null>(null)

  const { data: lots = [] } = useQuery<LotOption[]>({ queryKey: ['lot-options', lotSearch], queryFn: () => qualityApi.searchLots(lotSearch || undefined) })
  const { data: sheet, isLoading, error, refetch } = useQuery<Sheet>({
    queryKey: ['decision-sheet', lotId], queryFn: () => qualityApi.decisionSheet(lotId), enabled: !!lotId,
  })
  useEffect(() => { setPicked([]) }, [lotId])
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['decision-sheet'] }); void qc.invalidateQueries({ queryKey: ['rework-queue'] }) }

  const totals = useMemo(() => {
    const p = sheet?.pieces ?? []
    return {
      all: p.length,
      ng: p.filter((x) => x.final.ng > 0 || x.process.ng > 0).length,
      undecided: p.filter((x) => !x.decision && ['IN_PROCESS', 'OK'].includes(x.status)).length,
      rework: p.filter((x) => x.status === 'REWORK').length,
      rejected: p.filter((x) => x.status === 'REJECTED').length,
    }
  }, [sheet])

  const counts = (c: Counts) => (c.ok + c.ng === 0
    ? <span className="text-muted-foreground">not measured</span>
    : <span className="whitespace-nowrap"><span className="font-medium text-green-700">{c.ok} OK</span>{c.ng > 0 && <span className="ml-2 font-semibold text-red-700">{c.ng} NG</span>}</span>)

  const columns: ColumnDef<Piece>[] = [
    {
      accessorKey: 'serialNo', header: 'Piece',
      cell: ({ row: { original: r } }) => (
        <div><Link className="font-mono font-medium text-primary hover:underline" to={`/quality/pieces?serial=${encodeURIComponent(r.serialNo)}`}>{r.serialNo}</Link>
          <div className="mt-0.5"><StatusBadge status={r.status} /></div></div>
      ),
    },
    { id: 'op', header: 'Reached', accessorFn: (r) => r.lastOp?.name ?? '', cell: ({ row: { original: r } }) => r.lastOp ? <div><p>{r.lastOp.name}</p><p className="text-xs text-muted-foreground">{r.lastOp.status.replace('_', ' ').toLowerCase()}</p></div> : <span className="text-muted-foreground">not started</span> },
    { id: 'process', header: "Operator's readings", accessorFn: (r) => r.process.ng, cell: ({ row: { original: r } }) => counts(r.process) },
    { id: 'final', header: "Quality's readings", accessorFn: (r) => r.final.ng, cell: ({ row: { original: r } }) => counts(r.final) },
    {
      id: 'decision', header: 'Decision', accessorFn: (r) => r.decision?.decision ?? '',
      cell: ({ row: { original: r } }) => r.decision
        ? <div><span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${DECISION_TEXT[r.decision.decision as Decision]?.tone ?? ''}`}>{DECISION_TEXT[r.decision.decision as Decision]?.label ?? r.decision.decision}</span>
          <p className="mt-0.5 text-xs text-muted-foreground">{r.decision.reason ?? ''} · {formatDateTime(r.decision.at)}{r.reworkRounds > 1 ? ` · round ${r.reworkRounds}` : ''}</p></div>
        : r.suggestion ? <span className="text-xs text-muted-foreground">Readings say: {r.suggestion === 'ACCEPT' ? 'accept' : 'out of limits'}</span> : <span className="text-muted-foreground">-</span>,
    },
    {
      id: 'actions', header: '',
      cell: ({ row: { original: r } }) => mayDecide ? <Button size="sm" variant="outline" onClick={() => setMeasuring(r)}><Ruler className="mr-1 h-3.5 w-3.5" />Measure</Button> : null,
    },
  ]

  return (
    <div className="space-y-5">
      <PageHeader
        title="Piece Decisions"
        description="Measure every dimension and decide each piece: accept, send back for rework, or reject. The operator's own readings are shown beside yours."
        breadcrumbs={[{ label: 'Quality' }, { label: 'Piece Decisions' }]}
      />

      <Card>
        <CardContent className="pt-6">
          <div className="grid gap-3 md:grid-cols-2">
            <FormField label="Find the batch">
              <Input placeholder="Batch no. or item…" value={lotSearch} onChange={(e) => setLotSearch(e.target.value)} />
            </FormField>
            <FormField label="Batch">
              <Select value={lotId} onValueChange={(v) => setParams(v ? { lot: v } : {})}>
                <SelectTrigger><SelectValue placeholder="Pick the batch" /></SelectTrigger>
                <SelectContent>
                  {sheet && !lots.some((l) => l.id === lotId) && <SelectItem value={lotId}><span className="font-mono">{sheet.lot.lotNo}</span> · {sheet.lot.itemCode}</SelectItem>}
                  {lots.map((l) => <SelectItem key={l.id} value={l.id}><span className="font-mono">{l.lotNo}</span> · {l.itemCode} · {l.qty} pcs</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
          </div>
        </CardContent>
      </Card>

      {!lotId && <p className="text-sm text-muted-foreground">Pick a batch to see its pieces. Pieces are decided while the batch is open, so put a final inspection step at the end of the routing.</p>}
      {sheet && !sheet.canDecide && (
        <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{sheet.blockedReason}</span>
        </div>
      )}

      {sheet && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <StatTile label="Pieces" value={totals.all} unit="pcs" />
            <StatTile label="With a reading out of limits" value={totals.ng} tone={totals.ng ? 'danger' : 'neutral'} />
            <StatTile label="Not decided yet" value={totals.undecided} tone={totals.undecided ? 'warning' : 'success'} />
            <StatTile label="In rework" value={totals.rework} tone={totals.rework ? 'warning' : 'neutral'} />
            <StatTile label="Rejected" value={totals.rejected} tone={totals.rejected ? 'danger' : 'neutral'} />
          </div>

          <DataTable
            tableId="pages-quality-piece-decisions"
            columns={columns} data={sheet.pieces} isLoading={isLoading}
            error={error ? apiMessage(error) : undefined} onRetry={() => { void refetch() }}
            emptyMessage="This batch has no pieces yet"
            enableRowSelection={mayDecide && sheet.canDecide} getRowId={(r) => r.id} onSelectionChange={setPicked}
            toolbar={mayDecide && sheet.canDecide ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground">{picked.length ? `${picked.length} selected` : 'Select pieces to decide'}</span>
                <Button size="sm" disabled={!picked.length} onClick={() => setDeciding('ACCEPT')}><CheckCircle2 className="mr-1 h-4 w-4" />Accept</Button>
                <Button size="sm" variant="outline" disabled={!picked.length} onClick={() => setDeciding('REWORK')}><Hammer className="mr-1 h-4 w-4" />Send for rework</Button>
                <Button size="sm" variant="destructive" disabled={!picked.length} onClick={() => setDeciding('REJECT')}><XCircle className="mr-1 h-4 w-4" />Reject</Button>
              </div>
            ) : undefined}
          />
        </>
      )}

      {measuring && <MeasureModal piece={measuring} onClose={() => setMeasuring(null)} onSaved={() => { refresh(); void qc.invalidateQueries({ queryKey: ['piece-readings'] }) }} />}
      {deciding && sheet && (
        <DecideModal
          decision={deciding} pieces={picked} route={sheet.route}
          onClose={() => setDeciding(null)}
          onDone={() => { setDeciding(null); setPicked([]); refresh() }}
        />
      )}
    </div>
  )
}

// ── Measuring one piece ───────────────────────────────────────────────────────

function MeasureModal({ piece, onClose, onSaved }: { piece: Piece; onClose: () => void; onSaved: () => void }) {
  const { data, isLoading, error } = useQuery<{ dimensions: Dimension[] }>({ queryKey: ['piece-readings', piece.id], queryFn: () => qualityApi.pieceReadings(piece.id) })
  const [values, setValues] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!data) return
    setValues(Object.fromEntries(data.dimensions.map((d) => [d.id, d.final ? (d.final.measured !== null ? String(d.final.measured) : d.final.text ?? '') : ''])))
  }, [data])

  const save = useMutation({
    mutationFn: () => {
      const rows = (data?.dimensions ?? []).flatMap((d) => {
        const v = (values[d.id] ?? '').trim()
        if (v === '') return []
        const attribute = d.lower === null && d.upper === null
        return [attribute || !Number.isFinite(Number(v)) ? { dimensionId: d.id, measuredText: v.toUpperCase() } : { dimensionId: d.id, measured: Number(v) }]
      })
      if (!rows.length) throw new Error('Type at least one reading')
      return qualityApi.saveReadings(piece.id, rows)
    },
    onSuccess: () => { toast({ title: `Readings of ${piece.serialNo} saved` }); onSaved(); onClose() },
    onError: (e: unknown) => toast({ title: 'Could not save', description: apiMessage(e) || (e as Error).message, variant: 'destructive' }),
  })

  return (
    <Modal
      open onOpenChange={(o) => { if (!o) onClose() }} title={`Measure ${piece.serialNo}`} size="2xl"
      footer={<>
        <Button variant="outline" onClick={onClose}>Close</Button>
        <Button onClick={() => save.mutate()} disabled={save.isPending || isLoading}>{save.isPending ? 'Saving...' : 'Save readings'}</Button>
      </>}
    >
      {isLoading && <p className="text-sm text-muted-foreground">Loading the drawing's dimensions...</p>}
      {error && <p className="text-sm text-destructive">{apiMessage(error)}</p>}
      {data && !data.dimensions.length && <p className="text-sm text-muted-foreground">This item has no dimensions on its drawing yet (Engineering → Drawings).</p>}
      {data && data.dimensions.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs text-muted-foreground">
              <th className="py-2 pr-3">#</th><th className="pr-3">Dimension</th><th className="pr-3">Limits</th>
              <th className="pr-3">Operator</th><th className="pr-3">Your reading</th><th>Result</th>
            </tr></thead>
            <tbody>
              {data.dimensions.map((d) => {
                const typed = values[d.id] ?? ''
                const live = judge(typed, d.lower, d.upper) ?? (typed === (d.final?.measured !== null ? String(d.final?.measured) : '') ? d.final?.result ?? null : null)
                const attribute = d.lower === null && d.upper === null
                return (
                  <tr key={d.id} className="border-b last:border-0">
                    <td className="py-2 pr-3 font-mono text-xs">{d.balloonNo ?? ''}</td>
                    <td className="pr-3">{d.name}{d.unit ? <span className="text-xs text-muted-foreground"> ({d.unit})</span> : null}</td>
                    <td className="pr-3 font-mono text-xs">{limitsText(d)}</td>
                    <td className="pr-3"><span className="font-mono">{readingText(d.process)}</span> {resultBadge(d.process?.result)}</td>
                    <td className="pr-3">
                      {attribute
                        ? <Select value={typed || 'none'} onValueChange={(v) => setValues((s) => ({ ...s, [d.id]: v === 'none' ? '' : v }))}>
                            <SelectTrigger className="h-8 w-28"><SelectValue /></SelectTrigger>
                            <SelectContent><SelectItem value="none">-</SelectItem><SelectItem value="OK">OK</SelectItem><SelectItem value="NG">NG</SelectItem></SelectContent>
                          </Select>
                        : <Input className="h-8 w-28 font-mono" inputMode="decimal" value={typed} onChange={(e) => setValues((s) => ({ ...s, [d.id]: e.target.value }))} />}
                    </td>
                    <td>
                      {attribute ? resultBadge(typed.toUpperCase() === 'OK' ? 'OK' : typed.toUpperCase() === 'NG' ? 'NG' : null) : resultBadge(live)}
                      {!attribute && live === 'NG' && Number.isFinite(Number(typed)) && typed !== '' && (
                        <span className="ml-1 text-xs text-muted-foreground">{d.upper !== null && Number(typed) > d.upper ? 'over' : 'under'}</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">Over the limit usually means there is material left to machine (rework); under it usually cannot be fixed (reject). You decide.</p>
    </Modal>
  )
}

// ── Deciding ──────────────────────────────────────────────────────────────────

function DecideModal({ decision, pieces, route, onClose, onDone }: {
  decision: Decision; pieces: Piece[]; route: Sheet['route']; onClose: () => void; onDone: () => void
}) {
  const doable = route.filter((r) => !r.isExternal)
  const ngPieces = pieces.filter((p) => p.final.ng > 0)
  const reworkPieces = pieces.filter((p) => p.status === 'REWORK')
  const [reason, setReason] = useState('')
  const [notes, setNotes] = useState('')
  const [toOp, setToOp] = useState(pieces[0]?.lastOp && doable.some((r) => r.id === pieces[0].lastOp!.jobCardId) ? pieces[0].lastOp.jobCardId : doable[doable.length - 1]?.id ?? '')
  const needsReason = decision !== 'ACCEPT' || ngPieces.length > 0 || reworkPieces.length > 0

  const save = useMutation({
    mutationFn: () => qualityApi.decidePieces({
      pieceIds: pieces.map((p) => p.id), decision, reason: reason.trim() || undefined, notes: notes.trim() || undefined,
      reworkJobCardId: decision === 'REWORK' ? toOp : undefined,
    }),
    onSuccess: (r: { pieces: number; ncrNos: string[] }) => {
      const what = decision === 'ACCEPT' ? 'accepted' : decision === 'REWORK' ? 'sent back for rework' : 'rejected'
      toast({ title: `${r.pieces} piece${r.pieces === 1 ? '' : 's'} ${what}`, description: r.ncrNos.length ? `NCR ${r.ncrNos.join(', ')} raised` : undefined })
      onDone()
    },
    onError: (e: unknown) => toast({ title: 'Could not decide', description: apiMessage(e), variant: 'destructive' }),
  })
  const title = decision === 'ACCEPT' ? 'Accept' : decision === 'REWORK' ? 'Send for rework' : 'Reject'
  const listed = pieces.slice(0, 8).map((p) => p.serialNo.split('-').slice(-1)[0]).join(', ') + (pieces.length > 8 ? ` … (${pieces.length})` : '')

  return (
    <Modal
      open onOpenChange={(o) => { if (!o) onClose() }} title={`${title} · ${pieces.length} piece${pieces.length === 1 ? '' : 's'}`}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button variant={decision === 'REJECT' ? 'destructive' : 'default'} onClick={() => save.mutate()}
          disabled={save.isPending || (needsReason && !reason.trim()) || (decision === 'REWORK' && !toOp)}>
          {save.isPending ? 'Saving...' : title}
        </Button>
      </>}
    >
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">Pieces {listed}</p>
        {decision === 'ACCEPT' && ngPieces.length > 0 && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">{ngPieces.length} of these pieces have a reading out of limits. Accepting them is a concession: say why.</p>
        )}
        {decision === 'ACCEPT' && reworkPieces.length > 0 && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">{reworkPieces.length} piece{reworkPieces.length === 1 ? ' was' : 's were'} sent to rework by the operator. Accepting takes {reworkPieces.length === 1 ? 'it' : 'them'} as OK as they are.</p>
        )}
        {decision === 'REWORK' && (
          <FormField label="Redo from operation" required hint="That operation and every later one are done again for these pieces. They show up as rework pieces in the operator's task.">
            <Select value={toOp} onValueChange={setToOp}>
              <SelectTrigger><SelectValue placeholder="Pick the operation" /></SelectTrigger>
              <SelectContent>{doable.map((r) => <SelectItem key={r.id} value={r.id}>{r.sequence} · {r.name}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
        )}
        {decision === 'REJECT' && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-900">The piece stops here. An NCR is raised, and its material counts as scrap when the batch completes.</p>}
        <FormField label={decision === 'ACCEPT' ? 'Why it is accepted' : 'What is wrong'} required={needsReason}>
          <Input placeholder={decision === 'ACCEPT' ? 'e.g. customer concession, within drawing note' : 'e.g. bore oversize by 0.06'} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        </FormField>
        <FormField label="Notes">
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </FormField>
      </div>
    </Modal>
  )
}

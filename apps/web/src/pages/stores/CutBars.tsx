import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Plus, Save, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { FormField } from '@/components/shared/FormField'
import { MachineCombobox } from '@/components/shared/MachineCombobox'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { RemoteCombobox } from '@/components/shared/RemoteCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { productionApi, storesApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { cn, formatDateTime } from '@/lib/utils'

type PlanBar = {
  id: string; lotNo: string; isRemnant: boolean; barLengthMm: number; barsAvailable: number; kgPerBar: number
  supplierLotNo: string | null; plannedPiecesPerBar: number; plannedLeftoverMm: number | null; suggestedDecision: 'REUSE' | 'SCRAP' | 'NONE'
}
type Plan = {
  item: { id: string; code: string; name: string; cutLengthMm: number | null }
  batch: { id: string; woNo: string; qty: number; cutSoFar: number; needPieces: number | null } | null
  material: { id: string; code: string; name: string; shape: string | null; minRemnantMm: number | null; hasScrapType: boolean }
  bars: PlanBar[]
}
type Group = { bars: string; piecesPerBar: string; decision: 'REUSE' | 'SCRAP' }
type CutRow = {
  id: string; cutNo: string; cutAt: string; place: string | null; barsUsed: number; piecesPlanned: number; piecesCut: number
  differenceReason: string | null; usedKg: string; remnantKg: string; scrapKg: string
  materialCode: string; materialName: string; lotNo: string; woNo: string | null; itemCode: string | null; cutBy: string | null; machineName: string | null
}

const n = (v: string) => Number(v) || 0
const r1 = (v: number) => Math.round(v * 10) / 10
const r3 = (v: number) => Math.round(v * 1000) / 1000

const TONES = {
  plain: 'border-border bg-muted/40 text-foreground',
  info: 'border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-100',
  ok: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100',
  warn: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100',
  bad: 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-100',
}
function Tile({ label, value, sub, tone = 'plain' }: { label: string; value: string; sub?: string; tone?: keyof typeof TONES }) {
  return (
    <div className={cn('rounded-lg border px-3 py-2', TONES[tone])}>
      <p className="text-xs font-medium opacity-80">{label}</p>
      <p className="text-2xl font-bold leading-tight tabular-nums">{value}</p>
      {sub && <p className="text-xs opacity-80">{sub}</p>}
    </div>
  )
}

/** Stores → Cut bars: turn whole bars into pieces for a batch; decide for every leftover: keep for reuse, or scrap. */
export default function CutBars() {
  const qc = useQueryClient()
  const [mode, setMode] = useState<'BATCH' | 'ITEM'>('BATCH')
  const [woId, setWoId] = useState('')
  const [itemId, setItemId] = useState('')
  const [lotId, setLotId] = useState('')
  const [groups, setGroups] = useState<Group[]>([])
  const [reason, setReason] = useState('')
  const [placeKind, setPlaceKind] = useState<'STORE' | 'MACHINE'>('STORE')
  const [machineId, setMachineId] = useState('')
  const [notes, setNotes] = useState('')

  const target = mode === 'BATCH' ? { woId } : { itemId }
  const { data: plan, isFetching, error: planError } = useQuery<Plan>({
    queryKey: ['bar-cut-plan', woId, itemId, mode],
    queryFn: () => storesApi.planBarCut(target),
    enabled: mode === 'BATCH' ? !!woId : !!itemId,
    retry: false,
  })
  const { data: history, isLoading: historyLoading } = useQuery<{ rows: CutRow[]; total: number; totals: { bars: number; piecesPlanned: number; piecesCut: number; usedKg: number; remnantKg: number; scrapKg: number } }>({
    queryKey: ['bar-cuts', 'list'],
    queryFn: () => storesApi.getBarCuts({ pageSize: 50 }),
  })

  const lot = plan?.bars.find((b) => b.id === lotId)
  const cutLength = plan?.item.cutLengthMm ?? 0

  // A new plan (another batch / item): start again from the first bar offered (leftovers come first)
  useEffect(() => { setLotId(plan?.bars[0]?.id ?? ''); setReason('') }, [plan])
  // A different lot: one group of the planned count, as many bars as the batch still needs (at most what is there)
  useEffect(() => {
    if (!lot || !plan) return
    const per = lot.plannedPiecesPerBar
    const need = plan.batch?.needPieces
    const bars = per > 0 && need ? Math.max(1, Math.min(lot.barsAvailable, Math.ceil(need / per))) : 1
    setGroups([{ bars: String(bars), piecesPerBar: String(per), decision: lot.suggestedDecision === 'REUSE' ? 'REUSE' : 'SCRAP' }])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lotId, plan])

  const calc = useMemo(() => {
    if (!lot) return null
    const rows = groups.map((g) => {
      const left = r1(lot.barLengthMm - n(g.piecesPerBar) * cutLength)
      return { bars: n(g.bars), pieces: n(g.piecesPerBar), left, kg: r3((Math.max(0, left) / lot.barLengthMm) * lot.kgPerBar), decision: g.decision }
    })
    const bars = rows.reduce((s, r) => s + r.bars, 0)
    const pieces = rows.reduce((s, r) => s + r.bars * r.pieces, 0)
    const keep = r3(rows.filter((r) => r.decision === 'REUSE' && r.left > 0.05).reduce((s, r) => s + r.kg * r.bars, 0))
    const scrap = r3(rows.filter((r) => r.decision === 'SCRAP' && r.left > 0.05).reduce((s, r) => s + r.kg * r.bars, 0))
    const planned = bars * lot.plannedPiecesPerBar
    const overfit = rows.some((r) => r.left < -0.05)
    return { rows, bars, pieces, keep, scrap, planned, overfit, tooMany: bars > lot.barsAvailable }
  }, [groups, lot, cutLength])

  const differs = !!calc && calc.pieces !== calc.planned
  const setG = (i: number, patch: Partial<Group>) => setGroups((g) => g.map((x, j) => (j === i ? { ...x, ...patch } : x)))

  const save = useMutation({
    mutationFn: () => storesApi.createBarCut({
      lotId, ...(mode === 'BATCH' ? { woId } : { itemId }),
      groups: groups.map((g) => ({ bars: n(g.bars), piecesPerBar: n(g.piecesPerBar), decision: g.decision })),
      differenceReason: differs ? reason.trim() : null,
      place: placeKind === 'MACHINE' ? 'On a machine' : 'Store saw', machineId: placeKind === 'MACHINE' && machineId ? machineId : null,
      notes: notes.trim() || null,
    }),
    onSuccess: (r: { cutNo: string; piecesCut: number; barsUsed: number }) => {
      toast({ title: `${r.cutNo} saved`, description: `${r.barsUsed} bar${r.barsUsed === 1 ? '' : 's'} cut into ${r.piecesCut} pieces.` })
      for (const k of ['bar-cut-plan', 'bar-cuts', 'stock', 'lots', 'material-lots', 'scrap', 'work-order-material', 'work-orders']) void qc.invalidateQueries({ queryKey: [k] })
      setGroups([]); setReason(''); setNotes('')
    },
    onError: (e: unknown) => toast({ title: 'Could not save the cut', description: apiMessage(e), variant: 'destructive' }),
  })

  const canSave = !!lot && !!calc && !calc.overfit && !calc.tooMany && calc.bars > 0 && (!differs || reason.trim().length >= 3)
    && (plan?.material.hasScrapType || !calc.scrap) && (placeKind === 'STORE' || !!machineId)

  const columns: ColumnDef<CutRow>[] = [
    { id: 'cut', header: 'Cut', cell: ({ row: { original: r } }) => <div><p className="font-mono text-sm font-medium">{r.cutNo}</p><p className="text-xs text-muted-foreground">{formatDateTime(r.cutAt)}</p></div> },
    { id: 'for', header: 'For', cell: ({ row: { original: r } }) => <div><p className="text-sm">{r.woNo ?? '—'}</p><p className="text-xs text-muted-foreground">{r.itemCode}</p></div> },
    { id: 'material', header: 'Material · lot', cell: ({ row: { original: r } }) => <div><p className="text-sm">{r.materialName}</p><p className="font-mono text-xs text-muted-foreground">{r.lotNo}</p></div> },
    { id: 'bars', header: 'Bars', cell: ({ row: { original: r } }) => <span className="tabular-nums">{r.barsUsed}</span> },
    {
      id: 'pieces', header: 'Pieces (plan → cut)',
      cell: ({ row: { original: r } }) => (
        <div>
          <span className={cn('tabular-nums font-medium', r.piecesCut !== r.piecesPlanned && 'text-amber-700')}>{r.piecesPlanned} → {r.piecesCut}</span>
          {r.differenceReason && <p className="text-xs text-muted-foreground">{r.differenceReason}</p>}
        </div>
      ),
    },
    { id: 'kept', header: 'Kept', cell: ({ row: { original: r } }) => <span className="tabular-nums">{Number(r.remnantKg)} kg</span> },
    { id: 'scrap', header: 'Scrap', cell: ({ row: { original: r } }) => <span className="tabular-nums">{Number(r.scrapKg)} kg</span> },
    { id: 'who', header: 'Cut by', cell: ({ row: { original: r } }) => <div><p className="text-sm">{r.cutBy ?? '—'}</p><p className="text-xs text-muted-foreground">{r.machineName ?? r.place}</p></div> },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cut bars"
        description="Turn whole bars into pieces for a batch. Stock goes down by the bars used, leftovers are kept for reuse or scrapped."
        breadcrumbs={[{ label: 'Stores' }, { label: 'Cut bars' }]}
      />

      <div className="space-y-4 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <p className="text-sm font-medium">Cut for</p>
            <div className="inline-flex rounded-md border p-0.5 text-sm">
              {(['BATCH', 'ITEM'] as const).map((m) => (
                <button key={m} type="button" onClick={() => setMode(m)}
                  className={cn('rounded px-3 py-1', mode === m ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>{m === 'BATCH' ? 'A batch' : 'An item (no batch yet)'}</button>
              ))}
            </div>
          </div>
          <div className="w-80">
            {mode === 'BATCH' ? (
              <FormField label="Batch">
                <RemoteCombobox
                  value={woId} onChange={(id) => setWoId(id)} placeholder="Select batch…" entity={null}
                  queryKey={['batches-combo']} fetchList={(search) => productionApi.getWorkOrders({ search, pageSize: 50 })}
                  labelOf={(m) => `${m.woNo}${m.itemCode ? ` · ${m.itemCode}` : ''}`}
                  subOf={(m) => `${m.itemName ?? ''} · ${Number(m.qty)} pcs · ${String(m.status).toLowerCase()}`}
                  searchPlaceholder="Search batch no. or item…" emptyText="No batches found" />
              </FormField>
            ) : (
              <FormField label="Item"><ItemCombobox value={itemId} onChange={(id) => setItemId(id)} /></FormField>
            )}
          </div>
        </div>

        {(woId || itemId) && isFetching && <p className="text-sm text-muted-foreground">Reading the bars in store…</p>}
        {planError && <p className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">{apiMessage(planError)}</p>}

        {plan && (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Tile label="Item" value={plan.item.code} sub={plan.item.name} />
              <Tile label="Cut length" value={cutLength ? `${cutLength} mm` : 'Not set'} tone={cutLength ? 'plain' : 'bad'} sub="Finished length + facing + parting" />
              {plan.batch ? (
                <>
                  <Tile label={`Batch ${plan.batch.woNo}`} value={`${plan.batch.qty} pcs`} sub={`${plan.batch.cutSoFar} already cut`} tone="info" />
                  <Tile label="Still to cut" value={`${plan.batch.needPieces ?? 0} pcs`} tone={(plan.batch.needPieces ?? 0) > 0 ? 'warn' : 'ok'} />
                </>
              ) : (
                <Tile label="Material" value={plan.material.code} sub={plan.material.name} tone="info" />
              )}
            </div>

            {!cutLength && <p className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">Set the cut length on the item first (Master → Items → the item → Raw material section).</p>}

            {cutLength > 0 && plan.bars.length === 0 && (
              <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                No bars of {plan.material.name} in store. Receive them in Goods Receipt with the number of bars and the length of each.
              </p>
            )}

            {cutLength > 0 && plan.bars.length > 0 && (
              <>
                <div className="space-y-2">
                  <p className="text-sm font-medium">Take bars from — {plan.material.name}</p>
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                    {plan.bars.map((b) => (
                      <button key={b.id} type="button" onClick={() => setLotId(b.id)}
                        className={cn('rounded-lg border p-3 text-left transition-colors', b.id === lotId ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-muted/50')}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-sm font-semibold">{b.lotNo}</span>
                          {b.isRemnant && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">Leftover — use first</span>}
                        </div>
                        <p className="mt-1 text-lg font-bold tabular-nums">{b.barsAvailable} bar{b.barsAvailable === 1 ? '' : 's'} × {b.barLengthMm} mm</p>
                        <p className="text-xs text-muted-foreground">
                          {b.plannedPiecesPerBar} piece{b.plannedPiecesPerBar === 1 ? '' : 's'} per bar{b.plannedLeftoverMm !== null && ` · ${b.plannedLeftoverMm} mm left over`}
                          {b.supplierLotNo ? ` · heat ${b.supplierLotNo}` : ''}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>

                {lot && calc && (
                  <div className="space-y-3">
                    <p className="text-sm font-medium">How the bars were cut</p>
                    <div className="space-y-2">
                      {groups.map((g, i) => {
                        const row = calc.rows[i]
                        return (
                          <div key={i} className="grid grid-cols-2 items-end gap-3 rounded-md border p-3 md:grid-cols-[1fr_1fr_1.2fr_1.4fr_auto]">
                            <FormField label="Bars"><Input type="number" min={1} step={1} value={g.bars} onChange={(e) => setG(i, { bars: e.target.value })} /></FormField>
                            <FormField label="Pieces from each bar" hint={`Planned ${lot.plannedPiecesPerBar}`}>
                              <Input type="number" min={0} step={1} value={g.piecesPerBar} onChange={(e) => setG(i, { piecesPerBar: e.target.value })} />
                            </FormField>
                            <div>
                              <p className="text-xs text-muted-foreground">Leftover of each bar</p>
                              <p className={cn('text-lg font-bold tabular-nums', row.left < -0.05 && 'text-red-600')}>
                                {row.left < -0.05 ? 'does not fit' : `${Math.max(0, row.left)} mm`}
                              </p>
                              {row.left > 0.05 && <p className="text-xs text-muted-foreground">{row.kg} kg each</p>}
                            </div>
                            <FormField label="What to do with the leftover">
                              {row.left > 0.05 ? (
                                <Select value={g.decision} onValueChange={(v) => setG(i, { decision: v as Group['decision'] })}>
                                  <SelectTrigger><SelectValue /></SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="REUSE">Keep for reuse</SelectItem>
                                    <SelectItem value="SCRAP">Scrap</SelectItem>
                                  </SelectContent>
                                </Select>
                              ) : <p className="py-2 text-sm text-muted-foreground">Nothing left</p>}
                            </FormField>
                            {groups.length > 1 && (
                              <Button type="button" variant="ghost" size="sm" onClick={() => setGroups((x) => x.filter((_, j) => j !== i))} title="Remove"><Trash2 className="h-4 w-4" /></Button>
                            )}
                          </div>
                        )
                      })}
                    </div>
                    <Button type="button" variant="outline" size="sm" onClick={() => setGroups((x) => [...x, { bars: '1', piecesPerBar: String(Math.max(0, lot.plannedPiecesPerBar - 1)), decision: 'REUSE' }])}>
                      <Plus className="mr-1 h-3.5 w-3.5" />A bar cut differently
                    </Button>

                    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                      <Tile label="Bars used" value={String(calc.bars)} sub={`of ${lot.barsAvailable} in this lot`} tone={calc.tooMany ? 'bad' : 'plain'} />
                      <Tile label="Pieces cut" value={String(calc.pieces)} sub={`planned ${calc.planned}`} tone={differs ? 'warn' : 'ok'} />
                      <Tile label="Kept for reuse" value={`${calc.keep} kg`} tone={calc.keep > 0 ? 'info' : 'plain'} />
                      <Tile label="Scrap" value={`${calc.scrap} kg`} tone={calc.scrap > 0 ? 'warn' : 'plain'} />
                    </div>

                    {calc.tooMany && <p className="text-sm text-red-700">This lot has only {lot.barsAvailable} bar(s).</p>}
                    {calc.scrap > 0 && !plan.material.hasScrapType && (
                      <p className="text-sm text-red-700">{plan.material.code} has no scrap type — set it in Master → Materials, or keep the leftovers.</p>
                    )}
                    {differs && (
                      <FormField label="Why is the count different from the plan?" required hint="Bad end, defect, saw change…">
                        <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
                      </FormField>
                    )}

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                      <FormField label="Where was it cut">
                        <Select value={placeKind} onValueChange={(v) => setPlaceKind(v as 'STORE' | 'MACHINE')}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="STORE">Store saw</SelectItem>
                            <SelectItem value="MACHINE">On a machine</SelectItem>
                          </SelectContent>
                        </Select>
                      </FormField>
                      {placeKind === 'MACHINE' && (
                        <FormField label="Machine" required>
                          <MachineCombobox value={machineId} onChange={(id) => setMachineId(id)} />
                        </FormField>
                      )}
                      <FormField label="Notes"><Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} placeholder="Optional" /></FormField>
                    </div>

                    <div className="flex justify-end">
                      <Button type="button" disabled={!canSave || save.isPending} onClick={() => save.mutate()}>
                        <Save className="mr-2 h-4 w-4" />{save.isPending ? 'Saving…' : 'Save cut'}
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-lg font-semibold">Cuts so far — yield</h2>
          {history && history.total > 0 && (
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              <Tile label="Bars cut" value={String(history.totals.bars)} />
              <Tile label="Pieces (plan → cut)" value={`${history.totals.piecesPlanned} → ${history.totals.piecesCut}`} tone={history.totals.piecesCut < history.totals.piecesPlanned ? 'warn' : 'ok'} />
              <Tile label="Kept for reuse" value={`${history.totals.remnantKg} kg`} tone="info" />
              <Tile label="Scrapped" value={`${history.totals.scrapKg} kg`} tone="warn" />
            </div>
          )}
        </div>
        <DataTable columns={columns} data={history?.rows ?? []} isLoading={historyLoading} emptyMessage="No bars cut yet" />
      </div>
    </div>
  )
}

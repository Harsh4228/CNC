import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, ArrowLeft, Ban, CheckCircle2, CheckSquare, ChevronDown, History, LayoutGrid, MoveRight, Pencil, Ruler, Table2, Undo2 } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { StatTile } from '@/components/shared/StatTile'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SetupDialog } from '@/components/quality/desk/SetupDialog'
import { ChangeDialog } from '@/components/quality/desk/ChangeDialog'
import { JourneyDialog } from '@/components/quality/desk/JourneyDialog'
import { ColumnReadingsDialog } from '@/components/quality/desk/ColumnReadingsDialog'
import { SetupBoxes } from '@/components/quality/desk/SetupBoxes'
import type { PieceMenuEntry } from '@/components/quality/desk/PieceBoxes'
import { ACTION, PIECE_FILTERS, pieceIs, type BatchRow, type DeskAction, type DeskPiece, type Grid, type Setup } from '@/components/quality/desk/types'
import { qualityApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { useDebounce } from '@/hooks/useDebounce'
import { formatDateTime } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'

type StockLotOption = { lotId: string; lotNo: string; available: number }
const DECISION_TEXT: Record<string, string> = { ACCEPT: 'Set OK', REWORK: 'Sent for rework', REJECT: 'Rejected', MOVE: 'Moved on' }

/**
 * Quality → Production Check. Find a batch by item, by the stock lot it was made from, or by number; open it and see every
 * piece by setup. Quality opens a piece at a setup to read or correct the readings, sets the result there (OK, rework,
 * reject), moves pieces to any setup, and can correct one reading for many pieces at once.
 */
export default function ProductionCheck() {
  const [params, setParams] = useSearchParams()
  const lotId = params.get('lot') ?? ''
  return lotId ? <BatchView lotId={lotId} onBack={() => { const p = new URLSearchParams(params); p.delete('lot'); setParams(p) }} /> : <BatchFinder />
}

// ── Finding a batch ───────────────────────────────────────────────────────────

function BatchFinder() {
  const [params, setParams] = useSearchParams()
  const itemId = params.get('item') ?? ''
  const stockLot = params.get('stockLot') ?? ''
  const [search, setSearch] = useState('')
  const [state, setState] = useState<'open' | 'rework' | 'all'>(params.get('state') === 'rework' ? 'rework' : params.get('state') === 'all' ? 'all' : 'open')
  const q = useDebounce(search, 400)
  const setParam = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); if (k === 'item') p.delete('stockLot'); setParams(p, { replace: true }) }

  const lots = useQuery<{ lots: StockLotOption[] }>({ queryKey: ['desk-lots', itemId], queryFn: () => qualityApi.deskLots(itemId), enabled: !!itemId })
  const batches = useQuery<BatchRow[]>({
    queryKey: ['desk-batches', itemId, stockLot, q, state],
    queryFn: () => qualityApi.deskBatches({ itemId: itemId || undefined, stockLotId: stockLot || undefined, search: q || undefined, state }),
    refetchInterval: 60_000,
  })

  const columns: ColumnDef<BatchRow>[] = [
    { id: 'batch', header: 'Batch', accessorFn: (r) => r.batchNo, cell: ({ row: { original: r } }) => <span className="font-mono font-medium">{r.batchNo}</span> },
    { id: 'item', header: 'Item', accessorFn: (r) => `${r.itemCode} ${r.itemName}`, cell: ({ row: { original: r } }) => <div className="min-w-0"><p className="font-mono">{r.itemCode}</p><p className="truncate text-xs text-muted-foreground" title={r.itemName}>{r.itemName}</p></div> },
    { id: 'stock', header: 'Made from stock lot', accessorFn: (r) => r.stockLots ?? '', cell: ({ row: { original: r } }) => <span className="font-mono text-xs">{r.stockLots ?? '-'}</span> },
    { accessorKey: 'status', header: 'Batch state', cell: ({ row: { original: r } }) => <StatusBadge status={r.status} /> },
    { accessorKey: 'qty', header: 'Pieces', cell: ({ row: { original: r } }) => <span className="tabular-nums">{r.qty}</span> },
    { accessorKey: 'inProcess', header: 'Working', cell: ({ row: { original: r } }) => <span className="tabular-nums">{r.inProcess}</span> },
    { accessorKey: 'ok', header: 'Finished OK', cell: ({ row: { original: r } }) => <span className="tabular-nums">{r.ok}</span> },
    { accessorKey: 'rework', header: 'Rework', cell: ({ row: { original: r } }) => <span className={r.rework ? 'font-semibold tabular-nums' : 'tabular-nums text-muted-foreground'}>{r.rework}</span> },
    { accessorKey: 'rejected', header: 'Rejected', cell: ({ row: { original: r } }) => <span className={r.rejected ? 'font-semibold tabular-nums text-destructive' : 'tabular-nums text-muted-foreground'}>{r.rejected}</span> },
    { accessorKey: 'createdAt', header: 'Made on', cell: ({ row: { original: r } }) => <span className="text-xs">{formatDateTime(r.createdAt)}</span> },
  ]

  return (
    <div className="space-y-5">
      <PageHeader
        title="Production Check"
        description="Find a batch, open it and see every piece by setup. Correct readings, set a result at any setup, or move pieces."
        breadcrumbs={[{ label: 'Quality' }, { label: 'Production Check' }]}
      />
      <Card>
        <CardContent className="pt-6">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <FormField label="Item">
              <ItemCombobox value={itemId} onChange={(id) => setParam('item', id)} placeholder="Any item" />
            </FormField>
            <FormField label="Stock lot it was made from" hint={itemId ? undefined : 'Pick an item first'}>
              <Select value={stockLot || 'all'} onValueChange={(v) => setParam('stockLot', v === 'all' ? '' : v)} disabled={!itemId}>
                <SelectTrigger><SelectValue placeholder="Any lot" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Any lot</SelectItem>
                  {(lots.data?.lots ?? []).map((l) => <SelectItem key={l.lotId} value={l.lotId}><span className="font-mono">{l.lotNo}</span> · {l.available} in store</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Batch number or item">
              <Input placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </FormField>
            <FormField label="Show">
              <Select value={state} onValueChange={(v) => setState(v as typeof state)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="open">Open batches</SelectItem>
                  <SelectItem value="rework">Batches with pieces in rework</SelectItem>
                  <SelectItem value="all">All batches</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
          </div>
        </CardContent>
      </Card>
      <DataTable
        tableId="pages-quality-production-check-batches"
        columns={columns} data={batches.data ?? []} isLoading={batches.isLoading}
        error={batches.error ? apiMessage(batches.error) : undefined} onRetry={() => { void batches.refetch() }}
        emptyMessage="No batch matches. Batches appear here once they are released."
        onRowClick={(r) => { const p = new URLSearchParams(params); p.set('lot', r.lotId); setParams(p) }}
      />
    </div>
  )
}

// ── One batch: every piece by setup ───────────────────────────────────────────

function BatchView({ lotId, onBack }: { lotId: string; onBack: () => void }) {
  const qc = useQueryClient()
  const { can } = usePermissions()
  const mayEdit = can('quality.edit')
  const [picked, setPicked] = useState<DeskPiece[]>([])
  const [targetId, setTargetId] = useState('')
  const [cell, setCell] = useState<{ piece: DeskPiece; setup: Setup } | null>(null)
  const [change, setChange] = useState<DeskAction | null>(null)
  // One piece changed from its right-click menu (the setup is the one it was clicked at, or the one to move to)
  const [quick, setQuick] = useState<{ action: DeskAction; piece: DeskPiece; setup: Setup } | null>(null)
  const [column, setColumn] = useState(false)
  const [journeyId, setJourneyId] = useState<string | null>(null)
  const [showAhead, setShowAhead] = useState(false)
  const [view, setView] = useState<'boxes' | 'table'>('boxes')
  const [filter, setFilter] = useState('all')
  const [selecting, setSelecting] = useState(false)
  const [boxSel, setBoxSel] = useState<{ setupId: string; ids: Set<string> } | null>(null)

  const { data: grid, isLoading, error, refetch } = useQuery<Grid>({ queryKey: ['desk-grid', lotId], queryFn: () => qualityApi.deskGrid(lotId) })
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['desk-grid'] }); void qc.invalidateQueries({ queryKey: ['desk-batches'] })
    void qc.invalidateQueries({ queryKey: ['desk-setup'] }); void qc.invalidateQueries({ queryKey: ['desk-column'] })
  }

  const totals = useMemo(() => {
    const p = grid?.pieces ?? []
    const n = (s: string) => p.filter((x) => x.status === s).length
    return { all: p.length, working: n('IN_PROCESS'), ok: n('OK'), rework: n('REWORK'), rejected: p.filter((x) => ['REJECTED', 'SCRAPPED'].includes(x.status)).length }
  }, [grid])

  const mayChange = mayEdit && !!grid?.canChange
  // In the box view the pieces ticked under one setup are changed at that setup; in the table, the ticked rows at the picked setup
  const boxPieces = (grid?.pieces ?? []).filter((p) => boxSel?.ids.has(p.id))
  const target = (view === 'boxes' ? grid?.setups.find((s) => s.id === boxSel?.setupId) : grid?.setups.find((s) => s.id === targetId)) ?? null
  const changing = view === 'boxes' ? boxPieces : picked
  const shownPieces = useMemo(() => (grid?.pieces ?? []).filter((p) => pieceIs(p, filter)), [grid, filter])
  const toggleBox = (p: DeskPiece, s: Setup) => setBoxSel((cur) => {
    if (!cur || cur.setupId !== s.id) return { setupId: s.id, ids: new Set([p.id]) }
    const ids = new Set(cur.ids); if (ids.has(p.id)) ids.delete(p.id); else ids.add(p.id)
    return { setupId: s.id, ids }
  })
  const pieceMenu = (p: DeskPiece, s: Setup): PieceMenuEntry[] => [
    { label: 'Dimensions', icon: <Ruler className="mr-2 h-4 w-4" />, onSelect: () => setCell({ piece: p, setup: s }) },
    { label: 'Full history', icon: <History className="mr-2 h-4 w-4" />, onSelect: () => setJourneyId(p.id) },
    ...(mayChange ? [
      'separator' as const,
      { label: p.status === 'REJECTED' ? 'Take back: set OK here' : 'Set OK here', icon: <CheckCircle2 className="mr-2 h-4 w-4" />, onSelect: () => setQuick({ action: 'OK', piece: p, setup: s }) },
      {
        label: 'Send for rework', icon: <Undo2 className="mr-2 h-4 w-4" />,
        children: [
          { label: 'This setup only', onSelect: () => setQuick({ action: 'REWORK_ONE', piece: p, setup: s }) },
          { label: 'From here, all later setups too', onSelect: () => setQuick({ action: 'REWORK', piece: p, setup: s }) },
        ],
      },
      { label: 'Reject here', icon: <Ban className="mr-2 h-4 w-4" />, danger: true, onSelect: () => setQuick({ action: 'REJECT', piece: p, setup: s }) },
      'separator' as const,
      {
        label: 'Move to setup', icon: <MoveRight className="mr-2 h-4 w-4" />,
        children: (grid?.setups ?? []).filter((x) => x.id !== s.id).map((x) => ({ label: `${x.sequence} · ${x.name}`, onSelect: () => setQuick({ action: 'MOVE', piece: p, setup: x }) })),
      },
    ] : []),
  ]
  const stopSelecting = () => { setSelecting(false); setBoxSel(null) }
  const changeMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" disabled={!changing.length || !target}>Change result<ChevronDown className="ml-1 h-4 w-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {(['OK', 'REWORK_ONE', 'REWORK', 'REJECT', 'MOVE'] as DeskAction[]).map((a) => (
          <DropdownMenuItem key={a} onClick={() => setChange(a)}>{ACTION[a].label}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const columns: ColumnDef<DeskPiece>[] = useMemo(() => {
    const cols: ColumnDef<DeskPiece>[] = [{
      accessorKey: 'pieceNo', header: 'Piece',
      cell: ({ row: { original: r } }) => (
        <div>
          <Link className="font-mono font-medium text-primary hover:underline" to={`/quality/pieces?serial=${encodeURIComponent(r.serialNo)}`} onClick={(e) => e.stopPropagation()}>{r.serialNo}</Link>
          <div className="mt-0.5"><StatusBadge status={r.status} /></div>
        </div>
      ),
    }]
    for (const s of grid?.setups ?? []) {
      cols.push({
        id: `setup-${s.id}`, accessorFn: (r) => r.cells[s.id]?.status ?? '',
        header: () => (
          <div className="min-w-0">
            <p className="truncate" title={s.name}>{s.sequence} · {s.name}</p>
            <p className="text-xs font-normal text-muted-foreground">{s.counts.ok}/{grid?.pieces.length ?? 0} OK{s.counts.rework ? ` · ${s.counts.rework} rework` : ''}{s.counts.rejected ? ` · ${s.counts.rejected} rejected` : ''}</p>
          </div>
        ),
        meta: { label: `${s.sequence} ${s.name}` },
        cell: ({ row: { original: r } }) => {
          const c = r.cells[s.id]
          if (!c) return <span className="text-muted-foreground">-</span>
          return (
            <button type="button" title="Open the readings of this piece at this setup" className="w-full min-w-0 rounded-md px-1 py-0.5 text-left hover:bg-accent" onClick={() => setCell({ piece: r, setup: s })}>
              <StatusBadge status={c.status} />
              <p className="mt-0.5 flex flex-wrap gap-x-2 text-xs tabular-nums text-muted-foreground">
                {c.opNg > 0 ? <span className="font-semibold text-destructive">Op {c.opNg} NG</span> : c.opOk > 0 ? <span>Op {c.opOk} OK</span> : null}
                {c.qcNg > 0 ? <span className="font-semibold text-destructive">QC {c.qcNg} NG</span> : c.qcOk > 0 ? <span>QC {c.qcOk} OK</span> : null}
                {c.edits > 0 && <span>edited</span>}
              </p>
            </button>
          )
        },
      })
    }
    cols.push({
      id: 'decision', header: 'Last change', accessorFn: (r) => r.decision?.decision ?? '',
      cell: ({ row: { original: r } }) => r.decision
        ? <div className="min-w-0 text-xs"><p className="font-medium">{DECISION_TEXT[r.decision.decision] ?? r.decision.decision}</p><p className="truncate text-muted-foreground" title={r.decision.reason ?? ''}>{r.decision.reason ?? ''}</p><p className="text-muted-foreground">{formatDateTime(r.decision.at)}</p></div>
        : <span className="text-muted-foreground">-</span>,
    })
    return cols
  }, [grid])

  return (
    <div className="space-y-5">
      <PageHeader
        title="Production Check"
        description="Every piece of the batch, setup by setup, as boxes. Click a piece to set its state, move it to another setup, or add and correct its dimensions; select pieces to change many at once."
        breadcrumbs={[{ label: 'Quality' }, { label: 'Production Check' }]}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={onBack}><ArrowLeft className="mr-1 h-4 w-4" />All batches</Button>
        {grid && (
          <p className="min-w-0 text-base font-semibold">
            <span className="font-mono">{grid.lot.lotNo}</span> · <span className="font-mono">{grid.lot.itemCode}</span> {grid.lot.itemName} <StatusBadge status={grid.lot.woStatus} />
          </p>
        )}
      </div>

      {grid && !grid.canChange && (
        <div className="flex items-start gap-2 rounded-md border border-border bg-muted px-3 py-2 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{grid.blockedReason}</span>
        </div>
      )}

      {grid && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <StatTile label="Pieces" value={totals.all} unit="pcs" />
            <StatTile label="Working" value={totals.working} tone="info" />
            <StatTile label="Finished OK" value={totals.ok} tone="success" />
            <StatTile label="In rework" value={totals.rework} tone={totals.rework ? 'warning' : 'neutral'} />
            <StatTile label="Rejected" value={totals.rejected} tone={totals.rejected ? 'danger' : 'neutral'} />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex gap-1" role="group" aria-label="View">
              <Button size="sm" variant={view === 'boxes' ? 'default' : 'outline'} onClick={() => setView('boxes')}><LayoutGrid className="mr-1 h-4 w-4" />Boxes</Button>
              <Button size="sm" variant={view === 'table' ? 'default' : 'outline'} onClick={() => { stopSelecting(); setView('table') }}><Table2 className="mr-1 h-4 w-4" />Table</Button>
            </div>
            {view === 'boxes' && (
              <div className="flex flex-wrap gap-1" role="group" aria-label="Show pieces">
                {PIECE_FILTERS.map((f) => (
                  <Button key={f.key} size="sm" variant={filter === f.key ? 'default' : 'outline'} onClick={() => setFilter(f.key)}>
                    {f.label} <span className="ml-1 opacity-70">{grid.pieces.filter((p) => pieceIs(p, f.key)).length}</span>
                  </Button>
                ))}
              </div>
            )}
            {view === 'boxes' && (
              <Button size="sm" variant={showAhead ? 'default' : 'outline'} title="Also show each piece under setups it has not reached yet" onClick={() => setShowAhead((v) => !v)}>Show not-reached</Button>
            )}
            {view === 'boxes' && mayEdit && (
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {grid.canCorrect && grid.dimensions.length > 0 && (
                  <Button size="sm" variant="outline" onClick={() => setColumn(true)}><Pencil className="mr-1 h-3.5 w-3.5" />Correct a reading</Button>
                )}
                {mayChange && (
                  <Button size="sm" variant={selecting ? 'default' : 'outline'} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>
                    <CheckSquare className="mr-1 h-4 w-4" />{selecting ? 'Done selecting' : 'Select pieces'}
                  </Button>
                )}
              </div>
            )}
          </div>
          {view === 'boxes' && selecting && mayChange && (
            <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm">
              <span className="font-medium">{boxPieces.length ? `${boxPieces.length} selected at setup ${target?.sequence} · ${target?.name}` : 'Tick pieces under one setup'}</span>
              {changeMenu}
              <Button size="sm" variant="ghost" disabled={!boxPieces.length} onClick={() => setBoxSel(null)}>Clear</Button>
              <p className="w-full text-xs text-muted-foreground">The result is set at the setup the ticked pieces are under. Ticking a piece under another setup starts a new selection.</p>
            </div>
          )}
          {view === 'boxes' && isLoading && <p className="text-sm text-muted-foreground">Opening the batch...</p>}
          {view === 'boxes' && error && <p className="text-sm text-destructive">{apiMessage(error)}</p>}
          {view === 'boxes' && (grid.pieces.length === 0
            ? <p className="rounded-md border p-4 text-sm text-muted-foreground">This batch has no pieces yet</p>
            : <SetupBoxes
              setups={grid.setups} pieces={shownPieces} selecting={selecting && mayChange} selected={boxSel} showAhead={showAhead}
              onOpen={(piece, setup) => setCell({ piece, setup })} onToggle={toggleBox} menu={pieceMenu}
            />)}
          {view === 'table' && (
          <DataTable
              tableId="pages-quality-production-check-grid"
              columns={columns} data={grid.pieces} isLoading={isLoading}
              error={error ? apiMessage(error) : undefined} onRetry={() => { void refetch() }}
              emptyMessage="This batch has no pieces yet"
              enableRowSelection={mayEdit} getRowId={(r) => r.id} onSelectionChange={setPicked}
              toolbar={mayEdit ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-muted-foreground">{picked.length ? `${picked.length} selected` : 'Tick pieces'}</span>
                  {mayChange && (
                    <>
                      <Select value={targetId || 'none'} onValueChange={(v) => setTargetId(v === 'none' ? '' : v)}>
                        <SelectTrigger className="h-9 w-56"><SelectValue placeholder="At setup…" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">At setup…</SelectItem>
                          {grid.setups.map((s) => <SelectItem key={s.id} value={s.id}>{s.sequence} · {s.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      {changeMenu}
                    </>
                  )}
                  {grid.canCorrect && grid.dimensions.length > 0 && (
                    <Button size="sm" variant="outline" onClick={() => setColumn(true)}><Pencil className="mr-1 h-3.5 w-3.5" />Correct a reading</Button>
                  )}
                </div>
              ) : undefined}
            />
          )}
        </>
      )}

      {cell && grid && (
        <SetupDialog
          piece={cell.piece} setup={cell.setup} setups={grid.setups} dimensions={grid.dimensions} onJourney={() => setJourneyId(cell.piece.id)} canChange={mayChange} canCorrect={mayEdit && grid.canCorrect}
          onClose={() => setCell(null)} onDone={() => { setCell(null); refresh() }}
        />
      )}
      {change && target && (
        <ChangeDialog action={change} pieces={changing} setup={target} setups={grid?.setups ?? []} onClose={() => setChange(null)} onDone={() => { setChange(null); stopSelecting(); refresh() }} />
      )}
      {quick && (
        <ChangeDialog
          action={quick.action} pieces={[quick.piece]} setup={quick.setup} setups={grid?.setups ?? []} locked
          onClose={() => setQuick(null)} onDone={() => { setQuick(null); refresh() }}
        />
      )}
      {journeyId && <JourneyDialog pieceId={journeyId} onClose={() => setJourneyId(null)} />}
      {column && grid && (
        <ColumnReadingsDialog
          lotId={lotId} setups={grid.setups} dimensions={grid.dimensions} pieces={view === 'boxes' ? (boxPieces.length ? boxPieces : shownPieces) : picked.length ? picked : grid.pieces}
          initialSetupId={view === 'boxes' ? boxSel?.setupId ?? '' : targetId} onClose={() => setColumn(false)} onDone={() => { setColumn(false); refresh() }}
        />
      )}
    </div>
  )
}

// Tool Room → Tooling usage: where the tools and inserts went. The operators' corner / insert / tool changes at the
// machines, what is fitted on each machine now, and every stock movement (received, issued, counted, scrapped) — with
// a summary of the period on top. Stock itself (receive, count, min / max) is on Tooling Stock and the masters.
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { ArrowDownToLine, Boxes, RefreshCcw, RotateCw, Wrench } from 'lucide-react'
import { DataTable } from '@/components/shared/DataTable'
import { KPICard } from '@/components/shared/KPICard'
import { PageHeader } from '@/components/shared/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toolroomApi } from '@/lib/api'
import { formatDate, formatDateTime } from '@/lib/utils'
import { moveText, onShelf, usedNotEntered } from '@/lib/toolingStock'
import { cn } from '@/lib/utils'

interface Change {
  id: string; type: 'CORNER' | 'INSERT' | 'TOOL'; createdAt: string; machineCode: string; toolCode: string; toolName: string
  pocket: string; seatNo: number | null; insertCode: string | null; cornersUsedAfter: number | null; newFromStock: number
  /** TOOL change: the tool code fitted now */
  newToolCode?: string | null
  reason: string | null; employeeName: string | null; employeeCode: string | null; taskNo: string | null; woNo: string | null
}
interface Seat {
  id: string; machineCode: string; machineName: string; toolCode: string; toolName: string; pocket: string; seatNo: number
  insertCode: string; insertName: string; cornersTotal: number; cornersUsed: number; fittedAt: string; fittedBy: string | null
}
interface Move {
  id: string; kind: 'tool' | 'insert'; itemId: string; code: string; name: string; txnType: string; qty: number; balanceAfter: number
  reason: string | null; challanNo: string | null; createdAt: string; jcNo: string | null; employeeName: string | null; vendorName: string | null
}

const TXN: Record<string, string> = {
  OPENING: 'Opening', RECEIPT: 'Received', ISSUE: 'Issued / used', RETURN: 'Returned', ADJUSTMENT: 'Adjusted', COUNT: 'Counted', SCRAP: 'Scrapped',
}
const CHANGE: Record<Change['type'], { label: string; cls: string }> = {
  CORNER: { label: 'Corner change', cls: 'border-sky-200 bg-sky-50 text-sky-800' },
  INSERT: { label: 'Insert change', cls: 'border-amber-200 bg-amber-50 text-amber-800' },
  TOOL: { label: 'Tool change', cls: 'border-violet-200 bg-violet-50 text-violet-800' },
}
const day = (d: Date) => d.toISOString().slice(0, 10)
type View = 'changes' | 'machines' | 'movements'
type Kind = '' | 'tool' | 'insert'

/** embedded: a tab of Tool Room → Tooling (no page header of its own) */
export default function ToolingUsage({ embedded = false }: { embedded?: boolean } = {}) {
  const [view, setView] = useState<View>('changes')
  const [kind, setKind] = useState<Kind>('')
  const [from, setFrom] = useState(() => day(new Date(Date.now() - 29 * 86_400_000)))
  const [to, setTo] = useState(() => day(new Date()))
  const q = { from, to, kind: kind || undefined }

  const changes = useQuery<Change[]>({ queryKey: ['tooling-usage', 'changes', q], queryFn: () => toolroomApi.getToolingChanges(q) })
  const moves = useQuery<Move[]>({ queryKey: ['tooling-usage', 'moves', q], queryFn: () => toolroomApi.getToolingMovements(q) })
  const seats = useQuery<Seat[]>({ queryKey: ['tooling-usage', 'seats'], queryFn: toolroomApi.getToolingOnMachines })

  const sum = useMemo(() => {
    const c = changes.data ?? []
    const m = moves.data ?? []
    return {
      corners: c.filter((x) => x.type === 'CORNER').length,
      inserts: c.filter((x) => x.type === 'INSERT').reduce((s, x) => s + (x.newFromStock || 0), 0),
      insertChanges: c.filter((x) => x.type === 'INSERT').length,
      tools: c.filter((x) => x.type === 'TOOL').length,
      received: m.filter((x) => x.txnType === 'RECEIPT' || x.txnType === 'OPENING').reduce((s, x) => s + x.qty, 0),
      out: -m.filter((x) => x.qty < 0).reduce((s, x) => s + x.qty, 0),
    }
  }, [changes.data, moves.data])

  // Compact: each cell two short lines, nothing stretched — fits a laptop without sideways scrolling
  const changeCols: ColumnDef<Change>[] = [
    { accessorKey: 'createdAt', header: 'When', size: 110, cell: ({ getValue }) => { const d = new Date(getValue() as string)
      return <div className="whitespace-nowrap text-xs"><p className="font-medium">{formatDate(d.toISOString())}</p><p className="text-muted-foreground">{d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p></div> } },
    { accessorKey: 'type', header: 'Change', size: 120, cell: ({ getValue }) => { const t = CHANGE[getValue() as Change['type']]; return <Badge variant="outline" className={cn('whitespace-nowrap', t.cls)}>{t.label}</Badge> }, meta: { filterType: 'select' } },
    { accessorKey: 'machineCode', header: 'Machine', size: 110, meta: { filterType: 'select' }, cell: ({ row: { original: c } }) => (
      <div className="whitespace-nowrap"><p className="font-mono text-sm font-semibold">{c.machineCode}</p>{(c.pocket || c.seatNo) && <p className="text-xs text-muted-foreground">{[c.pocket, c.seatNo ? `seat ${c.seatNo}` : null].filter(Boolean).join(' · ')}</p>}</div>) },
    { id: 'what', header: 'What changed', size: 220, accessorFn: (c) => [c.toolCode, c.newToolCode, c.insertCode].filter(Boolean).join(' '), cell: ({ row: { original: c } }) => c.type === 'TOOL' ? (
      // One code = one tool: the old one rejected, the new code on
      <div className="min-w-0 text-xs"><p className="truncate font-mono text-sm">{c.toolCode}</p>
        <p className={c.newToolCode ? 'text-sky-700' : 'text-amber-700'}>{c.newToolCode ? <>→ new <b className="font-mono">{c.newToolCode}</b></> : 'no new tool picked'}</p></div>
    ) : (
      <div className="min-w-0 text-xs"><p className="truncate text-sm font-medium">{c.insertCode ?? '—'}</p>
        <p className="truncate text-muted-foreground"><span className="font-mono">{c.toolCode}</span>{c.cornersUsedAfter ? ` · corner ${c.cornersUsedAfter}` : ''}</p></div>
    ) },
    { accessorKey: 'newFromStock', header: 'Stock', size: 110, cell: ({ row: { original: c } }) => c.type === 'CORNER' && !c.newFromStock
      ? <span className="text-xs text-muted-foreground">same insert</span>
      : c.type === 'TOOL' ? <span className="text-xs text-muted-foreground">old rejected</span>
      : <b className="text-xs text-red-700">1 insert used</b> },
    { accessorKey: 'reason', header: 'Why', size: 100, cell: ({ getValue }) => <span className="text-xs">{(getValue() as string) || '—'}</span> },
    { accessorKey: 'employeeName', header: 'Operator', size: 130, meta: { filterType: 'select' }, cell: ({ row: { original: c } }) => (
      <div className="whitespace-nowrap text-xs"><p className="text-sm">{c.employeeName ?? '—'}</p>{c.employeeCode && <p className="text-muted-foreground">{c.employeeCode}</p>}</div>) },
    { accessorKey: 'woNo', header: 'Job', size: 130, cell: ({ row: { original: c } }) => (
      <div className="whitespace-nowrap font-mono text-xs"><p>{c.woNo ?? '—'}</p>{c.taskNo && <p className="text-muted-foreground">{c.taskNo}</p>}</div>) },
  ]
  const seatCols: ColumnDef<Seat>[] = [
    { accessorKey: 'machineCode', header: 'Machine', cell: ({ row }) => <div><p className="font-mono font-semibold">{row.original.machineCode}</p><p className="text-xs text-muted-foreground">{row.original.machineName}</p></div>, meta: { filterType: 'select' } },
    { accessorKey: 'toolCode', header: 'Tool · pocket', cell: ({ row }) => <span className="whitespace-nowrap"><span className="font-mono">{row.original.toolCode}</span>{row.original.pocket && <span className="text-muted-foreground"> · {row.original.pocket}</span>}<span className="text-muted-foreground"> · seat {row.original.seatNo}</span></span> },
    { accessorKey: 'insertCode', header: 'Insert fitted', cell: ({ row }) => <div><p className="font-mono text-sm">{row.original.insertCode}</p><p className="text-xs text-muted-foreground">{row.original.insertName}</p></div> },
    { accessorKey: 'cornersUsed', header: 'Corners', cell: ({ row }) => {
      const { cornersUsed: u, cornersTotal: t } = row.original
      return <div className="min-w-[7rem]"><p className="text-sm tabular-nums"><b>{u}</b> of {t} used · <span className={t - u === 0 ? 'font-semibold text-red-700' : 'text-green-700'}>{t - u} left</span></p>
        <div className="mt-1 flex gap-0.5">{Array.from({ length: t }, (_, i) => <span key={i} className={cn('h-1.5 flex-1 rounded-full', i < u ? 'bg-amber-500' : 'bg-muted')} />)}</div></div>
    } },
    { accessorKey: 'fittedAt', header: 'Fitted', cell: ({ row }) => <span className="whitespace-nowrap text-xs">{formatDateTime(row.original.fittedAt)}{row.original.fittedBy && <> · {row.original.fittedBy}</>}</span> },
  ]
  const moveCols: ColumnDef<Move>[] = [
    { accessorKey: 'createdAt', header: 'When', cell: ({ getValue }) => <span className="whitespace-nowrap text-xs">{formatDateTime(getValue() as string)}</span> },
    { accessorKey: 'code', header: 'Tool / insert', cell: ({ row }) => (
      <Link to={`/master/${row.original.kind === 'tool' ? 'tools' : 'cutting-inserts'}/${row.original.itemId}/edit`} className="block hover:underline">
        <span className="font-mono text-sm">{row.original.code}</span> <span className="text-2xs uppercase text-muted-foreground">{row.original.kind}</span>
        <p className="truncate text-xs text-muted-foreground">{row.original.name}</p>
      </Link>) },
    { accessorKey: 'txnType', header: 'Movement', cell: ({ getValue }) => <span className="text-sm font-medium">{TXN[getValue() as string] ?? (getValue() as string)}</span>, meta: { filterType: 'select' } },
    { accessorKey: 'qty', header: 'Qty', cell: ({ getValue }) => { const n = getValue() as number; return <b className={cn('whitespace-nowrap tabular-nums', n < 0 ? 'text-red-700' : n > 0 ? 'text-green-700' : 'text-muted-foreground')}>{moveText(n)}</b> }, meta: { filterType: 'number' } },
    { accessorKey: 'balanceAfter', header: 'Stock after', cell: ({ getValue }) => { const b = getValue() as number; return <div><span className="tabular-nums">{onShelf(b)}</span>{b < 0 && <p className="whitespace-nowrap text-xs text-amber-700">{usedNotEntered(b)} used, not entered</p>}</div> } },
    { id: 'who', header: 'Who / where', accessorFn: (r) => [r.employeeName, r.vendorName, r.jcNo, r.challanNo].filter(Boolean).join(' · '), cell: ({ getValue }) => <span className="text-xs">{(getValue() as string) || '—'}</span> },
    { accessorKey: 'reason', header: 'Note', cell: ({ getValue }) => <span className="text-xs text-muted-foreground">{(getValue() as string) || '—'}</span> },
  ]

  const err = (e: unknown) => (e ? 'Could not load — try again' : undefined)
  return (
    <div className="space-y-4">
      {!embedded && <PageHeader title="Tooling usage" description="Where the tools and inserts went: operator changes at the machines, what is fitted now, and every stock movement"
        breadcrumbs={[{ label: 'Tool Room' }, { label: 'Tooling usage' }]} />}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KPICard title="Corner changes" value={sum.corners} icon={RotateCw} />
        <KPICard title="Insert changes" value={sum.insertChanges} icon={RefreshCcw} />
        <KPICard title="Inserts from stock" value={sum.inserts} icon={Boxes} />
        <KPICard title="Tool changes" value={sum.tools} icon={Wrench} />
        <KPICard title="Received" value={sum.received} icon={ArrowDownToLine} />
        <KPICard title="Gone out of stock" value={sum.out} icon={Boxes} />
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <Tabs value={view} onValueChange={(v) => setView(v as View)}>
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="changes">Operator changes ({changes.data?.length ?? 0})</TabsTrigger>
            <TabsTrigger value="machines">On machines now ({seats.data?.length ?? 0})</TabsTrigger>
            <TabsTrigger value="movements">Stock movements ({moves.data?.length ?? 0})</TabsTrigger>
          </TabsList>
        </Tabs>
        {view !== 'machines' && (
          <div className="ml-auto flex flex-wrap items-end gap-2">
            <div className="flex rounded-md border p-0.5 text-sm" role="group" aria-label="Tools or inserts">
              {([['', 'All'], ['tool', 'Tools'], ['insert', 'Inserts']] as const).map(([k, l]) => (
                <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}
                  className={cn('rounded px-3 py-1', kind === k ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>{l}</button>
              ))}
            </div>
            <label className="text-xs text-muted-foreground">From<Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="h-9 w-40" /></label>
            <label className="text-xs text-muted-foreground">To<Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="h-9 w-40" /></label>
          </div>
        )}
      </div>

      {view === 'changes' && (
        <DataTable tableId="tooling-usage-changes-v2" columns={changeCols} data={changes.data ?? []} isLoading={changes.isLoading}
          error={err(changes.error)} onRetry={() => void changes.refetch()} searchable
          emptyMessage="No corner, insert or tool change booked by the operators in this period." />
      )}
      {view === 'machines' && (
        <DataTable tableId="tooling-usage-machines" columns={seatCols} data={seats.data ?? []} isLoading={seats.isLoading}
          error={err(seats.error)} onRetry={() => void seats.refetch()} searchable
          emptyMessage="No insert recorded on a machine yet — they appear once an operator books a corner or insert change." />
      )}
      {view === 'movements' && (
        <DataTable tableId="tooling-usage-moves" columns={moveCols} data={moves.data ?? []} isLoading={moves.isLoading}
          error={err(moves.error)} onRetry={() => void moves.refetch()} searchable
          emptyMessage="No stock movement in this period." />
      )}
      <p className="text-xs text-muted-foreground">Shows the latest 1000 rows of the period. Receive, count and min / max are on the Stock tab and on each tool / insert page.</p>
    </div>
  )
}

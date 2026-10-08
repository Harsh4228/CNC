// "Pieces" tab: every serial × operation with its state there. Click a serial → its full history (Quality → Pieces).
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { productionApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { PiecesMatrix as Matrix } from '@/types/production'
import { PIECE_STATE, PieceStateIcon, PieceStateLegend } from './boardUi'

type Filter = 'all' | 'open' | 'rejected' | 'vendor' | 'ready'
const PAGE = 200
const NO_OP = '__none__'

const PIECE_STATUS: Record<string, { label: string; cls: string }> = {
  IN_PROCESS: { label: 'Open', cls: 'text-blue-700' },
  OK: { label: 'OK', cls: 'text-green-700' },
  REJECTED: { label: 'Rejected', cls: 'text-red-600' },
  REWORK: { label: 'Rework', cls: 'text-amber-700' },
  SCRAPPED: { label: 'Scrapped', cls: 'text-red-700' },
}

export function PiecesMatrix({ woId }: { woId: string }) {
  const navigate = useNavigate()
  const [filter, setFilter] = useState<Filter>('all')
  const [readyOp, setReadyOp] = useState(NO_OP)
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const { data, isLoading } = useQuery<Matrix>({
    queryKey: ['wo-pieces', woId],
    queryFn: () => productionApi.getPiecesMatrix(woId),
    refetchInterval: 15_000,
  })
  const ops = data?.operations ?? []
  const all = data?.pieces ?? []

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase()
    return all.filter((p) => {
      if (s && !p.serialNo.toLowerCase().includes(s) && String(p.pieceNo) !== s) return false
      const states = Object.values(p.ops).map((c) => c.state)
      switch (filter) {
        case 'open': return !['OK', 'REJECTED', 'SCRAPPED'].includes(p.status)
        case 'rejected': return p.status === 'REJECTED' || p.status === 'SCRAPPED'
        case 'vendor': return states.includes('AT_VENDOR')
        case 'ready': return readyOp !== NO_OP && p.ops[readyOp]?.state === 'READY'
        default: return true
      }
    })
  }, [all, filter, readyOp, search])

  const counts = useMemo(() => ({
    all: all.length,
    open: all.filter((p) => !['OK', 'REJECTED', 'SCRAPPED'].includes(p.status)).length,
    rejected: all.filter((p) => p.status === 'REJECTED' || p.status === 'SCRAPPED').length,
    vendor: all.filter((p) => Object.values(p.ops).some((c) => c.state === 'AT_VENDOR')).length,
  }), [all])

  if (isLoading) return <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
  if (!all.length) {
    return (
      <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
        No pieces yet — pieces (serials) are created when the work order is released.
      </div>
    )
  }

  const chip = (f: Filter, label: string, n?: number) => (
    <button key={f} type="button" onClick={() => { setFilter(f); setLimit(PAGE) }}
      className={cn('rounded-full border px-3 py-1 text-sm font-medium transition-colors', filter === f ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted')}>
      {label}{n !== undefined && <span className="ml-1 opacity-70">{n}</span>}
    </button>
  )

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {chip('all', 'All', counts.all)}
        {chip('open', 'Open', counts.open)}
        {chip('rejected', 'Rejected', counts.rejected)}
        {chip('vendor', 'At vendor', counts.vendor)}
        <div className="flex items-center gap-1">
          <Select value={readyOp} onValueChange={(v) => { setReadyOp(v); setFilter(v === NO_OP ? 'all' : 'ready'); setLimit(PAGE) }}>
            <SelectTrigger className={cn('h-8 w-56', filter === 'ready' && 'border-primary')}><SelectValue placeholder="Ready at operation…" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_OP}>Ready at operation…</SelectItem>
              {ops.map((o) => <SelectItem key={o.id} value={o.id}>Ready at op {o.sequence}{o.name ? ` · ${o.name}` : ''}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="relative ml-auto">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE) }} placeholder="Serial or piece no." className="h-9 w-56 pl-8" />
        </div>
      </div>
      <PieceStateLegend />

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="sticky left-0 z-10 bg-muted px-3 py-2 font-medium">Serial</th>
              <th className="px-2 py-2 font-medium">Status</th>
              {ops.map((o) => (
                <th key={o.id} className="px-2 py-2 text-center font-medium" title={o.name ?? undefined}>
                  <div>Op {o.sequence}</div>
                  <div className="max-w-[90px] truncate font-normal">{o.name}{o.isExternal ? ' (vendor)' : ''}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.slice(0, limit).map((p) => {
              const st = PIECE_STATUS[p.status] ?? { label: p.status, cls: '' }
              return (
                <tr key={p.id} className="cursor-pointer hover:bg-muted/40" onClick={() => navigate(`/quality/pieces?serial=${encodeURIComponent(p.serialNo)}`)}>
                  <td className="sticky left-0 z-10 bg-background px-3 py-1.5 font-mono text-xs font-medium text-primary hover:underline">{p.serialNo}</td>
                  <td className={cn('px-2 py-1.5 text-xs font-medium', st.cls)} title={p.rejectReason ?? undefined}>{st.label}</td>
                  {ops.map((o) => {
                    const c = p.ops[o.id]
                    if (!c) return <td key={o.id} className="px-2 py-1.5 text-center text-muted-foreground">·</td>
                    const meta = PIECE_STATE[c.state] ?? PIECE_STATE.WAITING
                    return (
                      <td key={o.id} className="px-1 py-1 text-center">
                        <span title={`${meta.label}${c.taskNo ? ` · ${c.taskNo}` : ''}`}
                          className={cn('inline-flex h-7 w-9 items-center justify-center rounded border', meta.cls)}>
                          <PieceStateIcon state={c.state} className="h-4 w-4" />
                        </span>
                      </td>
                    )
                  })}
                </tr>
              )
            })}
            {rows.length === 0 && (
              <tr><td colSpan={ops.length + 2} className="py-8 text-center text-sm text-muted-foreground">No piece matches the filter.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>Showing {Math.min(limit, rows.length)} of {rows.length} pieces · click a serial to see its full history</span>
        {rows.length > limit && <Button size="sm" variant="outline" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, rows.length - limit)} more</Button>}
      </div>
    </div>
  )
}

// Reports → Production time: how much operator time an item, a lot, a batch or a piece took (or each operator gave),
// from the job timers, split by what the operator was doing, with pieces made and minutes per piece.
import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Input } from '@/components/ui/input'
import { reportsApi } from '@/lib/api'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

type GroupBy = 'item' | 'lot' | 'batch' | 'piece' | 'operator'
interface Row {
  key: string; itemCode: string; itemName: string; batches: string | null; lots: string | null; operators: string | null
  pieceNo: number | null; setups: string | null; pieces: number; woId: string | null
  settingMin: number; cycleMin: number; loadMin: number; inspectionMin: number; toolChangeMin: number; waitingMin: number; otherMin: number
  totalMin: number; perPieceMin: number | null
}
const GROUPS: [GroupBy, string][] = [['item', 'Item'], ['lot', 'Lot'], ['batch', 'Batch'], ['piece', 'Piece'], ['operator', 'Operator']]
const COLS: [keyof Row, string][] = [['settingMin', 'Setting'], ['cycleMin', 'Machining'], ['loadMin', 'Load / unload'], ['inspectionMin', 'Inspection'],
  ['toolChangeMin', 'Tool change'], ['waitingMin', 'Waiting'], ['otherMin', 'Other']]
/** Minutes as h:mm */
const hm = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${Math.round(m % 60)}m` : `${Math.round(m * 10) / 10}m`)
const today = todayISO()
const monthStart = today.slice(0, 8) + '01'

export default function ProductionTimeReport() {
  const [groupBy, setGroupBy] = useState<GroupBy>('batch')
  const [from, setFrom] = useState(monthStart)
  const [to, setTo] = useState(today)
  const [itemId, setItemId] = useState('')
  const { data = [], isLoading, error } = useQuery({
    queryKey: ['production-time', groupBy, from, to, itemId],
    queryFn: () => reportsApi.productionTime({ groupBy, from: from || undefined, to: to || undefined, itemId: itemId || undefined }) as Promise<Row[]>,
  })
  const total = useMemo(() => data.reduce((s, r) => s + r.totalMin, 0), [data])
  const name = (r: Row) => {
    if (groupBy === 'item') return <><span className="font-mono font-semibold">{r.itemCode}</span> {r.itemName}</>
    if (groupBy === 'lot') return <span className="font-mono font-semibold">{r.key}</span>
    if (groupBy === 'operator') return <span className="font-semibold">{r.operators ?? 'No operator'}</span>
    if (groupBy === 'piece') return r.pieceNo != null ? <span>Piece <b>#{r.pieceNo}</b> · <span className="font-mono">{r.batches}</span></span> : <span className="text-muted-foreground">Batch time not on a piece (setting…) · <span className="font-mono">{r.batches}</span></span>
    return r.woId ? <Link to={`/production/work-orders/${r.woId}`} className="font-mono font-semibold text-primary hover:underline">{r.batches}</Link> : r.batches
  }
  return (
    <div className="space-y-4">
      <PageHeader title="Production Time" description="Operator time by item, lot, batch, piece or operator — from the job timers, split by what was done"
        breadcrumbs={[{ label: 'Reports' }, { label: 'Production Time' }]} />
      <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-3">
        <div className="flex gap-1 rounded-md border p-1" role="tablist" aria-label="Group by">
          {GROUPS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={groupBy === k} onClick={() => setGroupBy(k)}
              className={`rounded px-3 py-1.5 text-sm font-medium ${groupBy === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}>{label}</button>
          ))}
        </div>
        <label className="text-sm">From<DateInput value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 w-40" /></label>
        <label className="text-sm">To<DateInput value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 w-40" /></label>
        <div className="min-w-[16rem] text-sm">Item<div className="mt-1"><ItemCombobox value={itemId} onChange={(id) => setItemId(id)} /></div></div>
        <div className="ml-auto rounded-lg border-2 border-blue-300 bg-blue-50 px-4 py-2 text-right dark:bg-blue-950/30">
          <p className="text-xs font-medium text-blue-800 dark:text-blue-200">Total operator time</p>
          <p className="text-2xl font-bold tabular-nums text-blue-700 dark:text-blue-300">{hm(total)}</p>
        </div>
      </div>
      {isLoading ? <MachineLoader label="Loading…" /> : error ? <p className="text-sm text-destructive">Could not load the report.</p> : !data.length ? (
        <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">No timer was run in these dates. Time comes from the operator panel (start / stop on each task).</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-2">{GROUPS.find((g) => g[0] === groupBy)?.[1]}</th>
                {groupBy !== 'item' && <th className="px-3 py-2">Item</th>}
                <th className="px-3 py-2">Batch · lot · operator</th>
                {COLS.map(([, l]) => <th key={l} className="px-3 py-2 text-right">{l}</th>)}
                <th className="px-3 py-2 text-right">Total</th><th className="px-3 py-2 text-right">Pieces</th><th className="px-3 py-2 text-right">Per piece</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {data.map((r) => (
                <tr key={r.key} className="align-top">
                  <td className="px-3 py-2">{name(r)}</td>
                  {groupBy !== 'item' && <td className="px-3 py-2 text-xs"><span className="font-mono">{r.itemCode}</span> {r.itemName}</td>}
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {groupBy !== 'batch' && groupBy !== 'piece' && r.batches && <p>Batch {r.batches}</p>}
                    {groupBy !== 'lot' && r.lots && <p>Lot {r.lots}</p>}
                    {groupBy !== 'operator' && r.operators && <p>{r.operators}</p>}
                    {r.setups && <p>{r.setups}</p>}
                  </td>
                  {COLS.map(([k]) => <td key={k} className="px-3 py-2 text-right tabular-nums">{(r[k] as number) ? hm(r[k] as number) : '—'}</td>)}
                  <td className="px-3 py-2 text-right font-bold tabular-nums">{hm(r.totalMin)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.pieces || '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.perPieceMin != null ? hm(r.perPieceMin) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Machining = cycle time on the timer · Setting includes the first piece · a timer still running counts up to now.</p>
    </div>
  )
}

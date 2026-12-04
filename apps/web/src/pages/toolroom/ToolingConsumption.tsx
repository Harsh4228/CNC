// Tool Room → Tooling consumption: what was used up and what it cost, for any period, by tool / insert, item, operator
// or machine — "on this item, this operator used this many of this insert, costing this much".
// Inserts count when used at the machine (or written off the shelf); tools (one code = one tool) count when rejected.
import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Boxes, IndianRupee, Layers, Wrench } from 'lucide-react'
import { DataTable } from '@/components/shared/DataTable'
import { KPICard } from '@/components/shared/KPICard'
import { PageHeader } from '@/components/shared/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toolroomApi } from '@/lib/api'
import { cn, formatCurrency, formatDateTime } from '@/lib/utils'

type How = 'USED' | 'GOOD_BACK' | 'REJECTED' | 'WRITTEN_OFF'
interface Line {
  id: string; at: string; how: How; qty: number; reason: string | null
  kind: 'tool' | 'insert'; itemOfStock: string; code: string; name: string
  jcNo: string | null; woNo: string | null; itemId: string | null; itemCode: string | null; itemName: string | null
  operatorId: string | null; operatorCode: string | null; operatorName: string | null
  machineId: string | null; machineCode: string | null
  /** Cost viewers only */
  unitPrice?: number | null; amount?: number | null
}

const HOW: Record<How, { label: string; cls: string }> = {
  USED: { label: 'Used at machine', cls: 'border-sky-200 bg-sky-50 text-sky-800' },
  GOOD_BACK: { label: 'Good handed back', cls: 'border-green-200 bg-green-50 text-green-800' },
  REJECTED: { label: 'Tool rejected', cls: 'border-red-200 bg-red-50 text-red-800' },
  WRITTEN_OFF: { label: 'Written off shelf', cls: 'border-amber-200 bg-amber-50 text-amber-800' },
}

/** yyyy-mm-dd in local time */
const ymd = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
const ALL = '__all'

type Group = 'stock' | 'item' | 'operator' | 'machine' | 'lines'
interface Sum { key: string; label: string; sub: string | null; inserts: number; tools: number; amount: number; noPrice: number }

/** Totals per key: inserts used, tools rejected, cost */
const groupBy = (lines: Line[], keyOf: (l: Line) => { key: string; label: string; sub: string | null }): Sum[] => {
  const map = new Map<string, Sum>()
  for (const l of lines) {
    const k = keyOf(l)
    const s = map.get(k.key) ?? { ...k, inserts: 0, tools: 0, amount: 0, noPrice: 0 }
    if (l.kind === 'insert') s.inserts += l.qty
    else s.tools += l.qty
    if (l.amount != null) s.amount += l.amount
    else if (l.unitPrice === null) s.noPrice += 1
    map.set(k.key, s)
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount || (b.inserts + b.tools) - (a.inserts + a.tools))
}

export default function ToolingConsumption() {
  const today = new Date()
  const [from, setFrom] = useState(ymd(new Date(today.getFullYear(), today.getMonth(), 1)))
  const [to, setTo] = useState(ymd(today))
  const [kind, setKind] = useState<'' | 'tool' | 'insert'>('')
  const [item, setItem] = useState(ALL)
  const [operator, setOperator] = useState(ALL)
  const [machine, setMachine] = useState(ALL)
  const [group, setGroup] = useState<Group>('stock')

  const q = useQuery<Line[]>({
    queryKey: ['tooling-consumption', from, to, kind],
    queryFn: () => toolroomApi.getToolingConsumption({ from, to, kind: kind || undefined }),
  })
  const all = useMemo(() => q.data ?? [], [q.data])
  const showCost = all.some((l) => l.unitPrice !== undefined)

  // Filter choices from the period's lines
  const options = useMemo(() => {
    const pick = (get: (l: Line) => [string | null, string]) => {
      const m = new Map<string, string>()
      for (const l of all) { const [id, label] = get(l); if (id) m.set(id, label) }
      return [...m].sort((a, b) => a[1].localeCompare(b[1]))
    }
    return {
      items: pick((l) => [l.itemId, `${l.itemName ?? ''}${l.itemCode ? ` (${l.itemCode})` : ''}`]),
      operators: pick((l) => [l.operatorId, `${l.operatorName ?? ''}${l.operatorCode ? ` (${l.operatorCode})` : ''}`]),
      machines: pick((l) => [l.machineId, l.machineCode ?? '']),
    }
  }, [all])

  const lines = useMemo(() => all.filter((l) =>
    (item === ALL || l.itemId === item) && (operator === ALL || l.operatorId === operator) && (machine === ALL || l.machineId === machine)), [all, item, operator, machine])

  const total = useMemo(() => ({
    inserts: lines.filter((l) => l.kind === 'insert').reduce((s, l) => s + l.qty, 0),
    tools: lines.filter((l) => l.kind === 'tool').reduce((s, l) => s + l.qty, 0),
    amount: lines.reduce((s, l) => s + (l.amount ?? 0), 0),
    noPrice: lines.filter((l) => l.unitPrice === null).length,
  }), [lines])

  const sums = useMemo(() => {
    switch (group) {
      case 'stock': return groupBy(lines, (l) => ({ key: `${l.kind}:${l.itemOfStock}`, label: l.code, sub: `${l.kind === 'tool' ? 'Tool' : 'Insert'} · ${l.name}` }))
      case 'item': return groupBy(lines, (l) => ({ key: l.itemId ?? '-', label: l.itemName ?? 'No job (shelf write-off)', sub: l.itemCode }))
      case 'operator': return groupBy(lines, (l) => ({ key: l.operatorId ?? '-', label: l.operatorName ?? 'Not recorded', sub: l.operatorCode }))
      case 'machine': return groupBy(lines, (l) => ({ key: l.machineId ?? '-', label: l.machineCode ?? 'No machine (crib / shelf)', sub: null }))
      default: return []
    }
  }, [lines, group])

  const sumColumns: ColumnDef<Sum>[] = [
    {
      accessorKey: 'label', header: group === 'stock' ? 'Tool / insert' : group === 'item' ? 'Item' : group === 'operator' ? 'Operator' : 'Machine',
      cell: ({ row: { original: s } }) => <div><p className="font-medium">{s.label}</p>{s.sub && <p className="text-xs text-muted-foreground">{s.sub}</p>}</div>,
    },
    { accessorKey: 'inserts', header: 'Inserts used', cell: ({ getValue }) => <span className="tabular-nums">{(getValue() as number) || '—'}</span>, meta: { filterType: 'number' } },
    { accessorKey: 'tools', header: 'Tools rejected', cell: ({ getValue }) => <span className="tabular-nums">{(getValue() as number) || '—'}</span>, meta: { filterType: 'number' } },
    ...(showCost ? [{
      accessorKey: 'amount', header: 'Cost', meta: { filterType: 'number' },
      cell: ({ row: { original: s } }: { row: { original: Sum } }) => (
        <div><b className="tabular-nums">{formatCurrency(s.amount)}</b>{s.noPrice > 0 && <p className="text-xs text-amber-700">{s.noPrice} line{s.noPrice === 1 ? '' : 's'} without a price</p>}</div>
      ),
    } as ColumnDef<Sum>] : []),
  ]

  const lineColumns: ColumnDef<Line>[] = [
    { accessorKey: 'at', header: 'When', cell: ({ getValue }) => <span className="whitespace-nowrap text-xs">{formatDateTime(getValue() as string)}</span>, meta: { filterType: 'date' } },
    { id: 'how', header: 'What', accessorFn: (l) => HOW[l.how].label, cell: ({ row: { original: l } }) => <Badge variant="outline" className={cn('whitespace-nowrap', HOW[l.how].cls)}>{HOW[l.how].label}</Badge>, meta: { filterType: 'select' } },
    { accessorKey: 'code', header: 'Tool / insert', cell: ({ row: { original: l } }) => <div><p className="font-mono text-sm">{l.code}</p><p className="text-xs text-muted-foreground">{l.name}</p></div> },
    { accessorKey: 'qty', header: 'Qty', cell: ({ row: { original: l } }) => <b className={cn('tabular-nums', l.qty < 0 && 'text-green-700')}>{l.qty < 0 ? `${-l.qty} back` : l.qty}</b> },
    { id: 'item', header: 'Item · job', accessorFn: (l) => l.itemName ?? '', cell: ({ row: { original: l } }) => l.itemName ? <div><p className="text-sm">{l.itemName}</p><p className="font-mono text-xs text-muted-foreground">{[l.woNo, l.jcNo].filter(Boolean).join(' · ')}</p></div> : <span className="text-muted-foreground">—</span> },
    { id: 'operator', header: 'Operator', accessorFn: (l) => l.operatorName ?? '', cell: ({ row: { original: l } }) => <span className="whitespace-nowrap text-sm">{l.operatorName ?? '—'}{l.operatorCode && <span className="text-xs text-muted-foreground"> · {l.operatorCode}</span>}</span>, meta: { filterType: 'select' } },
    { accessorKey: 'machineCode', header: 'Machine', cell: ({ getValue }) => <span className="font-mono">{(getValue() as string) || '—'}</span>, meta: { filterType: 'select' } },
    ...(showCost ? [{
      accessorKey: 'amount', header: 'Cost', meta: { filterType: 'number' },
      cell: ({ row: { original: l } }: { row: { original: Line } }) => l.amount == null
        ? <span className="text-xs text-amber-700">No price</span>
        : <div><span className={cn('tabular-nums', l.amount < 0 && 'text-green-700')}>{formatCurrency(l.amount)}</span><p className="text-xs text-muted-foreground">{Math.abs(l.qty)} × {formatCurrency(l.unitPrice ?? 0)}</p></div>,
    } as ColumnDef<Line>] : []),
    { accessorKey: 'reason', header: 'Note', cell: ({ getValue }) => <span className="text-xs text-muted-foreground">{(getValue() as string) || '—'}</span> },
  ]

  const pick = (label: string, value: string, set: (v: string) => void, opts: [string, string][]) => (
    <label className="text-xs text-muted-foreground">{label}
      <Select value={value} onValueChange={set}>
        <SelectTrigger className="h-9 w-48" aria-label={label}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All</SelectItem>
          {opts.map(([id, l]) => <SelectItem key={id} value={id}>{l}</SelectItem>)}
        </SelectContent>
      </Select>
    </label>
  )

  return (
    <div className="space-y-4">
      <PageHeader title="Tooling consumption"
        description="What was used up and what it cost: inserts used at the machines, tools rejected. Pick the dates, then see it by tool / insert, item, operator or machine."
        breadcrumbs={[{ label: 'Tool Room' }, { label: 'Tooling consumption' }]} />

      <div className="flex flex-wrap items-end gap-3 rounded-lg border p-3">
        <label className="text-xs text-muted-foreground">From<Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="h-9 w-40" /></label>
        <label className="text-xs text-muted-foreground">To<Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="h-9 w-40" /></label>
        <div className="flex rounded-md border p-0.5 text-sm" role="group" aria-label="Tools or inserts">
          {([['', 'All'], ['insert', 'Inserts'], ['tool', 'Tools']] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}
              className={cn('rounded px-3 py-1', kind === k ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>{l}</button>
          ))}
        </div>
        {pick('Item', item, setItem, options.items)}
        {pick('Operator', operator, setOperator, options.operators)}
        {pick('Machine', machine, setMachine, options.machines)}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KPICard title="Inserts used" value={total.inserts} icon={Boxes} />
        <KPICard title="Tools rejected" value={total.tools} icon={Wrench} color="red" />
        {showCost && <KPICard title="Cost" value={formatCurrency(total.amount)} icon={IndianRupee} color="green"
          description={total.noPrice ? `${total.noPrice} line${total.noPrice === 1 ? '' : 's'} without a price (Master → Tools / Inserts)` : 'At the master price'} />}
        <KPICard title="Lines" value={lines.length} icon={Layers} />
      </div>

      <Tabs value={group} onValueChange={(v) => setGroup(v as Group)}>
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="stock">By tool / insert</TabsTrigger>
          <TabsTrigger value="item">By item</TabsTrigger>
          <TabsTrigger value="operator">By operator</TabsTrigger>
          <TabsTrigger value="machine">By machine</TabsTrigger>
          <TabsTrigger value="lines">Every line ({lines.length})</TabsTrigger>
        </TabsList>
      </Tabs>

      {group === 'lines' ? (
        <DataTable tableId="toolroom-consumption-lines" columns={lineColumns} data={lines} isLoading={q.isLoading}
          error={q.error ? 'Could not load — try again' : undefined} onRetry={() => { void q.refetch() }} searchable searchPlaceholder="Search tool, insert, item, operator..."
          emptyMessage="Nothing used up in these dates." />
      ) : (
        <DataTable tableId={`toolroom-consumption-${group}`} columns={sumColumns} data={sums} isLoading={q.isLoading}
          error={q.error ? 'Could not load — try again' : undefined} onRetry={() => { void q.refetch() }} searchable
          emptyMessage="Nothing used up in these dates." />
      )}
    </div>
  )
}

// Pickers of the planner dialogs: machine (only the operation's machine type), operator, and pieces of a task.
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronsUpDown, Search, X } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { masterApi, shopfloorApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { TaskPiece, TaskPieceState } from '@/types/production'
import { PIECE_STATE, PieceStateIcon, humanize } from './boardUi'

export interface PickOption { value: string; label: string; sub?: string; disabled?: boolean }

/** Searchable single choice (no Radix Select, so no empty-value pitfalls). value '' = nothing chosen. */
export function SearchPicker({
  value, onChange, options, placeholder = 'Choose…', emptyText = 'Nothing found', clearLabel, disabled, loading, className,
}: {
  value: string
  onChange: (v: string) => void
  options: PickOption[]
  placeholder?: string
  emptyText?: string
  /** Shown as the first entry; picking it clears the value */
  clearLabel?: string
  disabled?: boolean
  loading?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  useEffect(() => { if (!open) setSearch('') }, [open])
  const selected = options.find((o) => o.value === value)
  const shown = useMemo(() => {
    const s = search.trim().toLowerCase()
    return s ? options.filter((o) => `${o.label} ${o.sub ?? ''}`.toLowerCase().includes(s)) : options
  }, [options, search])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" role="combobox" disabled={disabled}
          className={cn('h-10 w-full justify-between px-3 font-normal', !selected && 'text-muted-foreground', className)}>
          <span className="truncate">{selected ? `${selected.label}${selected.sub ? ` · ${selected.sub}` : ''}` : (value === '' && clearLabel) ? clearLabel : placeholder}</span>
          <span className="ml-2 flex shrink-0 items-center gap-1">
            {value && !disabled && clearLabel === undefined && (
              <X className="h-3.5 w-3.5 opacity-50 hover:opacity-100" onClick={(e) => { e.stopPropagation(); onChange('') }} />
            )}
            <ChevronsUpDown className="h-4 w-4 opacity-50" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[280px] p-0" align="start">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <Input placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)}
            className="h-7 border-none p-0 shadow-none focus-visible:ring-0" autoFocus />
        </div>
        <div className="max-h-64 overflow-y-auto py-1">
          {clearLabel !== undefined && !search && (
            <button type="button" onClick={() => { onChange(''); setOpen(false) }}
              className={cn('flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent', value === '' && 'bg-accent')}>
              <Check className={cn('h-4 w-4 shrink-0 text-primary', value === '' ? 'opacity-100' : 'opacity-0')} />
              <span className="italic text-muted-foreground">{clearLabel}</span>
            </button>
          )}
          {loading ? (
            <div className="space-y-2 p-3"><Skeleton className="h-5 w-full" /><Skeleton className="h-5 w-2/3" /></div>
          ) : shown.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{emptyText}</p>
          ) : shown.map((o) => (
            <button key={o.value} type="button" disabled={o.disabled} onClick={() => { onChange(o.value); setOpen(false) }}
              className={cn('flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50', value === o.value && 'bg-accent')}>
              <Check className={cn('h-4 w-4 shrink-0 text-primary', value === o.value ? 'opacity-100' : 'opacity-0')} />
              <div className="min-w-0">
                <p className="truncate font-medium">{o.label}</p>
                {o.sub && <p className="truncate text-xs text-muted-foreground">{o.sub}</p>}
              </div>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

interface MachineRow { id: string; code: string; name: string; machineType: string; currentStatus?: string | null }
interface EmployeeRow { id: string; code: string | null; name: string; designation?: string | null; department?: string | null }

export function useActiveMachines() {
  return useQuery<MachineRow[]>({
    queryKey: ['planner-machines'],
    queryFn: () => masterApi.getMachines({ pageSize: 500, isActive: true }).then((r: { items?: MachineRow[] }) => r?.items ?? []),
    staleTime: 5 * 60_000,
  })
}

export function useActiveEmployees() {
  return useQuery<EmployeeRow[]>({
    queryKey: ['planner-employees'],
    queryFn: () => masterApi.getEmployees({ pageSize: 500, isActive: true }).then((r: { items?: EmployeeRow[] }) => r?.items ?? []),
    staleTime: 5 * 60_000,
  })
}

/** Machines of the operation's machine type (all machines when the step has none). '' = no machine. */
export function MachinePicker({ machineType, value, onChange, clearLabel, excludeId, disabled }: {
  machineType: string | null | undefined
  value: string
  onChange: (id: string) => void
  clearLabel?: string
  excludeId?: string | null
  disabled?: boolean
}) {
  const { data = [], isLoading } = useActiveMachines()
  const options = data
    .filter((m) => !machineType || m.machineType === machineType)
    .filter((m) => m.id !== excludeId)
    .map((m) => ({ value: m.id, label: `${m.code} — ${m.name}`, sub: `${humanize(m.machineType)}${m.currentStatus ? ` · ${humanize(m.currentStatus)}` : ''}` }))
  return (
    <SearchPicker value={value} onChange={onChange} options={options} loading={isLoading} disabled={disabled}
      clearLabel={clearLabel} placeholder="Choose the machine…"
      emptyText={machineType ? `No active ${humanize(machineType)} machine` : 'No active machine'} />
  )
}

/** '' = no operator (anyone on the machine may take it) */
export function OperatorPicker({ value, onChange, clearLabel = 'No operator — whoever runs the machine', disabled }: {
  value: string
  onChange: (id: string) => void
  clearLabel?: string
  disabled?: boolean
}) {
  const { data = [], isLoading } = useActiveEmployees()
  const options = data.map((e) => ({
    value: e.id, label: e.name, sub: [e.code, e.designation, e.department].filter(Boolean).join(' · ') || undefined,
  }))
  return (
    <SearchPicker value={value} onChange={onChange} options={options} loading={isLoading} disabled={disabled}
      clearLabel={clearLabel} placeholder="Choose the operator…" emptyText="No active employee" />
  )
}

/** Pieces of one task with their state there (same API the operator screen uses) */
export function useTaskPieces(taskId: string | null | undefined) {
  return useQuery({
    queryKey: ['task-pieces', taskId],
    queryFn: () => shopfloorApi.getTask(taskId!),
    enabled: !!taskId,
    select: (d) => d.pieces,
  })
}

/** "1-20, 25, 30-32" → piece numbers */
const parseRange = (text: string) => {
  const out = new Set<number>()
  for (const part of text.split(/[,\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/)
    if (!m) continue
    const a = Number(m[1])
    const b = m[2] ? Number(m[2]) : a
    for (let n = Math.min(a, b); n <= Math.max(a, b) && out.size < 10_000; n++) out.add(n)
  }
  return out
}

/**
 * Tap pieces to choose them. Only pieces in `allowed` states can be chosen; the others are shown greyed so the
 * planner sees why. "All" and a range ("1-20") speed up big lots.
 */
export function PiecePicker({ pieces, allowed, selected, onChange, isLoading, emptyText }: {
  pieces: TaskPiece[] | undefined
  allowed: TaskPieceState[]
  selected: Set<string>
  onChange: (next: Set<string>) => void
  isLoading?: boolean
  emptyText?: string
}) {
  const [range, setRange] = useState('')
  const list = pieces ?? []
  const choosable = list.filter((p) => allowed.includes(p.state))
  const toggle = (id: string) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id); else next.add(id)
    onChange(next)
  }
  const applyRange = () => {
    const nos = parseRange(range)
    onChange(new Set(choosable.filter((p) => nos.has(p.pieceNo)).map((p) => p.id)))
  }

  if (isLoading) return <div className="space-y-2"><Skeleton className="h-8 w-full" /><Skeleton className="h-24 w-full" /></div>
  if (!choosable.length) return <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">{emptyText ?? 'No piece can be chosen here.'}</p>

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => onChange(new Set(choosable.map((p) => p.id)))}>All ({choosable.length})</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => onChange(new Set())} disabled={!selected.size}>None</Button>
        <div className="flex items-center gap-1">
          <Input value={range} onChange={(e) => setRange(e.target.value)} placeholder="Piece nos e.g. 1-20, 25" className="h-8 w-48"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyRange() } }} />
          <Button type="button" size="sm" variant="secondary" onClick={applyRange} disabled={!range.trim()}>Select</Button>
        </div>
        <span className="ml-auto text-sm font-medium">{selected.size} chosen</span>
      </div>
      <div className="grid max-h-64 grid-cols-6 gap-1.5 overflow-y-auto rounded-md border p-2 sm:grid-cols-8 md:grid-cols-10">
        {list.map((p) => {
          const can = allowed.includes(p.state)
          const on = selected.has(p.id)
          return (
            <button key={p.id} type="button" disabled={!can} onClick={() => toggle(p.id)}
              title={`${p.serialNo} — ${PIECE_STATE[p.state]?.label ?? p.state}`}
              className={cn(
                'flex h-9 items-center justify-center gap-1 rounded border text-xs font-semibold tabular-nums transition-colors',
                can ? (on ? 'border-primary bg-primary text-primary-foreground' : PIECE_STATE[p.state].cls + ' hover:ring-2 hover:ring-primary/40')
                  : 'cursor-not-allowed border-gray-100 bg-gray-50 text-gray-300',
              )}>
              {!on && <PieceStateIcon state={p.state} className="h-3 w-3" />}{p.pieceNo}
            </button>
          )
        })}
      </div>
    </div>
  )
}

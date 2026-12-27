// Pickers of the planner dialogs: machine (only the operation's machine type) and pieces of a task.
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronsUpDown, Search, X } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { masterApi, shopfloorApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { TaskPiece, TaskPieceState } from '@/types/production'
import { PickerCreateRows, usePickerCreate } from '@/components/shared/quickCreate/PickerCreate'
import { useQuickCreate } from '@/components/shared/quickCreate/QuickCreate'
import type { QuickEntityKey, QuickRecord, QuickEntity } from '@/components/shared/quickCreate/entities'
import { QUICK_ENTITIES } from '@/components/shared/quickCreate/entities'
import { QuickAddButton } from '@/components/shared/RemoteCombobox'
import { PIECE_STATE, PieceStateIcon, humanize } from './boardUi'

/** tone 'good': shown in green (e.g. an insert that fits the line's tool) */
export interface PickOption { value: string; label: string; sub?: string; disabled?: boolean; tone?: 'good' }

/**
 * Searchable single choice (no Radix Select, so no empty-value pitfalls). value '' = nothing chosen.
 * `createEntity` (data-entry fields over master data): "Add new …" in the list, "/new" in the search and a "+" beside it
 * open the quick-create popup; the new record is chosen (`onChange(id)`) and the caller's list refreshes by itself.
 */
export function SearchPicker({
  value, onChange, options, placeholder = 'Choose…', emptyText = 'Nothing found', clearLabel, disabled, loading, className,
  createEntity, onCreated, addButton = true, addButtonSize,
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
  /** Kind of master record this field picks — enables "Add new …" for people allowed to create it */
  createEntity?: QuickEntityKey
  /** Told about a record created here (after it was chosen) */
  onCreated?: (r: QuickRecord) => void
  /** Show the "+" beside the picker as well (default yes) */
  addButton?: boolean
  addButtonSize?: 'default' | 'tall' | 'compact'
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [created, setCreated] = useState<PickOption | null>(null)
  useEffect(() => { if (!open) setSearch('') }, [open])
  const entity: QuickEntity | undefined = createEntity && !disabled ? QUICK_ENTITIES[createEntity] : undefined
  const choose = (r: QuickRecord) => {
    setCreated({ value: r.id, label: entity ? entity.display(r) : String(r.name ?? '') })
    onChange(r.id)
    onCreated?.(r)
  }
  const pc = usePickerCreate(entity?.key, search, choose, () => setOpen(false))
  const quick = useQuickCreate(entity?.key)
  const selected = options.find((o) => o.value === value) ?? (created?.value === value ? created : undefined)
  const shown = useMemo(() => {
    const s = search.trim().toLowerCase()
    return s ? options.filter((o) => `${o.label} ${o.sub ?? ''}`.toLowerCase().includes(s)) : options
  }, [options, search])

  const picker = (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" role="combobox" disabled={disabled}
          className={cn('h-auto min-h-10 w-full justify-between whitespace-normal px-3 py-1.5 text-left font-normal border-input bg-card hover:border-muted-foreground/60 hover:bg-card data-[state=open]:border-primary', !selected && 'text-muted-foreground', className)}>
          <span className="min-w-0 break-words">{selected ? `${selected.label}${selected.sub ? ` · ${selected.sub}` : ''}` : (value === '' && clearLabel) ? clearLabel : placeholder}</span>
          <span className="ml-2 flex shrink-0 items-center gap-1">
            {value && !disabled && clearLabel === undefined && (
              <X className="h-3.5 w-3.5 opacity-50 hover:opacity-100" onClick={(e) => { e.stopPropagation(); onChange('') }} />
            )}
            <ChevronsUpDown className="h-4 w-4 opacity-50" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-max min-w-[max(280px,var(--radix-popover-trigger-width))] max-w-[min(36rem,calc(100vw-2rem))] p-0" align="start">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <Input placeholder={pc.placeholder('Search…')} value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={pc.onKeyDown}
            className="h-7 border-none p-0 shadow-none focus-visible:ring-0" autoFocus />
        </div>
        {!pc.isCommand && <div className="max-h-64 overflow-y-auto py-1">
          {clearLabel !== undefined && !search && (
            <button type="button" onClick={() => { onChange(''); setOpen(false) }}
              className={cn('flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent', value === '' && 'bg-accent')}>
              <Check className={cn('h-4 w-4 shrink-0 text-primary', value === '' ? 'opacity-100' : 'opacity-0')} />
              <span className="italic text-muted-foreground">{clearLabel}</span>
            </button>
          )}
          {loading ? (
            <MachineLoader label="Loading options..." size="sm" />
          ) : shown.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{emptyText}</p>
          ) : shown.map((o) => (
            <button key={o.value} type="button" disabled={o.disabled} onClick={() => { onChange(o.value); setOpen(false) }}
              className={cn('flex w-full items-center gap-2 border-l-4 px-3 py-2 text-left text-sm hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50',
                // Chosen: blue; a "good" match (fits): green
                value === o.value ? 'border-l-primary bg-primary/10' : o.tone === 'good' ? 'border-l-green-500 bg-green-50/70 hover:bg-green-100/70' : 'border-l-transparent')}>
              <Check className={cn('h-4 w-4 shrink-0 text-primary', value === o.value ? 'opacity-100' : 'opacity-0')} />
              <div className="min-w-0">
                <p className={cn('break-words font-medium', value === o.value ? 'text-primary' : o.tone === 'good' && 'text-green-800')}>{o.label}</p>
                {o.sub && <p className={cn('break-words text-xs', o.tone === 'good' && value !== o.value ? 'text-green-700' : 'text-muted-foreground')}>{o.sub}</p>}
              </div>
            </button>
          ))}
        </div>}
        <PickerCreateRows pc={pc} noMatches={!loading && shown.length === 0} />
      </PopoverContent>
    </Popover>
  )
  if (!quick.canCreate || !addButton) return picker
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <div className="min-w-0 flex-1">{picker}</div>
      <QuickAddButton label={quick.label} size={addButtonSize ?? 'tall'} onClick={async () => { const r = await quick.create(); if (r) choose(r) }} />
    </div>
  )
}

interface MachineRow { id: string; code: string; name: string; machineType: string; currentStatus?: string | null; toolMagazineCapacity?: number | null }

export function useActiveMachines() {
  return useQuery<MachineRow[]>({
    queryKey: ['planner-machines'],
    queryFn: () => masterApi.getMachines({ pageSize: 500, isActive: true }).then((r: { items?: MachineRow[] }) => r?.items ?? []),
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

  if (isLoading) return <MachineLoader label="Loading pieces..." size="sm" />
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

// The one searchable picker over a server list (customers, vendors, items, machines, materials…): search as you type,
// clear, and — with `addNew` — "Add new …" in the list, "/new" in the search box and a "+" beside it, all opening the
// quick-create popup; the new record is chosen at once. The per-kind pickers (CustomerCombobox…) are thin wrappers.
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronsUpDown, Loader2, Plus, Search, X } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { PickerCreateRows, usePickerCreate } from './quickCreate/PickerCreate'
import { useQuickCreate } from './quickCreate/QuickCreate'
import type { QuickEntityKey, QuickRecord } from './quickCreate/entities'

type Row = any

export interface RemoteComboboxProps {
  value?: string
  onChange: (id: string, row?: Row) => void
  placeholder?: string
  disabled?: boolean
  className?: string
  /** Data-entry fields: offer "Add new …" (popup) when the person may create this kind. Leave off for filters. */
  addNew?: boolean
}

interface Config {
  /** Kind of record (for quick create); null = cannot be created from here */
  entity: QuickEntityKey | null
  queryKey: unknown[]
  fetchList: (search: string) => Promise<unknown>
  fetchOne?: (id: string) => Promise<Row>
  /** Text shown in the closed picker */
  labelOf: (row: Row) => string
  /** Second line of a row in the list */
  subOf?: (row: Row) => string | null | undefined
  searchPlaceholder: string
  emptyText: string
  /** Shown when the chosen record is not in the list yet (e.g. passed by the page) */
  selectedName?: string
  width?: number
}

const rowsOf = (d: unknown): Row[] => (Array.isArray(d) ? d : ((d as { items?: Row[] })?.items ?? []))

export function RemoteCombobox(props: RemoteComboboxProps & Config) {
  const { value, onChange, placeholder = 'Select…', disabled, className, addNew, entity, queryKey, fetchList, fetchOne, labelOf, subOf,
    searchPlaceholder, emptyText, selectedName, width = 380 } = props
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  // A record just created here: shown until the lists have refreshed
  const [created, setCreated] = useState<QuickRecord | null>(null)
  useEffect(() => { if (!open) setSearch('') }, [open])

  const pc = usePickerCreate(addNew && !disabled ? entity : null, search, (r) => { setCreated(r); onChange(r.id, r) }, () => setOpen(false))
  const quick = useQuickCreate(addNew && !disabled ? entity : null)

  const { data: listData, isFetching } = useQuery({
    queryKey: [...queryKey, pc.isCommand ? '' : search],
    queryFn: () => fetchList(pc.isCommand ? '' : search),
    enabled: open && !pc.isCommand,
    staleTime: 30_000,
  })
  const { data: one } = useQuery({
    queryKey: [...queryKey, 'one', value],
    queryFn: () => fetchOne!(value!),
    enabled: !!fetchOne && !!value && created?.id !== value,
    staleTime: 5 * 60_000,
  })

  const list = rowsOf(listData)
  const chosen = list.find((r) => r.id === value) ?? (one?.id === value ? one : undefined) ?? (created?.id === value ? created : undefined)
  const label = chosen ? labelOf(chosen) : value ? (selectedName || '…') : ''

  const picker = (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" role="combobox" aria-expanded={open} disabled={disabled}
          className={cn('h-9 w-full justify-between px-3 font-normal border-input bg-card hover:border-muted-foreground/60 hover:bg-card data-[state=open]:border-primary', !label && 'text-muted-foreground', className)}>
          <span className="min-w-0 truncate">{label || placeholder}</span>
          <span className="ml-2 flex shrink-0 items-center gap-1">
            {value && !disabled && <X className="h-3.5 w-3.5 opacity-50 hover:opacity-100" aria-label="Clear" onClick={(e) => { e.stopPropagation(); onChange('') }} />}
            <ChevronsUpDown className="h-4 w-4 opacity-50" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="max-w-[calc(100vw-2rem)] p-0" style={{ width }} align="start">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <Input placeholder={pc.placeholder(searchPlaceholder)} value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={pc.onKeyDown}
            className="h-7 border-none p-0 shadow-none focus-visible:ring-0" autoFocus />
          {isFetching && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />}
        </div>
        {!pc.isCommand && (
          <div className="max-h-64 overflow-y-auto py-1">
            {list.length === 0 ? (
              <p className="py-5 text-center text-sm text-muted-foreground">{isFetching ? 'Searching…' : emptyText}</p>
            ) : list.map((r) => (
              <button key={r.id} type="button" onClick={() => { onChange(r.id, r); setOpen(false) }}
                className={cn('flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-accent', value === r.id && 'bg-accent')}>
                <Check className={cn('h-4 w-4 shrink-0 text-primary', value === r.id ? 'opacity-100' : 'opacity-0')} />
                <div className="min-w-0">
                  <p className="truncate font-medium">{r.name ?? labelOf(r)}</p>
                  {subOf && subOf(r) && <p className="truncate text-xs text-muted-foreground">{subOf(r)}</p>}
                </div>
              </button>
            ))}
          </div>
        )}
        <PickerCreateRows pc={pc} noMatches={!isFetching && list.length === 0} />
      </PopoverContent>
    </Popover>
  )

  if (!quick.canCreate) return picker
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <div className="min-w-0 flex-1">{picker}</div>
      <QuickAddButton label={quick.label} onClick={async () => { const r = await quick.create(); if (r) { setCreated(r); onChange(r.id, r) } }} />
    </div>
  )
}

/** The "+" beside a picker: opens the quick-create popup (same as "/new" in the search box). */
export function QuickAddButton({ label, onClick, size = 'default', className }: { label: string; onClick: () => void; size?: 'default' | 'tall' | 'compact'; className?: string }) {
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" variant="outline" size="icon" aria-label={`Add new ${label}`} onClick={onClick}
            className={cn('shrink-0', size === 'compact' ? 'h-8 w-8' : size === 'tall' ? 'h-10 w-10' : 'h-9 w-9', className)}>
            <Plus className="h-4 w-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Add new {label} (or type /new in the list)</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

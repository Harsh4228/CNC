import { useEffect, useRef, useState } from 'react'
import { ChevronsUpDown, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { PickerCreateRows, usePickerCreate } from '@/components/shared/quickCreate/PickerCreate'
import { QUICK_ENTITIES, type QuickEntityKey } from '@/components/shared/quickCreate/entities'

export interface PickerOption {
  value: string
  label: string
  sub?: string
}

/** The option an exact typed word points at ("2" → "Pocket 2", not "Pocket 12"), else the first one shown */
const bestIndex = (rows: { label: string; sub?: string }[], q: string) => {
  if (!q) return 0
  const exact = rows.findIndex((r) => `${r.label} ${r.sub ?? ''}`.toLowerCase().split(/[\s·—,()]+/).includes(q))
  return exact >= 0 ? exact : 0
}

/**
 * A dropdown with a type-to-filter box: "acpl-1 · turning tool" with "holder · sd" under it.
 * Keyboard: type to filter (also straight on the closed field), ↑ / ↓ to move, Enter to choose, Esc to close.
 * `createEntity`: "Add new …" in the list and "/new" in the filter open the quick-create popup; the new record is chosen.
 */
export function SearchPicker({ value, options, placeholder, clearLabel, emptyText, onChange, disabled, invalid, className, ariaLabel, createEntity }: {
  value?: string | null
  options: PickerOption[]
  placeholder: string
  /** Adds a first row that clears the choice */
  clearLabel?: string
  emptyText: string
  onChange: (value: string) => void
  disabled?: boolean
  invalid?: boolean
  className?: string
  ariaLabel: string
  /** Kind of master record this picks — enables "Add new …" for people allowed to create it */
  createEntity?: QuickEntityKey
}) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const [active, setActive] = useState(0)
  const [created, setCreated] = useState<PickerOption | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const pc = usePickerCreate(disabled ? null : createEntity, filter, (r) => {
    setCreated({ value: r.id, label: createEntity ? QUICK_ENTITIES[createEntity].display(r) : String(r.name ?? '') })
    onChange(r.id)
  }, () => { setOpen(false); setFilter('') })
  const selected = options.find((o) => o.value === value) ?? (created?.value === value ? created : undefined)
  const q = filter.trim().toLowerCase()
  const shown = options.filter((o) => !q || `${o.label} ${o.sub ?? ''}`.toLowerCase().includes(q))
  // What the arrows walk through: the clear row (when not filtering), then the options shown
  const rows: { value: string; label: string; sub?: string; clear?: boolean }[] = [
    ...(clearLabel && !q ? [{ value: '', label: clearLabel, clear: true }] : []),
    ...shown,
  ]

  // Opening highlights the current choice; typing highlights the best match
  useEffect(() => {
    if (!open) return
    if (!q) {
      const cur = rows.findIndex((r) => !r.clear && r.value === value)
      setActive(cur >= 0 ? cur : 0)
    } else {
      setActive(bestIndex(rows, q))
    }
  }, [open, q]) // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the highlighted row in view
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-row="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const pick = (v: string) => {
    onChange(v)
    setOpen(false)
    setFilter('')
  }

  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, rows.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0) }
    else if (e.key === 'End') { e.preventDefault(); setActive(rows.length - 1) }
    else if (e.key === 'Enter') {
      e.preventDefault()
      if (pc.isCommand) { void pc.start(); return }
      const row = rows[active]
      if (row) pick(row.value)
    } else if (e.key === 'Escape') { setOpen(false); setFilter('') }
  }

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setFilter('') }}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn('h-auto min-h-9 w-full justify-between whitespace-normal px-3 py-1 text-left text-sm font-normal', invalid && 'border-destructive', className)}
          onKeyDown={(e) => {
            // Typing on the closed field opens it with that text; ↓ / Enter / Space open it
            if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== ' ') {
              e.preventDefault(); setFilter(e.key); setOpen(true)
            } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
              e.preventDefault(); setOpen(true)
            }
          }}
        >
          <span className="min-w-0 break-words">{selected?.label ?? (value ? '…' : placeholder)}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-max min-w-[max(18rem,var(--radix-popover-trigger-width))] max-w-[min(36rem,calc(100vw-2rem))] p-0" onKeyDown={onListKey}>
        <div className="relative border-b p-2">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={pc.placeholder('Type to filter…')} aria-label="Filter"
            className="h-8 pl-8 text-sm" role="combobox" aria-expanded aria-activedescendant={rows[active] ? `${ariaLabel}-row-${active}` : undefined}
          />
        </div>
        {!pc.isCommand && <div ref={listRef} className="max-h-60 overflow-y-auto p-1" role="listbox" aria-label={ariaLabel}>
          {rows.map((o, i) => (
            <button
              key={o.clear ? '__clear__' : o.value}
              id={`${ariaLabel}-row-${i}`}
              data-row={i}
              type="button"
              role="option"
              aria-selected={i === active}
              tabIndex={-1}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(o.value)}
              className={cn(
                'block w-full cursor-pointer rounded px-2 py-1.5 text-left',
                i === active ? 'bg-muted' : 'hover:bg-muted',
                !o.clear && o.value === value && 'font-semibold text-primary',
              )}
            >
              {o.clear
                ? <span className="flex items-center gap-2 text-sm font-medium"><X className="h-3.5 w-3.5" />{o.label}</span>
                : <>
                    <span className="block break-words text-sm">{o.label}</span>
                    {o.sub && <span className="block break-words text-xs text-muted-foreground">{o.sub}</span>}
                  </>}
            </button>
          ))}
          {shown.length === 0 && <p className="px-2 py-3 text-center text-xs text-muted-foreground">{emptyText}</p>}
        </div>}
        <PickerCreateRows pc={pc} noMatches={shown.length === 0} />
      </PopoverContent>
    </Popover>
  )
}

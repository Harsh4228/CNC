import { useState } from 'react'
import { ChevronsUpDown, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

export interface PickerOption {
  value: string
  label: string
  sub?: string
}

/** A dropdown with a type-to-filter box: "acpl-1 · turning tool" with "holder · sd" under it. */
export function SearchPicker({ value, options, placeholder, clearLabel, emptyText, onChange, disabled, invalid, className, ariaLabel }: {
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
}) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const selected = options.find((o) => o.value === value)
  const q = filter.trim().toLowerCase()
  const shown = options.filter((o) => !q || `${o.label} ${o.sub ?? ''}`.toLowerCase().includes(q))
  const pick = (v: string) => {
    onChange(v)
    setOpen(false)
    setFilter('')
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
          className={cn('h-9 w-full justify-between px-3 text-left text-sm font-normal', invalid && 'border-destructive', className)}
        >
          <span className="truncate">{selected?.label ?? (value ? '…' : placeholder)}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <div className="relative border-b p-2">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input autoFocus value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Type to filter…" aria-label="Filter" className="h-8 pl-8 text-sm" />
        </div>
        <div className="max-h-60 overflow-y-auto p-1">
          {clearLabel && !q && (
            <button type="button" onClick={() => pick('')} className="flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-left text-sm font-medium hover:bg-muted">
              <X className="h-3.5 w-3.5" />{clearLabel}
            </button>
          )}
          {shown.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => pick(o.value)}
              className={cn('block w-full cursor-pointer rounded px-2 py-1.5 text-left hover:bg-muted', o.value === value && 'bg-primary/10')}
            >
              <span className="block truncate text-sm">{o.label}</span>
              {o.sub && <span className="block truncate text-xs text-muted-foreground">{o.sub}</span>}
            </button>
          ))}
          {shown.length === 0 && <p className="px-2 py-3 text-center text-xs text-muted-foreground">{emptyText}</p>}
        </div>
      </PopoverContent>
    </Popover>
  )
}

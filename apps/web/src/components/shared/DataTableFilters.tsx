// The table's filter controls, used by DataTable: the Filters button and its panel, the date range, the chips of
// the filters that are on, and the small themed dropdowns (TableSelect)
import React from 'react'
import { format, isValid, parseISO } from 'date-fns'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn, formatDate } from '@/lib/utils'
import { updateDateRange, type TableFilter } from './tableQuery'
import { ChevronDown, SlidersHorizontal, X } from 'lucide-react'

/**
 * The table's small dropdowns (Records, date range): the app's own list (ui/select) instead of the browser's
 * native one, so the open list matches the theme. `prefix` is a quiet label inside the box ("Records 20").
 */
export function TableSelect({ id, label, prefix, value, placeholder, options, onChange, disabled, className }: {
  id?: string; label: string; prefix?: string; value: string; placeholder?: string; className?: string
  options: { value: string; label: string }[]; onChange: (value: string) => void; disabled?: boolean
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} aria-label={label}
        className={cn('h-9 w-auto min-w-0 gap-2 bg-card pl-3 pr-2.5 text-sm text-foreground hover:bg-muted/40 focus:ring-2 focus:ring-ring/40 focus:ring-offset-0 [&>svg]:opacity-70', className)}>
        {prefix && <span className="text-muted-foreground">{prefix}</span>}
        <SelectValue placeholder={placeholder} className="font-medium" />
      </SelectTrigger>
      <SelectContent align="end" className="min-w-[var(--radix-select-trigger-width)]">
        {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

/** A date range on one of the table's date columns, with quick ranges (today, this week, this month…) */
export function DateRangeBar({ columns, filters, onChange }: {
  columns: { id: string; label: string }[]; filters: TableFilter[]; onChange: (filters: TableFilter[]) => void
}) {
  const active = filters.find((f) => f.type === 'date' && columns.some((c) => c.id === f.id))
  const [colId, setColId] = React.useState<string | null>(null)
  if (!columns.length) return null
  const id = active?.id ?? colId ?? columns[0].id
  const day = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
  const set = (from: string, to: string) => {
    const rest = filters.filter((f) => !(f.type === 'date' && columns.some((c) => c.id === f.id)))
    onChange(from || to ? [...rest, { id, type: 'date', value: from, to: to || undefined }] : rest)
  }
  const now = new Date()
  const quick: QuickRange[] = [
    { key: 'today', label: 'Today', range: () => [day(now), day(now)] },
    { key: 'week', label: 'This week', range: () => { const d = new Date(now); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return [day(d), day(now)] } },
    { key: 'month', label: 'This month', range: () => [day(new Date(now.getFullYear(), now.getMonth(), 1)), day(now)] },
    { key: 'lastMonth', label: 'Last month', range: () => [day(new Date(now.getFullYear(), now.getMonth() - 1, 1)), day(new Date(now.getFullYear(), now.getMonth(), 0))] },
    { key: 'days30', label: 'Last 30 days', range: () => { const d = new Date(now); d.setDate(d.getDate() - 29); return [day(d), day(now)] } },
    { key: 'year', label: 'This financial year', range: () => { const fy = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1; return [day(new Date(fy, 3, 1)), day(now)] } },
  ]
  const label = columns.find((c) => c.id === id)?.label ?? 'Date'
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="Date filter">
      {columns.length > 1 && (
        <TableSelect label="Which date" value={id} options={columns.map((c) => ({ value: c.id, label: c.label }))}
          onChange={(v) => { setColId(v); if (active) { const rest = filters.filter((f) => f !== active); onChange([...rest, { ...active, id: v }]) } }} />
      )}
      <DateRangeField label={columns.length > 1 ? null : label} from={active?.value ?? ''} to={active?.to ?? ''} onChange={set} quick={quick} />
    </div>
  )
}

type QuickRange = { key: string; label: string; range: () => [string, string] }

/**
 * One box showing the date range. It opens the quick ranges plus a From and a To calendar (a day past the other
 * bound cannot be picked, and updateDateRange clears a crossed bound anyway); the × and Clear empty it.
 */
function DateRangeField({ label, from, to, onChange, quick }: {
  /** Which date the range is on (left out when the "Which date" box beside it says so) */
  label: string | null
  from: string; to: string; onChange: (from: string, to: string) => void
  quick: QuickRange[]
}) {
  const [open, setOpen] = React.useState(false)
  const toDate = (v: string) => { const d = v ? parseISO(v) : undefined; return d && isValid(d) ? d : undefined }
  const ymd = (d: Date | undefined) => (d ? format(d, 'yyyy-MM-dd') : '')
  const fromDate = toDate(from)
  const toDay = toDate(to)
  const set = !!(from || to)
  const picked = quick.find((q) => { const [f, t] = q.range(); return f === from && t === to })
  const value = picked ? picked.label : set ? `${from ? formatDate(from) : 'Any date'} – ${to ? formatDate(to) : 'Any date'}` : 'Any date'
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className={cn('inline-flex h-9 max-w-full items-center rounded-md border border-input bg-background shadow-sm', set && 'border-primary/50 bg-primary/5')}>
        <PopoverTrigger asChild>
          <button type="button" aria-label={`${label ?? 'Date'}: ${value}`}
            className="inline-flex h-full min-w-[11rem] max-w-full items-center gap-1.5 rounded-md px-3 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {label && <span className="text-muted-foreground">{label}:</span>}
            <span className={cn('truncate', set ? 'font-medium text-foreground' : 'text-muted-foreground')}>{value}</span>
            <ChevronDown className="ml-auto h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        </PopoverTrigger>
        {set && (
          <button type="button" aria-label="Clear the date filter" onClick={() => onChange('', '')}
            className="mr-1 grid h-7 w-7 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <PopoverContent align="start" className="w-auto p-0">
        <div className="flex flex-col md:flex-row">
          <div className="flex flex-wrap gap-1 border-b p-2 md:w-44 md:flex-col md:flex-nowrap md:border-b-0 md:border-r" role="group" aria-label="Quick ranges">
            {quick.map((q) => (
              <button key={q.key} type="button" onClick={() => { onChange(...q.range()); setOpen(false) }}
                className={cn('rounded-md px-3 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  picked?.key === q.key && 'bg-primary/10 font-medium text-primary')}>
                {q.label}
              </button>
            ))}
          </div>
          <div className="flex flex-col sm:flex-row sm:divide-x">
            <div>
              <p className="px-4 pt-3 text-sm font-medium">From</p>
              <Calendar mode="single" selected={fromDate} defaultMonth={fromDate ?? toDay}
                disabled={toDay ? { after: toDay } : undefined}
                onSelect={(d) => onChange(...updateDateRange(ymd(d), to, 'from'))} />
            </div>
            <div>
              <p className="px-4 pt-3 text-sm font-medium">To</p>
              <Calendar mode="single" selected={toDay} defaultMonth={toDay ?? fromDate}
                disabled={fromDate ? { before: fromDate } : undefined}
                onSelect={(d) => onChange(...updateDateRange(from, ymd(d), 'to'))} />
            </div>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 border-t px-3 py-2">
          <span className="text-xs text-muted-foreground">{set ? value : 'Pick a quick range or the From and To dates'}</span>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" size="sm" disabled={!set} onClick={() => onChange('', '')}>Clear</Button>
            <Button type="button" size="sm" onClick={() => setOpen(false)}>Done</Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** One field the Filters button can filter on, worked out by DataTable from the columns (and the API's capabilities) */
export interface FilterField {
  id: string
  label: string
  kind: 'text' | 'select' | 'number' | 'date'
  options?: { value: string; label: string }[]
}

/** IN_PROGRESS → In progress (for enum values offered in a filter) */
export function humanizeValue(value: string): string {
  if (value === 'true') return 'Yes'
  if (value === 'false') return 'No'
  const text = value.replace(/_/g, ' ').toLowerCase()
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** A text box that reports its value a moment after typing stops (so a server list is not asked on every key) */
function DebouncedInput({ value, onCommit, delay = 350, ...props }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string; onCommit: (value: string) => void; delay?: number
}) {
  const [draft, setDraft] = React.useState(value)
  const commit = React.useRef(onCommit)
  commit.current = onCommit
  React.useEffect(() => { setDraft(value) }, [value])
  React.useEffect(() => {
    if (draft === value) return
    const timer = setTimeout(() => commit.current(draft), delay)
    return () => clearTimeout(timer)
  }, [draft, value, delay])
  return <Input {...props} value={draft} onChange={(e) => setDraft(e.target.value)} />
}

const ANY = '__any'

function FieldFilter({ field, filter, onChange }: {
  field: FilterField; filter: TableFilter | undefined; onChange: (next: TableFilter | null) => void
}) {
  const inputId = `filter-${field.id.replace(/[^\w-]/g, '-')}`
  if (field.kind === 'select') {
    return (
      <div className="space-y-1">
        <Label htmlFor={inputId}>{field.label}</Label>
        <TableSelect id={inputId} label={field.label} className="w-full" value={filter?.value ?? ANY}
          options={[{ value: ANY, label: 'Any' }, ...(field.options ?? [])]}
          onChange={(v) => onChange(v === ANY ? null : { id: field.id, type: 'select', value: v })} />
      </div>
    )
  }
  if (field.kind === 'number') {
    const min = filter?.value ?? '', max = filter?.to ?? ''
    const set = (lo: string, hi: string) => {
      const a = lo.trim(), b = hi.trim()
      if (!a && !b) return onChange(null)
      if (a && b && Number(a) > Number(b)) return
      onChange({ id: field.id, type: 'number', value: a, to: b || undefined })
    }
    return (
      <div className="space-y-1">
        <Label htmlFor={inputId}>{field.label}</Label>
        <div className="flex items-center gap-2">
          <DebouncedInput id={inputId} type="number" inputMode="decimal" placeholder="From" aria-label={`${field.label} from`} value={min} onCommit={(v) => set(v, max)} />
          <span className="text-muted-foreground" aria-hidden>–</span>
          <DebouncedInput type="number" inputMode="decimal" placeholder="To" aria-label={`${field.label} to`} value={max} onCommit={(v) => set(min, v)} />
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-1">
      <Label htmlFor={inputId}>{field.label}</Label>
      <DebouncedInput id={inputId} placeholder="Contains…" value={filter?.value ?? ''}
        onCommit={(v) => onChange(v.trim() ? { id: field.id, type: 'text', value: v.trim() } : null)} />
    </div>
  )
}

/**
 * The table's one Filters button: opens a panel with a filter for each filterable column (date range, status and
 * other fixed lists, text, number ranges) plus any filters the page adds (`extra`, e.g. a vendor picker).
 * Every change applies at once; the button shows how many filters are on.
 */
export function FiltersButton({ fields, filters, onChange, extra, extraCount = 0, onClearExtra }: {
  fields: FilterField[]; filters: TableFilter[]; onChange: (filters: TableFilter[]) => void
  extra?: React.ReactNode; extraCount?: number; onClearExtra?: () => void
}) {
  const [open, setOpen] = React.useState(false)
  if (!fields.length && !extra) return null
  const ids = new Set(fields.map((f) => f.id))
  const count = filters.filter((f) => ids.has(f.id)).length + extraCount
  const dates = fields.filter((f) => f.kind === 'date')
  const others = fields.filter((f) => f.kind !== 'date')
  const setOne = (id: string, next: TableFilter | null) => onChange([...filters.filter((f) => f.id !== id), ...(next ? [next] : [])])
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className={cn('h-9', count > 0 && 'border-primary/50 bg-primary/5')} aria-label={count ? `Filters (${count} on)` : 'Filters'}>
          <SlidersHorizontal className="mr-1.5 h-4 w-4" />Filters
          {count > 0 && <span className="ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground">{count}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(40rem,calc(100vw-2rem))] p-0">
        <div className="border-b px-4 py-3">
          <p className="text-sm font-semibold">Filter records</p>
          <p className="text-xs text-muted-foreground">Each change applies at once.</p>
        </div>
        <div className="space-y-4 p-4">
          {dates.length > 0 && <div className="space-y-1">
            <p className="text-sm font-medium leading-none">Date</p>
            <DateRangeBar columns={dates} filters={filters} onChange={onChange} />
          </div>}
          {(others.length > 0 || extra) && <div className="grid gap-3 sm:grid-cols-2">
            {extra}
            {others.map((field) => <FieldFilter key={field.id} field={field} filter={filters.find((f) => f.id === field.id)} onChange={(next) => setOne(field.id, next)} />)}
          </div>}
        </div>
        <div className="flex items-center justify-between gap-2 border-t px-4 py-2">
          <span className="text-xs text-muted-foreground">{count ? `${count} filter${count === 1 ? '' : 's'} on` : 'No filters on'}</span>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" size="sm" disabled={!count} onClick={() => { onChange(filters.filter((f) => !ids.has(f.id))); onClearExtra?.() }}>Clear filters</Button>
            <Button type="button" size="sm" onClick={() => setOpen(false)}>Done</Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** The filters that are on, as small chips under the toolbar; × takes one off */
export function ActiveFilterChips({ fields, filters, onChange }: {
  fields: FilterField[]; filters: TableFilter[]; onChange: (filters: TableFilter[]) => void
}) {
  const shown = filters.flatMap((filter) => {
    const field = fields.find((f) => f.id === filter.id)
    return field ? [{ filter, field }] : []
  })
  if (!shown.length) return null
  const text = ({ filter, field }: { filter: TableFilter; field: FilterField }) => {
    if (filter.type === 'select') return field.options?.find((o) => o.value === filter.value)?.label ?? humanizeValue(filter.value)
    if (filter.type === 'date') return `${filter.value ? formatDate(filter.value) : 'Any'} – ${filter.to ? formatDate(filter.to) : 'Any'}`
    if (filter.type === 'number') return filter.value && filter.to ? `${filter.value} – ${filter.to}` : filter.value ? `≥ ${filter.value}` : `≤ ${filter.to}`
    return `“${filter.value}”`
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5 print:hidden" role="group" aria-label="Filters on">
      {shown.map((item) => (
        <span key={item.filter.id} className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/5 py-0.5 pl-2.5 pr-1 text-xs">
          <span className="text-muted-foreground">{item.field.label}:</span>
          <span className="font-medium text-foreground">{text(item)}</span>
          <button type="button" aria-label={`Remove the ${item.field.label} filter`} onClick={() => onChange(filters.filter((f) => f !== item.filter))}
            className="grid h-5 w-5 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
    </div>
  )
}

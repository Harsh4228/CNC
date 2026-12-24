// The table's filter controls, used by DataTable: the date-range bar and the small themed dropdowns (TableSelect)
import React from 'react'
import { format, isValid, parseISO } from 'date-fns'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn, formatDate } from '@/lib/utils'
import { updateDateRange, type TableFilter } from './tableQuery'
import { ChevronDown, X } from 'lucide-react'

/**
 * The table's small dropdowns (Records, date range): the app's own list (ui/select) instead of the browser's
 * native one, so the open list matches the theme. `prefix` is a quiet label inside the box ("Records 20").
 */
export function TableSelect({ label, prefix, value, placeholder, options, onChange, disabled }: {
  label: string; prefix?: string; value: string; placeholder?: string
  options: { value: string; label: string }[]; onChange: (value: string) => void; disabled?: boolean
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger aria-label={label}
        className="h-9 w-auto min-w-0 gap-2 bg-card pl-3 pr-2.5 text-sm text-foreground hover:bg-muted/40 focus:ring-2 focus:ring-ring/40 focus:ring-offset-0 [&>svg]:opacity-70">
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

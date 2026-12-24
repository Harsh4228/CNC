// The table's filter controls, used by DataTable: the date-range bar and the small themed dropdowns (TableSelect)
import React from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { updateDateRange, type TableFilter } from './tableQuery'
import { CalendarDays, X } from 'lucide-react'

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
  const quick: Record<string, () => [string, string]> = {
    today: () => [day(now), day(now)],
    week: () => { const d = new Date(now); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return [day(d), day(now)] },
    month: () => [day(new Date(now.getFullYear(), now.getMonth(), 1)), day(now)],
    lastMonth: () => [day(new Date(now.getFullYear(), now.getMonth() - 1, 1)), day(new Date(now.getFullYear(), now.getMonth(), 0))],
    days30: () => { const d = new Date(now); d.setDate(d.getDate() - 29); return [day(d), day(now)] },
    year: () => { const fy = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1; return [day(new Date(fy, 3, 1)), day(now)] },
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-sm" role="group" aria-label="Date filter">
      <CalendarDays className="h-4 w-4 text-muted-foreground" />
      {columns.length > 1 && (
        <TableSelect label="Which date" value={id} options={columns.map((c) => ({ value: c.id, label: c.label }))}
          onChange={(v) => { setColId(v); if (active) { const rest = filters.filter((f) => f !== active); onChange([...rest, { ...active, id: v }]) } }} />
      )}
      {/* Picking a range fills the From / To boxes; the box itself goes back to its placeholder */}
      <TableSelect label="Quick date range" value="" placeholder={columns.length === 1 ? `${columns[0].label}…` : 'Range…'}
        options={[
          { value: 'today', label: 'Today' }, { value: 'week', label: 'This week' }, { value: 'month', label: 'This month' },
          { value: 'lastMonth', label: 'Last month' }, { value: 'days30', label: 'Last 30 days' }, { value: 'year', label: 'This financial year' },
        ]}
        onChange={(v) => { const f = quick[v]; if (f) set(...f()) }} />
      <Input type="date" aria-label="From date" className="h-9 w-[9.5rem] max-w-full" value={active?.value ?? ''}
        onChange={(e) => set(...updateDateRange(e.target.value, active?.to ?? '', 'from'))} />
      <span className="text-muted-foreground">to</span>
      <Input type="date" aria-label="To date" className="h-9 w-[9.5rem] max-w-full" value={active?.to ?? ''}
        onChange={(e) => set(...updateDateRange(active?.value ?? '', e.target.value, 'to'))} />
      {active && <Button type="button" variant="ghost" size="sm" className="h-9 px-2" onClick={() => set('', '')} aria-label="Clear the date filter"><X className="h-4 w-4" /></Button>}
    </div>
  )
}

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { DateInput } from '@/components/ui/date-input'

/** One bordered bar for a report's filters; each field has a visible label. Wraps on tablets. */
export function ReportFilterBar({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-3 rounded-lg border bg-card p-3" role="search" aria-label="Report filters">
      {children}
    </div>
  )
}

/** A labelled filter control */
export function FilterField({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 space-y-1 ${className ?? ''}`}>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  )
}

/** From / To date pair */
export function DateRangeFields({ from, to, onFrom, onTo }: { from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void }) {
  return (
    <>
      <FilterField label="From"><DateInput value={from} max={to || undefined} onChange={(e) => onFrom(e.target.value)} className="w-40" aria-label="From date" /></FilterField>
      <FilterField label="To"><DateInput value={to} min={from || undefined} onChange={(e) => onTo(e.target.value)} className="w-40" aria-label="To date" /></FilterField>
    </>
  )
}

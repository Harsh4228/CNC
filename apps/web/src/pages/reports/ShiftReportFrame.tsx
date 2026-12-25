// Shared parts of the operator-shift and machine-hourly report pages: the pickers row, Excel / Print buttons,
// the "numbers check out" panel and the shift header. Everything outside `.report-sheet` is hidden when printing.
import { Download, Printer, ShieldCheck, ShieldAlert, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { clock, hm } from '@/lib/shiftReportFormat'
import type { ReportCheck, ReportWindow } from '@/types/shiftReports'
import { BrandLogo } from '@/components/shared/BrandLogo'
import { DateInput } from '@/components/ui/date-input'

export interface ShiftOption { id: string; name: string; startTime: string; endTime: string }

export function ReportPickers(props: {
  who: { label: string; value: string; onChange: (v: string) => void; options: { id: string; name: string }[]; placeholder: string }
  date: string; onDate: (v: string) => void
  shiftId: string; onShift: (v: string) => void; shifts: ShiftOption[]
  onExcel: () => void; onPrint: () => void; excelBusy: boolean; canExport: boolean
}) {
  const { who } = props
  return (
    <Card className="no-print mb-4">
      <CardContent className="grid gap-4 pt-6 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
        <div className="min-w-0 sm:col-span-2 xl:col-span-1">
          <Label className="mb-1 block">{who.label}</Label>
          <Select value={who.value} onValueChange={who.onChange}>
            <SelectTrigger><SelectValue placeholder={who.placeholder} /></SelectTrigger>
            <SelectContent>
              {who.options.map(o => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label className="mb-1 block">Date the shift starts</Label>
          <DateInput value={props.date} onChange={e => props.onDate(e.target.value)} />
        </div>
        <div>
          <Label className="mb-1 block">Shift</Label>
          <Select value={props.shiftId} onValueChange={props.onShift}>
            <SelectTrigger><SelectValue placeholder="Choose shift" /></SelectTrigger>
            <SelectContent>
              {props.shifts.map(s => (
                <SelectItem key={s.id} value={s.id}>{s.name} ({s.startTime.slice(0, 5)}–{s.endTime.slice(0, 5)})</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap items-end gap-2 sm:col-span-2 xl:col-span-1">
          <Button variant="outline" disabled={!props.canExport || props.excelBusy} onClick={props.onExcel}>
            {props.excelBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}Excel
          </Button>
          <Button variant="outline" disabled={!props.canExport} onClick={props.onPrint}>
            <Printer className="mr-2 h-4 w-4" />Print
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

export function ShiftHeader({ title, subtitle, window: w }: { title: string; subtitle?: string; window: ReportWindow }) {
  const tz = w.timeZone
  return (
    <div className="mb-4 rounded-md border bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-3"><BrandLogo animated={false} className="h-10 max-w-[160px]" /><span className="h-8 w-px bg-slate-200" /><h2 className="text-xl font-semibold">{title}</h2></div>
        <span className="text-sm text-muted-foreground">{w.shiftName} shift · {w.date} · {clock(w.start, tz)} → {clock(w.end, tz)} ({w.hours} h)</span>
      </div>
      {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
      {w.scheduledBreak && (
        <p className="text-sm text-muted-foreground">Scheduled break {clock(w.scheduledBreak.start, tz)} → {clock(w.scheduledBreak.end, tz)}</p>
      )}
      {!w.breakFits && <p className="mt-1 text-sm text-red-600">The break set on this shift is outside the shift — fix it in the shift settings.</p>}
      {w.inProgress && (
        <p className="mt-1 text-sm font-medium text-amber-700">Shift still running — counted until {clock(w.countedUntil, tz)}. Figures will change.</p>
      )}
    </div>
  )
}

export function Stat({ label, value, hint, tone }: { label: string; value: string | number; hint?: string; tone?: 'good' | 'bad' | 'warn' }) {
  const color = tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-red-600' : tone === 'warn' ? 'text-amber-700' : ''
  return (
    <div className="rounded-md border bg-card p-3">
      <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`text-2xl font-semibold ${color}`}>{value}</div>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </div>
  )
}

export function ChecksPanel({ checks, allOk }: { checks: ReportCheck[]; allOk: boolean }) {
  return (
    <Card className={allOk ? 'border-emerald-300' : 'border-red-400'}>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          {allOk ? <ShieldCheck className="h-5 w-5 text-emerald-600" /> : <ShieldAlert className="h-5 w-5 text-red-600" />}
          {allOk ? 'The numbers on this report check out' : 'Some checks failed — do not rely on this report until they are explained'}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-1 text-sm">
          {checks.map(c => (
            <li key={c.key} className={c.ok ? 'text-muted-foreground' : 'font-medium text-red-600'}>
              {c.ok ? '✓' : '✗'} {c.text}{c.detail ? ` — ${c.detail}` : ''}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

/** A stacked bar of the shift: one coloured piece per stretch, wide in proportion to its minutes. */
export function TimeBar({ parts, tz, total }: { parts: { start: string; end: string; minutes: number; category: string; label: string; color: string }[]; tz: string; total: number }) {
  if (!total) return null
  return (
    <div className="flex h-7 w-full overflow-hidden rounded border">
      {parts.map((p, i) => (
        <div
          key={i}
          className={`${p.color} h-full border-r border-white/60 last:border-r-0`}
          style={{ width: `${(p.minutes / total) * 100}%` }}
          title={`${clock(p.start, tz)}–${clock(p.end, tz)} · ${p.label} · ${hm(p.minutes)}`}
        />
      ))}
    </div>
  )
}

/** Small fixed-size print rules: the sheet prints on A4 landscape and everything with .no-print disappears. */
export function PrintStyles() {
  return (
    <style>{`
      @media print {
        @page { size: A4 landscape; margin: 10mm; }
        body * { visibility: hidden; }
        .report-sheet, .report-sheet * { visibility: visible; }
        .report-sheet { position: absolute; left: 0; top: 0; width: 100%; }
        .report-sheet table { font-size: 10px; }
        .report-sheet .no-print { display: none !important; }
      }
    `}</style>
  )
}

/** Switch between the shop's paper form and the detailed report */
export function ViewSwitch({ value, onChange }: { value: 'form' | 'detail'; onChange: (v: 'form' | 'detail') => void }) {
  const tab = (v: 'form' | 'detail', text: string) => (
    <button type="button" onClick={() => onChange(v)} aria-pressed={value === v}
      className={`px-4 py-2 text-sm font-medium transition-colors duration-200 ease-out motion-reduce:transition-none ${value === v ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}>{text}</button>
  )
  return (
    <div className="no-print mb-4 inline-flex overflow-hidden rounded-md border">
      {tab('form', 'Shop form')}
      {tab('detail', 'Detailed report')}
    </div>
  )
}

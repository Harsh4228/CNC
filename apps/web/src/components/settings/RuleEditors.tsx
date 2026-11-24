// Editors for company rules, shared by Admin → Settings → Company rules (a company's own values) and Super admin →
// Platform settings (the defaults every company starts from). The server checks everything again
// (services/companySettings.ts); these only make the rules easy to read and change.
import { useEffect, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { FormField } from '@/components/shared/FormField'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export interface NumberFormat { prefix: string; year: 'NONE' | 'YY' | 'YYYY' | 'FY'; separator: '-' | '/'; padLength: number; resetEachYear: boolean }
export interface NumberingRow { doc: string; label: string; format: NumberFormat; changed: boolean; gst: boolean; example: string; longest: number }
export interface SalaryRules {
  pfRatePct: number; pfWageCeiling: number; esiRatePct: number; esiWageLimit: number; esiRoundUp: boolean; otMultiplier: number
  hoursPerDay: number; dailyWageDaysPerMonth: number; monthlyPaysLeave: boolean; monthlyPaysWeekOff: boolean; monthlyPaysHoliday: boolean
  dailyPaysLeave: boolean; dailyPaysWeekOff: boolean; dailyPaysHoliday: boolean
}
export interface AttendanceRules { halfDayBelowHours: number; timerMaxHours: number }
export interface InvoicingRules { defaultGstRate: number; einvoiceMode: 'OFF' | 'FILE' }

interface EditorProps<T> {
  value: T
  onSave: (value: T) => void
  saving: boolean
  /** Shown only when the company changed something (Admin) — "Back to defaults" */
  onReset?: () => void
}

const SaveBar = ({ saving, dirty, onSave, onReset }: { saving: boolean; dirty: boolean; onSave: () => void; onReset?: () => void }) => (
  <div className="flex flex-wrap justify-end gap-2 pt-2">
    {onReset && <Button type="button" variant="ghost" onClick={onReset} disabled={saving}><RotateCcw className="mr-2 h-4 w-4" />Back to defaults</Button>}
    <Button type="button" onClick={onSave} disabled={saving || !dirty}>{saving ? 'Saving…' : 'Save'}</Button>
  </div>
)

const num = (v: string) => (v.trim() === '' ? NaN : Number(v))

// ── Document numbering ───────────────────────────────────────────────────────

const YEAR_LABEL: Record<NumberFormat['year'], string> = { NONE: 'No year', YY: '26', YYYY: '2026', FY: '26-27 (financial year)' }

const fyLabel = (d = new Date()) => {
  const start = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1
  return `${String(start).slice(-2)}-${String(start + 1).slice(-2)}`
}
/** Same look as the server's utils/documentNumber.ts (the server's example is what counts) */
export const previewNumber = (f: NumberFormat, n = 42) => {
  const now = new Date()
  const year = f.year === 'NONE' ? '' : f.year === 'YY' ? String(now.getFullYear()).slice(-2) : f.year === 'YYYY' ? String(now.getFullYear()) : fyLabel(now)
  return [f.prefix, year, String(n).padStart(f.padLength, '0')].filter(Boolean).join(f.separator)
}
const longest = (f: NumberFormat) => previewNumber({ ...f, padLength: Math.max(f.padLength, 5) }, 99999).length

export function NumberingEditor({ rows, onSave, saving, onReset }: { rows: NumberingRow[]; onSave: (changes: Record<string, NumberFormat>) => void; saving: boolean; onReset?: () => void }) {
  const [edits, setEdits] = useState<Record<string, NumberFormat>>({})
  useEffect(() => { setEdits({}) }, [rows])
  const fmt = (r: NumberingRow) => edits[r.doc] ?? r.format
  const set = (r: NumberingRow, patch: Partial<NumberFormat>) => setEdits(e => ({ ...e, [r.doc]: { ...fmt(r), ...patch } }))
  const tooLong = rows.filter(r => r.gst && longest(fmt(r)) > 16)
  // Saves every document that is changed now or was changed before, so earlier choices are kept
  const save = () => onSave(Object.fromEntries(rows.filter(r => edits[r.doc] || r.changed).map(r => [r.doc, fmt(r)])))
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[760px] text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground">
            <th className="p-2">Document</th><th className="p-2">Prefix</th><th className="p-2">Year</th><th className="p-2">Separator</th>
            <th className="p-2">Digits</th><th className="p-2">Restart yearly</th><th className="p-2">Example</th>
          </tr></thead>
          <tbody className="divide-y">
            {rows.map(r => {
              const f = fmt(r)
              const bad = r.gst && longest(f) > 16
              return (
                <tr key={r.doc}>
                  <td className="p-2">{r.label}{r.gst && <span className="block text-xs text-muted-foreground">GST: max 16 characters</span>}</td>
                  <td className="p-2"><Input className="h-9 w-24 font-mono uppercase" maxLength={10} value={f.prefix} onChange={(e) => set(r, { prefix: e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase() })} aria-label={`Prefix of ${r.label}`} /></td>
                  <td className="p-2">
                    <Select value={f.year} onValueChange={(v) => set(r, { year: v as NumberFormat['year'] })}>
                      <SelectTrigger className="h-9 w-48" aria-label={`Year in ${r.label}`}><SelectValue /></SelectTrigger>
                      <SelectContent>{(Object.keys(YEAR_LABEL) as NumberFormat['year'][]).map(y => <SelectItem key={y} value={y}>{YEAR_LABEL[y]}</SelectItem>)}</SelectContent>
                    </Select>
                  </td>
                  <td className="p-2">
                    <Select value={f.separator} onValueChange={(v) => set(r, { separator: v as NumberFormat['separator'] })}>
                      <SelectTrigger className="h-9 w-16" aria-label={`Separator in ${r.label}`}><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="-">-</SelectItem><SelectItem value="/">/</SelectItem></SelectContent>
                    </Select>
                  </td>
                  <td className="p-2"><Input type="number" min={3} max={8} className="h-9 w-16" value={f.padLength} onChange={(e) => set(r, { padLength: Math.min(8, Math.max(3, Number(e.target.value) || 3)) })} aria-label={`Digits in ${r.label}`} /></td>
                  <td className="p-2"><Checkbox checked={f.resetEachYear} onCheckedChange={(v) => set(r, { resetEachYear: v === true })} aria-label={`Restart ${r.label} numbers every year`} /></td>
                  <td className={`p-2 font-mono text-xs ${bad ? 'text-destructive' : ''}`}>{previewNumber(f)}{bad && <span className="block">too long ({longest(f)})</span>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        A new format applies to the next number. With "Restart yearly" each year (each financial year for 26-27) counts from 1 again.
        Old documents keep their numbers.
      </p>
      {tooLong.length > 0 && <p role="alert" className="text-sm text-destructive">{tooLong.map(r => r.label).join(', ')}: longer than 16 characters — GST does not allow it. Shorten the prefix or the year.</p>}
      <SaveBar saving={saving} dirty={Object.keys(edits).length > 0 && !tooLong.length} onSave={save} onReset={onReset} />
    </div>
  )
}

// ── Salary rules ─────────────────────────────────────────────────────────────

export function SalaryRulesEditor({ value, onSave, saving, onReset }: EditorProps<SalaryRules>) {
  const [form, setForm] = useState(value)
  const [text, setText] = useState<Record<string, string>>({})
  useEffect(() => { setForm(value); setText({}) }, [value])
  const numField = (k: keyof SalaryRules, label: string, hint?: string, step = '0.01') => (
    <FormField label={label} hint={hint}>
      <Input type="number" step={step} min={0} value={text[k] ?? String(form[k])}
        onChange={(e) => { setText(t => ({ ...t, [k]: e.target.value })); const v = num(e.target.value); if (!Number.isNaN(v)) setForm(f => ({ ...f, [k]: v })) }} />
    </FormField>
  )
  const tick = (k: keyof SalaryRules, label: string) => (
    <label className="flex items-center gap-2 text-sm"><Checkbox checked={form[k] as boolean} onCheckedChange={(v) => setForm(f => ({ ...f, [k]: v === true }))} />{label}</label>
  )
  const dirty = JSON.stringify(form) !== JSON.stringify(value)
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {numField('pfRatePct', 'PF employee share (%)')}
        {numField('pfWageCeiling', 'PF wage ceiling (₹)', 'PF is worked out on at most this much basic', '1')}
        {numField('esiRatePct', 'ESI employee share (%)')}
        {numField('esiWageLimit', 'ESI wage limit (₹/month)', 'ESI only for wages up to this', '1')}
        {numField('otMultiplier', 'Overtime rate (× ordinary)', 'Used when a person has no own OT rate', '0.25')}
        {numField('hoursPerDay', 'Working hours in a day', 'Ordinary hourly rate = daily rate ÷ this', '0.5')}
        {numField('dailyWageDaysPerMonth', 'Days in a month (daily wage)', "For a daily worker's monthly wage (ESI limit)", '1')}
      </div>
      <label className="flex items-center gap-2 text-sm"><Checkbox checked={form.esiRoundUp} onCheckedChange={(v) => setForm(f => ({ ...f, esiRoundUp: v === true }))} />Round ESI up to the next rupee (ESIC rule)</label>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="space-y-2 rounded-md border p-3">
          <p className="text-sm font-medium">Monthly staff are paid for</p>
          <p className="text-xs text-muted-foreground">Days worked always count.</p>
          {tick('monthlyPaysLeave', 'Leave')}{tick('monthlyPaysWeekOff', 'Week offs')}{tick('monthlyPaysHoliday', 'Holidays')}
        </div>
        <div className="space-y-2 rounded-md border p-3">
          <p className="text-sm font-medium">Daily-wage staff are paid for</p>
          <p className="text-xs text-muted-foreground">Days worked always count.</p>
          {tick('dailyPaysLeave', 'Leave')}{tick('dailyPaysWeekOff', 'Week offs')}{tick('dailyPaysHoliday', 'Holidays')}
        </div>
      </div>
      <SaveBar saving={saving} dirty={dirty} onSave={() => onSave(form)} onReset={onReset} />
    </div>
  )
}

// ── Attendance rules ─────────────────────────────────────────────────────────

export function AttendanceRulesEditor({ value, onSave, saving, onReset }: EditorProps<AttendanceRules>) {
  const [form, setForm] = useState({ halfDayBelowHours: String(value.halfDayBelowHours), timerMaxHours: String(value.timerMaxHours) })
  useEffect(() => { setForm({ halfDayBelowHours: String(value.halfDayBelowHours), timerMaxHours: String(value.timerMaxHours) }) }, [value])
  const next = { halfDayBelowHours: num(form.halfDayBelowHours), timerMaxHours: num(form.timerMaxHours) }
  const valid = next.halfDayBelowHours >= 1 && next.halfDayBelowHours <= 12 && next.timerMaxHours >= 2 && next.timerMaxHours <= 24
  const dirty = next.halfDayBelowHours !== value.halfDayBelowHours || next.timerMaxHours !== value.timerMaxHours
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField label="Half day below (hours)" hint="Machine import: fewer hours between first and last punch = half day">
          <Input type="number" min={1} max={12} step={0.5} value={form.halfDayBelowHours} onChange={(e) => setForm(f => ({ ...f, halfDayBelowHours: e.target.value }))} />
        </FormField>
        <FormField label="Close forgotten timers after (hours)" hint="Shop-floor timers left running longer are stopped automatically">
          <Input type="number" min={2} max={24} step={1} value={form.timerMaxHours} onChange={(e) => setForm(f => ({ ...f, timerMaxHours: e.target.value }))} />
        </FormField>
      </div>
      {!valid && <p role="alert" className="text-sm text-destructive">Half day: 1–12 hours. Timers: 2–24 hours.</p>}
      <SaveBar saving={saving} dirty={dirty && valid} onSave={() => onSave(next)} onReset={onReset} />
    </div>
  )
}

// ── Invoicing ────────────────────────────────────────────────────────────────

export function InvoicingEditor({ value, onSave, saving, onReset }: EditorProps<InvoicingRules>) {
  const [form, setForm] = useState(value)
  useEffect(() => { setForm(value) }, [value])
  const dirty = JSON.stringify(form) !== JSON.stringify(value)
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField label="GST rate of a new invoice (%)" hint="Used when nobody picks a rate on the invoice">
          <Select value={String(form.defaultGstRate)} onValueChange={(v) => setForm(f => ({ ...f, defaultGstRate: Number(v) }))}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{[0, 5, 12, 18, 28].map(r => <SelectItem key={r} value={String(r)}>{r}%</SelectItem>)}</SelectContent>
          </Select>
        </FormField>
        <FormField label="E-invoice" hint="Required from ₹5 crore yearly turnover">
          <Select value={form.einvoiceMode} onValueChange={(v) => setForm(f => ({ ...f, einvoiceMode: v as InvoicingRules['einvoiceMode'] }))}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="OFF">Not used</SelectItem>
              <SelectItem value="FILE">Used — download the JSON, upload on the GST portal</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      </div>
      <SaveBar saving={saving} dirty={dirty} onSave={() => onSave(form)} onReset={onReset} />
    </div>
  )
}

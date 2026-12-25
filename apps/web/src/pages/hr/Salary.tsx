// HR → Salary. "Month": calculate the month's salary from attendance, overtime and approved incentives, type in
// advances / deductions, then make it final (locks it) and print the register and payslips. "Pay settings": each
// person's wage, overtime rate, PF and ESI. Everything here is pay data: it needs the personal-data right.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Calculator, Lock, Printer, Wallet } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { hrApi } from '@/lib/api'
import { formatCurrency, formatDateTime } from '@/lib/utils'
import { serverMessage } from '@/lib/gstNotes'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const n = (v: unknown) => Number(v) || 0

export interface SalaryLine {
  id: string; employeeId: string; wageType: 'MONTHLY' | 'DAILY'; wageAmount: string; daysInMonth: number; paidDays: string; daysWorked: string; absentDays: string
  otHours: string; otRate: string; basicEarned: string; otAmount: string; incentive: string; otherAddition: string; gross: string
  pf: string; esi: string; advance: string; otherDeduction: string; netPay: string; notes: string | null
  employee: { code: string; name: string; department: string | null; designation: string | null; bankAccount: string | null; ifsc: string | null; shiftName: string | null }
}
export interface SalaryRun { id: string; month: number; year: number; status: 'DRAFT' | 'FINAL'; totalGross: string; totalNet: string; calculatedAt: string; finalizedAt: string | null; lines: SalaryLine[] }

export default function Salary() {
  const { can } = usePermissions()
  const [tab, setTab] = useState('month')
  if (!can('hr.pii')) {
    return (
      <div className="space-y-6">
        <PageHeader title="Salary" breadcrumbs={[{ label: 'HR' }, { label: 'Salary' }]} />
        <p className="text-sm text-muted-foreground">Salary is pay data. Ask an admin for the "See personal data" right (Admin → Roles & Permissions).</p>
      </div>
    )
  }
  return (
    <div className="space-y-6">
      <Tabs value={tab} onValueChange={setTab}>
      <PageHeader title="Salary" description="Monthly salary from attendance, overtime and incentives — with PF, ESI, advances and payslips" breadcrumbs={[{ label: 'HR' }, { label: 'Salary' }]}
        tabs={<TabsList>
        <TabsTrigger value="month">Month</TabsTrigger>
        <TabsTrigger value="pay">Pay settings</TabsTrigger>
        </TabsList>}
      />

        <TabsContent value="month" className="mt-4"><MonthRun onPaySettings={() => setTab('pay')} /></TabsContent>
        <TabsContent value="pay" className="mt-4"><PaySettings /></TabsContent>
      </Tabs>
    </div>
  )
}

function MonthRun({ onPaySettings }: { onPaySettings: () => void }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { can, canEdit } = usePermissions()
  const now = new Date()
  // Salary is usually made for the month just ended
  const [month, setMonth] = useState(String(now.getMonth() === 0 ? 12 : now.getMonth()))
  const [year, setYear] = useState(String(now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear()))
  const [confirmFinal, setConfirmFinal] = useState(false)
  const [edits, setEdits] = useState<Record<string, { advance: string; otherDeduction: string; otherAddition: string; notes: string }>>({})

  const runs = useQuery<{ id: string; month: number; year: number; status: string }[]>({ queryKey: ['salary-runs'], queryFn: () => hrApi.getSalaryRuns() })
  const runId = runs.data?.find(r => r.month === Number(month) && r.year === Number(year))?.id
  const run = useQuery<SalaryRun>({ queryKey: ['salary-run', runId], enabled: !!runId, queryFn: () => hrApi.getSalaryRun(runId as string) })
  const draft = run.data?.status === 'DRAFT'
  const editable = canEdit('hr') && (!run.data || draft)

  const refresh = () => { qc.invalidateQueries({ queryKey: ['salary-runs'] }); qc.invalidateQueries({ queryKey: ['salary-run'] }) }
  const calc = useMutation({
    mutationFn: () => hrApi.calculateSalary(Number(month), Number(year)),
    onSuccess: (r: { people: number }) => { setEdits({}); refresh(); toast({ title: r.people ? `Salary worked out for ${r.people} people` : 'Nobody has pay set yet', description: r.people ? undefined : 'Set wages on the Pay settings tab first.' }) },
    onError: (e) => toast({ title: 'Not calculated', description: serverMessage(e), variant: 'destructive' }),
  })
  const saveLine = useMutation({
    mutationFn: (l: SalaryLine) => hrApi.updateSalaryLine(runId as string, l.id, edits[l.id]),
    onSuccess: (_r, l) => { setEdits(e => { const c = { ...e }; delete c[l.id]; return c }); refresh(); toast({ title: `${l.employee.name}: saved` }) },
    onError: (e) => toast({ title: 'Not saved', description: serverMessage(e), variant: 'destructive' }),
  })
  const finalize = useMutation({
    mutationFn: () => hrApi.finalizeSalary(runId as string),
    onSuccess: () => { setConfirmFinal(false); refresh(); toast({ title: `Salary of ${MONTHS[Number(month) - 1]} ${year} is final` }) },
    onError: (e) => { setConfirmFinal(false); toast({ title: 'Not final', description: serverMessage(e), variant: 'destructive' }) },
  })
  const editOf = (l: SalaryLine) => edits[l.id] ?? { advance: String(n(l.advance) || ''), otherDeduction: String(n(l.otherDeduction) || ''), otherAddition: String(n(l.otherAddition) || ''), notes: l.notes ?? '' }
  const setEdit = (l: SalaryLine, patch: Partial<ReturnType<typeof editOf>>) => setEdits(e => ({ ...e, [l.id]: { ...editOf(l), ...patch } }))
  const years = Array.from({ length: 4 }, (_, i) => now.getFullYear() - 2 + i)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1"><Label>Month</Label>
          <Select value={month} onValueChange={(v) => { setMonth(v); setEdits({}) }}>
            <SelectTrigger className="w-36" aria-label="Month"><SelectValue /></SelectTrigger>
            <SelectContent>{MONTHS.map((m, i) => <SelectItem key={m} value={String(i + 1)}>{m}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1"><Label>Year</Label>
          <Select value={year} onValueChange={(v) => { setYear(v); setEdits({}) }}>
            <SelectTrigger className="w-24" aria-label="Year"><SelectValue /></SelectTrigger>
            <SelectContent>{years.map(y => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          {editable && <Button variant={run.data ? 'outline' : 'default'} onClick={() => calc.mutate()} disabled={calc.isPending}><Calculator className="mr-2 h-4 w-4" />{calc.isPending ? 'Working out…' : run.data ? 'Recalculate' : 'Calculate'}</Button>}
          {run.data && run.data.lines.length > 0 && <Button variant="outline" onClick={() => navigate(`/hr/salary/${run.data?.id}/print`)}><Printer className="mr-2 h-4 w-4" />Register & payslips</Button>}
          {draft && can('hr.approve') && <Button disabled={!run.data?.lines.length} title={run.data?.lines.length ? undefined : 'Nobody in this month yet'} onClick={() => setConfirmFinal(true)}><Lock className="mr-2 h-4 w-4" />Make final</Button>}
        </div>
      </div>
      {(runs.isLoading || run.isLoading) && <MachineLoader label="Loading salary…" size="sm" />}
      {(runs.error || run.error) && <p role="alert" className="text-sm text-destructive">Could not load the salary. <Button variant="link" className="h-auto p-0" onClick={() => { void runs.refetch(); void run.refetch() }}>Try again</Button></p>}
      {!runs.isLoading && !runId && <p className="py-8 text-center text-sm text-muted-foreground">No salary for {MONTHS[Number(month) - 1]} {year} yet.{editable ? ' Press "Calculate" — it takes the attendance register of the month.' : ''}</p>}
      {run.data && (
        <>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
            <StatusBadge status={run.data.status === 'FINAL' ? 'COMPLETED' : 'DRAFT'} />
            <span>Gross <b>{formatCurrency(n(run.data.totalGross))}</b></span>
            <span>Net pay <b>{formatCurrency(n(run.data.totalNet))}</b></span>
            <span className="text-muted-foreground">Worked out {formatDateTime(run.data.calculatedAt)}{run.data.finalizedAt ? ` · final ${formatDateTime(run.data.finalizedAt)}` : ''}</span>
          </div>
          {!run.data.lines.length ? (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed bg-card px-6 py-12 text-center">
              <Wallet className="h-8 w-8 text-muted-foreground" />
              <div>
                <p className="font-medium">Nobody in this month's salary yet</p>
                <p className="mt-1 text-sm text-muted-foreground">Set each person's wage in Pay settings, then press Recalculate.</p>
              </div>
              <Button variant="outline" onClick={onPaySettings}>Open Pay settings</Button>
            </div>
          ) : (
          <Card>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full min-w-[900px] text-sm">
                <thead>
                  <tr className="border-b bg-muted text-left text-xs font-semibold text-foreground/70">
                    <th className="p-2">Employee</th><th className="p-2 text-right">Paid days</th><th className="p-2 text-right">Earnings</th>
                    <th className="p-2">Other +</th><th className="p-2 text-right">Gross</th><th className="p-2 text-right">PF / ESI</th>
                    <th className="p-2">Advance</th><th className="p-2">Other −</th><th className="p-2 text-right">Net pay</th><th className="p-2" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {run.data.lines.map(l => {
                    const e = editOf(l)
                    const dirty = !!edits[l.id]
                    const cell = (k: 'otherAddition' | 'advance' | 'otherDeduction', label: string) => draft && editable
                      ? <Input type="number" min={0} step="1" className="h-8 w-20" value={e[k]} placeholder="0" onChange={(ev) => setEdit(l, { [k]: ev.target.value })} aria-label={`${label} of ${l.employee.name}`} />
                      : <span className="tabular-nums">{formatCurrency(n(l[k]))}</span>
                    return (
                      <tr key={l.id} className={dirty ? 'bg-amber-50/60 dark:bg-amber-950/20' : undefined}>
                        <td className="p-2"><p className="font-medium">{l.employee.name}</p><p className="text-xs text-muted-foreground">{l.employee.code} · {l.wageType === 'MONTHLY' ? `${formatCurrency(n(l.wageAmount))}/month` : `${formatCurrency(n(l.wageAmount))}/day`}</p></td>
                        <td className="p-2 text-right tabular-nums">{n(l.paidDays)}<span className="block text-xs text-muted-foreground">of {l.daysInMonth}{n(l.absentDays) ? ` · ${n(l.absentDays)} absent` : ''}</span></td>
                        <td className="p-2 text-right tabular-nums">{formatCurrency(n(l.basicEarned))}
                          {n(l.otAmount) > 0 && <span className="block text-xs text-muted-foreground">+ OT {formatCurrency(n(l.otAmount))} ({n(l.otHours)} h)</span>}
                          {n(l.incentive) > 0 && <span className="block text-xs text-muted-foreground">+ incentive {formatCurrency(n(l.incentive))}</span>}</td>
                        <td className="p-2">{cell('otherAddition', 'Other addition')}</td>
                        <td className="p-2 text-right font-medium tabular-nums">{formatCurrency(n(l.gross))}</td>
                        <td className="p-2 text-right tabular-nums">{n(l.pf) ? <>PF {formatCurrency(n(l.pf))}</> : '—'}{n(l.esi) > 0 && <span className="block text-xs text-muted-foreground">ESI {formatCurrency(n(l.esi))}</span>}</td>
                        <td className="p-2">{cell('advance', 'Advance')}</td>
                        <td className="p-2">{cell('otherDeduction', 'Other deduction')}</td>
                        <td className="p-2 text-right font-semibold tabular-nums">{formatCurrency(n(l.netPay))}</td>
                        <td className="p-2">{dirty && <Button size="sm" onClick={() => saveLine.mutate(l)} disabled={saveLine.isPending}>Save</Button>}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>
          )}

          <p className="text-xs text-muted-foreground">
            Monthly staff are paid for days worked + leave + week offs + holidays; daily-wage staff for days worked. Overtime at each person's own rate (Pay settings),
            else the plain hourly rate. PF 12 % of earned basic (up to ₹15 000); ESI 0.75 % of gross for wages up to ₹21 000. Recalculating keeps the typed amounts.
          </p>
        </>
      )}
      <ConfirmDialog
        open={confirmFinal}
        onOpenChange={setConfirmFinal}
        title={`Make ${MONTHS[Number(month) - 1]} ${year} final?`}
        description="It is worked out once more from the attendance, then locked: no recalculation or change after this."
        confirmLabel="Make final"
        variant="default"
        isLoading={finalize.isPending}
        onConfirm={() => finalize.mutate()}
      />
    </div>
  )
}

interface PayRow { employeeId: string; code: string; name: string; department: string | null; wageType: 'MONTHLY' | 'DAILY' | null; wageAmount: string | null; otRatePerHour: string | null; pfApplicable: boolean | null; esiApplicable: boolean | null }
interface PayDraft { wageType: 'MONTHLY' | 'DAILY'; wageAmount: string; otRatePerHour: string; pfApplicable: boolean; esiApplicable: boolean }

/**
 * Pay settings: each person's pay — per month or per day, the wage, overtime rate, PF / ESI. People without pay are
 * listed first and left out of the salary run until set. Change any rows, then Save on the row or Save all.
 * The hourly hint uses the salary run's rule: monthly wage ÷ days in this month ÷ 8 h (daily wage ÷ 8 h).
 */
function PaySettings() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { canEdit } = usePermissions()
  const editable = canEdit('hr/employees')
  const [drafts, setDrafts] = useState<Record<string, PayDraft>>({})
  const [search, setSearch] = useState('')
  const { data, isLoading, error, refetch } = useQuery<PayRow[]>({ queryKey: ['pay-settings'], queryFn: () => hrApi.getPaySettings() })
  const draftOf = (r: PayRow): PayDraft => drafts[r.employeeId] ?? {
    wageType: r.wageType ?? 'MONTHLY', wageAmount: r.wageAmount ? String(n(r.wageAmount)) : '', otRatePerHour: r.otRatePerHour ? String(n(r.otRatePerHour)) : '',
    pfApplicable: r.pfApplicable ?? false, esiApplicable: r.esiApplicable ?? false,
  }
  const set = (r: PayRow, patch: Partial<PayDraft>) => setDrafts(d => ({ ...d, [r.employeeId]: { ...draftOf(r), ...patch } }))
  const undo = (id: string) => setDrafts(d => { const c = { ...d }; delete c[id]; return c })
  const save = useMutation({
    mutationFn: async (rows: PayRow[]) => {
      for (const r of rows) {
        const d = drafts[r.employeeId]
        if (!(n(d.wageAmount) > 0)) throw new Error(`${r.name}: enter the wage`)
        await hrApi.savePay(r.employeeId, { ...d, wageAmount: n(d.wageAmount), otRatePerHour: d.otRatePerHour ? n(d.otRatePerHour) : null })
        undo(r.employeeId)
      }
      return rows
    },
    onSuccess: (rows) => {
      qc.invalidateQueries({ queryKey: ['pay-settings'] })
      toast({ title: rows.length === 1 ? `${rows[0].name}: pay saved` : `Pay saved for ${rows.length} people`, description: 'Used from the next salary calculation.' })
    },
    onError: (e) => { qc.invalidateQueries({ queryKey: ['pay-settings'] }); toast({ title: 'Not saved', description: serverMessage(e), variant: 'destructive' }) },
  })
  if (isLoading) return <MachineLoader label="Loading pay settings…" size="sm" />
  if (error) return <p role="alert" className="text-sm text-destructive">Could not load pay settings. <Button variant="link" className="h-auto p-0" onClick={() => { void refetch() }}>Try again</Button></p>
  if (!data?.length) return <p className="py-8 text-center text-sm text-muted-foreground">No employees yet. Add them in HR → Employees.</p>

  const now = new Date()
  const daysThisMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const missing = data.filter(r => !r.wageType).length
  const q = search.trim().toLowerCase()
  // No pay first, then by name
  const rows = data.filter(r => !q || `${r.name} ${r.code} ${r.department ?? ''}`.toLowerCase().includes(q))
    .sort((a, b) => Number(!!a.wageType) - Number(!!b.wageType) || a.name.localeCompare(b.name))
  const dirtyRows = data.filter(r => drafts[r.employeeId])
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Input className="h-9 w-64" placeholder="Search name, ID or department…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search employees" />
        <p className="text-sm text-muted-foreground">
          {data.length} {data.length === 1 ? 'person' : 'people'}
          {missing > 0 && <> · <span className="font-medium text-amber-700">{missing} without pay</span> (left out of the salary run)</>}
        </p>
        {editable && dirtyRows.length > 0 && (
          <div className="ml-auto flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setDrafts({})}>Undo all</Button>
            <Button size="sm" disabled={save.isPending} onClick={() => save.mutate(dirtyRows)}>{save.isPending ? 'Saving…' : `Save all changes (${dirtyRows.length})`}</Button>
          </div>
        )}
      </div>
      <Card>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full min-w-[900px] text-sm">
            <thead><tr className="border-b bg-muted text-left text-xs font-semibold text-foreground/70">
              <th className="px-3 py-2.5">Employee</th><th className="px-3 py-2.5">Paid</th><th className="px-3 py-2.5">Wage</th>
              <th className="px-3 py-2.5" title="Your rate for each overtime hour; change it any time">Overtime pay ₹ / hour</th>
              <th className="px-3 py-2.5 text-center">PF</th><th className="px-3 py-2.5 text-center">ESI</th><th className="px-3 py-2.5" />
            </tr></thead>
            <tbody className="divide-y">
              {rows.map(r => {
                const d = draftOf(r)
                const dirty = !!drafts[r.employeeId]
                const wage = n(d.wageAmount)
                const hourly = wage > 0 ? (d.wageType === 'MONTHLY' ? wage / daysThisMonth / 8 : wage / 8) : 0
                const bad = dirty && !(wage > 0)
                return (
                  <tr key={r.employeeId} className={dirty ? 'bg-amber-50/60 dark:bg-amber-950/20' : undefined}>
                    <td className="px-3 py-2">
                      <button type="button" className="text-left font-medium text-primary hover:underline" onClick={() => navigate(`/hr/employees/${r.employeeId}`)}>{r.name}</button>
                      <p className="text-xs text-muted-foreground">{r.code}{r.department ? ` · ${r.department}` : ''}</p>
                      {!r.wageType && <span className="mt-0.5 inline-block rounded border border-amber-300 bg-amber-50 px-1.5 text-[11px] font-medium text-amber-800">No pay set</span>}
                    </td>
                    <td className="px-3 py-2">
                      <Select value={d.wageType} disabled={!editable} onValueChange={(v) => set(r, { wageType: v as PayDraft['wageType'] })}>
                        <SelectTrigger className="h-9 w-32" aria-label={`Paid by, ${r.name}`}><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="MONTHLY">Per month</SelectItem><SelectItem value="DAILY">Per day</SelectItem></SelectContent>
                      </Select>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-muted-foreground">₹</span>
                        <Input type="number" min={0} step="1" className={`h-9 w-28 ${bad ? 'border-destructive' : ''}`} disabled={!editable} value={d.wageAmount} placeholder="0"
                          onChange={(e) => set(r, { wageAmount: e.target.value })} aria-label={`Wage of ${r.name}`} aria-invalid={bad || undefined} />
                        <span className="text-xs text-muted-foreground">{d.wageType === 'MONTHLY' ? '/ month' : '/ day'}</span>
                      </div>
                      <p className={`mt-0.5 min-h-4 text-[11px] ${bad ? 'text-destructive' : 'text-muted-foreground'}`}>
                        {bad ? 'Enter the wage' : hourly ? `≈ ${formatCurrency(hourly)} / hour` : ''}
                      </p>
                    </td>
                    <td className="px-3 py-2">
                      <Input type="number" min={0} step="0.5" className="h-9 w-32" disabled={!editable} value={d.otRatePerHour}
                        placeholder="Your rate" onChange={(e) => set(r, { otRatePerHour: e.target.value })} aria-label={`Overtime rate of ${r.name}`} />
                      <p className="mt-0.5 min-h-4 text-[11px] text-muted-foreground">
                        {d.otRatePerHour ? `Paid ${formatCurrency(n(d.otRatePerHour))} per OT hour` : hourly ? `Not set: paid the hourly ${formatCurrency(hourly)}` : ''}
                      </p>
                    </td>
                    <td className="px-3 py-2 text-center"><Checkbox checked={d.pfApplicable} disabled={!editable} onCheckedChange={(v) => set(r, { pfApplicable: v === true })} aria-label={`PF for ${r.name}`} /></td>
                    <td className="px-3 py-2 text-center"><Checkbox checked={d.esiApplicable} disabled={!editable} onCheckedChange={(v) => set(r, { esiApplicable: v === true })} aria-label={`ESI for ${r.name}`} /></td>
                    <td className="px-3 py-2 text-right">
                      {editable && (
                        <div className="flex justify-end gap-1">
                          {dirty && <Button variant="ghost" size="sm" onClick={() => undo(r.employeeId)}>Undo</Button>}
                          <Button size="sm" variant={dirty ? 'default' : 'outline'} disabled={!dirty || bad || save.isPending} onClick={() => save.mutate([r])}>Save</Button>
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
              {!rows.length && <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">Nobody matches “{search}”.</td></tr>}
            </tbody>
          </table>
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">Hourly ≈ monthly wage ÷ days in the month ÷ 8 h (daily wage ÷ 8 h). Overtime: type your own ₹ per hour for each person and change it any time; left empty it is paid at the plain hourly rate (not doubled; a company can set its own multiplier in Company rules → Salary). Changes apply when the month is calculated (press Recalculate for a month already calculated). Pay can also be set from each employee's profile → Salary.</p>
    </div>
  )
}

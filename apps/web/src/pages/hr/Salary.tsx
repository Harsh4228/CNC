// HR → Salary. "Month": calculate the month's salary from attendance, overtime and approved incentives, type in
// advances / deductions, then make it final (locks it) and print the register and payslips. "Pay settings": each
// person's wage, overtime rate, PF and ESI. Everything here is pay data: it needs the personal-data right.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Calculator, Lock, Printer } from 'lucide-react'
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
      <PageHeader title="Salary" description="Monthly salary from attendance, overtime and incentives — with PF, ESI, advances and payslips" breadcrumbs={[{ label: 'HR' }, { label: 'Salary' }]} />
      <Tabs defaultValue="month">
        <TabsList>
          <TabsTrigger value="month">Month</TabsTrigger>
          <TabsTrigger value="pay">Pay settings</TabsTrigger>
        </TabsList>
        <TabsContent value="month" className="mt-4"><MonthRun /></TabsContent>
        <TabsContent value="pay" className="mt-4"><PaySettings /></TabsContent>
      </Tabs>
    </div>
  )
}

function MonthRun() {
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
          {run.data && <Button variant="outline" onClick={() => navigate(`/hr/salary/${run.data?.id}/print`)}><Printer className="mr-2 h-4 w-4" />Register & payslips</Button>}
          {draft && can('hr.approve') && <Button onClick={() => setConfirmFinal(true)}><Lock className="mr-2 h-4 w-4" />Make final</Button>}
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
          <Card>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full min-w-[1100px] text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="p-2">Employee</th><th className="p-2 text-right">Paid days</th><th className="p-2 text-right">Earned</th><th className="p-2 text-right">OT</th>
                    <th className="p-2 text-right">Incentive</th><th className="p-2">Other +</th><th className="p-2 text-right">Gross</th><th className="p-2 text-right">PF</th>
                    <th className="p-2 text-right">ESI</th><th className="p-2">Advance</th><th className="p-2">Other −</th><th className="p-2 text-right">Net pay</th><th className="p-2" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {run.data.lines.map(l => {
                    const e = editOf(l)
                    const dirty = !!edits[l.id]
                    const cell = (k: 'otherAddition' | 'advance' | 'otherDeduction', label: string) => draft && editable
                      ? <Input type="number" min={0} step="1" className="h-8 w-24" value={e[k]} placeholder="0" onChange={(ev) => setEdit(l, { [k]: ev.target.value })} aria-label={`${label} of ${l.employee.name}`} />
                      : <span className="tabular-nums">{formatCurrency(n(l[k]))}</span>
                    return (
                      <tr key={l.id} className={dirty ? 'bg-amber-50/60 dark:bg-amber-950/20' : undefined}>
                        <td className="p-2"><p className="font-medium">{l.employee.name}</p><p className="text-xs text-muted-foreground">{l.employee.code} · {l.wageType === 'MONTHLY' ? `${formatCurrency(n(l.wageAmount))}/month` : `${formatCurrency(n(l.wageAmount))}/day`}</p></td>
                        <td className="p-2 text-right tabular-nums">{n(l.paidDays)}<span className="block text-xs text-muted-foreground">of {l.daysInMonth}{n(l.absentDays) ? ` · ${n(l.absentDays)} absent` : ''}</span></td>
                        <td className="p-2 text-right tabular-nums">{formatCurrency(n(l.basicEarned))}</td>
                        <td className="p-2 text-right tabular-nums">{n(l.otAmount) ? <>{formatCurrency(n(l.otAmount))}<span className="block text-xs text-muted-foreground">{n(l.otHours)} h</span></> : '—'}</td>
                        <td className="p-2 text-right tabular-nums">{n(l.incentive) ? formatCurrency(n(l.incentive)) : '—'}</td>
                        <td className="p-2">{cell('otherAddition', 'Other addition')}</td>
                        <td className="p-2 text-right font-medium tabular-nums">{formatCurrency(n(l.gross))}</td>
                        <td className="p-2 text-right tabular-nums">{n(l.pf) ? formatCurrency(n(l.pf)) : '—'}</td>
                        <td className="p-2 text-right tabular-nums">{n(l.esi) ? formatCurrency(n(l.esi)) : '—'}</td>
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
          {!run.data.lines.length && <p className="text-sm text-muted-foreground">Nobody in this run: set wages on the Pay settings tab, then recalculate.</p>}
          <p className="text-xs text-muted-foreground">
            Monthly staff are paid for days worked + leave + week offs + holidays; daily-wage staff for days worked. Overtime at the set rate, else twice
            the ordinary hourly rate. PF 12 % of earned basic (up to ₹15 000); ESI 0.75 % of gross for wages up to ₹21 000. Recalculating keeps the typed amounts.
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

function PaySettings() {
  const qc = useQueryClient()
  const { canEdit } = usePermissions()
  const editable = canEdit('hr/employees')
  const [drafts, setDrafts] = useState<Record<string, PayDraft>>({})
  const { data, isLoading, error, refetch } = useQuery<PayRow[]>({ queryKey: ['pay-settings'], queryFn: () => hrApi.getPaySettings() })
  const draftOf = (r: PayRow): PayDraft => drafts[r.employeeId] ?? {
    wageType: r.wageType ?? 'MONTHLY', wageAmount: r.wageAmount ? String(n(r.wageAmount)) : '', otRatePerHour: r.otRatePerHour ? String(n(r.otRatePerHour)) : '',
    pfApplicable: r.pfApplicable ?? false, esiApplicable: r.esiApplicable ?? false,
  }
  const set = (r: PayRow, patch: Partial<PayDraft>) => setDrafts(d => ({ ...d, [r.employeeId]: { ...draftOf(r), ...patch } }))
  const save = useMutation({
    mutationFn: (r: PayRow) => hrApi.savePay(r.employeeId, { ...drafts[r.employeeId], otRatePerHour: drafts[r.employeeId].otRatePerHour || null }),
    onSuccess: (_x, r) => { setDrafts(d => { const c = { ...d }; delete c[r.employeeId]; return c }); qc.invalidateQueries({ queryKey: ['pay-settings'] }); toast({ title: `${r.name}: pay saved` }) },
    onError: (e) => toast({ title: 'Not saved', description: serverMessage(e), variant: 'destructive' }),
  })
  if (isLoading) return <MachineLoader label="Loading pay settings…" size="sm" />
  if (error) return <p role="alert" className="text-sm text-destructive">Could not load pay settings. <Button variant="link" className="h-auto p-0" onClick={() => { void refetch() }}>Try again</Button></p>
  if (!data?.length) return <p className="py-8 text-center text-sm text-muted-foreground">No employees yet. Add them in HR → Employees.</p>
  return (
    <Card>
      <CardContent className="overflow-x-auto p-0">
        <table className="w-full min-w-[860px] text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="p-2">Employee</th><th className="p-2">Paid</th><th className="p-2">Wage (₹)</th><th className="p-2">OT ₹/hour</th><th className="p-2">PF</th><th className="p-2">ESI</th><th className="p-2" /></tr></thead>
          <tbody className="divide-y">
            {data.map(r => {
              const d = draftOf(r)
              const dirty = !!drafts[r.employeeId]
              return (
                <tr key={r.employeeId} className={dirty ? 'bg-amber-50/60 dark:bg-amber-950/20' : undefined}>
                  <td className="p-2"><p className="font-medium">{r.name}</p><p className="text-xs text-muted-foreground">{r.code}{r.department ? ` · ${r.department}` : ''}{!r.wageType ? ' · no pay set' : ''}</p></td>
                  <td className="p-2">
                    <Select value={d.wageType} disabled={!editable} onValueChange={(v) => set(r, { wageType: v as PayDraft['wageType'] })}>
                      <SelectTrigger className="h-9 w-32" aria-label={`Paid by, ${r.name}`}><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="MONTHLY">Per month</SelectItem><SelectItem value="DAILY">Per day</SelectItem></SelectContent>
                    </Select>
                  </td>
                  <td className="p-2"><Input type="number" min={0} step="1" className="h-9 w-28" disabled={!editable} value={d.wageAmount} onChange={(e) => set(r, { wageAmount: e.target.value })} aria-label={`Wage of ${r.name}`} /></td>
                  <td className="p-2"><Input type="number" min={0} step="0.5" className="h-9 w-24" disabled={!editable} value={d.otRatePerHour} placeholder="2× rate" onChange={(e) => set(r, { otRatePerHour: e.target.value })} aria-label={`Overtime rate of ${r.name}`} /></td>
                  <td className="p-2"><Checkbox checked={d.pfApplicable} disabled={!editable} onCheckedChange={(v) => set(r, { pfApplicable: v === true })} aria-label={`PF for ${r.name}`} /></td>
                  <td className="p-2"><Checkbox checked={d.esiApplicable} disabled={!editable} onCheckedChange={(v) => set(r, { esiApplicable: v === true })} aria-label={`ESI for ${r.name}`} /></td>
                  <td className="p-2">{dirty && <Button size="sm" onClick={() => save.mutate(r)} disabled={save.isPending || !(n(d.wageAmount) > 0)}>Save</Button>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </CardContent>
    </Card>
  )
}

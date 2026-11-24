// Salary register and payslips of one month (HR → Salary → Register & payslips): the register on the first page,
// then one payslip per person, each on its own page.
import { useEffect } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Printer } from 'lucide-react'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { inWords } from '@/lib/amountInWords'
import { hrApi } from '@/lib/api'
import type { SalaryLine, SalaryRun } from './Salary'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const inr = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const m = (v: unknown) => inr.format(Number(v) || 0)
const n = (v: unknown) => Number(v) || 0

type PrintRun = SalaryRun & { company: { name: string | null; address: string | null } }

export default function SalaryPrint() {
  const { id = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { data: run, isLoading, error } = useQuery<PrintRun>({ queryKey: ['salary-run', id], queryFn: () => hrApi.getSalaryRun(id) })
  const period = run ? `${MONTHS[run.month - 1]} ${run.year}` : ''
  useEffect(() => { if (run) document.title = `Salary ${period}` }, [run, period])
  if (isLoading) return <MachineLoader label="Loading salary…" />
  if (error || !run) return <div className="p-10 text-center text-destructive">Unable to load the salary.</div>
  const total = (k: keyof SalaryLine) => run.lines.reduce((s, l) => s + n(l[k]), 0)
  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <style>{'@page { size: A4 landscape; margin: 10mm; } @media print { .no-print { display: none !important; } .page { break-after: page; } }'}</style>
      <div className="no-print mx-auto mb-4 flex max-w-6xl justify-between gap-2 px-4">
        <Button variant="outline" onClick={() => navigate('/hr/salary')}><ArrowLeft className="mr-2 h-4 w-4" />Back</Button>
        <Button onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" />Print / Save PDF</Button>
      </div>
      {run.status === 'DRAFT' && <p className="no-print mx-auto mb-4 max-w-6xl rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">This month is still a draft: make it final before paying.</p>}

      <article className="page mx-auto mb-6 max-w-6xl bg-white p-6 text-xs text-slate-900 shadow print:max-w-none print:p-0 print:shadow-none">
        <h1 className="text-base font-bold">{run.company.name} — Salary register, {period}{run.status === 'DRAFT' ? ' (DRAFT)' : ''}</h1>
        <div className="overflow-x-auto">
          <table className="mt-3 w-full border-collapse">
            <thead><tr className="border-y-2 border-slate-800 text-left">
              <th className="py-1 pr-2">#</th><th className="py-1 pr-2">Employee</th><th className="py-1 pr-2 text-right">Paid days</th><th className="py-1 pr-2 text-right">Earned</th>
              <th className="py-1 pr-2 text-right">OT</th><th className="py-1 pr-2 text-right">Incentive</th><th className="py-1 pr-2 text-right">Other +</th><th className="py-1 pr-2 text-right">Gross</th>
              <th className="py-1 pr-2 text-right">PF</th><th className="py-1 pr-2 text-right">ESI</th><th className="py-1 pr-2 text-right">Advance</th><th className="py-1 pr-2 text-right">Other −</th>
              <th className="py-1 pr-2 text-right">Net pay</th><th className="py-1">Bank</th>
            </tr></thead>
            <tbody>
              {run.lines.map((l, i) => (
                <tr key={l.id} className="border-b">
                  <td className="py-1 pr-2">{i + 1}</td><td className="py-1 pr-2">{l.employee.name} <span className="text-slate-500">{l.employee.code}</span></td>
                  <td className="py-1 pr-2 text-right">{n(l.paidDays)}</td><td className="py-1 pr-2 text-right">{m(l.basicEarned)}</td><td className="py-1 pr-2 text-right">{m(l.otAmount)}</td>
                  <td className="py-1 pr-2 text-right">{m(l.incentive)}</td><td className="py-1 pr-2 text-right">{m(l.otherAddition)}</td><td className="py-1 pr-2 text-right font-semibold">{m(l.gross)}</td>
                  <td className="py-1 pr-2 text-right">{m(l.pf)}</td><td className="py-1 pr-2 text-right">{m(l.esi)}</td><td className="py-1 pr-2 text-right">{m(l.advance)}</td>
                  <td className="py-1 pr-2 text-right">{m(l.otherDeduction)}</td><td className="py-1 pr-2 text-right font-bold">{m(l.netPay)}</td>
                  <td className="py-1">{l.employee.bankAccount ? `${l.employee.bankAccount} ${l.employee.ifsc ?? ''}` : 'Cash'}</td>
                </tr>
              ))}
              <tr className="border-t-2 border-slate-800 font-bold">
                <td /><td className="py-1">Total ({run.lines.length})</td><td />
                {(['basicEarned', 'otAmount', 'incentive', 'otherAddition', 'gross', 'pf', 'esi', 'advance', 'otherDeduction', 'netPay'] as const).map(k => <td key={k} className="py-1 pr-2 text-right">{m(total(k))}</td>)}
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      </article>

      {run.lines.map(l => (
        <article key={l.id} className="page mx-auto mb-6 max-w-3xl bg-white p-6 text-sm text-slate-900 shadow print:max-w-none print:p-0 print:shadow-none">
          <header className="border-b-2 border-slate-800 pb-2">
            <h2 className="text-base font-bold">{run.company.name}</h2>
            {run.company.address && <p className="whitespace-pre-line text-xs">{run.company.address}</p>}
            <p className="mt-1 font-semibold">Payslip — {period}{run.status === 'DRAFT' ? ' (DRAFT)' : ''}</p>
          </header>
          <section className="grid grid-cols-2 gap-2 border-b py-2 text-xs">
            <p><b>Name:</b> {l.employee.name}</p><p><b>Employee ID:</b> {l.employee.code}</p>
            <p><b>Designation:</b> {l.employee.designation ?? '—'}</p><p><b>Department:</b> {l.employee.department ?? '—'}</p>
            <p><b>Paid days:</b> {n(l.paidDays)} of {l.daysInMonth}{n(l.absentDays) ? ` (absent ${n(l.absentDays)})` : ''}</p>
            <p><b>Wage:</b> ₹{m(l.wageAmount)} {l.wageType === 'MONTHLY' ? 'per month' : 'per day'}</p>
            <p><b>Bank:</b> {l.employee.bankAccount ? `${l.employee.bankAccount} · ${l.employee.ifsc ?? ''}` : 'Cash'}</p>
          </section>
          <section className="grid grid-cols-1 gap-4 py-2 text-xs sm:grid-cols-2 print:grid-cols-2">
            <table className="w-full"><tbody>
              <tr className="border-b font-semibold"><td>Earnings</td><td className="text-right">₹</td></tr>
              <tr><td>Wages earned</td><td className="text-right">{m(l.basicEarned)}</td></tr>
              <tr><td>Overtime ({n(l.otHours)} h × ₹{m(l.otRate)})</td><td className="text-right">{m(l.otAmount)}</td></tr>
              <tr><td>Production incentive</td><td className="text-right">{m(l.incentive)}</td></tr>
              <tr><td>Other</td><td className="text-right">{m(l.otherAddition)}</td></tr>
              <tr className="border-t font-semibold"><td>Gross</td><td className="text-right">{m(l.gross)}</td></tr>
            </tbody></table>
            <table className="w-full"><tbody>
              <tr className="border-b font-semibold"><td>Deductions</td><td className="text-right">₹</td></tr>
              <tr><td>Provident fund</td><td className="text-right">{m(l.pf)}</td></tr>
              <tr><td>ESI</td><td className="text-right">{m(l.esi)}</td></tr>
              <tr><td>Advance</td><td className="text-right">{m(l.advance)}</td></tr>
              <tr><td>Other</td><td className="text-right">{m(l.otherDeduction)}</td></tr>
              <tr className="border-t font-semibold"><td>Total</td><td className="text-right">{m(n(l.pf) + n(l.esi) + n(l.advance) + n(l.otherDeduction))}</td></tr>
            </tbody></table>
          </section>
          <p className="border-t-2 border-slate-800 pt-2 text-base font-bold">Net pay ₹{m(l.netPay)}</p>
          <p className="text-xs">{inWords(n(l.netPay))}</p>
          {l.notes && <p className="mt-1 text-xs">{l.notes}</p>}
          <footer className="mt-10 flex justify-between text-xs"><p className="border-t border-slate-400 px-6 pt-1">Employee signature</p><p className="border-t border-slate-400 px-6 pt-1">For {run.company.name}</p></footer>
        </article>
      ))}
    </div>
  )
}

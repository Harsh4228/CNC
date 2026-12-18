// Admin → AI usage: what the company's AI use cost, in ₹ billed — this month or an earlier one. AI reads drawings and
// writes plans / programs; every use costs money, so each task is counted: who, for what, how many tokens, how much.
// Only the billed ₹ is shown here (never the provider or our cost). The monthly budget, if the super admin set one, shows as a bar.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Sparkles } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { aiUsageApi } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'

const inr = (v: number, d = 2) => `₹${v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d })}`
/** 1,234,567 → "1.23 M"; 45,200 → "45.2 K" */
const tok = (v: number) => (v >= 1_000_000 ? `${(v / 1_000_000).toFixed(2)} M` : v >= 1_000 ? `${(v / 1_000).toFixed(1)} K` : String(v))
const monthName = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })

export default function AiUsage() {
  const [month, setMonth] = useState<string | undefined>(undefined)
  const { data: r, isLoading, error } = useQuery({ queryKey: ['ai-usage', month ?? 'current'], queryFn: () => aiUsageApi.report(month) })
  if (isLoading) return <MachineLoader label="Loading AI usage…" />
  if (error || !r) return <p className="p-6 text-sm text-destructive">Could not load the AI usage.</p>
  const months = Array.from(new Set([r.month, ...r.months])).sort().reverse()
  const maxDay = Math.max(...r.byDay.map((d) => d.billedInr), 0.0001)
  const pct = r.budget.limitInr ? Math.min(100, (r.budget.usedInr / r.budget.limitInr) * 100) : 0
  return (
    <div className="space-y-5">
      <PageHeader title="AI usage" description="What AI cost this month — drawing reading, process plans, NC programs. You pay only for what is used."
        breadcrumbs={[{ label: 'Admin' }, { label: 'AI usage' }]}
        actions={
          <select aria-label="Month" className="h-10 rounded-md border bg-background px-3 text-sm" value={r.month} onChange={(e) => setMonth(e.target.value)}>
            {months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
          </select>
        } />
      {!r.enabled && <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">AI is not switched on for your company. Ask the support team to enable it.</p>}

      {r.totals.unpriced > 0 && <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{r.totals.unpriced} of {r.totals.calls} AI tasks have no price yet, so their cost shows as zero. This is not a real cost of zero: ask the support team to add the price of the AI model in use.</p>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border-2 border-primary/40 bg-primary/5 p-4">
          <p className="text-sm font-medium text-muted-foreground">{r.current ? 'This month so far' : monthName(r.month)}</p>
          <p className="text-3xl font-bold tabular-nums">{inr(r.totals.billedInr)}</p>
        </div>
        <div className="rounded-xl border p-4"><p className="text-sm font-medium text-muted-foreground">AI tasks</p><p className="text-3xl font-bold tabular-nums">{r.totals.calls}</p></div>
        <div className="rounded-xl border p-4"><p className="text-sm font-medium text-muted-foreground">Read by AI</p><p className="text-3xl font-bold tabular-nums">{tok(r.totals.inputTokens)}</p><p className="text-xs text-muted-foreground">tokens in</p></div>
        <div className="rounded-xl border p-4"><p className="text-sm font-medium text-muted-foreground">Written by AI</p><p className="text-3xl font-bold tabular-nums">{tok(r.totals.outputTokens)}</p><p className="text-xs text-muted-foreground">tokens out</p></div>
      </div>

      {r.budget.limitInr != null && (
        <div className="rounded-xl border p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-medium">Monthly AI budget: {inr(r.budget.limitInr, 0)}</p>
            <p className={`text-sm font-semibold ${pct >= 90 ? 'text-red-600' : pct >= 70 ? 'text-amber-600' : 'text-emerald-700'}`}>{inr(r.budget.leftInr ?? 0)} left</p>
          </div>
          <div className="mt-2 h-3 overflow-hidden rounded-full bg-muted"><div className={`h-full ${pct >= 90 ? 'bg-red-500' : pct >= 70 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} /></div>
          <p className="mt-1 text-xs text-muted-foreground">When the budget is used up, AI tasks stop until next month or until the budget is raised.</p>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border">
          <h2 className="border-b px-4 py-2 text-sm font-semibold">By feature</h2>
          {r.byKind.length ? <table className="w-full text-sm"><tbody className="divide-y">
            {r.byKind.map((k) => <tr key={k.kind}><td className="px-4 py-2">{k.kind}</td><td className="px-4 py-2 text-right text-muted-foreground">{k.calls} task{k.calls === 1 ? '' : 's'}</td><td className="px-4 py-2 text-right font-semibold tabular-nums">{inr(k.billedInr)}</td></tr>)}
          </tbody></table> : <p className="p-4 text-sm text-muted-foreground">No AI used in this month.</p>}
        </section>
        <section className="rounded-xl border">
          <h2 className="border-b px-4 py-2 text-sm font-semibold">By person</h2>
          {r.byUser.length ? <table className="w-full text-sm"><tbody className="divide-y">
            {r.byUser.map((u, i) => <tr key={u.name + i}><td className="px-4 py-2">{u.name}</td><td className="px-4 py-2 text-right text-muted-foreground">{u.calls} task{u.calls === 1 ? '' : 's'}</td><td className="px-4 py-2 text-right font-semibold tabular-nums">{inr(u.billedInr)}</td></tr>)}
          </tbody></table> : <p className="p-4 text-sm text-muted-foreground">Nobody used AI in this month.</p>}
        </section>
      </div>

      {r.byDay.length > 0 && (
        <section className="rounded-xl border p-4">
          <h2 className="mb-3 text-sm font-semibold">Day by day</h2>
          <div className="flex h-28 items-end gap-1" role="img" aria-label="AI cost per day">
            {r.byDay.map((d) => (
              <div key={d.day} className="group relative flex h-full flex-1 flex-col justify-end" title={`${d.day}: ${inr(d.billedInr)} · ${d.calls} task${d.calls === 1 ? '' : 's'}`}>
                <div className="rounded-t bg-primary/70 group-hover:bg-primary" style={{ height: `${Math.max(4, (d.billedInr / maxDay) * 100)}%` }} />
              </div>
            ))}
          </div>
          <div className="mt-1 flex justify-between text-2xs text-muted-foreground"><span>{r.byDay[0].day.slice(8)}</span><span>{r.byDay[r.byDay.length - 1].day.slice(8)}</span></div>
        </section>
      )}

      <section className="rounded-xl border">
        <h2 className="border-b px-4 py-2 text-sm font-semibold">Recent AI tasks</h2>
        {r.recent.length ? (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead className="bg-muted/40 text-left"><tr><th className="px-4 py-2">When</th><th className="px-4 py-2">Who</th><th className="px-4 py-2">Feature</th><th className="px-4 py-2 text-right">Tokens in / out</th><th className="px-4 py-2 text-right">Cost</th></tr></thead>
            <tbody className="divide-y">
              {r.recent.map((x, i) => (
                <tr key={x.at + i}>
                  <td className="whitespace-nowrap px-4 py-2 text-muted-foreground">{formatDateTime(x.at)}</td>
                  <td className="px-4 py-2">{x.who || 'System'}</td>
                  <td className="px-4 py-2">{x.feature}<span className="block text-xs text-muted-foreground">{x.step}</span></td>
                  <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">{tok(x.inputTokens)} / {tok(x.outputTokens)}</td>
                  <td className="px-4 py-2 text-right font-semibold tabular-nums">{inr(x.billedInr, 3)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ) : <p className="p-4 text-sm text-muted-foreground">Nothing yet.</p>}
      </section>

      <p className="flex items-start gap-2 text-xs text-muted-foreground"><Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        A token is a piece of text or image the AI reads or writes (about 4 letters). Reading a drawing sends the drawing in and gets the measurements back, so a bigger drawing with more pages costs more.</p>
    </div>
  )
}

import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { platformApi } from '@/lib/platformApi'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { fmtDate } from './shared'

export default function Overview() {
  const stats = useQuery({ queryKey: ['platform', 'stats'], queryFn: platformApi.stats })
  const pending = useQuery({ queryKey: ['platform', 'tenants', 'PENDING', ''], queryFn: () => platformApi.tenants({ status: 'PENDING' }) })
  const s = stats.data?.byStatus ?? {}
  const aiMonth = useQuery({ queryKey: ['platform', 'ai-usage', new Date().toISOString().slice(0, 7)], queryFn: () => platformApi.aiUsage() })

  const tiles = [
    { label: 'Active companies', value: s.ACTIVE ?? 0, to: '/platform/companies?status=ACTIVE' },
    { label: 'Waiting for approval', value: s.PENDING ?? 0, to: '/platform/companies?status=PENDING', highlight: (s.PENDING ?? 0) > 0 },
    { label: 'Plans ending within 7 days', value: stats.data?.endingWithin7Days ?? 0, to: '/platform/companies?status=ACTIVE' },
    { label: 'Suspended', value: s.SUSPENDED ?? 0, to: '/platform/companies?status=SUSPENDED' },
  ]

  return (
    <div className="space-y-4">
      <PageHeader title="Overview" description="Companies, plans and AI income at a glance" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((t) => (
          <Link key={t.label} to={t.to} className="rounded-xl border bg-card p-4 transition-colors hover:border-primary/40">
            <p className="text-sm text-muted-foreground">{t.label}</p>
            {stats.isLoading
              ? <Skeleton className="mt-2 h-8 w-12" />
              : <p className={`mt-1 text-3xl font-semibold tabular-nums ${t.highlight ? 'text-amber-600' : ''}`}>{t.value}</p>}
          </Link>
        ))}
      </div>
      {/* AI is billed per use: this month's income beside the subscriptions */}
      <Link to="/platform/ai" className="block rounded-xl border bg-card p-4 transition-colors hover:border-primary/40">
        <p className="text-sm text-muted-foreground">AI income this month (billed − provider cost)</p>
        <p className="mt-1 text-3xl font-semibold tabular-nums text-emerald-700">
          {aiMonth.isLoading ? '…' : `₹${(aiMonth.data?.totals.marginInr ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
        </p>
        <p className="text-xs text-muted-foreground">
          {aiMonth.data ? `${aiMonth.data.totals.calls} AI tasks · billed ₹${aiMonth.data.totals.billedInr.toLocaleString('en-IN', { maximumFractionDigits: 2 })} · provider cost ₹${aiMonth.data.totals.costInr.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : ' '}
        </p>
      </Link>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="text-base">Waiting for approval</CardTitle>
          <Link to="/platform/companies?status=PENDING" className="flex items-center gap-1 text-sm text-primary hover:underline">
            All companies <ArrowRight className="h-4 w-4" />
          </Link>
        </CardHeader>
        <CardContent>
          {pending.isLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : !pending.data?.length ? (
            <p className="text-sm text-muted-foreground">No requests waiting. New sign-ups from the Register your company page appear here.</p>
          ) : (
            <ul className="divide-y">
              {pending.data.map((t) => (
                <li key={t.id}>
                  <Link to={`/platform/companies/${t.id}`} className="flex flex-wrap items-center justify-between gap-2 py-3 hover:text-primary">
                    <div className="min-w-0">
                      <p className="font-medium">{t.name} <span className="font-mono text-xs text-muted-foreground">{t.slug}</span></p>
                      <p className="truncate text-sm text-muted-foreground">{t.contactName} · {t.contactEmail}{t.city ? ` · ${t.city}` : ''}</p>
                    </div>
                    <span className="text-sm text-muted-foreground">{fmtDate(t.createdAt, true)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

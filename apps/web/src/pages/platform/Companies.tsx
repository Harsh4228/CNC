import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { platformApi, type TenantStatus } from '@/lib/platformApi'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { StatusBadge, fmtDate, periodText } from './shared'

const FILTERS: { value: TenantStatus | ''; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'PENDING', label: 'Waiting' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'SUSPENDED', label: 'Suspended' },
  { value: 'FAILED', label: 'Set-up failed' },
  { value: 'REJECTED', label: 'Rejected' },
]

export default function Companies() {
  const [params, setParams] = useSearchParams()
  const status = (params.get('status') ?? '') as TenantStatus | ''
  const [q, setQ] = useState('')
  const list = useQuery({
    queryKey: ['platform', 'tenants', status, q],
    queryFn: () => platformApi.tenants({ status: status || undefined, q: q || undefined }),
    // While a workspace is being set up, keep the list current
    refetchInterval: (query) => (query.state.data?.some((t) => t.status === 'PROVISIONING') ? 3000 : false),
  })

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Companies</h1>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Filter by status">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              role="tab"
              aria-selected={status === f.value}
              onClick={() => setParams(f.value ? { status: f.value } : {})}
              className={cn(
                'rounded-full border px-3 py-1 text-sm transition-colors',
                status === f.value ? 'border-primary bg-primary/10 font-medium text-primary' : 'bg-card text-muted-foreground hover:text-foreground',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" placeholder="Name, code, contact…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search companies" />
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Company</TableHead>
              <TableHead>Contact</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Plan</TableHead>
              <TableHead>Period</TableHead>
              <TableHead>Signed up</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.isLoading && (
              <TableRow><TableCell colSpan={6}><Skeleton className="h-8 w-full" /></TableCell></TableRow>
            )}
            {!list.isLoading && !list.data?.length && (
              <TableRow><TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">No companies match.</TableCell></TableRow>
            )}
            {list.data?.map((t) => (
              <TableRow key={t.id} className="cursor-pointer">
                <TableCell>
                  <Link to={`/platform/companies/${t.id}`} className="font-medium hover:text-primary">{t.name}</Link>
                  <p className="font-mono text-xs text-muted-foreground">{t.slug}</p>
                </TableCell>
                <TableCell className="text-sm">
                  {t.contactName}
                  <p className="text-xs text-muted-foreground">{t.contactEmail}</p>
                </TableCell>
                <TableCell><StatusBadge status={t.status} /></TableCell>
                <TableCell className="text-sm">{t.plan}<p className="text-xs text-muted-foreground">{t.modules.length} modules</p></TableCell>
                <TableCell className="text-sm">{t.status === 'ACTIVE' || t.status === 'SUSPENDED' ? periodText(t.accessEndsAt) : '—'}</TableCell>
                <TableCell className="text-sm text-muted-foreground">{fmtDate(t.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

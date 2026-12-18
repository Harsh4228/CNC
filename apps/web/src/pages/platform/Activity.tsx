import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { useQuery } from '@tanstack/react-query'
import { platformApi } from '@/lib/platformApi'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ACTION_LABELS, fmtDate } from './shared'

/** Everything done on the platform: sign-ups, approvals, plan changes, super admin sign-ins. */
export default function Activity() {
  const log = useQuery({ queryKey: ['platform', 'audit'], queryFn: () => platformApi.audit() })
  return (
    <div className="space-y-4">
      <PageHeader title="Activity log" description="Sign-ups, approvals, plan changes and super admin sign-ins" />
      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>What</TableHead>
              <TableHead>Company</TableHead>
              <TableHead>By</TableHead>
              <TableHead>Address</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {log.isLoading && <TableRow><TableCell colSpan={5}><Skeleton className="h-8 w-full" /></TableCell></TableRow>}
            {log.data?.map((e) => (
              <TableRow key={e.id}>
                <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{fmtDate(e.createdAt, true)}</TableCell>
                <TableCell className="text-sm">{ACTION_LABELS[e.action] ?? e.action}</TableCell>
                <TableCell className="text-sm">
                  {e.tenantId && e.tenantName
                    ? <Link to={`/platform/companies/${e.tenantId}`} className="hover:text-primary">{e.tenantName}</Link>
                    : (typeof e.details?.slug === 'string' ? e.details.slug : '—')}
                </TableCell>
                <TableCell className="text-sm">{e.adminName ?? (e.action === 'TENANT_SIGNUP' ? 'Public sign-up' : '—')}</TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">{e.ip ?? '—'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

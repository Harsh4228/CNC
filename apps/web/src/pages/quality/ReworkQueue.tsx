import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatTile } from '@/components/shared/StatTile'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { qualityApi } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'

type Waiting = {
  pieceId: string; serialNo: string; lotId: string; woNo: string; itemCode: string | null; operation: string
  reason: string | null; flaggedAt: string; source: 'QUALITY' | 'OPERATOR'; operatorName: string | null
  taskNo: string | null; taskStatus: string | null; machineName: string | null; rounds: number; reworkMinutes: number
}
type Redone = { pieceId: string; serialNo: string; lotId: string; woNo: string; itemCode: string | null; operation: string; reason: string | null; sentAt: string; redoneAt: string | null; rounds: number }
type Queue = { waiting: Waiting[]; redone: Redone[]; totals: { waiting: number; redone: number; reworkMinutes: number; byQuality: number } }

const daysSince = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000))

/**
 * Quality → Rework. Every piece that has to be redone: sent back by the operator at his machine, or by quality after
 * measuring. Redone pieces wait here until quality looks at them again (Piece Decisions).
 */
export default function ReworkQueue() {
  const { data, isLoading, error, refetch } = useQuery<Queue>({ queryKey: ['rework-queue'], queryFn: qualityApi.reworkQueue, refetchInterval: 60_000 })

  const waitingCols: ColumnDef<Waiting>[] = [
    {
      accessorKey: 'serialNo', header: 'Piece',
      cell: ({ row: { original: r } }) => <div><Link className="font-mono font-medium text-primary hover:underline" to={`/quality/pieces?serial=${encodeURIComponent(r.serialNo)}`}>{r.serialNo}</Link>
        <p className="text-xs text-muted-foreground">{r.itemCode} · batch {r.woNo}</p></div>,
    },
    { accessorKey: 'operation', header: 'Redo at', cell: ({ getValue }) => <span className="font-medium">{getValue() as string}</span>, meta: { filterType: 'select' } },
    {
      id: 'why', header: 'What is wrong', accessorFn: (r) => r.reason ?? '',
      cell: ({ row: { original: r } }) => <div><p>{r.reason ?? <span className="text-muted-foreground">no reason given</span>}</p>
        <p className="text-xs text-muted-foreground">{r.source === 'QUALITY' ? 'Quality' : r.operatorName ?? 'Operator'} · {formatDateTime(r.flaggedAt)}</p></div>,
    },
    {
      id: 'waiting', header: 'Waiting', accessorFn: (r) => daysSince(r.flaggedAt),
      cell: ({ getValue }) => { const d = getValue() as number; return <span className={d >= 3 ? 'font-semibold text-red-700' : d >= 1 ? 'text-amber-700' : ''}>{d === 0 ? 'today' : `${d} day${d === 1 ? '' : 's'}`}</span> },
      meta: { filterType: 'number' },
    },
    {
      id: 'task', header: 'Task', accessorFn: (r) => r.taskNo ?? '',
      cell: ({ row: { original: r } }) => r.taskNo ? <div><p className="font-mono text-xs">{r.taskNo}</p><p className="text-xs text-muted-foreground">{r.machineName ?? 'no machine yet'} · {r.taskStatus ? <StatusBadge status={r.taskStatus} /> : null}</p></div> : <span className="text-muted-foreground">-</span>,
    },
    { accessorKey: 'rounds', header: 'Round', cell: ({ getValue }) => <span className={(getValue() as number) > 1 ? 'font-semibold text-red-700' : ''}>{getValue() as number}</span>, meta: { filterType: 'number' } },
    { accessorKey: 'reworkMinutes', header: 'Rework time', cell: ({ getValue }) => `${getValue() as number} min`, meta: { filterType: 'number' } },
  ]

  const redoneCols: ColumnDef<Redone>[] = [
    {
      accessorKey: 'serialNo', header: 'Piece',
      cell: ({ row: { original: r } }) => <div><Link className="font-mono font-medium text-primary hover:underline" to={`/quality/pieces?serial=${encodeURIComponent(r.serialNo)}`}>{r.serialNo}</Link>
        <p className="text-xs text-muted-foreground">{r.itemCode} · batch {r.woNo}</p></div>,
    },
    { accessorKey: 'operation', header: 'Redone at' },
    { accessorKey: 'reason', header: 'Was sent back for', cell: ({ getValue }) => (getValue() as string) ?? '-' },
    { accessorKey: 'redoneAt', header: 'Redone', cell: ({ getValue }) => getValue() ? formatDateTime(getValue() as string) : '-' },
    { accessorKey: 'rounds', header: 'Round', meta: { filterType: 'number' } },
    {
      id: 'again', header: '',
      cell: ({ row: { original: r } }) => <Link className="text-sm text-primary hover:underline" to={`/quality/decisions?lot=${r.lotId}`}>Measure again and decide</Link>,
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Rework"
        description="Pieces that have to be redone, who sent them back and why, and the redone pieces waiting for quality to look again"
        breadcrumbs={[{ label: 'Quality' }, { label: 'Rework' }]}
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Waiting for rework" value={data?.totals.waiting ?? 0} unit="pcs" tone={data?.totals.waiting ? 'warning' : 'success'} />
        <StatTile label="Redone, to measure again" value={data?.totals.redone ?? 0} unit="pcs" tone={data?.totals.redone ? 'info' : 'neutral'} />
        <StatTile label="Sent back by quality" value={data?.totals.byQuality ?? 0} unit="pcs" />
        <StatTile label="Time spent on these" value={data?.totals.reworkMinutes ?? 0} unit="min" />
      </div>

      <section className="space-y-2">
        <h2 className="flex items-center gap-2 text-base font-semibold">Waiting for rework <Badge variant="outline">{data?.waiting.length ?? 0}</Badge></h2>
        <DataTable
          tableId="pages-quality-rework-waiting" columns={waitingCols} data={data?.waiting ?? []} isLoading={isLoading}
          error={error ? apiMessage(error) : undefined} onRetry={() => { void refetch() }}
          emptyMessage="No piece is waiting for rework. The operator sends a piece to rework from the tablet; quality sends one from Piece Decisions."
        />
      </section>

      <section className="space-y-2">
        <h2 className="flex items-center gap-2 text-base font-semibold">Redone, waiting for quality <Badge variant="outline">{data?.redone.length ?? 0}</Badge></h2>
        <DataTable
          tableId="pages-quality-rework-redone" columns={redoneCols} data={data?.redone ?? []} isLoading={isLoading}
          emptyMessage="Nothing waits to be measured again."
        />
      </section>
    </div>
  )
}

// Sales → Chat quotes: quote requests sent from CellMate (docs/chat-quotes.md). Open one to make its quote part,
// price it and send the quotation PDF back to the requester's chat.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Paperclip } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { chatQuotesApi, type ChatQuoteRow } from '@/lib/api'
import { errorText } from '@/lib/errors'
import { formatDate, formatDateTime } from '@/lib/utils'
import { qtyText } from './chatQuoteFormat'

const FILTERS = [
  ['OPEN', 'To quote'], ['QUOTED', 'Quoted'], ['WON', 'Won'], ['LOST', 'Lost'], ['CANCELLED', 'Withdrawn'], ['ALL', 'All requests'],
] as const
type Filter = (typeof FILTERS)[number][0]
const PAGE_SIZE = 25

export default function ChatQuotes() {
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('OPEN')

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['chat-quotes', page, search, filter],
    queryFn: () => chatQuotesApi.listRequests({ page, pageSize: PAGE_SIZE, search: search || undefined, status: filter === 'ALL' ? undefined : filter }),
  })

  const columns: ColumnDef<ChatQuoteRow>[] = [
    {
      id: 'request', header: 'Request', accessorFn: (r) => r.requestNo,
      cell: ({ row: { original: r } }) => <div><p className="font-mono font-semibold text-primary">{r.requestNo}</p><p className="text-xs text-muted-foreground">{formatDateTime(r.createdAt)}</p></div>,
    },
    {
      id: 'from', header: 'From', accessorFn: (r) => r.requestedByName ?? r.requestedBy,
      cell: ({ row: { original: r } }) => <span>{r.requestedByName ?? r.requestedBy}</span>,
    },
    { accessorKey: 'customerName', header: 'Customer', cell: ({ row: { original: r } }) => <span className="font-medium">{r.customerName}</span> },
    {
      id: 'part', header: 'Part', accessorFn: (r) => `${r.partName} ${r.partNo ?? ''}`,
      cell: ({ row: { original: r } }) => (
        <div>
          <p>{r.partName}{r.partNo ? <span className="ml-1 font-mono text-xs text-muted-foreground">{r.partNo}</span> : null}</p>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <Paperclip className="h-3 w-3" />{r.files} file{r.files === 1 ? '' : 's'}{r.waitingFiles > 0 ? ` · ${r.waitingFiles} still uploading` : ''}
          </p>
        </div>
      ),
    },
    { id: 'qty', header: 'Quantities', accessorFn: (r) => qtyText(r.quantities), cell: ({ row: { original: r } }) => <span className="tabular-nums">{qtyText(r.quantities)}</span> },
    { id: 'neededBy', header: 'Needed by', accessorFn: (r) => r.neededBy ?? '', cell: ({ row: { original: r } }) => (r.neededBy ? formatDate(r.neededBy) : '-'), meta: { filterType: 'date' } },
    {
      accessorKey: 'status', header: 'Status', meta: { filterType: 'select' },
      cell: ({ row: { original: r } }) => (
        <div className="flex flex-col items-start gap-1">
          <StatusBadge status={r.status} />
          {r.quoteRevision >= 0 && <span className="text-xs text-muted-foreground">Rev {r.quoteRevision}{r.quickQuoteNo ? ` · ${r.quickQuoteNo}` : ''}</span>}
          {r.quoteRevision < 0 && r.quickQuoteNo && <span className="text-xs text-muted-foreground">{r.quickQuoteNo}</span>}
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-4">
      <PageHeader
        title="Chat quotes"
        description="Quote requests from CellMate: make the quote part, price it, send the quotation PDF back to the chat"
        breadcrumbs={[{ label: 'Sales' }, { label: 'Chat quotes' }]}
        actions={
          <Select value={filter} onValueChange={(v) => { setFilter(v as Filter); setPage(1) }}>
            <SelectTrigger className="w-44" aria-label="Which requests"><SelectValue /></SelectTrigger>
            <SelectContent>{FILTERS.map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}</SelectContent>
          </Select>
        }
      />
      <DataTable
        tableId="sales-chat-quotes"
        columns={columns}
        data={data?.rows ?? []}
        isLoading={isLoading}
        error={error ? errorText(error) ?? 'Could not load the requests' : undefined}
        onRetry={() => { void refetch() }}
        capabilities={{ columns: [], search: true }}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.max(1, Math.ceil(data.total / data.pageSize)) } : undefined}
        onPageChange={setPage}
        onSearch={(value) => { setSearch(value); setPage(1) }}
        searchable
        searchPlaceholder="Request no., customer, part, person…"
        emptyMessage={filter === 'OPEN' ? 'Nothing to quote. Requests sent from CellMate (Quotations) appear here.' : 'No request here.'}
        onRowClick={(r) => navigate(`/sales/chat-quotes/${r.id}`)}
      />
    </div>
  )
}

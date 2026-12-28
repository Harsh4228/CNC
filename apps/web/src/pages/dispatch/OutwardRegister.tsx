import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { FormField } from '@/components/shared/FormField'
import { StatTile } from '@/components/shared/StatTile'
import { Badge } from '@/components/ui/badge'
import { DateInput } from '@/components/ui/date-input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { dispatchApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { formatCurrency, formatDate } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'

type Row = {
  kind: 'DISPATCH' | 'RETURN' | 'SCRAP' | 'JOB_WORK'; docId: string; docNo: string; docDate: string; party: string | null; items: string | null
  qty: number; unit: string; amount: number | null; vehicleNo: string | null; ewayBillNo: string | null; invoiceId: string | null; invoiceNo: string | null; status: string
}
type Result = { rows: Row[]; truncated: boolean; totals: { kind: string; docs: number; qty: number; amount: number }[] }
const KIND: Record<string, { label: string; to: (r: Row) => string }> = {
  DISPATCH: { label: 'Dispatch note', to: () => '/dispatch/notes' },
  RETURN: { label: 'Return challan', to: () => '/dispatch/return-challans' },
  SCRAP: { label: 'Scrap sale', to: () => '/dispatch/scrap-sales' },
  JOB_WORK: { label: 'Job-work challan', to: () => '/production/job-work' },
}

/**
 * Dispatch → Outward Register. Everything that left the shop in one list, with the document it left on and the invoice,
 * e-way bill and vehicle that go with it: finished goods on dispatch notes, material sent back on return challans,
 * scrap sold, and goods sent out for job work. Each is made on its own screen; this is where they are all seen.
 */
export default function OutwardRegister() {
  const { can } = usePermissions()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [kind, setKind] = useState('ALL')
  const { data, isLoading, error, refetch } = useQuery<Result>({
    queryKey: ['outward', from, to, kind],
    queryFn: () => dispatchApi.getOutward({ from: from || undefined, to: to || undefined, kind: kind === 'ALL' ? undefined : kind }),
  })

  const columns: ColumnDef<Row>[] = [
    { accessorKey: 'docDate', header: 'Date', cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' } },
    {
      accessorKey: 'kind', header: 'Left on', meta: { filterType: 'select' },
      cell: ({ row: { original: r } }) => <div><Link className="font-mono font-medium text-primary hover:underline" to={KIND[r.kind].to(r)}>{r.docNo}</Link><p className="text-xs text-muted-foreground">{KIND[r.kind].label}</p></div>,
    },
    { accessorKey: 'party', header: 'To', cell: ({ getValue }) => (getValue() as string) ?? '-' },
    { accessorKey: 'items', header: 'What', cell: ({ getValue }) => <span className="text-xs">{(getValue() as string) ?? '-'}</span> },
    { id: 'qty', header: 'Quantity', accessorFn: (r) => r.qty, cell: ({ row: { original: r } }) => <span className="font-semibold tabular-nums">{r.qty.toLocaleString('en-IN', { maximumFractionDigits: 3 })} {r.unit}</span>, meta: { filterType: 'number' } },
    { accessorKey: 'amount', header: 'Value', cell: ({ getValue }) => getValue() === null ? <span className="text-muted-foreground">-</span> : formatCurrency(getValue() as number), meta: { filterType: 'number' } },
    {
      id: 'invoice', header: 'Invoice', accessorFn: (r) => r.invoiceNo ?? '',
      cell: ({ row: { original: r } }) => !r.invoiceNo ? <span className="text-xs text-muted-foreground">{r.kind === 'JOB_WORK' ? 'not invoiced (challan)' : 'none'}</span>
        : can('finance.view') && r.invoiceId ? <Link className="font-mono text-primary hover:underline" to={`/dispatch/invoices/${r.invoiceId}/print`}>{r.invoiceNo}</Link> : <span className="font-mono">{r.invoiceNo}</span>,
    },
    { id: 'transport', header: 'Vehicle · e-way bill', accessorFn: (r) => `${r.vehicleNo ?? ''} ${r.ewayBillNo ?? ''}`, cell: ({ row: { original: r } }) => <div className="text-xs"><span className="font-mono">{r.vehicleNo ?? '-'}</span>{r.ewayBillNo ? <p className="font-mono text-muted-foreground">{r.ewayBillNo}</p> : null}</div> },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <Badge variant={getValue() === 'CANCELLED' ? 'error' : 'outline'}>{String(getValue()).toLowerCase()}</Badge>, meta: { filterType: 'select' } },
  ]

  return (
    <div className="space-y-4">
      <PageHeader
        title="Outward Register"
        description="Everything that left the shop: finished goods, material sent back, scrap sold and goods sent for job work, with the invoice, e-way bill and vehicle"
        breadcrumbs={[{ label: 'Dispatch' }, { label: 'Outward Register' }]}
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {(['DISPATCH', 'RETURN', 'SCRAP', 'JOB_WORK'] as const).map((k) => {
          const t = data?.totals.find((x) => x.kind === k)
          return <StatTile key={k} label={KIND[k].label + 's'} value={t?.docs ?? 0} hint={t ? `${t.qty.toLocaleString('en-IN', { maximumFractionDigits: 1 })} ${k === 'SCRAP' ? 'kg' : 'in all'}${t.amount ? ` · ${formatCurrency(t.amount)}` : ''}` : undefined} />
        })}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <FormField label="From"><DateInput className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></FormField>
        <FormField label="To"><DateInput className="w-40" value={to} onChange={(e) => setTo(e.target.value)} /></FormField>
        <FormField label="Kind">
          <Select value={kind} onValueChange={setKind}>
            <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Everything</SelectItem>
              {Object.entries(KIND).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}s</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
      </div>
      {data?.truncated && <p className="text-sm text-amber-700">Showing the newest 1,000 lines. Narrow the dates to see older ones.</p>}
      <DataTable tableId="pages-dispatch-outward" columns={columns} data={data?.rows ?? []} isLoading={isLoading}
        error={error ? apiMessage(error) : undefined} onRetry={() => { void refetch() }} emptyMessage="Nothing has left in this period" />
    </div>
  )
}

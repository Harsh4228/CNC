import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Printer, SlidersHorizontal } from 'lucide-react'
import { QuoteSettingsDialog } from '@/components/sales/QuoteSettingsDialog'
import { usePermissions } from '@/hooks/usePermissions'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { salesApi } from '@/lib/api'
import { formatDate, formatCurrency } from '@/lib/utils'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Quotation, QuotationStatus } from '@/types'

const QUOTATION_STATUSES: QuotationStatus[] = ['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'SUPERSEDED']

export default function QuotationList() {
  const del = usePermanentDelete('quotations', { document: true })
  const tableQuery = useTableQuery('pages-sales-quotation-list')


  // Overhead, margin, packing, freight, labour rate and default terms (Sales edit permission)
  const canEditSales = usePermissions().can('sales.edit')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const navigate = useNavigate()
  const [status, setStatus] = useState<string>('ALL')

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['quotations', status, ...tableQuery.queryKey],
    queryFn: () => salesApi.getQuotations({ ...(status !== 'ALL' && { status }), ...tableQuery.params }),
  })

  const columns: ColumnDef<Quotation>[] = [
    {
      accessorKey: 'quotNo',
      header: 'Quotation no.',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: ({ row }) => (row.original as any).customer?.name || row.original.customerId || '-', accessorFn: (record) => record?.customerId},
    {
      accessorKey: 'rfqId',
      header: 'Enquiry',
      cell: ({ getValue }) => getValue() ? (
        <span className="font-mono text-xs text-muted-foreground">{(getValue() as string).slice(0, 8)}…</span>
      ) : '-',
    },
    {
      accessorKey: 'validUntil',
      header: 'Valid until',
      cell: ({ getValue, row }) => {
        const v = getValue() as string
        if (!v) return <span className="text-muted-foreground">-</span>
        // The API reports DRAFT / SENT quotes past their validity as EXPIRED
        const expired = row.original.status === 'EXPIRED'
        return <span className={expired ? 'text-red-600 font-medium' : ''}>{formatDate(v)}</span>
      }, meta: { filterType: 'date' }},
    {
      accessorKey: 'totalAmount',
      header: 'Total',
      cell: ({ getValue }) => {
        const v = getValue()
        return v ? formatCurrency(parseFloat(v as string) || 0) : '-'
      }, meta: { filterType: 'number' }},
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' }},
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={() => navigate(`/sales/quotations/${row.original.id}`)}>
            <Eye className="mr-1 h-3 w-3" />View
          </Button>
          <Button variant="outline" size="sm" onClick={() => window.open(`/sales/quotations/${row.original.id}/print`, '_blank')} aria-label={`Print quotation ${row.original.quotNo}`}>
            <Printer className="mr-1 h-3 w-3" />Print
          </Button>
        </div>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Quotations"
        description="Prices you have given to customers, and where each one stands"
        breadcrumbs={[{ label: 'Sales' }, { label: 'Quotations' }]}
        actions={
          <>
            {canEditSales && (
              <Button variant="outline" onClick={() => setSettingsOpen(true)}>
                <SlidersHorizontal className="mr-2 h-4 w-4" />Quote settings
              </Button>
            )}
            <Button onClick={() => navigate('/sales/quotations/new')}>
              <Plus className="mr-2 h-4 w-4" />New quotation
            </Button>
          </>
        }
      />
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Quotation>(params => salesApi.getQuotations({ ...(status !== 'ALL' && { status }), ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search by number or customer…"
        toolbar={<>{
          <Select value={status} onValueChange={(v) => { setStatus(v); tableQuery.resetPage() }}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All statuses</SelectItem>
              {QUOTATION_STATUSES.map(s => <SelectItem key={s} value={s}>{s.charAt(0) + s.slice(1).toLowerCase()}</SelectItem>)}
            </SelectContent>
          </Select>
        }{del.button}</>}
        onRowClick={(row) => navigate(`/sales/quotations/${row.id}`)}
       {...del.tableProps}/>
      {del.dialog}
      <QuoteSettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  )
}

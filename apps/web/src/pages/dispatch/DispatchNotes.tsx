import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, FileText, Truck, Receipt } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { dispatchApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import type { DispatchNote } from '@/types'
import { apiMessage } from '@/lib/errors'

export default function DispatchNotes() {
  const del = usePermanentDelete('dispatch-notes', { document: true })
  const tableQuery = useTableQuery('pages-dispatch-dispatch-notes')


  const navigate = useNavigate()
  const qc = useQueryClient()
  const [dispatchId, setDispatchId] = useState<string | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['dispatch-notes', ...tableQuery.queryKey],
    queryFn: () => dispatchApi.getDispatchNotes({ ...tableQuery.params }),
  })

  const dispatchMutation = useMutation({
    mutationFn: (id: string) => dispatchApi.markDispatched(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['dispatch-notes'] }); toast({ title: 'Marked as dispatched' }); setDispatchId(null) },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
  })

  const columns: ColumnDef<DispatchNote>[] = [
    {
      accessorKey: 'dnNo', header: 'DN#',
      cell: ({ row }) => <button type="button" className="font-mono font-medium text-primary hover:underline" onClick={() => navigate(`/dispatch/notes/${row.original.id}/print`)}>{row.original.dnNo}</button>,
    },
    { id: 'so', header: 'SO#', cell: ({ row }) => (row.original as any).salesOrder?.soNo || '-' },
    { id: 'customer', header: 'Customer', cell: ({ row }) => (row.original as any).customer?.name || '-' },
    { accessorKey: 'dispatchDate', header: 'Dispatch Date', cell: ({ getValue }) => formatDate(getValue() as string) , meta: { filterType: 'date' }},
    { accessorKey: 'totalQty', header: 'Qty', cell: ({ getValue }) => <span className="font-semibold tabular-nums">{Number(getValue() ?? 0)}</span> },
    { accessorKey: 'vehicleNo', header: 'Vehicle', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'transporter', header: 'Transporter', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'lrNo', header: 'LR#', cell: ({ getValue }) => <span className="font-mono">{(getValue() as string) || '-'}</span> },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <div className="flex gap-2">
          {/* The dispatch challan in the company layout (not a print of this screen) */}
          <Button variant="outline" size="sm" onClick={() => navigate(`/dispatch/notes/${row.original.id}/print`)}>
            <FileText className="mr-1 h-3 w-3" />Open / Print
          </Button>
          {['DISPATCHED', 'DELIVERED'].includes(row.original.status as string) && (
            <Button variant="outline" size="sm" onClick={() => navigate(`/dispatch/invoices/new?dnId=${row.original.id}`)}>
              <Receipt className="mr-1 h-3 w-3" />Invoice
            </Button>
          )}
          {(row.original.status as string) === 'DRAFT' && (
            <Button size="sm" onClick={() => setDispatchId(row.original.id)}>
              <Truck className="mr-1 h-3 w-3" />Dispatch
            </Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dispatch Notes"
        description="Manage goods dispatch and delivery notes"
        breadcrumbs={[{ label: 'Dispatch' }, { label: 'Dispatch Notes' }]}
        actions={<Button onClick={() => navigate('/dispatch/notes/new')}><Plus className="mr-2 h-4 w-4" />New DN</Button>}
      />

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<DispatchNote>(params => dispatchApi.getDispatchNotes({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search dispatch notes..."
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}

      <ConfirmDialog
        open={!!dispatchId}
        onOpenChange={(o) => !o && setDispatchId(null)}
        title="Confirm Dispatch"
        description="Mark this delivery note as dispatched? This will update inventory and notify the customer."
        onConfirm={() => dispatchId && dispatchMutation.mutate(dispatchId)}
        isLoading={dispatchMutation.isPending}
        confirmLabel="Confirm Dispatch"
        variant="default"
      />
    </div>
  )
}

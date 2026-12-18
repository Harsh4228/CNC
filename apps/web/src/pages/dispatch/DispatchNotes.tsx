import { MoreMenu } from '@/components/sales/DocBlocks'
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
      id: 'actions', header: '',
      cell: ({ row }) => (
        (() => {
          const r = row.original
          const gone = ['DISPATCHED', 'DELIVERED'].includes(r.status as string)
          const open = () => navigate(`/dispatch/notes/${r.id}/print`)
          // One visible action by status: Dispatch (draft), Invoice (gone, to bill) — the challan is always in the menu
          return (
            <div className="flex items-center justify-end gap-2" onClick={(ev) => ev.stopPropagation()}>
              {(r.status as string) === 'DRAFT'
                ? <Button size="sm" onClick={() => setDispatchId(r.id)}><Truck className="mr-1 h-3 w-3" />Dispatch</Button>
                : gone
                  ? <Button size="sm" variant="outline" onClick={() => navigate(`/dispatch/invoices/new?dnId=${r.id}`)}><Receipt className="mr-1 h-3 w-3" />Invoice</Button>
                  : <Button size="sm" variant="outline" onClick={open}><FileText className="mr-1 h-3 w-3" />Open</Button>}
              <MoreMenu iconOnly actions={[
                { label: 'Open / print the challan', icon: <FileText className="h-4 w-4" />, hidden: !((r.status as string) === 'DRAFT' || gone), onSelect: open },
              ]} />
            </div>
          )
        })()
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dispatch Notes"
        description="Challans for goods leaving the shop"
        breadcrumbs={[{ label: 'Dispatch' }, { label: 'Dispatch Notes' }]}
        actions={<Button onClick={() => navigate('/dispatch/notes/new')}><Plus className="mr-2 h-4 w-4" />New dispatch note</Button>}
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

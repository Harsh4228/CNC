import { useTableQuery } from '@/hooks/useTableQuery'
import { forwardRef, useImperativeHandle, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Edit, Trash2, MoreHorizontal } from 'lucide-react'
import { DataTable } from '@/components/shared/DataTable'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'
import { COST_BASIS_LABEL, enumLabel } from '@/lib/machineCost'
import type { CostHead, CostBasis } from '@/types'

export interface CostHeadsPanelHandle {
  openCreate: () => void
}

/** Cost head list (add/edit open their own pages), shown as the "Cost Heads" tab on the Machines page. */
export const CostHeadsPanel = forwardRef<CostHeadsPanelHandle>(function CostHeadsPanel(_props, ref) {
  const tableQuery = useTableQuery('pages-master-cost-heads-panel')

  const qc = useQueryClient()
  const navigate = useNavigate()
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['cost-heads', ...tableQuery.queryKey],
    queryFn: () => masterApi.getCostHeads({ ...tableQuery.params }),
  })

  const deleteMutation = useMutation({
    mutationFn: () => masterApi.deleteCostHead(deleting!),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['cost-heads'] }); toast({ title: 'Cost head deactivated' }); setDeleteOpen(false) },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  // The "New Cost Head" button lives in the Machines page header
  useImperativeHandle(ref, () => ({
    openCreate: () => navigate('/master/cost-heads/new'),
  }), [navigate])

  const columns: ColumnDef<CostHead>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'category', header: 'Category', cell: ({ getValue }) => enumLabel(getValue() as string) , meta: { filterType: 'select' }},
    { accessorKey: 'basis', header: 'Basis', cell: ({ getValue }) => COST_BASIS_LABEL[getValue() as CostBasis] },
    { accessorKey: 'defaultAmount', header: 'Default Amount', cell: ({ getValue }) => formatCurrency(Number(getValue() ?? 0)) , meta: { filterType: 'number' }},
    { accessorKey: 'isActive', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} /> , meta: { filterType: 'select' }},
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => navigate(`/master/cost-heads/${row.original.id}/edit`)}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
            <DropdownMenuItem className="text-destructive" onClick={() => { setDeleting(row.original.id); setDeleteOpen(true) }}><Trash2 className="mr-2 h-4 w-4" />Deactivate</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div>
      <p className="mb-4 text-sm text-muted-foreground">
        Charges that can be assigned to machines: electricity, maintenance, grease, coolant and more
      </p>
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<CostHead>(params => masterApi.getCostHeads({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search cost heads..."
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Deactivate Cost Head"
        description="It will no longer be offered on machines. Existing machine cost lines are kept."
        onConfirm={() => deleteMutation.mutate()}
        isLoading={deleteMutation.isPending}
      />
    </div>
  )
})

import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit, Trash2, MoreHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { PasswordConfirmDialog } from '@/components/shared/PasswordConfirmDialog'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import type { Operation } from '@/types'
import { MasterImportButton } from '@/components/shared/MasterImportDialog'

export default function Operations() {
  const del = usePermanentDelete('operations')
  const tableQuery = useTableQuery('pages-master-operations')


  const qc = useQueryClient()
  const navigate = useNavigate()
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['operations', ...tableQuery.queryKey],
    queryFn: () => masterApi.getOperations({ ...tableQuery.params }),
  })

  const deleteMutation = useMutation({
    mutationFn: (password: string) => masterApi.deleteOperation(deleting!, password),
    // Errors (wrong password, used in a routing…) show in the dialog
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['operations'] }); toast({ title: 'Operation deleted' }) },
  })

  const { data: types } = useQuery({ queryKey: ['operation-types'], queryFn: () => masterApi.getOperationTypes() })
  const typeNames = new Map((types ?? []).map((t) => [t.code, t.name]))

  const columns: ColumnDef<Operation>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    {
      accessorKey: 'operationType', header: 'Type', meta: { filterType: 'select' },
      // The company's own type by its name, else the built-in kind's name
      cell: ({ row }) => {
        const r = row.original as { operationType: string; typeCode?: string | null }
        return typeNames.get(r.typeCode ?? r.operationType) ?? r.operationType.replace('_', ' ')
      },
    },
    { accessorKey: 'description', header: 'Description', cell: ({ getValue }) => <span className="text-muted-foreground text-sm">{(getValue() as string) || '-'}</span> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="Row actions"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => navigate(`/master/operations/${row.original.id}/edit`)}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
            <DropdownMenuItem className="text-destructive" onClick={() => { setDeleting(row.original.id); setDeleteOpen(true) }}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Operations"
        description="The kinds of work a part goes through (turning, milling, inspection…). Routings are built from these."
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Operations' }]}
        actions={<div className="flex flex-wrap gap-2"><MasterImportButton master="operations" /><Button onClick={() => navigate('/master/operations/new')}><Plus className="mr-2 h-4 w-4" />New Operation</Button></div>}
      />
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Operation>(params => masterApi.getOperations({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable
        searchPlaceholder="Search by code or name…"
        emptyMessage="None found. Clear the search or filters, or press New Operation at the top to add one."

       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
      <PasswordConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete operation"
        description="This operation will be deleted. Routings that use it keep their steps."
        onConfirm={(password) => deleteMutation.mutateAsync(password)}
      />
    </div>
  )
}

import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useState } from 'react'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit, Trash2, Wrench } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { KPICard } from '@/components/shared/KPICard'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { toolroomApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { Package, CheckCircle } from 'lucide-react'
import { apiMessage } from '@/lib/errors'

export default function FixtureAssets() {
  const del = usePermanentDelete('fixtures')
  const tableQuery = useTableQuery('pages-toolroom-fixture-assets')


  const navigate = useNavigate()
  const qc = useQueryClient()
  const [deleteId, setDeleteId] = useState<string | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['fixtures', ...tableQuery.queryKey],
    queryFn: () => toolroomApi.getFixtures({ ...tableQuery.params }),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => toolroomApi.deleteFixture(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fixtures'] }); toast({ title: 'Fixture deleted' }); setDeleteId(null) },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
  })

  const allItems = data?.items || []
  // Status counts across all fixtures come from the API (not just the current page).
  const available = data?.summary?.available ?? 0
  const inUse = data?.summary?.inUse ?? 0
  const maintenance = data?.summary?.maintenance ?? 0

  const columns: ColumnDef<any>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'assetType', header: 'Type' , meta: { filterType: 'select' }},
    { accessorKey: 'notes', header: 'Notes', cell: ({ getValue }) => <span className="text-muted-foreground">{(getValue() as string) || '—'}</span> },
    { accessorKey: 'currentLocation', header: 'Location', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'lastUsedAt', header: 'Last Used', cell: ({ getValue }) => formatDate(getValue() as string) , meta: { filterType: 'date' }},
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => navigate(`/toolroom/fixtures/${row.original.id}/edit`, { state: { row: row.original } })}>
            <Edit className="mr-1 h-3 w-3" />Edit
          </Button>
          <Button variant="destructive" size="sm" onClick={() => setDeleteId(row.original.id)}>
            <Trash2 className="h-3 w-3" />
          </Button>
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fixture & Asset Management"
        description="Track jigs, fixtures, and production assets"
        breadcrumbs={[{ label: 'Tool Room' }, { label: 'Fixtures & Assets' }]}
        actions={<Button onClick={() => navigate('/toolroom/fixtures/new')}><Plus className="mr-2 h-4 w-4" />New Fixture</Button>}
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <KPICard title="Available" value={available} icon={CheckCircle} color="green" />
        <KPICard title="In Use" value={inUse} icon={Package} color="blue" />
        <KPICard title="In Maintenance" value={maintenance} icon={Wrench} color="yellow" />
      </div>

      <DataTable<any, unknown> error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<any>(params => toolroomApi.getFixtures({ ...params }))}
        columns={columns}
        data={allItems}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search fixtures..."
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={(o) => !o && setDeleteId(null)}
        title="Delete Fixture"
        description="Are you sure you want to delete this fixture? This action cannot be undone."
        onConfirm={() => deleteId && deleteMutation.mutate(deleteId)}
        isLoading={deleteMutation.isPending}
        confirmLabel="Delete"
      />
    </div>
  )
}

import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit, MoreHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { masterApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import type { Gauge } from '@/types'
import { MasterImportButton } from '@/components/shared/MasterImportDialog'

export default function Gauges() {
  const del = usePermanentDelete('gauges')
  const tableQuery = useTableQuery('pages-master-gauges')


  const navigate = useNavigate()
  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['gauges', ...tableQuery.queryKey],
    queryFn: () => masterApi.getGauges({ ...tableQuery.params }),
  })

  const columns: ColumnDef<Gauge>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'gaugeType', header: 'Type' , meta: { filterType: 'select' }},
    { accessorKey: 'storageLocation', header: 'Location', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'nextCalibrationDue', header: 'Calibration Due', cell: ({ getValue }) => formatDate(getValue() as string) , meta: { filterType: 'date' }},
    { accessorKey: 'calibrationStatus', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => navigate(`/master/gauges/${row.original.id}/edit`)}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Gauges"
        description="Manage measuring instruments and calibration schedule"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Gauges' }]}
        actions={<div className="flex flex-wrap gap-2"><MasterImportButton master="gauges" /><Button onClick={() => navigate('/master/gauges/new')}><Plus className="mr-2 h-4 w-4" />New Gauge</Button></div>}
      />
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Gauge>(params => masterApi.getGauges({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}

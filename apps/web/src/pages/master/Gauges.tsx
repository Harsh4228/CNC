import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit, Eye, MoreHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { masterApi } from '@/lib/api'
import { formatCurrency, formatDate } from '@/lib/utils'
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
    { accessorKey: 'code', header: 'Instrument ID', cell: ({ getValue }) => <span className="whitespace-nowrap font-mono">{getValue() as string}</span> },
    { accessorKey: 'gaugeType', header: 'Description', cell: ({ row }) => row.original.gaugeType || row.original.name, meta: { filterType: 'select' } },
    { accessorKey: 'serialNo', header: 'Serial no.', cell: ({ getValue }) => <span className="font-mono text-xs">{(getValue() as string) || '—'}</span> },
    { accessorKey: 'make', header: 'Make', cell: ({ getValue }) => (getValue() as string) || '—', meta: { filterType: 'select' } },
    { accessorKey: 'rangeText', header: 'Range', cell: ({ row }) => row.original.rangeText || (row.original.rangeMax != null ? `${row.original.rangeMin ?? 0}-${row.original.rangeMax}` : '—') },
    { accessorKey: 'leastCount', header: 'Least count', cell: ({ getValue }) => (getValue() != null ? Number(getValue()) : '—') },
    { accessorKey: 'price', header: 'Price', cell: ({ getValue }) => (getValue() != null ? formatCurrency(Number(getValue())) : '—'), meta: { filterType: 'number' } },
    { accessorKey: 'storageLocation', header: 'Location', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'lastCalibratedAt', header: 'Calibrated on', cell: ({ getValue }) => (getValue() ? formatDate(getValue() as string) : '—'), meta: { filterType: 'date' } },
    { accessorKey: 'nextCalibrationDue', header: 'Due date', cell: ({ getValue }) => formatDate(getValue() as string) , meta: { filterType: 'date' }},
    { accessorKey: 'calibrationStatus', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => navigate(`/master/gauges/${row.original.id}`)}><Eye className="mr-2 h-4 w-4" />View</DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate(`/master/gauges/${row.original.id}/edit`)}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Instruments & Equipment"
        description="Measuring instruments and equipment with their calibration"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Instruments & Equipment' }]}
        actions={<div className="flex flex-wrap gap-2"><MasterImportButton master="gauges" /><Button onClick={() => navigate('/master/gauges/new')}><Plus className="mr-2 h-4 w-4" />New instrument</Button></div>}
      />
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Gauge>(params => masterApi.getGauges({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable
        onRowClick={(g) => navigate(`/master/gauges/${g.id}`)}

       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}

import { MachineRatesPanel } from './MachineRatesPanel'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Edit, MoreHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { usePermissions } from '@/hooks/usePermissions'
import { masterApi } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'
import { enumLabel } from '@/lib/machineCost'
import { editUrl } from '@/components/shared/DetailPage'
import { CostHeadsPanel, type CostHeadsPanelHandle } from './CostHeadsPanel'
import type { Machine } from '@/types'

type Tab = 'machines' | 'rates' | 'cost-heads'

export default function Machines() {
  const tableQuery = useTableQuery('pages-master-machines')


  const navigate = useNavigate()
  const { canAccess } = usePermissions()
  const [searchParams, setSearchParams] = useSearchParams()
  const costHeadsRef = useRef<CostHeadsPanelHandle>(null)

  // Cost heads are cost data: the tab is only offered to cost roles (backend enforces the same)
  const showCostHeads = canAccess('master/cost-heads')
  const asked = searchParams.get('tab')
  const tab: Tab = showCostHeads && (asked === 'cost-heads' || asked === 'rates') ? asked : 'machines'
  const setTab = (next: string) => setSearchParams(next === 'machines' ? {} : { tab: next }, { replace: true })

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['machines', ...tableQuery.queryKey],
    queryFn: () => masterApi.getMachines({ ...tableQuery.params }),
  })

  // hourlyRate is only sent to roles with cost access
  const showRate = (data?.items ?? []).some((m: Machine) => 'hourlyRate' in m)

  const columns: ColumnDef<Machine>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'controlType', header: 'Control', cell: ({ getValue }) => enumLabel(getValue() as string) , meta: { filterType: 'select' }},
    { accessorKey: 'machineType', header: 'Type', cell: ({ getValue }) => enumLabel(getValue() as string) , meta: { filterType: 'select' }},
    { accessorKey: 'manufacturer', header: 'Manufacturer', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'location', header: 'Location', cell: ({ getValue }) => (getValue() as string) || '-' },
    {
      accessorKey: 'hourlyRate', header: 'Hourly Rate',
      cell: ({ getValue }) => getValue() != null ? formatCurrency(Number(getValue())) : <span className="text-muted-foreground">-</span>, meta: { filterType: 'number' }},
    { accessorKey: 'currentStatus', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" onClick={(e) => e.stopPropagation()}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          {/* Portal events still bubble through the React tree — keep them off the row's onRowClick */}
          <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
            <DropdownMenuItem onClick={() => navigate(`/master/machines/${row.original.id}`)}><Eye className="mr-2 h-4 w-4" />View</DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate(editUrl(`/master/machines/${row.original.id}`))}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  const machinesTable = (
    <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Machine>(params => masterApi.getMachines({ ...params }))}
      columns={showRate ? columns : columns.filter((c) => (c as { accessorKey?: string }).accessorKey !== 'hourlyRate')}
      data={data?.items || []}
      isLoading={isLoading}
      pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
      {...tableQuery.tableProps}
      searchable

      searchPlaceholder="Search machines..."
      onRowClick={(row) => navigate(`/master/machines/${row.id}`)}
    />
  )

  const headerAction = tab === 'rates' ? undefined : tab === 'cost-heads'
    ? <Button onClick={() => costHeadsRef.current?.openCreate()}><Plus className="mr-2 h-4 w-4" />New Cost Head</Button>
    : <Button onClick={() => navigate('/master/machines/new')}><Plus className="mr-2 h-4 w-4" />New Machine</Button>

  return (
    <div>
      <PageHeader
        title="Machines"
        description="Manage machine master data, status and cost heads"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Machines' }]}
        actions={headerAction}
      />
      {showCostHeads ? (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="machines">Machines</TabsTrigger>
            <TabsTrigger value="rates">Machine Rates</TabsTrigger>
            <TabsTrigger value="cost-heads">Cost Heads</TabsTrigger>
          </TabsList>
          <TabsContent value="machines">{machinesTable}</TabsContent>
          <TabsContent value="rates"><MachineRatesPanel /></TabsContent>
          <TabsContent value="cost-heads"><CostHeadsPanel ref={costHeadsRef} /></TabsContent>
        </Tabs>
      ) : machinesTable}
    </div>
  )
}

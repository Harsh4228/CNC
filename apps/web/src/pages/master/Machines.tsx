import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { MachineRatesPanel } from './MachineRatesPanel'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Edit, MoreHorizontal, Trash2, Tags, LayoutGrid, List } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { usePermissions } from '@/hooks/usePermissions'
import { masterApi } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'
import { useMachineTypes } from '@/hooks/useMachineTypes'
import { editUrl } from '@/components/shared/DetailPage'
import { CostHeadsPanel, type CostHeadsPanelHandle } from './CostHeadsPanel'
import type { Machine } from '@/types'
import { PasswordConfirmDialog } from '@/components/shared/PasswordConfirmDialog'
import { toast } from '@/components/ui/use-toast'
import { MasterImportButton } from '@/components/shared/MasterImportDialog'
import { MachineTypesDialog } from './MachineTypesDialog'
import { MachineCards } from './MachineCards'

const VIEW_KEY = 'machines.view'

type Tab = 'machines' | 'rates' | 'cost-heads'

export default function Machines() {
  const del = usePermanentDelete('machines')
  const tableQuery = useTableQuery('pages-master-machines')


  const navigate = useNavigate()
  const { canAccess, can } = usePermissions()
  const { label: typeLabel } = useMachineTypes()
  const qc = useQueryClient()
  /** The machine whose Delete was chosen (password asked first) */
  const [deleting, setDeleting] = useState<Machine | null>(null)
  const [searchParams, setSearchParams] = useSearchParams()
  const costHeadsRef = useRef<CostHeadsPanelHandle>(null)
  const [typesOpen, setTypesOpen] = useState(false)
  // Cards (default) or the table (export, column filters, bulk delete); remembered on this browser
  const [view, setViewState] = useState<'cards' | 'table'>(() => {
    try { return localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'cards' } catch { return 'cards' }
  })
  const setView = (v: 'cards' | 'table') => {
    setViewState(v)
    try { localStorage.setItem(VIEW_KEY, v) } catch { /* private window: not remembered */ }
  }
  const viewSwitch = (
    <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Show machines as">
      {(['cards', 'table'] as const).map((v) => (
        <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v}
          className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-sm ${view === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}>
          {v === 'cards' ? <LayoutGrid className="h-4 w-4" /> : <List className="h-4 w-4" />}{v === 'cards' ? 'Cards' : 'Table'}
        </button>
      ))}
    </div>
  )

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
    {
      accessorKey: 'name', header: 'Name',
      // Deactivated (deleted with history): kept for its records, clearly marked
      cell: ({ row }) => (
        <span className={row.original.isActive === false ? 'text-muted-foreground' : undefined}>
          {row.original.name}
          {row.original.isActive === false && <span className="ml-2 inline-block whitespace-nowrap rounded bg-muted px-1.5 py-0.5 text-2xs font-semibold uppercase text-muted-foreground">Inactive</span>}
        </span>
      ),
    },
    { accessorKey: 'machineType', header: 'Type', cell: ({ getValue }) => typeLabel(getValue() as string) , meta: { filterType: 'select' }},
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
            {can('machines.delete') && (
              <DropdownMenuItem className="text-destructive" onClick={() => setDeleting(row.original)}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  const removeMachine = async (m: Machine, password: string) => {
    const r = await masterApi.deleteMachine(m.id, password)
    void qc.invalidateQueries({ queryKey: ['machines'] })
    toast(r.deleted
      ? { title: `${m.code} deleted` }
      : { title: `${m.code} deactivated`, description: 'It has production or maintenance history, so it was kept (inactive) to keep those records right.' })
  }

  const machinesTable = view === 'cards' ? (
    <MachineCards canDelete={can('machines.delete')} onDelete={setDeleting} />
  ) : (
    <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Machine>(params => masterApi.getMachines({ ...params }))}
      columns={showRate ? columns : columns.filter((c) => (c as { accessorKey?: string }).accessorKey !== 'hourlyRate')}
      data={data?.items || []}
      isLoading={isLoading}
      pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
      {...tableQuery.tableProps}
      searchable

      searchPlaceholder="Search by code, name or make…"
      emptyMessage="None found. Clear the search or filters, or press New Machine at the top to add one."
      onRowClick={(row) => navigate(`/master/machines/${row.id}`)}
     {...del.tableProps} toolbar={del.button}/>
  )

  const headerAction = tab === 'rates' ? undefined : tab === 'cost-heads'
    ? <Button onClick={() => costHeadsRef.current?.openCreate()}><Plus className="mr-2 h-4 w-4" />New shop cost</Button>
    : <div className="flex flex-wrap gap-2">
        {viewSwitch}
        {can('machines.edit') && <Button variant="outline" onClick={() => setTypesOpen(true)}><Tags className="mr-2 h-4 w-4" />Machine types</Button>}
        <MasterImportButton master="machines" />
        <Button onClick={() => navigate('/master/machines/new')}><Plus className="mr-2 h-4 w-4" />New Machine</Button>
      </div>

  return (
    <div>
      {del.dialog}
      <PageHeader
        title="Machines"
        description="Your machines, what each costs per hour, and the shop costs shared across them."
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Machines' }]}
        actions={headerAction}
      />
      {showCostHeads ? (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="machines">Machines</TabsTrigger>
            <TabsTrigger value="rates">Hourly rates</TabsTrigger>
            <TabsTrigger value="cost-heads">Shop costs</TabsTrigger>
          </TabsList>
          <TabsContent value="machines">{machinesTable}</TabsContent>
          <TabsContent value="rates"><MachineRatesPanel /></TabsContent>
          <TabsContent value="cost-heads"><CostHeadsPanel ref={costHeadsRef} /></TabsContent>
        </Tabs>
      ) : machinesTable}

      <MachineTypesDialog open={typesOpen} onOpenChange={setTypesOpen} />
      <PasswordConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => { if (!o) setDeleting(null) }}
        title={`Delete ${deleting?.code ?? 'machine'}?`}
        description={<>
          <b>{deleting?.name}</b> is removed with its cost lines. If it already has production or maintenance history it
          is <b>deactivated</b> instead, so those records stay correct.
        </>}
        onConfirm={async (password) => { if (deleting) await removeMachine(deleting, password) }}
      />
    </div>
  )
}

import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useMemo, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, Plus } from 'lucide-react'
import { RecordThumb } from '@/components/master/CatalogForm'
import { DataTable } from '@/components/shared/DataTable'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { MasterImportButton } from '@/components/shared/MasterImportDialog'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { masterApi } from '@/lib/api'
import { toolCostPerPiece } from '@/lib/toolCost'
import { formatCurrency } from '@/lib/utils'
import { usePermissions } from '@/hooks/usePermissions'
import { CUSTOM_TYPE_ICON, findToolType, splitToolTypes, ToolForm, toolTypeLabel } from './ToolForm'
import type { Tool } from '@/types'
import { formatDate } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'

type StatusFilter = 'active' | 'inactive' | 'all'
const ALL_TYPES = '__all'
const BREADCRUMB = { label: 'Master Data' }

/** All three tool routes: the list (/master/tools), a new tool (/new) or one tool (/:id/edit). */
export default function Tools() {
  const { id } = useParams<{ id: string }>()
  const isNew = useLocation().pathname.endsWith('/new')
  const navigate = useNavigate()
  const { can, canEdit } = usePermissions()
  const editable = canEdit('master/tools')
  const costVisible = can('costing.view')

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['tools', 'catalog'],
    queryFn: () => masterApi.getTools({ page: 1, limit: 500 }),
  })
  const tools = useMemo<Tool[]>(() => data?.items ?? [], [data])

  /** Every type in use: the built-in cards plus what was added, one entry however it was spelled */
  const typesInUse = useMemo(() => [...new Set(tools.flatMap((t) => splitToolTypes(t.toolType)))].sort(), [tools])
  /** Which tools use each type (a type in use cannot be removed) */
  const typeUsers = useMemo(() => {
    const m: Record<string, { id: string; code: string }[]> = {}
    for (const t of tools) for (const ty of splitToolTypes(t.toolType)) (m[ty] ??= []).push({ id: t.id, code: t.code })
    return m
  }, [tools])

  const del = usePermanentDelete<Tool>('tools')
  const [status, setStatus] = useState<StatusFilter>('active')
  const [type, setType] = useState(ALL_TYPES)

  const rows = useMemo(() => tools.filter((t) =>
    (status === 'all' || (status === 'active') === t.isActive)
    && (type === ALL_TYPES || splitToolTypes(t.toolType).includes(type))), [tools, status, type])

  const header = (
    <PageHeader
      title="Tools"
      description="Cutting tools, holders and what each one costs"
      breadcrumbs={[BREADCRUMB, { label: 'Tools' }]}
      actions={editable ? <div className="flex flex-wrap gap-2"><MasterImportButton master="tools" /><Button onClick={() => navigate('/master/tools/new')}><Plus className="mr-2 h-4 w-4" />New Tool</Button></div> : undefined}
    />
  )

  // One tool, or a new one, on its own page
  if (isNew || id) {
    const editing = id ? tools.find((t) => t.id === id) : undefined
    return (
      <div>
        <PageHeader
          title={isNew ? 'New tool' : editing ? `${editing.code} · ${editing.name}` : 'Tool'}
          description={isNew ? 'Code, cost, life and type of the new tool' : editing ? toolTypeLabel(editing.toolType) || undefined : undefined}
          breadcrumbs={[BREADCRUMB, { label: 'Tools', href: '/master/tools' }, { label: isNew ? 'New' : editing?.code ?? 'Tool' }]}
          backHref="/master/tools"
        />
        {isNew && <ToolForm key="new" editing={null} typesInUse={typesInUse} typeUsers={typeUsers} />}
        {id && editing && <ToolForm key={editing.id} editing={editing} typesInUse={typesInUse} typeUsers={typeUsers} />}
        {id && !editing && (isLoading
          ? <MachineLoader label="Loading tool..." />
          : error
            ? <div className="space-y-3 py-6 text-sm"><p className="text-destructive">Could not load the tool.</p><Button variant="outline" size="sm" onClick={() => { void refetch() }}>Try again</Button></div>
            : <p className="py-6 text-sm text-muted-foreground">Tool not found. It may have been deleted.</p>)}
      </div>
    )
  }

  const columns: ColumnDef<Tool>[] = [
    {
      id: 'photo', header: '', enableSorting: false, meta: { label: 'Photo' },
      cell: ({ row }) => <RecordThumb photo={row.original.imageUrl} icon={findToolType(splitToolTypes(row.original.toolType)[0])?.icon ?? CUSTOM_TYPE_ICON} />,
    },
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'size', header: 'Size', cell: ({ getValue }) => <span className="font-mono">{(getValue() as string) || '—'}</span>, meta: { filterType: 'select' } },
    { id: 'type', header: 'Type', accessorFn: (t) => toolTypeLabel(t.toolType), cell: ({ getValue }) => (getValue() as string) || '—', meta: { filterType: 'select' } },
    { accessorKey: 'specification', header: 'Description', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'make', header: 'Make', cell: ({ getValue }) => (getValue() as string) || '—', meta: { filterType: 'select' } },
    ...(costVisible ? [
      {
        id: 'cost', header: 'Cost (₹)', accessorFn: (t: Tool) => (t.costPerUnit != null ? Number(t.costPerUnit) : null),
        cell: ({ getValue }) => { const v = getValue() as number | null; return v != null ? formatCurrency(v) : '—' }, meta: { filterType: 'number' },
      },
      {
        id: 'perPiece', header: 'Per piece (₹)', accessorFn: (t: Tool) => (t.isConsumable === false ? null : toolCostPerPiece(t.costPerUnit, t.totalLife)),
        cell: ({ row, getValue }) => {
          if (row.original.isConsumable === false) return <span className="text-muted-foreground">Not charged</span>
          const v = getValue() as number | null
          return v != null ? formatCurrency(v) : '—'
        },
        meta: { filterType: 'number' },
      },
    ] as ColumnDef<Tool>[] : []),
    {
      id: 'life', header: 'Life (pcs)', accessorFn: (t) => Number(t.totalLife) || 0, meta: { filterType: 'number' },
      cell: ({ row }) => {
        const t = row.original
        return (
          <span className="whitespace-nowrap">
            {Number(t.totalLife) || '—'}
            {t.currentLifeRemaining != null && Number(t.totalLife) > 0 && <span className="text-xs text-muted-foreground"> · {Number(t.currentLifeRemaining)} left</span>}
            {t.lifeLowAlert && <AlertTriangle className="ml-1 inline h-3.5 w-3.5 text-destructive" aria-label="Life low" />}
          </span>
        )
      },
    },
    {
      // One code = one tool: rejected (used up at a tool change) or on a machine, else active / inactive
      id: 'isActive', header: 'Status', meta: { filterType: 'select' },
      accessorFn: (t) => (t.rejectedAt ? 'Rejected' : t.onMachineId ? 'On machine' : t.isActive ? 'Active' : 'Inactive'),
      cell: ({ row: { original: t } }) => t.rejectedAt
        ? <div><Badge variant="outline" className="border-red-200 bg-red-50 text-red-800">Rejected</Badge><p className="mt-0.5 text-xs text-muted-foreground">{formatDate(t.rejectedAt)}{t.rejectedReason ? ` · ${t.rejectedReason}` : ''}</p></div>
        : t.onMachineId ? <Badge variant="outline" className="border-sky-200 bg-sky-50 text-sky-800">On machine</Badge>
        : <StatusBadge status={t.isActive ? 'ACTIVE' : 'INACTIVE'} />,
    },
  ]

  const emptyMessage = tools.length === 0
    ? editable ? 'No tools yet. Press New Tool at the top to add the first one, or Import from Excel.' : 'No tools yet.'
    : 'No tools match the filters.'

  return (
    <div>
      {header}
      <DataTable
        tableId="master-tools"
        columns={columns}
        data={rows}
        isLoading={isLoading}
        error={error ? 'Could not load the tools.' : undefined}
        onRetry={() => { void refetch() }}
        searchable
        searchPlaceholder="Search code, name, make..."
        emptyMessage={emptyMessage}
        onRowClick={(t) => navigate(`/master/tools/${t.id}/edit`)}
        toolbar={<>
          <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
            <SelectTrigger className="h-9 w-36" aria-label="Show"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="inactive">Inactive</SelectItem>
              <SelectItem value="all">Active and inactive</SelectItem>
            </SelectContent>
          </Select>
          {typesInUse.length > 0 && (
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="h-9 w-40" aria-label="Type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_TYPES}>All types</SelectItem>
                {typesInUse.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          {del.selection.count > 0 && del.button}
        </>}
        {...del.tableProps}
      />
      {tools.length > 0 && rows.length < tools.length && status === 'active' && type === ALL_TYPES && (
        <p className="mt-2 text-xs text-muted-foreground">{tools.length - rows.length} inactive not shown. Choose Inactive above to see them.</p>
      )}
      {del.dialog}
    </div>
  )
}

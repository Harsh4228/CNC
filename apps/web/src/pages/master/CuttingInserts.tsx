import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useMemo, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, CircleDot, Plus } from 'lucide-react'
import { RecordThumb } from '@/components/master/CatalogForm'
import { DataTable } from '@/components/shared/DataTable'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { MasterImportButton } from '@/components/shared/MasterImportDialog'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { masterApi } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'
import { usePermissions } from '@/hooks/usePermissions'
import { InsertForm } from './InsertForm'
import type { CuttingInsert } from '@/types'
import { onShelf, usedNotEntered } from '@/lib/toolingStock'
import { insertLabel } from '@/lib/toolCost'

type StatusFilter = 'active' | 'inactive' | 'all'
const BREADCRUMB = { label: 'Master Data' }
/** A minimum of 0 means nobody asked to be warned */
const isLow = (i: CuttingInsert) => i.minStockQty > 0 && i.currentStock <= i.minStockQty

/** All three insert routes: the list (/master/cutting-inserts), a new insert (/new) or one insert (/:id/edit). */
export default function CuttingInserts() {
  const { id } = useParams<{ id: string }>()
  const isNew = useLocation().pathname.endsWith('/new')
  const navigate = useNavigate()
  const { can } = usePermissions()
  const editable = can('tools.edit')
  const costVisible = can('costing.view')

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['cutting-inserts', 'catalog'],
    queryFn: () => masterApi.getCuttingInserts({ page: 1, limit: 500 }),
  })
  const inserts = useMemo<CuttingInsert[]>(() => data?.items ?? [], [data])

  const del = usePermanentDelete<CuttingInsert>('cutting-inserts')
  const [status, setStatus] = useState<StatusFilter>('active')
  const [lowOnly, setLowOnly] = useState(false)

  const rows = useMemo(() => inserts.filter((i) =>
    (status === 'all' || (status === 'active') === i.isActive) && (!lowOnly || isLow(i))), [inserts, status, lowOnly])

  // One insert, or a new one, on its own page
  if (isNew || id) {
    const editing = id ? inserts.find((i) => i.id === id) : undefined
    return (
      <div>
        <PageHeader
          title={isNew ? 'New insert' : editing ? `${editing.code} · ${editing.name}` : 'Insert'}
          description={isNew ? 'Code, grade, edges and cost of the new insert' : editing ? [editing.make, editing.grade].filter(Boolean).join(' · ') || undefined : undefined}
          breadcrumbs={[BREADCRUMB, { label: 'Inserts', href: '/master/cutting-inserts' }, { label: isNew ? 'New' : editing?.code ?? 'Insert' }]}
          backHref="/master/cutting-inserts"
        />
        {isNew && <InsertForm key="new" editing={null} />}
        {id && editing && <InsertForm key={editing.id} editing={editing} />}
        {id && !editing && (isLoading
          ? <MachineLoader label="Loading insert..." />
          : error
            ? <div className="space-y-3 py-6 text-sm"><p className="text-destructive">Could not load the insert.</p><Button variant="outline" size="sm" onClick={() => { void refetch() }}>Try again</Button></div>
            : <p className="py-6 text-sm text-muted-foreground">Insert not found. It may have been deleted.</p>)}
      </div>
    )
  }

  const columns: ColumnDef<CuttingInsert>[] = [
    {
      id: 'photo', header: '', enableSorting: false, meta: { label: 'Photo' },
      cell: ({ row }) => <RecordThumb photo={row.original.imageUrl} icon={CircleDot} />,
    },
    // Name and size first — how the shop calls an insert; the code under it
    { id: 'insert', header: 'Insert', accessorFn: (i) => insertLabel(i), cell: ({ row }) => (
      <div className="min-w-0"><p className="whitespace-nowrap font-semibold">{insertLabel(row.original)}</p><p className="font-mono text-xs text-muted-foreground">{row.original.code}</p></div>) },
    { accessorKey: 'material', header: 'Material', cell: ({ getValue }) => (getValue() as string) || '—', meta: { filterType: 'select' } },
    { accessorKey: 'make', header: 'Make', cell: ({ getValue }) => (getValue() as string) || '—', meta: { filterType: 'select' } },
    { accessorKey: 'grade', header: 'Grade', cell: ({ getValue }) => (getValue() as string) || '—', meta: { filterType: 'select' } },
    { accessorKey: 'notes', header: 'Description', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'cuttingEdges', header: 'Corners', meta: { filterType: 'number' } },
    {
      id: 'radius', header: 'Nose R (mm)', accessorFn: (i) => (i.cornerRadiusMm != null && i.cornerRadiusMm !== '' ? Number(i.cornerRadiusMm) : null),
      cell: ({ getValue }) => { const v = getValue() as number | null; return v != null ? v : '—' }, meta: { filterType: 'number' },
    },
    ...(costVisible ? [{
      id: 'price', header: 'Cost (₹)', accessorFn: (i: CuttingInsert) => (i.pricePerInsert != null && i.pricePerInsert !== '' ? Number(i.pricePerInsert) : null),
      cell: ({ getValue }) => { const v = getValue() as number | null; return v != null ? formatCurrency(v) : '—' }, meta: { filterType: 'number' },
    }] as ColumnDef<CuttingInsert>[] : []),
    {
      id: 'stock', header: 'In stock', accessorFn: (i) => i.currentStock, meta: { filterType: 'number' },
      cell: ({ row }) => {
        const i = row.original
        return (
          // One line each (stock, used not entered, low) so the cell never runs into the next column
          <div className="min-w-[7rem] leading-tight">
            <p className="whitespace-nowrap"><span className="font-semibold tabular-nums">{onShelf(i.currentStock)}</span>
              {i.minStockQty > 0 && <span className="text-xs text-muted-foreground"> / min {i.minStockQty}</span>}</p>
            {usedNotEntered(i.currentStock) > 0 && <p className="text-xs text-amber-700">{usedNotEntered(i.currentStock)} used, not entered</p>}
            {isLow(i) && <p className="inline-flex items-center gap-1 text-xs font-medium text-destructive"><AlertTriangle className="h-3 w-3" />Low stock</p>}
          </div>
        )
      },
    },
    {
      id: 'isActive', header: 'Status', accessorFn: (i) => (i.isActive ? 'Active' : 'Inactive'), meta: { filterType: 'select' },
      cell: ({ row }) => <StatusBadge status={row.original.isActive ? 'ACTIVE' : 'INACTIVE'} />,
    },
  ]

  const emptyMessage = inserts.length === 0
    ? editable ? 'No inserts yet. Press New Insert at the top to add the first one, or Import from Excel.' : 'No inserts yet.'
    : 'No inserts match the filters.'
  const hiddenInactive = status === 'active' && !lowOnly ? inserts.length - rows.length : 0

  return (
    <div>
      <PageHeader
        title="Inserts"
        description="Your insert catalog and stock"
        breadcrumbs={[BREADCRUMB, { label: 'Inserts' }]}
        actions={editable ? <div className="flex flex-wrap gap-2"><MasterImportButton master="cutting-inserts" /><Button onClick={() => navigate('/master/cutting-inserts/new')}><Plus className="mr-2 h-4 w-4" />New Insert</Button></div> : undefined}
      />
      <DataTable
        tableId="master-cutting-inserts"
        columns={columns}
        data={rows}
        isLoading={isLoading}
        error={error ? 'Could not load the inserts.' : undefined}
        onRetry={() => { void refetch() }}
        searchable
        searchPlaceholder="Search code, name, make, grade..."
        emptyMessage={emptyMessage}
        onRowClick={(i) => navigate(`/master/cutting-inserts/${i.id}/edit`)}
        toolbar={<>
          <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
            <SelectTrigger className="h-9 w-36" aria-label="Show"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="inactive">Inactive</SelectItem>
              <SelectItem value="all">Active and inactive</SelectItem>
            </SelectContent>
          </Select>
          <Button type="button" variant={lowOnly ? 'default' : 'outline'} size="sm" aria-pressed={lowOnly} onClick={() => setLowOnly((v) => !v)}>
            <AlertTriangle className="mr-1.5 h-4 w-4" />Low stock{inserts.some(isLow) ? ` (${inserts.filter((i) => isLow(i) && (status === 'all' || (status === 'active') === i.isActive)).length})` : ''}
          </Button>
          {del.selection.count > 0 && del.button}
        </>}
        {...del.tableProps}
      />
      {hiddenInactive > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">{hiddenInactive} inactive not shown. Choose Inactive above to see them.</p>
      )}
      {del.dialog}
    </div>
  )
}

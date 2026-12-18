import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, Ban, CalendarClock, Plus, Edit, Eye, MoreHorizontal, PackageMinus, Ruler, Send, Warehouse } from 'lucide-react'
import { useMemo, useState } from 'react'
import { KPICard } from '@/components/shared/KPICard'
import { RecordThumb } from '@/components/master/CatalogForm'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { WHERE, daysToDue, whereOf } from './gaugeState'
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

  // Stock of the instruments: each is one piece, so the count by where it is now (all of them, not one page)
  const all = useQuery({ queryKey: ['gauges', 'stock'], queryFn: () => masterApi.getGauges({ page: 1, limit: 500 }) })
  const allRows = useMemo(() => ((all.data?.items as Gauge[] | undefined) ?? []), [all.data])
  const [view, setView] = useState<'list' | 'stock'>('list')
  const stock = useMemo(() => {
    const total = { all: 0, store: 0, issued: 0, calibration: 0, retired: 0, due30: 0, overdue: 0 }
    const byType = new Map<string, { type: string; all: number; store: number; issued: number; calibration: number; retired: number; due30: number; overdue: number; value: number }>()
    for (const g of allRows) {
      const w = whereOf(g)
      const d = daysToDue(g)
      const type = (g.gaugeType || g.name || '—').trim()
      const row = byType.get(type) ?? { type, all: 0, store: 0, issued: 0, calibration: 0, retired: 0, due30: 0, overdue: 0, value: 0 }
      for (const t of [total, row]) {
        t.all++; t[w]++
        if (w !== 'retired' && d !== null && d < 0) t.overdue++
        else if (w !== 'retired' && d !== null && d <= 30) t.due30++
      }
      row.value += Number(g.price ?? 0)
      byType.set(type, row)
    }
    return { total, rows: [...byType.values()].sort((a, b) => a.type.localeCompare(b.type)) }
  }, [allRows])

  const columns: ColumnDef<Gauge>[] = [
    { id: 'photo', header: '', enableSorting: false, size: 56, cell: ({ row }) => <RecordThumb photo={row.original.imageUrl} icon={Ruler} /> },
    { accessorKey: 'code', header: 'Instrument ID', cell: ({ getValue }) => <span className="whitespace-nowrap font-mono">{getValue() as string}</span> },
    { accessorKey: 'category', header: 'Type', cell: ({ getValue }) => (getValue() as string) || '—', meta: { filterType: 'select' } },
    { accessorKey: 'gaugeType', header: 'Description', cell: ({ row }) => row.original.gaugeType || row.original.name, meta: { filterType: 'select' } },
    { accessorKey: 'serialNo', header: 'Serial no.', cell: ({ getValue }) => <span className="font-mono text-xs">{(getValue() as string) || '—'}</span> },
    { accessorKey: 'make', header: 'Make', cell: ({ getValue }) => (getValue() as string) || '—', meta: { filterType: 'select' } },
    { accessorKey: 'rangeText', header: 'Range', cell: ({ row }) => row.original.rangeText || (row.original.rangeMax != null ? `${row.original.rangeMin ?? 0}-${row.original.rangeMax}` : '—') },
    { accessorKey: 'leastCount', header: 'Least count', cell: ({ getValue }) => (getValue() != null ? Number(getValue()) : '—') },
    { accessorKey: 'price', header: 'Price', cell: ({ getValue }) => (getValue() != null ? formatCurrency(Number(getValue())) : '—'), meta: { filterType: 'number' } },
    { id: 'where', header: 'Where', accessorFn: (g) => WHERE[whereOf(g)].label, cell: ({ row }) => {
      const w = whereOf(row.original)
      return <div className="min-w-0"><Badge variant="outline" className={cn('whitespace-nowrap', WHERE[w].cls)}>{WHERE[w].label}</Badge>
        {w === 'issued' && <p className="truncate text-xs text-muted-foreground">{row.original.heldBy}</p>}</div>
    }, meta: { filterType: 'select' } },
    { accessorKey: 'storageLocation', header: 'Location', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'lastCalibratedAt', header: 'Calibrated on', cell: ({ getValue }) => (getValue() ? formatDate(getValue() as string) : '—'), meta: { filterType: 'date' } },
    { accessorKey: 'nextCalibrationDue', header: 'Due date', cell: ({ getValue }) => formatDate(getValue() as string) , meta: { filterType: 'date' }},
    { accessorKey: 'calibrationStatus', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="Row actions"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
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
        title="Instruments & Gauges"
        description="Measuring instruments and gauges with their calibration"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Instruments & Gauges' }]}
        actions={<div className="flex flex-wrap gap-2"><MasterImportButton master="gauges" /><Button onClick={() => navigate('/master/gauges/new')}><Plus className="mr-2 h-4 w-4" />New instrument</Button></div>}
      />
      <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-4 2xl:grid-cols-7">
        <KPICard title="Instruments" value={stock.total.all} icon={Ruler} />
        <KPICard title="In store" value={stock.total.store} icon={Warehouse} color="green" />
        <KPICard title="Issued" value={stock.total.issued} icon={PackageMinus} color="blue" />
        <KPICard title="Out for calibration" value={stock.total.calibration} icon={Send} color="yellow" />
        <KPICard title="Due in 30 days" value={stock.total.due30} icon={CalendarClock} color="orange" />
        <KPICard title="Overdue" value={stock.total.overdue} icon={AlertTriangle} color="red" />
        <KPICard title="Not in use" value={stock.total.retired} icon={Ban} color="purple" />
      </div>
      <div className="mb-3 flex w-fit rounded-md border p-0.5 text-sm" role="group" aria-label="View">
        {([['list', 'All instruments'], ['stock', 'Stock by description']] as const).map(([k, l]) => (
          <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)}
            className={cn('rounded px-3 py-1', view === k ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>{l}</button>
        ))}
      </div>
      {view === 'stock' ? (
        <DataTable tableId="gauges-stock" data={stock.rows} isLoading={all.isLoading} searchable
          error={all.error ? 'Could not load the instruments' : undefined} onRetry={() => { void all.refetch() }}
          emptyMessage="No instruments yet."
          columns={[
            { accessorKey: 'type', header: 'Description', cell: ({ getValue }) => <span className="font-medium">{getValue() as string}</span> },
            { accessorKey: 'all', header: 'Total', cell: ({ getValue }) => <b className="tabular-nums">{getValue() as number}</b> },
            { accessorKey: 'store', header: 'In store', cell: ({ getValue }) => <span className="tabular-nums text-green-700">{(getValue() as number) || '—'}</span> },
            { accessorKey: 'issued', header: 'Issued', cell: ({ getValue }) => <span className="tabular-nums text-sky-700">{(getValue() as number) || '—'}</span> },
            { accessorKey: 'calibration', header: 'Out for calibration', cell: ({ getValue }) => <span className="tabular-nums text-amber-700">{(getValue() as number) || '—'}</span> },
            { accessorKey: 'due30', header: 'Due ≤ 30 days', cell: ({ getValue }) => <span className="tabular-nums text-orange-700">{(getValue() as number) || '—'}</span> },
            { accessorKey: 'overdue', header: 'Overdue', cell: ({ getValue }) => <span className="tabular-nums font-semibold text-red-700">{(getValue() as number) || '—'}</span> },
            { accessorKey: 'retired', header: 'Not in use', cell: ({ getValue }) => <span className="tabular-nums text-muted-foreground">{(getValue() as number) || '—'}</span> },
            { accessorKey: 'value', header: 'Value', cell: ({ getValue }) => <span className="tabular-nums">{formatCurrency(getValue() as number)}</span> },
          ]} />
      ) : (
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Gauge>(params => masterApi.getGauges({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable
        onRowClick={(g) => navigate(`/master/gauges/${g.id}`)}

       {...del.tableProps} toolbar={del.button}/>
      )}
      {del.dialog}
    </div>
  )
}

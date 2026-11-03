import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { qualityApi } from '@/lib/api'
import { formatDate, formatDateTime } from '@/lib/utils'

const INSPECTION_TYPE_LABEL: Record<string, string> = {
  FIRST_PIECE: 'First Piece',
  PATROL: 'Patrol',
  FINAL: 'Final',
  INCOMING: 'Incoming',
}

export default function Inspections() {
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  // Inspection opened in the view dialog (there is no separate inspection page)
  const [viewId, setViewId] = useState<string | null>(null)
  const { data: viewItem, isLoading: viewLoading, error: viewError } = useQuery({
    queryKey: ['inspection', viewId],
    queryFn: () => qualityApi.getInspection(viewId!),
    enabled: !!viewId,
  })

  const { data, isLoading } = useQuery({
    queryKey: ['inspections', page, search],
    queryFn: () => qualityApi.getInspections({ page, pageSize: 20, search: search || undefined }),
  })

  const columns: ColumnDef<any>[] = [
    {
      accessorKey: 'inspectionNo',
      header: 'Inspection#',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      id: 'jobCard',
      header: 'Job Card',
      cell: ({ row }) => row.original.jcNo && row.original.jobCardId
        ? (
          <Link to={`/production/job-cards/${row.original.jobCardId}`} className="font-mono text-sm text-primary hover:underline">
            {row.original.jcNo}
          </Link>
        )
        : <span className="font-mono text-sm">{row.original.jcNo ?? '—'}</span>,
    },
    {
      id: 'item',
      header: 'Item',
      cell: ({ row }) => row.original.itemName
        ? <span className="text-sm">{row.original.itemCode} — {row.original.itemName}</span>
        : <span className="text-muted-foreground text-sm">—</span>,
    },
    {
      accessorKey: 'inspectionType',
      header: 'Type',
      cell: ({ getValue }) => (
        <span className="text-xs font-medium">
          {INSPECTION_TYPE_LABEL[getValue() as string] ?? getValue() as string}
        </span>
      ),
    },
    {
      id: 'inspector',
      header: 'Inspector',
      cell: ({ row }) => row.original.inspectorName ?? <span className="text-muted-foreground">—</span>,
    },
    {
      accessorKey: 'inspectedAt',
      header: 'Date',
      cell: ({ getValue }) => getValue() ? formatDate(getValue() as string) : <span className="text-muted-foreground">Pending</span>,
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />,
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => setViewId(row.original.id)}>
          <Eye className="mr-1 h-3 w-3" />View
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Inspections"
        description="First piece, patrol, and final quality inspections"
        breadcrumbs={[{ label: 'Quality' }, { label: 'Inspections' }]}
        actions={<Button onClick={() => navigate('/quality/inspections/new')}><Plus className="mr-2 h-4 w-4" />New Inspection</Button>}
      />
      <DataTable
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search by inspection# or job card..."
      />
      {/* View one inspection */}
      <Modal
        open={!!viewId}
        onOpenChange={(o) => { if (!o) setViewId(null) }}
        title={viewItem?.inspectionNo ? `Inspection ${viewItem.inspectionNo}` : 'Inspection'}
        size="lg"
        footer={<Button variant="outline" onClick={() => setViewId(null)}>Close</Button>}
      >
        {viewLoading ? (
          <MachineLoader label="Loading inspection..." size="sm" />
        ) : viewError ? (
          <p className="text-sm text-destructive">{(viewError as any)?.response?.data?.message || 'Could not load the inspection'}</p>
        ) : viewItem ? (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              <div><p className="text-xs text-muted-foreground">Status</p><StatusBadge status={viewItem.status} /></div>
              <div><p className="text-xs text-muted-foreground">Type</p><p>{INSPECTION_TYPE_LABEL[viewItem.inspectionType] ?? viewItem.inspectionType}</p></div>
              <div>
                <p className="text-xs text-muted-foreground">Job card</p>
                {viewItem.jcNo && viewItem.jobCardId
                  ? <Link to={`/production/job-cards/${viewItem.jobCardId}`} className="font-mono text-primary hover:underline">{viewItem.jcNo}</Link>
                  : <p className="font-mono">{viewItem.jcNo ?? '—'}</p>}
              </div>
              <div><p className="text-xs text-muted-foreground">Inspector</p><p>{viewItem.inspectorName ?? '—'}</p></div>
              <div><p className="text-xs text-muted-foreground">Inspected at</p><p>{viewItem.inspectedAt ? formatDateTime(viewItem.inspectedAt) : 'Pending'}</p></div>
              <div className="col-span-2 md:col-span-3"><p className="text-xs text-muted-foreground">Notes</p><p>{viewItem.notes || '—'}</p></div>
            </div>

            {(viewItem.parameters ?? []).length > 0 ? (
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <p className="font-medium">Parameters</p>
                  {viewItem.summary?.evaluatedReadings > 0 && (
                    <p className="text-xs text-muted-foreground">
                      OK {viewItem.summary.okCount} · NG {viewItem.summary.ngCount} · Pass rate {viewItem.summary.passRate}%
                    </p>
                  )}
                </div>
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-xs">
                    <thead className="bg-muted text-left">
                      <tr>
                        <th className="px-2 py-1.5 font-medium">Parameter</th>
                        <th className="px-2 py-1.5 text-right font-medium">Nominal</th>
                        <th className="px-2 py-1.5 text-right font-medium">Tol +</th>
                        <th className="px-2 py-1.5 text-right font-medium">Tol −</th>
                        <th className="px-2 py-1.5 text-right font-medium">Actual</th>
                        <th className="px-2 py-1.5 font-medium">Result</th>
                        <th className="px-2 py-1.5 font-medium">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {viewItem.parameters.map((p: any) => (
                        <tr key={p.id} className={p.result === 'NG' ? 'bg-red-50 dark:bg-red-950/30' : ''}>
                          <td className="px-2 py-1.5 font-medium">{p.parameterName}</td>
                          <td className="px-2 py-1.5 text-right font-mono">{p.nominalValue ?? '—'}</td>
                          <td className="px-2 py-1.5 text-right font-mono">{p.tolerancePlus ?? '—'}</td>
                          <td className="px-2 py-1.5 text-right font-mono">{p.toleranceMinus ?? '—'}</td>
                          <td className="px-2 py-1.5 text-right font-mono">{p.actualValue ?? '—'}</td>
                          <td className={['px-2 py-1.5 font-bold', p.result === 'OK' ? 'text-green-600' : p.result === 'NG' ? 'text-red-600' : ''].join(' ')}>{p.result ?? '—'}</td>
                          <td className="px-2 py-1.5">{p.notes || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <p className="text-muted-foreground">No parameters recorded on this inspection.</p>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  )
}

import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'

const STATUS_COLORS: Record<string, string> = {
  PENDING: 'bg-yellow-100 text-yellow-800',
  APPROVED: 'bg-green-100 text-green-800',
  REJECTED: 'bg-red-100 text-red-800',
  CONDITIONAL: 'bg-orange-100 text-orange-800',
}

const INSPECTION_TYPES = ['FIRST_PIECE', 'PATROL', 'FINAL', 'INCOMING']

type InspectionItem = {
  id: string; inspectionNo: string; jcNo?: string; inspectionType: string
  status: string; inspectedAt?: string; inspectorName?: string
  itemCode?: string; itemName?: string
}

export default function PieceWiseInspection() {
  const tableQuery = useTableQuery('pages-quality-piece-wise-inspection')


  const navigate = useNavigate()
  const qc = useQueryClient()
  const [typeFilter, setTypeFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [viewItem, setViewItem] = useState<any>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['inspections', typeFilter, statusFilter, ...tableQuery.queryKey],
    queryFn: () => qualityApi.getInspections({ ...(typeFilter !== 'all' && { type: typeFilter }), ...(statusFilter !== 'all' && { status: statusFilter }), ...tableQuery.params }),
  })

  const openMutation = useMutation({
    mutationFn: (id: string) => qualityApi.getInspection(id),
    onSuccess: (d) => setViewItem(d),
  })

  const approveMutation = useMutation({
    mutationFn: (id: string) => qualityApi.submitInspection(id, { status: 'APPROVED' }),
    onSuccess: (d) => { toast({ title: 'Approved' }); qc.invalidateQueries({ queryKey: ['inspections'] }); setViewItem(d) },
  })
  const rejectMutation = useMutation({
    mutationFn: (id: string) => qualityApi.submitInspection(id, { status: 'REJECTED' }),
    onSuccess: (d) => { toast({ title: 'Rejected' }); qc.invalidateQueries({ queryKey: ['inspections'] }); setViewItem(d) },
  })

  const columns: ColumnDef<InspectionItem>[] = [
    {
      accessorKey: 'inspectionNo',
      header: 'Insp. No',
      cell: ({ getValue }) => <span className="font-mono font-bold text-sm">{getValue() as string}</span>,
    },
    { accessorKey: 'jcNo', header: 'JC No', cell: ({ getValue }) => <span className="font-mono text-xs">{(getValue() as string) || '-'}</span> },
    { accessorKey: 'itemCode', header: 'Item' },
    {
      accessorKey: 'inspectionType',
      header: 'Type',
      cell: ({ getValue }) => <Badge variant="outline" className="text-xs">{getValue() as string}</Badge>, meta: { filterType: 'select' }},
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => {
        const s = getValue() as string
        return <span className={['text-xs px-2 py-0.5 rounded-full font-medium', STATUS_COLORS[s] ?? ''].join(' ')}>{s}</span>
      }, meta: { filterType: 'select' }},
    {
      accessorKey: 'inspectedAt',
      header: 'Date',
      cell: ({ getValue }) => <span className="text-xs font-mono">{getValue() ? formatDateTime(getValue() as string) : '-'}</span>, meta: { filterType: 'date' }},
    { accessorKey: 'inspectorName', header: 'Inspector' },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <Button variant="ghost" size="sm" onClick={() => openMutation.mutate(row.original.id)}>
          <Eye className="h-3 w-3" />
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Piece-Wise Inspection"
        description="Multi-piece dimensional inspection records — Form F-QA-13"
        breadcrumbs={[{ label: 'Quality' }, { label: 'Piece-Wise Inspection' }]}
        actions={
          <Button onClick={() => navigate('/quality/piece-inspection/new')}>
            <Plus className="mr-2 h-4 w-4" />New Inspection
          </Button>
        }
      />

      <div className="flex gap-3 flex-wrap">
        <Select value={typeFilter} onValueChange={(v) => { setTypeFilter(v); tableQuery.resetPage() }}>
          <SelectTrigger className="w-36">
            <SelectValue placeholder="All Types" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Types</SelectItem>
            {INSPECTION_TYPES.map((t) => (
              <SelectItem key={t} value={t}>{t.replace('_', ' ')}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); tableQuery.resetPage() }}>
          <SelectTrigger className="w-36">
            <SelectValue placeholder="All Statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            <SelectItem value="PENDING">Pending</SelectItem>
            <SelectItem value="APPROVED">Approved</SelectItem>
            <SelectItem value="REJECTED">Rejected</SelectItem>
            <SelectItem value="CONDITIONAL">Conditional</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <DataTable emptyMessage="No piece-wise inspections yet. Click the add button above to start one." error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<InspectionItem>(params => qualityApi.getInspections({ ...(typeFilter !== 'all' && { type: typeFilter }), ...(statusFilter !== 'all' && { status: statusFilter }), ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
      />

      {/* View Modal */}
      <Modal open={!!viewItem} onOpenChange={(o) => !o && setViewItem(null)} title={`Inspection: ${viewItem?.inspectionNo}`} size="lg">
        {viewItem && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className={['text-sm px-3 py-1 rounded-full font-medium', STATUS_COLORS[viewItem.status] ?? ''].join(' ')}>
                {viewItem.status}
              </span>
              {viewItem.status === 'PENDING' && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => approveMutation.mutate(viewItem.id)} disabled={approveMutation.isPending}>
                    Approve
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => rejectMutation.mutate(viewItem.id)} disabled={rejectMutation.isPending}>
                    Reject
                  </Button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 text-sm">
              <div><p className="text-muted-foreground text-xs">Inspection No</p><p className="font-mono font-bold">{viewItem.inspectionNo}</p></div>
              <div><p className="text-muted-foreground text-xs">Type</p><p>{viewItem.inspectionType}</p></div>
              <div><p className="text-muted-foreground text-xs">Inspected At</p><p>{viewItem.inspectedAt ? formatDateTime(viewItem.inspectedAt) : '-'}</p></div>
              <div><p className="text-muted-foreground text-xs">Notes</p><p>{viewItem.notes || '-'}</p></div>
            </div>

            {(viewItem.parameters ?? []).length > 0 && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-sm font-medium">Parameters & Readings</p>
                  {viewItem.summary?.evaluatedReadings > 0 && (
                    <p className="text-xs text-muted-foreground">
                      OK {viewItem.summary.okCount} · NG {viewItem.summary.ngCount} · Pass rate {viewItem.summary.passRate}%
                    </p>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <DataTable<NonNullable<NonNullable<typeof viewItem>['parameters']>[number], unknown> tableId="pages-quality-piece-wise-inspection-detail-1" data={viewItem.parameters ?? []} columns={[
                      {
                          id: 'parameterName', header: "Parameter", accessorFn: (p) => p?.parameterName, cell: ({ row }) => {
                              const p = row.original;
                              return <div className="border px-2 py-1 font-medium">{p.parameterName}</div>;
                          }
                      },
                      {
                          id: 'nominalValue', header: "Nominal", accessorFn: (p) => p?.nominalValue, cell: ({ row }) => {
                              const p = row.original;
                              return <div className="border px-2 py-1 text-center">{p.nominalValue ?? '-'}</div>;
                          }, meta: { filterType: 'number' }
                      },
                      {
                          id: 'tolerancePlus', header: "Tol +", accessorFn: (p) => p?.tolerancePlus, cell: ({ row }) => {
                              const p = row.original;
                              return <div className="border px-2 py-1 text-center">{p.tolerancePlus ?? '-'}</div>;
                          }
                      },
                      {
                          id: 'toleranceMinus', header: "Tol -", accessorFn: (p) => p?.toleranceMinus, cell: ({ row }) => {
                              const p = row.original;
                              return <div className="border px-2 py-1 text-center">{p.toleranceMinus ?? '-'}</div>;
                          }
                      },
                      {
                          id: 'actualValue', header: "Actual", accessorFn: (p) => p?.actualValue, cell: ({ row }) => {
                              const p = row.original;
                              return <div className="border px-2 py-1 text-center">{p.actualValue ?? '-'}</div>;
                          }, meta: { filterType: 'number' }
                      },
                      {
                          id: 'result', header: "Result", accessorFn: (p) => p?.result, cell: ({ row }) => {
                              const p = row.original;
                              return <div className={['border px-2 py-1 text-center font-bold', p.result === 'OK' ? 'text-green-600' : p.result === 'NG' ? 'text-red-600' : ''].join(' ')}>{p.result ?? '-'}</div>;
                          }
                      },
                      {
                          id: 'notes', header: "Piece / Notes", accessorFn: (p) => p?.notes, cell: ({ row }) => {
                              const p = row.original;
                              return <div className="border px-2 py-1">{p.notes || '-'}</div>;
                          }
                      }
                  ]} />
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}

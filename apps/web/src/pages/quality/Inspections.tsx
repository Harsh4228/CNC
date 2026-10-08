import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye } from 'lucide-react'
import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { formatDate, formatDateTime } from '@/lib/utils'
import { JobCardCombobox } from '@/components/shared/JobCardCombobox'

const schema = z.object({
  jobCardId: z.string().min(1, 'Job card is required'),
  inspectionType: z.enum(['FIRST_PIECE', 'PATROL', 'FINAL', 'INCOMING']),
})

type FormData = z.infer<typeof schema>

const INSPECTION_TYPE_LABEL: Record<string, string> = {
  FIRST_PIECE: 'First Piece',
  PATROL: 'Patrol',
  FINAL: 'Final',
  INCOMING: 'Incoming',
}

export default function Inspections() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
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

  const { handleSubmit, reset, control, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  const mutation = useMutation({
    mutationFn: (d: FormData) => qualityApi.createInspection(d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['inspections'] })
      toast({ title: 'Inspection created' })
      setModalOpen(false)
      reset()
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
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
        actions={<Button onClick={() => setModalOpen(true)}><Plus className="mr-2 h-4 w-4" />New Inspection</Button>}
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
      <Modal
        open={modalOpen}
        onOpenChange={(o) => { setModalOpen(o); if (!o) reset() }}
        title="New Inspection"
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button onClick={handleSubmit((d) => mutation.mutate(d))} disabled={mutation.isPending}>
              {mutation.isPending ? 'Creating...' : 'Create'}
            </Button>
          </>
        }
      >
        <form className="space-y-4">
          <FormField label="Job Card" required error={errors.jobCardId?.message}>
            <Controller
              control={control}
              name="jobCardId"
              render={({ field }) => (
                <JobCardCombobox
                  value={field.value}
                  onChange={(id) => field.onChange(id)}
                  placeholder="Select job card..."
                />
              )}
            />
          </FormField>
          <FormField label="Inspection Type" required error={errors.inspectionType?.message}>
            <Controller
              control={control}
              name="inspectionType"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="FIRST_PIECE">First Piece</SelectItem>
                    <SelectItem value="PATROL">Patrol</SelectItem>
                    <SelectItem value="FINAL">Final</SelectItem>
                    <SelectItem value="INCOMING">Incoming</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
        </form>
      </Modal>

      {/* View one inspection */}
      <Modal
        open={!!viewId}
        onOpenChange={(o) => { if (!o) setViewId(null) }}
        title={viewItem?.inspectionNo ? `Inspection ${viewItem.inspectionNo}` : 'Inspection'}
        size="lg"
        footer={<Button variant="outline" onClick={() => setViewId(null)}>Close</Button>}
      >
        {viewLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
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

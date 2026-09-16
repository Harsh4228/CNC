import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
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
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)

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
      cell: ({ row }) => (
        <span className="font-mono text-sm">{row.original.jcNo ?? row.original.jobCardId?.slice(0, 8) + '…'}</span>
      ),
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
        <Button variant="outline" size="sm" onClick={() => navigate(`/quality/inspections/${row.original.id}`)}>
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
    </div>
  )
}

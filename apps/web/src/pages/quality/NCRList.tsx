import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { JobCardCombobox } from '@/components/shared/JobCardCombobox'

const schema = z.object({
  jobCardId: z.string().min(1, 'Job card is required'),
  qty: z.coerce.number().min(1, 'Must be at least 1'),
  description: z.string().min(5, 'Description required'),
})

type FormData = z.infer<typeof schema>

const DISPOSITION_LABEL: Record<string, string> = {
  SCRAP: 'Scrap',
  REWORK: 'Rework',
  USE_AS_IS: 'Use As-Is',
  RETURN_TO_VENDOR: 'Return to Vendor',
}

export default function NCRList() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['ncrs', page, search],
    queryFn: () => qualityApi.getNCRs({ page, pageSize: 20, search: search || undefined }),
  })

  const { register, handleSubmit, reset, control, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  const mutation = useMutation({
    mutationFn: (d: FormData) => qualityApi.createNCR(d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ncrs'] })
      toast({ title: 'NCR created' })
      setModalOpen(false)
      reset()
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<any>[] = [
    {
      accessorKey: 'ncrNo',
      header: 'NCR#',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      id: 'jobCard',
      header: 'Job Card',
      cell: ({ row }) => row.original.jobCardId
        ? <span className="font-mono text-sm">{row.original.jcNo ?? `${row.original.jobCardId.slice(0, 8)}…`}</span>
        : <span className="text-muted-foreground">—</span>,
    },
    {
      accessorKey: 'qty',
      header: 'NC Qty',
      cell: ({ getValue }) => <span className="font-medium">{Number(getValue()).toFixed(0)}</span>,
    },
    {
      accessorKey: 'description',
      header: 'Description',
      cell: ({ getValue }) => <span className="truncate max-w-[250px] block text-sm">{getValue() as string}</span>,
    },
    {
      accessorKey: 'disposition',
      header: 'Disposition',
      cell: ({ getValue }) => {
        const v = getValue() as string
        return v ? <span className="text-xs font-medium">{DISPOSITION_LABEL[v] ?? v}</span> : <span className="text-muted-foreground text-xs">Pending</span>
      },
    },
    {
      id: 'capa',
      header: 'CAPA',
      cell: ({ row }) => row.original.capaId
        ? <span className="text-xs font-medium text-blue-600">Linked</span>
        : <span className="text-muted-foreground text-xs">—</span>,
    },
    {
      accessorKey: 'createdAt',
      header: 'Date',
      cell: ({ getValue }) => formatDate(getValue() as string),
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => navigate(`/quality/ncr/${row.original.id}`)}>
          <Eye className="mr-1 h-3 w-3" />View
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Non-Conformance Reports"
        description="Track and resolve quality non-conformances"
        breadcrumbs={[{ label: 'Quality' }, { label: 'NCR' }]}
        actions={<Button onClick={() => setModalOpen(true)}><Plus className="mr-2 h-4 w-4" />New NCR</Button>}
      />
      <DataTable
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search NCRs..."
      />
      <Modal
        open={modalOpen}
        onOpenChange={(o) => { setModalOpen(o); if (!o) reset() }}
        title="New Non-Conformance Report"
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button onClick={handleSubmit((d) => mutation.mutate(d))} disabled={mutation.isPending}>
              {mutation.isPending ? 'Creating...' : 'Create NCR'}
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
          <FormField label="Non-conforming Qty" required error={errors.qty?.message}>
            <Input {...register('qty')} type="number" min="1" placeholder="Number of rejected pieces" />
          </FormField>
          <FormField label="Description / Defect Details" required error={errors.description?.message}>
            <Textarea {...register('description')} rows={3} placeholder="Describe the non-conformance in detail..." />
          </FormField>
        </form>
      </Modal>
    </div>
  )
}

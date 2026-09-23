import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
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
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

const schema = z.object({
  rootCause: z.string().min(5, 'Root cause is required'),
  correctiveAction: z.string().min(5, 'Corrective action is required'),
  preventiveAction: z.string().optional(),
  dueDate: z.string().optional(),
})

type FormData = z.infer<typeof schema>

export default function CAPAList() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['capas', page, search],
    queryFn: () => qualityApi.getCAPAs({ page, pageSize: 20, search: search || undefined }),
  })

  const { register, handleSubmit, reset, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  const mutation = useMutation({
    mutationFn: (d: FormData) => qualityApi.createCAPA(d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['capas'] })
      toast({ title: 'CAPA created' })
      setModalOpen(false)
      reset()
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<any>[] = [
    {
      accessorKey: 'capaNo',
      header: 'CAPA#',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      accessorKey: 'ncrId',
      header: 'NCR#',
      cell: ({ row, getValue }) => getValue()
        ? <span className="font-mono text-xs text-muted-foreground">{row.original.ncrNo ?? `${(getValue() as string).slice(0, 8)}…`}</span>
        : <span className="text-muted-foreground">—</span>,
    },
    {
      accessorKey: 'rootCause',
      header: 'Root Cause',
      cell: ({ getValue }) => <span className="truncate max-w-[200px] block text-sm">{getValue() as string}</span>,
    },
    {
      accessorKey: 'correctiveAction',
      header: 'Corrective Action',
      cell: ({ getValue }) => <span className="truncate max-w-[200px] block text-sm">{getValue() as string}</span>,
    },
    {
      accessorKey: 'dueDate',
      header: 'Due Date',
      cell: ({ getValue }) => getValue() ? formatDate(getValue() as string) : <span className="text-muted-foreground">—</span>,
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
        <Button variant="outline" size="sm" onClick={() => navigate(`/quality/capa/${row.original.id}`)}>
          <Eye className="mr-1 h-3 w-3" />View
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="CAPA"
        description="Corrective and Preventive Actions"
        breadcrumbs={[{ label: 'Quality' }, { label: 'CAPA' }]}
        actions={<Button onClick={() => setModalOpen(true)}><Plus className="mr-2 h-4 w-4" />New CAPA</Button>}
      />
      <DataTable
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search CAPAs..."
      />
      <Modal
        open={modalOpen}
        onOpenChange={(o) => { setModalOpen(o); if (!o) reset() }}
        title="New CAPA"
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button onClick={handleSubmit((d) => mutation.mutate(d))} disabled={mutation.isPending}>
              {mutation.isPending ? 'Creating...' : 'Create CAPA'}
            </Button>
          </>
        }
      >
        <form className="space-y-4">
          <FormField label="Root Cause" required error={errors.rootCause?.message}>
            <Textarea {...register('rootCause')} rows={2} placeholder="What caused this non-conformance?" />
          </FormField>
          <FormField label="Corrective Action" required error={errors.correctiveAction?.message}>
            <Textarea {...register('correctiveAction')} rows={2} placeholder="Immediate action taken to fix the problem..." />
          </FormField>
          <FormField label="Preventive Action" error={errors.preventiveAction?.message}>
            <Textarea {...register('preventiveAction')} rows={2} placeholder="Actions to prevent recurrence..." />
          </FormField>
          <FormField label="Due Date" error={errors.dueDate?.message}>
            <Input {...register('dueDate')} type="date" />
          </FormField>
        </form>
      </Modal>
    </div>
  )
}

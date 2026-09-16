import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, FileText } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import type { RFQ } from '@/types'

const schema = z.object({
  customerId: z.string().min(1, 'Customer is required'),
  receivedDate: z.string().min(1, 'Received date is required'),
  requiredBy: z.string().optional(),
  notes: z.string().optional(),
})

type FormData = z.infer<typeof schema>

export default function RFQList() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['rfqs', page, search],
    queryFn: () => salesApi.getRFQs({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, control, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: {
      receivedDate: new Date().toISOString().slice(0, 10),
    },
  })

  const mutation = useMutation({
    mutationFn: salesApi.createRFQ,
    onSuccess: (created: any) => {
      qc.invalidateQueries({ queryKey: ['rfqs'] })
      toast({ title: 'RFQ created â€” add items in the detail view' })
      setModalOpen(false)
      reset()
      // Navigate to RFQ detail so user can add items immediately
      if (created?.id) navigate(`/sales/rfq/${created.id}`)
    },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<RFQ>[] = [
    {
      accessorKey: 'rfqNo',
      header: 'RFQ#',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: ({ row }) => (row.original as any).customer?.name || row.original.customerId || '-',
    },
    {
      accessorKey: 'receivedDate',
      header: 'Received',
      cell: ({ getValue }) => formatDate(getValue() as string),
    },
    {
      accessorKey: 'requiredBy',
      header: 'Required By',
      cell: ({ getValue }) => {
        const v = getValue() as string
        if (!v) return <span className="text-muted-foreground">-</span>
        const overdue = new Date(v) < new Date()
        return <span className={overdue ? 'text-red-600 font-medium' : ''}>{formatDate(v)}</span>
      },
    },
    {
      id: 'items',
      header: 'Items',
      cell: ({ row }) => {
        const count = (row.original as any).items?.length ?? 0
        return count > 0
          ? <span className="text-xs bg-slate-100 rounded-full px-2 py-0.5">{count} items</span>
          : <span className="text-xs text-amber-600">No items yet</span>
      },
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />,
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <div className="flex gap-1">
          <Button variant="outline" size="sm" onClick={() => navigate(`/sales/rfq/${row.original.id}`)}>
            <Eye className="mr-1 h-3 w-3" />View
          </Button>
          {row.original.status === 'OPEN' && (
            <Button variant="outline" size="sm" onClick={() => navigate(`/sales/quotations?rfq=${row.original.id}`)}>
              <FileText className="mr-1 h-3 w-3" />Quote
            </Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="RFQ"
        description="Request for Quotations from customers"
        breadcrumbs={[{ label: 'Sales' }, { label: 'RFQ' }]}
        actions={
          <Button onClick={() => { reset({ receivedDate: new Date().toISOString().slice(0, 10) }); setModalOpen(true) }}>
            <Plus className="mr-2 h-4 w-4" />New RFQ
          </Button>
        }
      />

      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search RFQs..."
        onRowClick={(row) => navigate(`/sales/rfq/${row.id}`)}
      />

      <Modal
        open={modalOpen}
        onOpenChange={setModalOpen}
        title="New RFQ"
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button onClick={handleSubmit((d) => mutation.mutate(d))} disabled={mutation.isPending}>
              {mutation.isPending ? 'Creating...' : 'Create RFQ'}
            </Button>
          </>
        }
      >
        <form className="space-y-4">
          <FormField label="Customer" required error={errors.customerId?.message}>
            <Controller
              name="customerId"
              control={control}
              render={({ field }) => (
                <CustomerCombobox
                  value={field.value}
                  onChange={field.onChange}
                  placeholder="Search and select customer..."
                />
              )}
            />
          </FormField>

          <div className="grid grid-cols-2 gap-4">
            <FormField label="Received Date" required error={errors.receivedDate?.message}>
              <Input {...register('receivedDate')} type="date" />
            </FormField>
            <FormField label="Required By" error={errors.requiredBy?.message}>
              <Input {...register('requiredBy')} type="date" />
            </FormField>
          </div>

          <FormField label="Notes" error={errors.notes?.message}>
            <Textarea {...register('notes')} rows={2} placeholder="Any special requirements or remarks..." />
          </FormField>

          <p className="text-xs text-muted-foreground">
            After creating the RFQ you will be redirected to the detail page to add line items.
          </p>
        </form>
      </Modal>
    </div>
  )
}

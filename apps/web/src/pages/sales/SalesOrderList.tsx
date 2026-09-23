import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Eye, Plus } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Progress } from '@/components/ui/progress'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import { formatDate, formatCurrency, daysUntil } from '@/lib/utils'
import { cn } from '@/lib/utils'
import type { SalesOrder } from '@/types'

const schema = z.object({
  customerId: z.string().min(1, 'Customer is required'),
  customerPoNo: z.string().optional(),
  soDate: z.string().min(1, 'SO date is required'),
  deliveryDate: z.string().optional(),
  notes: z.string().optional(),
})

type FormData = z.infer<typeof schema>

export default function SalesOrderList() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['sales-orders', page, search],
    queryFn: () => salesApi.getOrders({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, control, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: {
      soDate: new Date().toISOString().slice(0, 10),
    },
  })

  const mutation = useMutation({
    mutationFn: salesApi.createOrder,
    onSuccess: (created: any) => {
      qc.invalidateQueries({ queryKey: ['sales-orders'] })
      toast({ title: 'Sales order created' })
      setModalOpen(false)
      reset()
      if (created?.id) navigate(`/sales/orders/${created.id}`)
    },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<SalesOrder>[] = [
    {
      accessorKey: 'soNo',
      header: 'SO#',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: ({ row }) => (row.original as any).customer?.name || row.original.customerId || '-',
    },
    {
      accessorKey: 'customerPoNo',
      header: 'Customer PO#',
      cell: ({ getValue }) => getValue() as string || <span className="text-muted-foreground">-</span>,
    },
    {
      accessorKey: 'deliveryDate',
      header: 'Delivery Date',
      cell: ({ getValue }) => {
        const d = getValue() as string
        if (!d) return <span className="text-muted-foreground">-</span>
        const days = daysUntil(d)
        return (
          <span className={cn(
            'font-medium',
            days !== null && days < 0 && 'text-red-600',
            days !== null && days >= 0 && days <= 3 && 'text-yellow-600',
          )}>
            {formatDate(d)}
          </span>
        )
      },
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />,
    },
    {
      id: 'dispatch',
      header: 'Dispatch',
      cell: ({ row }) => {
        // Aggregated by the API: itemCount / totalQty / dispatchedQty / dispatchPct
        const so = row.original as SalesOrder & { itemCount?: number; totalQty?: number; dispatchedQty?: number; dispatchPct?: number }
        const totalOrdered = so.totalQty ?? 0
        const totalDispatched = so.dispatchedQty ?? 0
        const pct = so.dispatchPct ?? 0
        if (!so.itemCount) return <span className="text-xs text-muted-foreground">No items</span>
        return (
          <div className="min-w-[90px]">
            <div className="flex justify-between text-xs mb-1">
              <span>{totalDispatched}/{totalOrdered}</span>
              <span>{pct}%</span>
            </div>
            <Progress value={pct} className="h-1.5" />
          </div>
        )
      },
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => navigate(`/sales/orders/${row.original.id}`)}>
          <Eye className="mr-1 h-3 w-3" />View
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Sales Orders"
        description="Manage customer sales orders"
        breadcrumbs={[{ label: 'Sales' }, { label: 'Sales Orders' }]}
        actions={
          <Button onClick={() => { reset({ soDate: new Date().toISOString().slice(0, 10) }); setModalOpen(true) }}>
            <Plus className="mr-2 h-4 w-4" />New SO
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
        searchPlaceholder="Search orders..."
        onRowClick={(row) => navigate(`/sales/orders/${row.id}`)}
      />

      <Modal
        open={modalOpen}
        onOpenChange={setModalOpen}
        title="New Sales Order"
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button onClick={handleSubmit((d) => mutation.mutate(d))} disabled={mutation.isPending}>
              {mutation.isPending ? 'Creating...' : 'Create SO'}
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

          <FormField label="Customer PO Number" error={errors.customerPoNo?.message}>
            <Input {...register('customerPoNo')} placeholder="Customer's purchase order reference" />
          </FormField>

          <div className="grid grid-cols-2 gap-4">
            <FormField label="SO Date" required error={errors.soDate?.message}>
              <Input {...register('soDate')} type="date" />
            </FormField>
            <FormField label="Delivery Date" error={errors.deliveryDate?.message}>
              <Input {...register('deliveryDate')} type="date" />
            </FormField>
          </div>

          <FormField label="Notes" error={errors.notes?.message}>
            <Textarea {...register('notes')} rows={2} placeholder="Special delivery instructions or remarks..." />
          </FormField>

          <p className="text-xs text-muted-foreground">
            Line items can be added from the SO detail page after creation.
          </p>
        </form>
      </Modal>
    </div>
  )
}

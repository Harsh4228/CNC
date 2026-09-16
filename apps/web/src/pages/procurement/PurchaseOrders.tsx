import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { procurementApi } from '@/lib/api'
import { formatDate, formatCurrency } from '@/lib/utils'

type CreateForm = {
  vendorId: string
  poType: 'MATERIAL' | 'SERVICE' | 'SUBCONTRACT'
  expectedDelivery: string
  notes: string
}

type PoRow = {
  id: string
  poNo: string
  poType: string
  status: string
  poDate: string
  expectedDelivery: string | null
  totalAmount: string | null
  vendor: { name: string; code: string } | null
}

export default function PurchaseOrders() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState('')
  const [modalOpen, setModalOpen] = useState(false)

  const { register, handleSubmit, control, reset, watch, formState: { errors } } = useForm<CreateForm>({
    defaultValues: { vendorId: '', poType: 'MATERIAL', expectedDelivery: '', notes: '' },
  })
  const vendorId = watch('vendorId')

  const { data, isLoading } = useQuery({
    queryKey: ['purchase-orders', page, statusFilter],
    queryFn: () => procurementApi.getPurchaseOrders({
      page,
      pageSize: 20,
      ...(statusFilter && { status: statusFilter }),
    }),
    select: (d: any) => d,
  })

  const createMutation = useMutation({
    mutationFn: (form: CreateForm) => procurementApi.createPurchaseOrder({
      vendorId: form.vendorId,
      poType: form.poType,
      expectedDelivery: form.expectedDelivery || null,
      notes: form.notes || null,
    }),
    onSuccess: (po: any) => {
      qc.invalidateQueries({ queryKey: ['purchase-orders'] })
      toast({ title: `PO ${po.poNo} created` })
      setModalOpen(false)
      reset()
      navigate(`/procurement/purchase-orders/${po.id}`)
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<PoRow>[] = [
    {
      accessorKey: 'poNo',
      header: 'PO Number',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      id: 'vendor',
      header: 'Vendor',
      cell: ({ row }) => (
        <div>
          <p className="font-medium text-sm">{row.original.vendor?.name || '-'}</p>
          <p className="text-xs text-muted-foreground font-mono">{row.original.vendor?.code}</p>
        </div>
      ),
    },
    {
      accessorKey: 'poType',
      header: 'Type',
      cell: ({ getValue }) => <Badge variant="outline" className="text-xs">{getValue() as string}</Badge>,
    },
    {
      accessorKey: 'poDate',
      header: 'PO Date',
      cell: ({ getValue }) => <span className="text-sm">{formatDate(getValue() as string)}</span>,
    },
    {
      accessorKey: 'expectedDelivery',
      header: 'Expected Delivery',
      cell: ({ getValue }) => <span className="text-sm text-muted-foreground">{formatDate(getValue() as string) || '—'}</span>,
    },
    {
      accessorKey: 'totalAmount',
      header: 'Amount',
      cell: ({ getValue }) => <span className="font-medium">{formatCurrency(Number(getValue() ?? 0))}</span>,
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
        <Button variant="outline" size="sm" onClick={() => navigate(`/procurement/purchase-orders/${row.original.id}`)}>
          <Eye className="mr-1 h-3 w-3" />View
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Purchase Orders"
        description="Create and manage procurement purchase orders"
        breadcrumbs={[{ label: 'Procurement' }, { label: 'Purchase Orders' }]}
        actions={<Button onClick={() => setModalOpen(true)}><Plus className="mr-2 h-4 w-4" />New PO</Button>}
      />

      <div className="mb-4 flex flex-wrap gap-2">
        {['', 'DRAFT', 'SENT', 'PARTIAL', 'RECEIVED', 'CLOSED', 'CANCELLED'].map(s => (
          <Button
            key={s}
            variant={statusFilter === s ? 'default' : 'outline'}
            size="sm"
            onClick={() => { setStatusFilter(s); setPage(1) }}
          >
            {s || 'All'}
          </Button>
        ))}
      </div>

      <DataTable
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
      />

      <Modal
        open={modalOpen}
        onOpenChange={(o) => { setModalOpen(o); if (!o) reset() }}
        title="New Purchase Order"
        description="Select a vendor and type. You can add line items on the next screen."
        footer={
          <>
            <Button variant="outline" onClick={() => { setModalOpen(false); reset() }}>Cancel</Button>
            <Button
              onClick={handleSubmit((d) => createMutation.mutate(d))}
              disabled={createMutation.isPending || !vendorId}
            >
              {createMutation.isPending ? 'Creating...' : 'Create PO'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <FormField label="Vendor" required error={errors.vendorId?.message}>
            <Controller
              control={control}
              name="vendorId"
              rules={{ required: 'Select a vendor' }}
              render={({ field }) => <VendorCombobox value={field.value} onChange={field.onChange} />}
            />
          </FormField>
          <FormField label="PO Type" required error={errors.poType?.message}>
            <Controller
              control={control}
              name="poType"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="MATERIAL">Material — Raw material / consumables</SelectItem>
                    <SelectItem value="SERVICE">Service — Maintenance, calibration, repairs</SelectItem>
                    <SelectItem value="SUBCONTRACT">Subcontract — Job work / outsourcing</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label="Expected Delivery Date">
            <Input type="date" {...register('expectedDelivery')} />
          </FormField>
          <FormField label="Notes">
            <Textarea {...register('notes')} rows={2} placeholder="Any special instructions for the vendor..." />
          </FormField>
        </div>
      </Modal>
    </div>
  )
}

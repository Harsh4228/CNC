import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, SlidersHorizontal } from 'lucide-react'
import { QuoteSettingsDialog } from '@/components/sales/QuoteSettingsDialog'
import { usePermissions } from '@/hooks/usePermissions'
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
import { formatDate, formatCurrency } from '@/lib/utils'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Quotation, QuotationStatus } from '@/types'

type NewQuotForm = { customerId: string; validUntil: string; notes: string }

const QUOTATION_STATUSES: QuotationStatus[] = ['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'SUPERSEDED']

export default function QuotationList() {
  // Overhead, margin, packing, freight, labour rate and default terms (Sales edit permission)
  const canEditSales = usePermissions().can('sales.edit')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [status, setStatus] = useState<string>('ALL')

  const { data, isLoading } = useQuery({
    queryKey: ['quotations', page, search, status],
    queryFn: () => salesApi.getQuotations({ page, limit: 20, search, ...(status !== 'ALL' && { status }) }),
  })

  const { register, handleSubmit, reset, control, formState: { errors } } = useForm<NewQuotForm>({
    defaultValues: { customerId: '', validUntil: '', notes: '' },
  })

  const createMutation = useMutation({
    mutationFn: (data: NewQuotForm) => salesApi.createQuotation({ customerId: data.customerId, validUntil: data.validUntil || undefined, notes: data.notes || undefined }),
    onSuccess: (quot: any) => {
      qc.invalidateQueries({ queryKey: ['quotations'] })
      setModalOpen(false)
      reset()
      toast({ title: 'Quotation created' })
      if (quot?.id) navigate(`/sales/quotations/${quot.id}`)
    },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<Quotation>[] = [
    {
      accessorKey: 'quotNo',
      header: 'Quot#',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: ({ row }) => (row.original as any).customer?.name || row.original.customerId || '-',
    },
    {
      accessorKey: 'rfqId',
      header: 'RFQ#',
      cell: ({ getValue }) => getValue() ? (
        <span className="font-mono text-xs text-muted-foreground">{(getValue() as string).slice(0, 8)}â€¦</span>
      ) : '-',
    },
    {
      accessorKey: 'validUntil',
      header: 'Valid Until',
      cell: ({ getValue, row }) => {
        const v = getValue() as string
        if (!v) return <span className="text-muted-foreground">-</span>
        // The API reports DRAFT / SENT quotes past their validity as EXPIRED
        const expired = row.original.status === 'EXPIRED'
        return <span className={expired ? 'text-red-600 font-medium' : ''}>{formatDate(v)}</span>
      },
    },
    {
      accessorKey: 'totalAmount',
      header: 'Total',
      cell: ({ getValue }) => {
        const v = getValue()
        return v ? formatCurrency(parseFloat(v as string) || 0) : '-'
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
        <Button variant="outline" size="sm" onClick={() => navigate(`/sales/quotations/${row.original.id}`)}>
          <Eye className="mr-1 h-3 w-3" />View
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Quotations"
        description="Manage customer quotations"
        breadcrumbs={[{ label: 'Sales' }, { label: 'Quotations' }]}
        actions={
          <div className="flex gap-2">
            {canEditSales && (
              <Button variant="outline" onClick={() => setSettingsOpen(true)}>
                <SlidersHorizontal className="mr-2 h-4 w-4" />Quote settings
              </Button>
            )}
            <Button onClick={() => { reset({ customerId: '', validUntil: '', notes: '' }); setModalOpen(true) }}>
              <Plus className="mr-2 h-4 w-4" />New Quotation
            </Button>
          </div>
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
        searchPlaceholder="Search quotations..."
        toolbar={
          <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1) }}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All statuses</SelectItem>
              {QUOTATION_STATUSES.map(s => <SelectItem key={s} value={s}>{s.charAt(0) + s.slice(1).toLowerCase()}</SelectItem>)}
            </SelectContent>
          </Select>
        }
        onRowClick={(row) => navigate(`/sales/quotations/${row.id}`)}
      />
      <Modal
        open={modalOpen}
        onOpenChange={setModalOpen}
        title="New Quotation"
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button onClick={handleSubmit((d) => createMutation.mutate(d))} disabled={createMutation.isPending}>
              {createMutation.isPending ? 'Creatingâ€¦' : 'Create Quotation'}
            </Button>
          </>
        }
      >
        <form className="space-y-4">
          <FormField label="Customer" required error={errors.customerId?.message}>
            <Controller
              name="customerId"
              control={control}
              rules={{ required: 'Customer is required' }}
              render={({ field }) => (
                <CustomerCombobox value={field.value} onChange={field.onChange} placeholder="Search customer..." />
              )}
            />
          </FormField>
          <FormField label="Valid Until">
            <Input {...register('validUntil')} type="date" />
          </FormField>
          <FormField label="Notes">
            <Textarea {...register('notes')} rows={2} placeholder="Any special remarks..." />
          </FormField>
          <p className="text-xs text-muted-foreground">You will be redirected to add line items after creation.</p>
        </form>
      </Modal>
      <QuoteSettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  )
}

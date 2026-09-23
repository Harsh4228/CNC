import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, FileText, Send, AlertTriangle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { KPICard } from '@/components/shared/KPICard'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { dispatchApi } from '@/lib/api'
import { formatDate, formatCurrency, isOverdue } from '@/lib/utils'
import { cn } from '@/lib/utils'
import { Receipt, Clock, IndianRupee } from 'lucide-react'
import type { Invoice } from '@/types'

const schema = z.object({
  dnId: z.string().min(1, 'Required'),
  invoiceDate: z.string().min(1, 'Required'),
  dueDate: z.string().min(1, 'Required'),
  taxPct: z.coerce.number().min(0).max(100).default(18),
  discountAmount: z.coerce.number().min(0).default(0),
  notes: z.string().optional(),
})

type FormData = z.infer<typeof schema>

export default function Invoices() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [sendId, setSendId] = useState<string | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['invoices', page, search],
    queryFn: () => dispatchApi.getInvoices({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  const createMutation = useMutation({
    mutationFn: dispatchApi.createInvoice,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['invoices'] }); toast({ title: 'Invoice created' }); setModalOpen(false); reset() },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const sendMutation = useMutation({
    mutationFn: (id: string) => dispatchApi.sendInvoice(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['invoices'] }); toast({ title: 'Invoice sent to customer' }); setSendId(null) },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const allInvoices = data?.items || []
  // KPI figures are computed by the API across all invoices (not just this page)
  const pending: number = data?.summary?.pending ?? 0
  const overdue: number = data?.summary?.overdue ?? 0
  const totalOutstanding: number = data?.summary?.outstanding ?? 0

  const columns: ColumnDef<Invoice>[] = [
    { accessorKey: 'invNo', header: 'Invoice#', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { id: 'customer', header: 'Customer', cell: ({ row }) => (row.original as any).customer?.name || '-' },
    { id: 'dn', header: 'DN#', cell: ({ row }) => (row.original as any).dispatchNote?.dnNo || '-' },
    { accessorKey: 'invoiceDate', header: 'Invoice Date', cell: ({ getValue }) => formatDate(getValue() as string) },
    {
      accessorKey: 'dueDate', header: 'Due Date',
      cell: ({ getValue, row }) => {
        const d = getValue() as string
        const od = (row.original as any).isOverdue ?? (isOverdue(d) && row.original.status !== 'PAID')
        return (
          <span className={cn('font-medium', od && 'text-red-600')}>
            {formatDate(d)}{od && <AlertTriangle className="ml-1 inline h-3 w-3" />}
          </span>
        )
      },
    },
    { accessorKey: 'totalAmount', header: 'Amount', cell: ({ getValue }) => <span className="font-medium">{formatCurrency(Number(getValue()) || 0)}</span> },
    { accessorKey: 'taxAmount', header: 'Tax', cell: ({ getValue }) => formatCurrency(Number(getValue()) || 0) },
    { accessorKey: 'balanceDue', header: 'Balance', cell: ({ getValue }) => formatCurrency(Number(getValue()) || 0) },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <FileText className="mr-1 h-3 w-3" />Print
          </Button>
          {row.original.status === 'DRAFT' && (
            <Button size="sm" onClick={() => setSendId(row.original.id)}>
              <Send className="mr-1 h-3 w-3" />Send
            </Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Invoices"
        description="Create and manage customer invoices"
        breadcrumbs={[{ label: 'Dispatch' }, { label: 'Invoices' }]}
        actions={<Button onClick={() => setModalOpen(true)}><Plus className="mr-2 h-4 w-4" />New Invoice</Button>}
      />

      <div className="grid grid-cols-3 gap-4">
        <KPICard title="Pending Invoices" value={pending} icon={Receipt} color="blue" />
        <KPICard title="Overdue" value={overdue} icon={AlertTriangle} color="red" />
        <KPICard title="Outstanding" value={formatCurrency(totalOutstanding)} icon={IndianRupee} color="yellow" />
      </div>

      <DataTable
        columns={columns}
        data={allInvoices}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search invoices..."
      />

      <Modal open={modalOpen} onOpenChange={setModalOpen} title="New Invoice"
        footer={<>
          <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
          <Button onClick={handleSubmit((d) => createMutation.mutate(d))} disabled={createMutation.isPending}>{createMutation.isPending ? 'Creating...' : 'Create'}</Button>
        </>}
      >
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Dispatch Note ID" required error={errors.dnId?.message} className="col-span-2"><Input {...register('dnId')} /></FormField>
          <FormField label="Invoice Date" required error={errors.invoiceDate?.message}><Input {...register('invoiceDate')} type="date" /></FormField>
          <FormField label="Due Date" required error={errors.dueDate?.message}><Input {...register('dueDate')} type="date" /></FormField>
          <FormField label="Tax Rate (%)" error={errors.taxPct?.message}><Input {...register('taxPct')} type="number" min="0" max="100" step="0.1" defaultValue="18" /></FormField>
          <FormField label="Discount (₹)" error={errors.discountAmount?.message}><Input {...register('discountAmount')} type="number" min="0" step="0.01" defaultValue="0" /></FormField>
          <FormField label="Notes" error={errors.notes?.message} className="col-span-2"><Input {...register('notes')} /></FormField>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!sendId}
        onOpenChange={(o) => !o && setSendId(null)}
        title="Send Invoice"
        description="Send this invoice to the customer via email? The invoice status will change to SENT."
        onConfirm={() => sendId && sendMutation.mutate(sendId)}
        isLoading={sendMutation.isPending}
        confirmLabel="Send Invoice"
        variant="default"
      />
    </div>
  )
}

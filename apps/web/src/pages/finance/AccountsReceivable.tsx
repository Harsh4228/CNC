import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { IndianRupee, AlertTriangle, CheckCircle, HandCoins } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { KPICard } from '@/components/shared/KPICard'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { financeApi } from '@/lib/api'
import { formatDate, formatCurrency } from '@/lib/utils'
import { cn } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'
import { usePermissions } from '@/hooks/usePermissions'
import { CustomerCreditDialog } from '@/components/finance/CustomerCreditDialog'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

const paymentSchema = z.object({
  invoiceId: z.string().min(1, 'Required'),
  amount: z.coerce.number().min(0.01, 'Must be > 0'),
  paymentDate: z.string().min(1, 'Required'),
  paymentMode: z.enum(['CASH', 'CHEQUE', 'NEFT', 'RTGS', 'UPI']),
  referenceNo: z.string().optional(),
  notes: z.string().optional(),
})

type PaymentForm = z.infer<typeof paymentSchema>

export default function AccountsReceivable() {
  const tableQuery = useTableQuery('pages-finance-accounts-receivable')


  const qc = useQueryClient()
  const [payModalOpen, setPayModalOpen] = useState(false)
  const [selectedInvoice, setSelectedInvoice] = useState<any>(null)
  /** The customer whose credit with us is open in the dialog */
  const [creditOf, setCreditOf] = useState<string | null>(null)
  const { can } = usePermissions()
  // Credit customers have with us: credit notes issued after they had already paid
  const { data: credits } = useQuery({ queryKey: ['customer-credits'], queryFn: financeApi.getCustomerCredits })

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['ar-invoices', ...tableQuery.queryKey],
    queryFn: () => financeApi.getReceivables({ ...tableQuery.params }),
  })

  const { register, handleSubmit, reset, control, setValue, formState: { errors } } = useForm<PaymentForm>({
    resolver: zodResolver(paymentSchema),
  })

  const paymentMutation = useMutation({
    mutationFn: financeApi.recordPayment,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ar-invoices'] })
      qc.invalidateQueries({ queryKey: ['invoices'] })
      toast({ title: 'Payment recorded successfully' })
      setPayModalOpen(false)
      setSelectedInvoice(null)
      reset()
    },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
  })

  const openPayModal = (invoice: any) => {
    setSelectedInvoice(invoice)
    setValue('invoiceId', invoice.id)
    setValue('amount', invoice.balanceDue)
    setValue('paymentDate', todayISO())
    setPayModalOpen(true)
  }

  // Balances, overdue flags, totals and ageing are computed by the API across all matching invoices
  const allInvoices: any[] = data?.items ?? []
  const summary = data?.summary

  const columns: ColumnDef<any>[] = [
    {
      accessorKey: 'invNo',
      header: 'Invoice#',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: ({ row }) => row.original.customerName ?? <span className="text-muted-foreground">—</span>, accessorFn: (record) => record?.customerName},
    {
      accessorKey: 'invoiceDate',
      header: 'Invoice Date',
      cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' }},
    {
      accessorKey: 'dueDate',
      header: 'Due Date',
      cell: ({ getValue, row }) => {
        const d = getValue() as string
        const od = !!row.original.isOverdue
        return (
          <span className={cn('font-medium', od && 'text-red-600')}>
            {d ? formatDate(d) : '—'}
            {od && <AlertTriangle className="ml-1 inline h-3 w-3" />}
          </span>
        )
      }, meta: { filterType: 'date' }},
    {
      accessorKey: 'totalAmount',
      header: 'Invoice Amt',
      cell: ({ getValue }) => formatCurrency(Number(getValue())), meta: { filterType: 'number' }},
    {
      accessorKey: 'paidAmount',
      header: 'Paid',
      cell: ({ getValue }) => <span className="text-green-600">{formatCurrency(Number(getValue()))}</span>, meta: { filterType: 'number' }},
    {
      id: 'balance',
      header: 'Balance Due',
      // below zero: the customer has that much credit with us on this invoice
      cell: ({ row }) => Number(row.original.balanceDue) < 0
        ? <span className="font-bold text-emerald-700" title="A credit note was issued after the customer paid">Credit {formatCurrency(-Number(row.original.balanceDue))}</span>
        : (
          <span className={cn('font-bold', Number(row.original.balanceDue) > 0 ? 'text-red-600' : 'text-green-600')}>
            {formatCurrency(Number(row.original.balanceDue))}
          </span>
        ), accessorFn: (record) => record?.balanceDue},
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' }},
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => row.original.status !== 'PAID' && row.original.status !== 'CANCELLED' && Number(row.original.balanceDue) > 0 ? (
        <Button size="sm" onClick={() => openPayModal(row.original)}>
          <CheckCircle className="mr-1 h-3 w-3" />Record Payment
        </Button>
      ) : null,
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Accounts Receivable"
        description="Track customer invoices and outstanding balances"
        breadcrumbs={[{ label: 'Finance' }, { label: 'Accounts Receivable' }]}
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KPICard title="Total Receivable" value={formatCurrency(summary?.totalReceivable ?? 0)} icon={IndianRupee} color="blue" />
        <KPICard title="Overdue Invoices" value={summary?.overdueCount ?? 0} icon={AlertTriangle} color="red" />
        <KPICard title="Paid Invoices" value={summary?.paidCount ?? 0} icon={CheckCircle} color="green" />
        <KPICard title="Customer credit (we owe)" value={formatCurrency(credits?.total ?? 0)} icon={HandCoins} color="green" />
      </div>

      {(credits?.items.length ?? 0) > 0 && (
        <div className="rounded-lg border bg-card p-3">
          <p className="text-sm font-semibold">Credit customers have with us</p>
          <p className="mb-2 text-xs text-muted-foreground">Credit notes issued after the customer had already paid. Use the credit on their next invoice, or pay it back.</p>
          <ul className="divide-y text-sm">
            {(credits?.items ?? []).map(c => (
              <li key={c.customerId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="font-medium">{c.customerName}</span>
                <span className="flex items-center gap-3">
                  <span className="font-bold text-emerald-700">{formatCurrency(c.credit)}</span>
                  <Button size="sm" variant="outline" onClick={() => setCreditOf(c.customerId)}>Use or refund</Button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <CustomerCreditDialog customerId={creditOf} onClose={() => setCreditOf(null)} canEdit={can('finance.edit')} />

      {summary?.ageing?.length > 0 && (
        <div className="grid grid-cols-2 gap-3 rounded-lg border bg-card p-3 text-sm md:grid-cols-5">
          {summary.ageing.map((b: { bucket: string; label: string; amount: number }) => (
            <div key={b.bucket}>
              <p className="text-xs text-muted-foreground">{b.label}</p>
              <p className={cn('font-semibold', b.bucket !== 'NOT_DUE' && b.amount > 0 && 'text-red-600')}>
                {formatCurrency(b.amount)}
              </p>
            </div>
          ))}
        </div>
      )}

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<any>(params => financeApi.getReceivables({ ...params }))}
        columns={columns}
        data={allInvoices}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search by invoice number..."
      />

      <Modal
        open={payModalOpen}
        onOpenChange={(o) => { setPayModalOpen(o); if (!o) { setSelectedInvoice(null); reset() } }}
        title="Record Payment"
        footer={
          <>
            <Button variant="outline" onClick={() => setPayModalOpen(false)}>Cancel</Button>
            <Button onClick={handleSubmit((d) => paymentMutation.mutate(d))} disabled={paymentMutation.isPending}>
              {paymentMutation.isPending ? 'Recording...' : 'Record Payment'}
            </Button>
          </>
        }
      >
        {selectedInvoice && (
          <div className="p-3 bg-muted rounded mb-4 text-sm space-y-1">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Invoice:</span>
              <strong className="font-mono">{selectedInvoice.invNo}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Customer:</span>
              <strong>{selectedInvoice.customerName}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Invoice Amount:</span>
              <span>{formatCurrency(Number(selectedInvoice.totalAmount))}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Already Paid:</span>
              <span className="text-green-600">{formatCurrency(Number(selectedInvoice.paidAmount))}</span>
            </div>
            {Number(selectedInvoice.creditedAmount) > 0 && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Credit notes:</span>
                <span>− {formatCurrency(Number(selectedInvoice.creditedAmount))}</span>
              </div>
            )}
            {Number(selectedInvoice.adjustedAmount) !== 0 && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">{Number(selectedInvoice.adjustedAmount) > 0 ? 'Customer credit used:' : 'Credit moved off:'}</span>
                <span>{Number(selectedInvoice.adjustedAmount) > 0 ? '− ' : '+ '}{formatCurrency(Math.abs(Number(selectedInvoice.adjustedAmount)))}</span>
              </div>
            )}
            <div className="flex justify-between border-t pt-1 mt-1">
              <span className="text-muted-foreground font-medium">Balance Due:</span>
              <strong className="text-red-600">{formatCurrency(Number(selectedInvoice.balanceDue))}</strong>
            </div>
          </div>
        )}
        <form className="space-y-4">
          <input type="hidden" {...register('invoiceId')} />
          <FormField label="Payment Amount (₹)" required error={errors.amount?.message}>
            <Input {...register('amount')} type="number" step="0.01" min="0.01" />
          </FormField>
          <FormField label="Payment Date" required error={errors.paymentDate?.message}>
            <DateInput {...register('paymentDate')} />
          </FormField>
          <FormField label="Payment Mode" required error={errors.paymentMode?.message}>
            <Controller
              control={control}
              name="paymentMode"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue placeholder="Select mode" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NEFT">NEFT</SelectItem>
                    <SelectItem value="RTGS">RTGS</SelectItem>
                    <SelectItem value="UPI">UPI</SelectItem>
                    <SelectItem value="CHEQUE">Cheque</SelectItem>
                    <SelectItem value="CASH">Cash</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label="Reference / UTR Number" error={errors.referenceNo?.message}>
            <Input {...register('referenceNo')} placeholder="Transaction reference or cheque number" />
          </FormField>
          <FormField label="Notes" error={errors.notes?.message}>
            <Input {...register('notes')} placeholder="Optional remarks" />
          </FormField>
        </form>
      </Modal>
    </div>
  )
}

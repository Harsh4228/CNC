import { MoreMenu } from '@/components/sales/DocBlocks'
import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useState } from 'react'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, FileText, Send, AlertTriangle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { KPICard } from '@/components/shared/KPICard'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { dispatchApi } from '@/lib/api'
import { formatDate, formatCurrency, isOverdue } from '@/lib/utils'
import { cn } from '@/lib/utils'
import { Receipt, IndianRupee } from 'lucide-react'
import type { Invoice } from '@/types'
import { EinvoiceDialog, type EinvoiceTarget } from '@/components/dispatch/EinvoiceDialog'
import { apiMessage } from '@/lib/errors'

type WithIrn = { irn?: string | null; irnCancelledAt?: string | null }

export default function Invoices() {
  const del = usePermanentDelete('invoices', { document: true })
  const tableQuery = useTableQuery('pages-dispatch-invoices')


  const navigate = useNavigate()
  const qc = useQueryClient()
  const [sendId, setSendId] = useState<string | null>(null)
  const [einvoice, setEinvoice] = useState<EinvoiceTarget | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['invoices', ...tableQuery.queryKey],
    queryFn: () => dispatchApi.getInvoices({ ...tableQuery.params }),
  })

  const sendMutation = useMutation({
    mutationFn: (id: string) => dispatchApi.sendInvoice(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['invoices'] }); toast({ title: 'Invoice marked as sent' }); setSendId(null) },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
  })

  const allInvoices = data?.items || []
  // Company rules → Invoicing: companies under the e-invoice limit do not see its buttons
  const einvoiceOn = data?.einvoiceMode !== 'OFF'
  // KPI figures are computed by the API across all invoices (not just this page)
  const pending: number = data?.summary?.pending ?? 0
  const overdue: number = data?.summary?.overdue ?? 0
  const totalOutstanding: number = data?.summary?.outstanding ?? 0

  const columns: ColumnDef<Invoice>[] = [
    { accessorKey: 'invNo', header: 'Invoice#', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { id: 'customer', header: 'Customer', cell: ({ row }) => (row.original as any).customer?.name || '-' },
    { id: 'dn', header: 'DN#', cell: ({ row }) => (row.original as any).dispatchNote?.dnNo || '-' },
    { accessorKey: 'invoiceDate', header: 'Invoice Date', cell: ({ getValue }) => formatDate(getValue() as string) , meta: { filterType: 'date' }},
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
      }, meta: { filterType: 'date' }},
    { accessorKey: 'totalAmount', header: 'Amount', cell: ({ getValue }) => <span className="font-medium">{formatCurrency(Number(getValue()) || 0)}</span> , meta: { filterType: 'number' }},
    { accessorKey: 'taxAmount', header: 'Tax', cell: ({ getValue }) => formatCurrency(Number(getValue()) || 0) , meta: { filterType: 'number' }},
    // below zero: a credit note issued after the customer paid left them credit with us (Finance → Receivables)
    { accessorKey: 'balanceDue', header: 'Balance', cell: ({ getValue }) => {
      const b = Number(getValue()) || 0
      return b < 0 ? <span className="font-medium text-emerald-700" title="Credit the customer has with us">Credit {formatCurrency(-b)}</span> : formatCurrency(b)
    }, meta: { filterType: 'number' }},
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
    {
      id: 'actions', header: '',
      cell: ({ row }) => (
        (() => {
          const r = row.original
          const e = r as WithIrn
          const live = !!e.irn && !e.irnCancelledAt
          const sent = ['SENT', 'PARTIALLY_PAID', 'PAID', 'OVERDUE'].includes(r.status)
          const open = () => navigate(`/dispatch/invoices/${r.id}/print`)
          // One visible action: Send for a draft, otherwise Print; everything else in the menu
          return (
            <div className="flex items-center justify-end gap-2" onClick={(ev) => ev.stopPropagation()}>
              {r.status === 'DRAFT'
                ? <Button size="sm" onClick={() => setSendId(r.id)}><Send className="mr-1 h-3 w-3" />Send</Button>
                : <Button variant="outline" size="sm" onClick={open}><FileText className="mr-1 h-3 w-3" />Print</Button>}
              <MoreMenu iconOnly actions={[
                { label: 'Open / print', hidden: r.status !== 'DRAFT', onSelect: open },
                { label: live ? 'E-invoice (IRN done)' : 'E-invoice', hidden: !(sent && (einvoiceOn || live)),
                  onSelect: () => setEinvoice({ kind: 'invoices', id: r.id, number: r.invNo, irn: e.irn ?? null, irnCancelled: !!e.irnCancelledAt }) },
                { label: 'Make a credit note', hidden: !sent, onSelect: () => navigate(`/dispatch/credit-notes/new?invoiceId=${r.id}`) },
              ]} />
            </div>
          )
        })()
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Invoices"
        description="Bills raised against dispatched goods, and what is still to be paid"
        breadcrumbs={[{ label: 'Dispatch' }, { label: 'Invoices' }]}
        actions={<Button onClick={() => navigate('/dispatch/invoices/new')}><Plus className="mr-2 h-4 w-4" />New invoice</Button>}
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <KPICard title="Pending Invoices" value={pending} icon={Receipt} color="blue" />
        <KPICard title="Overdue" value={overdue} icon={AlertTriangle} color="red" />
        <KPICard title="Outstanding" value={formatCurrency(totalOutstanding)} icon={IndianRupee} color="yellow" />
      </div>

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Invoice>(params => dispatchApi.getInvoices({ ...params }))}
        columns={columns}
        data={allInvoices}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search invoices..."
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}

      <EinvoiceDialog target={einvoice} onClose={() => setEinvoice(null)} />
      <ConfirmDialog
        open={!!sendId}
        onOpenChange={(o) => !o && setSendId(null)}
        title="Mark as sent"
        description="Mark this invoice as given to the customer. From then on it is a bill: it counts in receivables, goes to the Tally export and the customer portal, and its amounts can no longer be changed (make a credit note instead). Nothing is e-mailed — print it or share the PDF yourself."
        onConfirm={() => sendId && sendMutation.mutate(sendId)}
        isLoading={sendMutation.isPending}
        confirmLabel="Mark as sent"
        variant="default"
      />
    </div>
  )
}

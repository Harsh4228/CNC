import { MoreMenu } from '@/components/sales/DocBlocks'
// Dispatch → Credit notes: notes to customers against an invoice. Draft → Issue (the customer owes less on the
// invoice) → Cancel if needed (the amount goes back on the invoice).
import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { FileText, Plus } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { useTableQuery } from '@/hooks/useTableQuery'
import { usePermissions } from '@/hooks/usePermissions'
import { dispatchApi } from '@/lib/api'
import { formatCurrency, formatDate } from '@/lib/utils'
import { CREDIT_REASONS, serverMessage, type CreditReason } from '@/lib/gstNotes'
import { EinvoiceDialog, type EinvoiceTarget } from '@/components/dispatch/EinvoiceDialog'

interface Row {
  id: string; noteNo: string; noteDate: string; reason: CreditReason; totalAmount: string; status: string
  invNo: string; invoiceStatus: string; customerName: string; irn: string | null
}

export default function CreditNotes() {
  const del = usePermanentDelete('credit-notes', { document: true })
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { canEdit } = usePermissions()
  const editable = canEdit('finance')
  const tableQuery = useTableQuery('dispatch-credit-notes')
  const [issueRow, setIssueRow] = useState<Row | null>(null)
  const [cancelRow, setCancelRow] = useState<Row | null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [einvoice, setEinvoice] = useState<EinvoiceTarget | null>(null)

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['credit-notes', ...tableQuery.queryKey],
    queryFn: () => dispatchApi.getCreditNotes({ ...tableQuery.params }),
  })
  const done = (title: string) => {
    qc.invalidateQueries({ queryKey: ['credit-notes'] })
    qc.invalidateQueries({ queryKey: ['invoices'] })
    toast({ title })
  }
  const issue = useMutation({
    mutationFn: (id: string) => dispatchApi.issueCreditNote(id),
    onSuccess: (r: { noteNo: string; balanceDue: number }) => { setIssueRow(null); done(`Credit note ${r.noteNo} issued — invoice balance now ${formatCurrency(r.balanceDue)}`) },
    onError: (e) => toast({ title: 'Not issued', description: serverMessage(e), variant: 'destructive' }),
  })
  const cancel = useMutation({
    mutationFn: (id: string) => dispatchApi.cancelCreditNote(id, cancelReason),
    onSuccess: (r: { noteNo: string }) => { setCancelRow(null); setCancelReason(''); done(`Credit note ${r.noteNo} cancelled`) },
    onError: (e) => toast({ title: 'Not cancelled', description: serverMessage(e), variant: 'destructive' }),
  })

  const columns: ColumnDef<Row>[] = [
    { accessorKey: 'noteNo', header: 'Credit note', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'noteDate', header: 'Date', cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' } },
    { accessorKey: 'customerName', header: 'Customer' },
    { accessorKey: 'invNo', header: 'Invoice', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'reason', header: 'Reason', cell: ({ getValue }) => CREDIT_REASONS[getValue() as CreditReason] ?? String(getValue()), meta: { filterType: 'select' } },
    { accessorKey: 'totalAmount', header: 'Amount', cell: ({ getValue }) => <span className="font-medium">{formatCurrency(Number(getValue()))}</span>, meta: { filterType: 'number' } },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' } },
    {
      id: 'actions', header: '',
      cell: ({ row }) => (
        (() => {
          const r = row.original
          const open = () => navigate(`/dispatch/credit-notes/${r.id}/print`)
          const draft = editable && r.status === 'DRAFT'
          // A draft whose invoice was cancelled can never be issued: say so instead of offering Issue
          const stranded = r.status === 'DRAFT' && r.invoiceStatus === 'CANCELLED'
          return (
            <div className="flex items-center justify-end gap-2" onClick={(ev) => ev.stopPropagation()}>
              {stranded
                ? <span className="text-xs font-medium text-destructive">Invoice cancelled</span>
                : draft
                ? <Button size="sm" onClick={() => setIssueRow(r)}>Issue</Button>
                : <Button variant="outline" size="sm" onClick={open}><FileText className="mr-1 h-3 w-3" />Print</Button>}
              <MoreMenu iconOnly actions={[
                { label: 'Open / print', hidden: !draft, onSelect: open },
                { label: r.irn ? 'E-invoice (IRN done)' : 'E-invoice', hidden: !(editable && r.status === 'ISSUED' && (data?.einvoiceMode !== 'OFF' || !!r.irn)),
                  onSelect: () => setEinvoice({ kind: 'credit-notes', id: r.id, number: r.noteNo, irn: r.irn }) },
                { label: 'Cancel credit note', danger: true, hidden: !(editable && r.status !== 'CANCELLED'), onSelect: () => setCancelRow(r) },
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
        title="Credit Notes"
        description="Give a customer credit against an invoice: goods returned or rejected, a rate charged too high, a later discount"
        breadcrumbs={[{ label: 'Dispatch' }, { label: 'Credit Notes' }]}
        actions={editable && <Button onClick={() => navigate('/dispatch/credit-notes/new')}><Plus className="mr-2 h-4 w-4" />New credit note</Button>}
      />
      <DataTable
        {...tableQuery.tableProps}
        capabilities={data?.tableCapabilities}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        error={error instanceof Error ? error.message : undefined}
        onRetry={() => { void refetch() }}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onExport={() => tableQuery.exportAll<Row>(params => dispatchApi.getCreditNotes({ ...params }))}
        searchable
        searchPlaceholder="Search note, invoice or customer…"
        emptyMessage={editable ? 'No credit notes yet. Press "New credit note" at the top.' : 'No credit notes yet.'}
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
      <EinvoiceDialog target={einvoice} onClose={() => setEinvoice(null)} />
      <ConfirmDialog
        open={!!issueRow}
        onOpenChange={(o) => !o && setIssueRow(null)}
        title={`Issue ${issueRow?.noteNo ?? ''}?`}
        description={issueRow ? `${issueRow.customerName} will owe ${formatCurrency(Number(issueRow.totalAmount))} less on invoice ${issueRow.invNo}.` : ''}
        confirmLabel="Issue credit note"
        variant="default"
        isLoading={issue.isPending}
        onConfirm={() => issueRow && issue.mutate(issueRow.id)}
      />
      <ConfirmDialog
        open={!!cancelRow}
        onOpenChange={(o) => { if (!o) { setCancelRow(null); setCancelReason('') } }}
        title={`Cancel ${cancelRow?.noteNo ?? ''}?`}
        description={cancelRow?.status === 'ISSUED'
          ? `The ${formatCurrency(Number(cancelRow.totalAmount))} goes back on invoice ${cancelRow.invNo}: the customer owes it again.`
          : 'The draft will be kept as cancelled.'}
        confirmLabel="Cancel credit note"
        isLoading={cancel.isPending}
        onConfirm={() => cancelRow && cancel.mutate(cancelRow.id)}
      >
        <Input className="mt-3" placeholder="Reason (optional)" maxLength={1000} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} aria-label="Reason for cancelling" />
      </ConfirmDialog>
    </div>
  )
}

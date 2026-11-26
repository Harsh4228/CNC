// Procurement → Debit notes: notes to vendors for rejected material, short supply or a rate above the PO.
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
import { procurementApi } from '@/lib/api'
import { formatCurrency, formatDate } from '@/lib/utils'
import { DEBIT_REASONS, serverMessage, type DebitReason } from '@/lib/gstNotes'

interface Row { id: string; noteNo: string; noteDate: string; reason: DebitReason; totalAmount: string; status: string; vendorName: string; grnNo: string | null }

export default function DebitNotes() {
  const del = usePermanentDelete('debit-notes', { document: true })
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { can, canEdit } = usePermissions()
  const editable = canEdit('procurement')
  const approver = can('procurement.approve')
  const tableQuery = useTableQuery('procurement-debit-notes')
  const [issueRow, setIssueRow] = useState<Row | null>(null)
  const [cancelRow, setCancelRow] = useState<Row | null>(null)
  const [cancelReason, setCancelReason] = useState('')

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['debit-notes', ...tableQuery.queryKey],
    queryFn: () => procurementApi.getDebitNotes({ ...tableQuery.params }),
  })
  const issue = useMutation({
    mutationFn: (id: string) => procurementApi.issueDebitNote(id),
    onSuccess: (r: { noteNo: string }) => { setIssueRow(null); qc.invalidateQueries({ queryKey: ['debit-notes'] }); toast({ title: `Debit note ${r.noteNo} issued` }) },
    onError: (e) => toast({ title: 'Not issued', description: serverMessage(e), variant: 'destructive' }),
  })
  const cancel = useMutation({
    mutationFn: (id: string) => procurementApi.cancelDebitNote(id, cancelReason),
    onSuccess: (r: { noteNo: string }) => { setCancelRow(null); setCancelReason(''); qc.invalidateQueries({ queryKey: ['debit-notes'] }); toast({ title: `Debit note ${r.noteNo} cancelled` }) },
    onError: (e) => toast({ title: 'Not cancelled', description: serverMessage(e), variant: 'destructive' }),
  })

  const columns: ColumnDef<Row>[] = [
    { accessorKey: 'noteNo', header: 'Debit note', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'noteDate', header: 'Date', cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' } },
    { accessorKey: 'vendorName', header: 'Vendor' },
    { accessorKey: 'grnNo', header: 'GRN', cell: ({ getValue }) => <span className="font-mono">{(getValue() as string | null) ?? '—'}</span> },
    { accessorKey: 'reason', header: 'Reason', cell: ({ getValue }) => DEBIT_REASONS[getValue() as DebitReason] ?? String(getValue()), meta: { filterType: 'select' } },
    { accessorKey: 'totalAmount', header: 'Amount', cell: ({ getValue }) => <span className="font-medium">{formatCurrency(Number(getValue()))}</span>, meta: { filterType: 'number' } },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' } },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => navigate(`/procurement/debit-notes/${row.original.id}/print`)}><FileText className="mr-1 h-3 w-3" />Print</Button>
          {approver && row.original.status === 'DRAFT' && <Button size="sm" onClick={() => setIssueRow(row.original)}>Issue</Button>}
          {approver && row.original.status !== 'CANCELLED' && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setCancelRow(row.original)}>Cancel</Button>}
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Debit Notes"
        description="Claim money back from a vendor: material rejected and returned, short supply, or a rate above the PO"
        breadcrumbs={[{ label: 'Procurement' }, { label: 'Debit Notes' }]}
        actions={editable && <Button onClick={() => navigate('/procurement/debit-notes/new')}><Plus className="mr-2 h-4 w-4" />New debit note</Button>}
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
        onExport={() => tableQuery.exportAll<Row>(params => procurementApi.getDebitNotes({ ...params }))}
        searchable
        searchPlaceholder="Search note or vendor…"
        emptyMessage={editable ? 'No debit notes yet. Press "New debit note" at the top.' : 'No debit notes yet.'}
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
      <ConfirmDialog
        open={!!issueRow}
        onOpenChange={(o) => !o && setIssueRow(null)}
        title={`Issue ${issueRow?.noteNo ?? ''}?`}
        description={issueRow ? `${issueRow.vendorName} will be debited ${formatCurrency(Number(issueRow.totalAmount))}. Send them the printed note.` : ''}
        confirmLabel="Issue debit note"
        variant="default"
        isLoading={issue.isPending}
        onConfirm={() => issueRow && issue.mutate(issueRow.id)}
      />
      <ConfirmDialog
        open={!!cancelRow}
        onOpenChange={(o) => { if (!o) { setCancelRow(null); setCancelReason('') } }}
        title={`Cancel ${cancelRow?.noteNo ?? ''}?`}
        description="The note stays on record as cancelled."
        confirmLabel="Cancel debit note"
        isLoading={cancel.isPending}
        onConfirm={() => cancelRow && cancel.mutate(cancelRow.id)}
      >
        <Input className="mt-3" placeholder="Reason (optional)" maxLength={1000} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} aria-label="Reason for cancelling" />
      </ConfirmDialog>
    </div>
  )
}

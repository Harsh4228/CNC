import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useState } from 'react'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Undo2 } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { storesApi } from '@/lib/api'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { apiMessage } from '@/lib/errors'
import { usePermissions } from '@/hooks/usePermissions'
import { ReturnHeaderFields, emptyReturnHeader, returnHeaderBody, type ReturnHeaderState } from '@/components/production/board/ReturnToCustomerDialog'
import { formatDate, formatQty } from '@/lib/utils'

type Row = {
  id: string; receiptNo: string; source: 'VENDOR' | 'CUSTOMER'; challanNo: string; challanDate: string
  vehicleNo: string | null; party: string | null; lineCount: number; totalQty: string
  /** Against the sender's challan */
  shortQty: number; excessQty: number
  /** Rejected on arrival, not yet sent back to the customer */
  rejectsPending: number
}
type DetailLine = {
  id: string; itemName: string; itemCode: string; unit: string | null; qtyReceived: string; qtyAccepted: string; qtyRejected: string
  rejectionReason: string | null; qtyOnChallan: string | null; rejectsReturned: number
}

/** `embedded`: shown as the Customer material tab of Goods Receipt (no own header) */
export default function ItemInward({ embedded }: { embedded?: boolean } = {}) {
  const del = usePermanentDelete('item-receipts', { document: true })
  const tableQuery = useTableQuery('pages-stores-item-inward')


  const navigate = useNavigate()
  const qc = useQueryClient()
  const canReturn = usePermissions().can('stores.edit')
  const [selected, setSelected] = useState<string | null>(null)
  /** An inward line whose rejected pieces go back to the customer */
  const [sending, setSending] = useState<DetailLine | null>(null)
  const [sendQty, setSendQty] = useState('')
  const [head, setHead] = useState<ReturnHeaderState>(emptyReturnHeader)
  const pendingOf = (l: DetailLine) => Math.max(0, Number(l.qtyRejected) - Number(l.rejectsReturned ?? 0))
  const sendBack = useMutation({
    mutationFn: () => storesApi.returnInwardRejects(sending!.id, { ...returnHeaderBody(head), qty: Number(sendQty) }),
    onSuccess: (r: { id: string; returnNo: string; qty: number }) => {
      for (const k of ['item-receipts', 'item-receipt', 'material-returns']) qc.invalidateQueries({ queryKey: [k] })
      toast({ title: `${r.qty} rejected pieces go back on ${r.returnNo}`, description: 'Opening the return challan to print.' })
      setSending(null)
      navigate(`/dispatch/return-challans/${r.id}/print`)
    },
    onError: (e: unknown) => toast({ title: 'Could not make the return challan', description: apiMessage(e), variant: 'destructive' }),
  })

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['item-receipts', ...tableQuery.queryKey],
    queryFn: () => storesApi.getItemReceipts({ ...tableQuery.params }),
  })
  const { data: detail } = useQuery({
    queryKey: ['item-receipt', selected],
    queryFn: () => storesApi.getItemReceipt(selected!),
    enabled: !!selected,
  })

  const columns: ColumnDef<Row>[] = [
    { accessorKey: 'receiptNo', header: 'Receipt', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    {
      accessorKey: 'source', header: 'From',
      cell: ({ getValue }) => getValue() === 'CUSTOMER'
        ? <Badge variant="info" className="whitespace-nowrap text-xs">Customer</Badge>
        : <Badge variant="outline" className="whitespace-nowrap text-xs">Vendor</Badge>,
    },
    { accessorKey: 'party', header: 'Name', cell: ({ getValue }) => (getValue() as string) || '-' },
    {
      id: 'challan', header: 'Challan',
      cell: ({ row: { original: r } }) => (
        <div className="text-xs"><p className="font-mono">{r.challanNo}</p><p className="text-muted-foreground">{formatDate(r.challanDate)}</p></div>
      ), accessorFn: (record) => [record?.challanNo, record?.challanDate].filter(value => value !== null && value !== undefined).join(' ')},
    { accessorKey: 'lineCount', header: 'Lines' , meta: { filterType: 'number' }},
    { accessorKey: 'totalQty', header: 'Accepted qty', cell: ({ getValue }) => Number(getValue()).toLocaleString('en-IN') , meta: { filterType: 'number' }},
    {
      // What does not match: short / excess against their challan, rejected pieces still with us
      id: 'flags', header: 'Check',
      cell: ({ row: { original: r } }) => (
        <div className="flex flex-wrap gap-1">
          {r.shortQty > 0 && <Badge variant="warning" className="whitespace-nowrap text-xs">Short {r.shortQty}</Badge>}
          {r.excessQty > 0 && <Badge variant="info" className="whitespace-nowrap text-xs">Excess {r.excessQty}</Badge>}
          {r.rejectsPending > 0 && <Badge variant="destructive" className="whitespace-nowrap text-xs">{r.rejectsPending} rejected to send back</Badge>}
        </div>
      ),
      accessorFn: (r) => [r.shortQty ? 'short' : '', r.excessQty ? 'excess' : '', r.rejectsPending ? 'rejected' : ''].join(' '),
    },
    {
      id: 'actions', header: '',
      cell: ({ row }) => <Button variant="outline" size="sm" onClick={() => setSelected(row.original.id)}><Eye className="mr-1 h-3 w-3" />View</Button>,
    },
  ]

  return (
    <div>
      {!embedded && <PageHeader
        title="Item Inward"
        description="Items received on a challan, from vendors and customers"
        breadcrumbs={[{ label: 'Stores' }, { label: 'Item Inward' }]}
        actions={<Button onClick={() => navigate('/stores/item-inward/new')}><Plus className="mr-2 h-4 w-4" />Receive Items</Button>}
      />}
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Row>(params => storesApi.getItemReceipts({ ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
      <Modal open={!!selected} onOpenChange={(o) => { if (!o) setSelected(null) }}
        title={detail ? `Receipt ${detail.receiptNo}` : 'Receipt'} description={detail ? `${detail.party ?? ''} · Challan ${detail.challanNo}` : ''}>
        {detail && (
          <div className="space-y-2">
            {(detail.lines as DetailLine[]).map((l) => {
              const gap = l.qtyOnChallan === null ? 0 : Number(l.qtyOnChallan) - Number(l.qtyReceived)
              const pending = pendingOf(l)
              return (
                <div key={l.id} className="rounded-md border p-3 text-sm">
                  <p className="font-medium">{l.itemName} <span className="font-mono text-xs text-muted-foreground">{l.itemCode}</span></p>
                  <p className="text-xs text-muted-foreground">
                    {l.qtyOnChallan !== null && <>On their challan {formatQty(l.qtyOnChallan, l.unit)} · </>}
                    Received {formatQty(l.qtyReceived, l.unit)} · Accepted {formatQty(l.qtyAccepted, l.unit)}
                    {Number(l.qtyRejected) > 0 && <> · Rejected {formatQty(l.qtyRejected, l.unit)}{l.rejectionReason ? ` (${l.rejectionReason})` : ''}</>}
                  </p>
                  {gap !== 0 && <p className={gap > 0 ? 'mt-1 text-xs font-semibold text-amber-700' : 'mt-1 text-xs font-semibold text-blue-700'}>{gap > 0 ? `Short ${formatQty(gap, l.unit)}` : `Excess ${formatQty(-gap, l.unit)}`} against their challan</p>}
                  {Number(l.qtyRejected) > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {pending > 0
                        ? <span className="text-xs font-semibold text-red-600">{formatQty(pending, l.unit)} rejected still with us</span>
                        : <span className="text-xs font-semibold text-emerald-700">Rejected pieces sent back</span>}
                      {pending > 0 && canReturn && (
                        <Button size="sm" variant="outline" className="ml-auto" onClick={() => { setSendQty(String(pending)); setHead(emptyReturnHeader()); setSending(l) }}>
                          <Undo2 className="mr-1 h-3 w-3" />Return rejected to {detail.source === 'CUSTOMER' ? 'customer' : 'supplier'}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </Modal>
      <Modal open={!!sending} onOpenChange={(o) => { if (!o) setSending(null) }}
        title={detail?.source === 'VENDOR' ? 'Return rejected pieces to the supplier' : 'Return rejected pieces to the customer'}
        description={sending ? `${sending.itemCode} · rejected on arrival${sending.rejectionReason ? ` (${sending.rejectionReason})` : ''} · ${formatQty(pendingOf(sending), sending.unit)} still with us` : ''}
        footer={<>
          <Button variant="outline" onClick={() => setSending(null)}>Cancel</Button>
          <Button onClick={() => sendBack.mutate()} disabled={sendBack.isPending || !(Number(sendQty) > 0) || (sending ? Number(sendQty) > pendingOf(sending) : true) || head.reason.trim().length < 3}>
            {sendBack.isPending ? 'Saving…' : 'Make return challan'}
          </Button>
        </>}>
        <div className="space-y-4">
          <FormField label="Pieces going back" required>
            <Input type="number" min={0} value={sendQty} onChange={(e) => setSendQty(e.target.value)} className="h-10 w-40 text-lg font-semibold" />
          </FormField>
          <ReturnHeaderFields value={head} onChange={setHead} />
        </div>
      </Modal>
    </div>
  )
}

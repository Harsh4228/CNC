import { useState } from 'react'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { ColumnDef } from '@tanstack/react-table'
import { Send } from 'lucide-react'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { LotCertificate } from '@/components/stores/LotCertificate'
import { usePermissions } from '@/hooks/usePermissions'
import { storesApi, productionApi } from '@/lib/api'
import { formatDate, formatQty, isPieceUnit } from '@/lib/utils'

type Lot = {
  id: string; lotNo: string; itemId: string; itemCode: string; itemName: string; unit: string
  ownerType: 'OWN' | 'CUSTOMER'; customerName: string | null; qtyReceived: string; qtyAvailable: string
  status: string; storageLocation: string | null; supplierLotNo: string | null; certificateFile: string | null; receiptNo: string; challanNo: string; challanDate: string
}
type IssueForm = { woId: string; qty: string }

/** Items on the shelf with their owner: your own (bought from a vendor) or a customer's (job work). The "Items" tab of Stores → Stock. */
export function ItemStockTab() {
  const tableQuery = useTableQuery('pages-stores-item-stock-tab')

  const qc = useQueryClient()
  const [owner, setOwner] = useState<'ALL' | 'OWN' | 'CUSTOMER'>('ALL')
  const [issuing, setIssuing] = useState<Lot | null>(null)
  const canCorrect = usePermissions().can('stores.edit')
  const [correcting, setCorrecting] = useState<Lot | null>(null)
  const [delta, setDelta] = useState('')
  const [reason, setReason] = useState('')
  const correct = useMutation({
    mutationFn: () => storesApi.adjustItemLot(correcting!.id, Number(delta), reason),
    onSuccess: () => {
      for (const k of ['item-lots', 'item-stock-ledger']) qc.invalidateQueries({ queryKey: [k] })
      toast({ title: 'Stock corrected', description: 'The reason is in the ledger.' })
      setCorrecting(null)
    },
    onError: (e: { response?: { data?: { message?: string } } }) => toast({ title: 'Not corrected', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['item-lots', owner, ...tableQuery.queryKey],
    queryFn: () => storesApi.getItemLots({ owner: owner === 'ALL' ? undefined : owner, ...tableQuery.params }),
  })

  // Open work orders of the lot's item (the incoming item is the item being made)
  const { data: wos } = useQuery({
    queryKey: ['item-lot-wos', issuing?.itemId],
    queryFn: () => productionApi.getWorkOrders({ itemId: issuing!.itemId, pageSize: 50 }),
    enabled: !!issuing,
  })
  const openWos: any[] = ((wos as any)?.items ?? []).filter((w: any) => ['PLANNED', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD'].includes(w.status))

  const { control, register, handleSubmit, reset, formState: { errors } } = useForm<IssueForm>({ defaultValues: { woId: '', qty: '' } })
  const whole = isPieceUnit(issuing?.unit)
  const available = Number(issuing?.qtyAvailable ?? 0)

  const issue = useMutation({
    mutationFn: (f: IssueForm) => storesApi.issueItem({ lotId: issuing!.id, woId: f.woId, qty: f.qty }),
    onSuccess: (r: any) => {
      qc.invalidateQueries({ queryKey: ['item-lots'] })
      qc.invalidateQueries({ queryKey: ['customer-item-ledger'] })
      toast({ title: `Issued to ${r.woNo}`, description: `${r.qty} from ${r.lotNo}. ${r.balance} left in the lot.` })
      setIssuing(null)
      reset()
    },
    onError: (e: any) => toast({ title: 'Could not issue', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<Lot>[] = [
    { accessorKey: 'lotNo', header: 'Lot', cell: ({ getValue }) => <span className="font-mono text-xs">{getValue() as string}</span> },
    {
      id: 'item', header: 'Item',
      cell: ({ row: { original: r } }) => (
        <div><p className="font-medium">{r.itemName}</p><p className="font-mono text-xs text-muted-foreground">{r.itemCode}</p></div>
      ), accessorFn: (record) => [record?.itemName, record?.itemCode].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'owner', header: 'Owner',
      cell: ({ row: { original: r } }) => r.ownerType === 'CUSTOMER'
        ? <div><Badge variant="info" className="whitespace-nowrap text-xs">Customer</Badge><p className="mt-0.5 text-xs text-muted-foreground">{r.customerName}</p></div>
        : <Badge variant="outline" className="whitespace-nowrap text-xs">Own</Badge>, accessorFn: (record) => [record?.ownerType, record?.customerName].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'qty', header: 'Received / Available',
      cell: ({ row: { original: r } }) => (
        <div className="text-sm">
          <p className="text-muted-foreground">Rcvd: {formatQty(r.qtyReceived, r.unit)}</p>
          <p className="font-semibold">Avail: {formatQty(r.qtyAvailable, r.unit)}</p>
        </div>
      ), accessorFn: (record) => [record?.qtyReceived, record?.unit, record?.qtyAvailable].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'challan', header: 'Challan',
      cell: ({ row: { original: r } }) => (
        <div className="text-xs"><p className="font-mono">{r.challanNo}</p><p className="text-muted-foreground">{formatDate(r.challanDate)}</p></div>
      ), accessorFn: (record) => [record?.challanNo, record?.challanDate].filter(value => value !== null && value !== undefined).join(' ')},
    { accessorKey: 'storageLocation', header: 'Location', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'supplierLotNo', header: 'Heat / Supplier Lot', cell: ({ getValue }) => <span className="font-mono text-xs">{(getValue() as string) || '-'}</span> },
    {
      id: 'certificate', header: 'Certificate',
      cell: ({ row: { original: r } }) => <LotCertificate kind="item" lotId={r.id} lotNo={r.lotNo} path={r.certificateFile} invalidate="item-lots" />,
      accessorFn: (record) => (record?.certificateFile ? 'Yes' : 'No'),
    },
    {
      id: 'actions', header: '',
      cell: ({ row: { original: r } }) => (
        <div className="flex gap-1">
          <Button variant="outline" size="sm" disabled={r.status !== 'AVAILABLE'} onClick={() => { reset({ woId: '', qty: '' }); setIssuing(r) }}>
            <Send className="mr-1 h-3 w-3" />Issue
          </Button>
          {canCorrect && <Button variant="ghost" size="sm" onClick={() => { setDelta(''); setReason(''); setCorrecting(r) }}>Correct</Button>}
        </div>
      ),
    },
  ]

  return (
    <div>
      <div className="mb-3 flex justify-end">
        <Select value={owner} onValueChange={(v) => { setOwner(v as typeof owner); tableQuery.resetPage() }}>
          <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All owners</SelectItem>
            <SelectItem value="OWN">Own</SelectItem>
            <SelectItem value="CUSTOMER">Customers'</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Lot>(params => storesApi.getItemLots({ owner: owner === 'ALL' ? undefined : owner, ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search item or lot..."
      />

      <Modal
        open={!!issuing}
        onOpenChange={(o) => { if (!o) setIssuing(null) }}
        title="Issue to work order"
        description={issuing ? `${issuing.itemCode} · Lot ${issuing.lotNo} · Available ${formatQty(issuing.qtyAvailable, issuing.unit)}` : ''}
        footer={
          <>
            <Button variant="outline" onClick={() => setIssuing(null)}>Cancel</Button>
            <Button onClick={handleSubmit((f) => issue.mutate(f))} disabled={issue.isPending}>{issue.isPending ? 'Issuing...' : 'Issue'}</Button>
          </>
        }
      >
        <div className="space-y-4">
          <FormField label="Work order" required error={errors.woId?.message}>
            <Controller control={control} name="woId" rules={{ required: 'Select the work order' }}
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue placeholder={openWos.length ? 'Select work order' : 'No open work order for this item'} /></SelectTrigger>
                  <SelectContent>
                    {openWos.map((w: any) => <SelectItem key={w.id} value={w.id}>{w.woNo} · {formatQty(w.qty, issuing?.unit)}</SelectItem>)}
                  </SelectContent>
                </Select>
              )} />
          </FormField>
          <FormField label={issuing ? `Quantity (${issuing.unit})` : 'Quantity'} required error={errors.qty?.message}>
            <Input type="number" step={whole ? 1 : 0.001} min={whole ? 1 : 0.001} max={available} placeholder={whole ? '0' : '0.000'}
              {...register('qty', {
                required: 'Required',
                validate: (v) => {
                  if (Number(v) <= 0) return 'Must be greater than 0'
                  if (whole && !Number.isInteger(Number(v))) return 'Whole number of pieces'
                  return Number(v) <= available || `Only ${formatQty(available, issuing?.unit)} available`
                },
              })} />
          </FormField>
        </div>
      </Modal>
      <Modal
        open={!!correcting}
        onOpenChange={(o) => !o && setCorrecting(null)}
        title={`Correct stock: ${correcting?.lotNo ?? ''}`}
        description={correcting ? `${correcting.itemCode} · available ${formatQty(correcting.qtyAvailable, correcting.unit)}` : undefined}
        size="sm"
        footer={<>
          <Button type="button" variant="outline" onClick={() => setCorrecting(null)}>Cancel</Button>
          <Button type="button" disabled={correct.isPending || !Number(delta) || !reason.trim()} onClick={() => correct.mutate()}>Save</Button>
        </>}
      >
        <div className="space-y-3">
          <FormField label="Change (plus adds, minus removes)" required><Input type="number" value={delta} onChange={(e) => setDelta(e.target.value)} placeholder="e.g. 5 or -2" aria-label="Change in quantity" /></FormField>
          <FormField label="Reason" required><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Counted 48 on the shelf" aria-label="Reason" /></FormField>
        </div>
      </Modal>
    </div>
  )
}

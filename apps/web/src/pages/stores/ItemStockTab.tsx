import { useState } from 'react'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { ColumnDef } from '@tanstack/react-table'
import { Factory, PackageCheck, Pause, Play, Send, Undo2 } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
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
import { apiMessage } from '@/lib/errors'
import { WoStatusBadge } from '@/components/production/board/boardUi'
import { FinishedGoodsDialog } from '@/components/production/board/WorkOrderDialogs'
import { ReturnHeaderFields, emptyReturnHeader, returnHeaderBody, type ReturnHeaderState } from '@/components/production/board/ReturnToCustomerDialog'

type Lot = {
  id: string; lotNo: string; itemId: string; itemCode: string; itemName: string; unit: string
  ownerType: 'OWN' | 'CUSTOMER'; customerName: string | null; qtyReceived: string; qtyAvailable: string
  status: string; storageLocation: string | null; supplierLotNo: string | null; certificateFile: string | null; receiptNo: string; challanNo: string; challanDate: string
  /** On hold (QUARANTINE): why, since when; days since the sender's challan */
  holdReason: string | null; heldAt: string | null; ageDays: number
  /** Sent back to the customer from this lot (return challans) */
  returns?: { id: string; returnNo: string; qty: number; date: string }[]
  /** Issued from this lot to open work orders: which work order, which production lot, how many */
  inProduction: { woId: string; woNo: string; lotNo: string | null; status: string; qty: number }[]
  /** Every batch made from this lot (work orders it fed, finished ones too) */
  batches?: { woId: string; woNo: string; batchNo: string | null; status: string; qty: number; ok: number; rejected: number; woQty: number; ready: number; inFg: number; dispatched: number; fgTotal: number; returned: number }[]
}
type IssueForm = { woId: string; qty: string }

/** The lots of item stock with their owner (own / a customer's) and the batches made from each. With `itemId`: one item's lots (Stores → Stock → an item). */
export function ItemLotsTable({ itemId }: { itemId?: string }) {
  const tableQuery = useTableQuery(itemId ? 'pages-stores-item-lots-of-item' : 'pages-stores-item-stock-tab')

  const qc = useQueryClient()
  const navigate = useNavigate()
  const [owner, setOwner] = useState<'ALL' | 'OWN' | 'CUSTOMER'>('ALL')
  /** Lots with stock by default; used-up / returned lots are history, one click away */
  const [stock, setStock] = useState<'open' | 'closed' | 'all'>('open')
  const [issuing, setIssuing] = useState<Lot | null>(null)
  const [making, setMaking] = useState<Lot | null>(null)
  /** A batch whose finished pieces are being moved to finished goods */
  const [moving, setMoving] = useState<NonNullable<Lot['batches']>[number] | null>(null)
  /** A lot being put on hold (nothing is issued from it until released) */
  const [holding, setHolding] = useState<Lot | null>(null)
  const [holdReason, setHoldReason] = useState('')
  const hold = useMutation({
    mutationFn: () => storesApi.holdItemLot(holding!.id, holdReason.trim()),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['item-lots'] }); toast({ title: `${holding?.lotNo} is on hold`, description: 'Nothing is issued from it until you release it.' }); setHolding(null) },
    onError: (e: unknown) => toast({ title: 'Could not hold the lot', description: apiMessage(e), variant: 'destructive' }),
  })
  const release = useMutation({
    mutationFn: (l: Lot) => storesApi.releaseItemLot(l.id),
    onSuccess: (_r, l) => { qc.invalidateQueries({ queryKey: ['item-lots'] }); toast({ title: `${l.lotNo} released` }) },
    onError: (e: unknown) => toast({ title: 'Could not release the lot', description: apiMessage(e), variant: 'destructive' }),
  })
  /** A customer's lot going back to the customer unworked (return challan) */
  const [returning, setReturning] = useState<Lot | null>(null)
  const [returnQty, setReturnQty] = useState('')
  const [returnHead, setReturnHead] = useState<ReturnHeaderState>(emptyReturnHeader)
  const sendBack = useMutation({
    mutationFn: () => storesApi.returnLotToCustomer(returning!.id, { ...returnHeaderBody(returnHead), qty: Number(returnQty) }),
    onSuccess: (r: { returnNo: string; qty: number; lotNo: string; id: string }) => {
      for (const k of ['item-lots', 'item-stock-ledger', 'material-returns', 'customer-item-ledger']) qc.invalidateQueries({ queryKey: [k] })
      toast({ title: `${r.qty} of ${r.lotNo} go back on ${r.returnNo}`, description: 'Opening the return challan to print.' })
      setReturning(null)
      navigate(`/dispatch/return-challans/${r.id}/print`)
    },
    onError: (e: unknown) => toast({ title: 'Could not make the return challan', description: apiMessage(e), variant: 'destructive' }),
  })
  const canPlan = usePermissions().can('production.edit')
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
    queryKey: ['item-lots', itemId, owner, stock, ...tableQuery.queryKey],
    queryFn: () => storesApi.getItemLots({ itemId, owner: owner === 'ALL' ? undefined : owner, stock, ...tableQuery.params }),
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
    onError: (e: unknown) => toast({ title: 'Could not issue', description: apiMessage(e), variant: 'destructive' }),
  })

  const columns: ColumnDef<Lot>[] = [
    {
      accessorKey: 'lotNo', header: 'Lot',
      cell: ({ row: { original: r } }) => (
        <div className="space-y-1">
          <span className="font-mono text-xs">{r.lotNo}</span>
          {r.status === 'QUARANTINE' && (
            <p className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-950/50 dark:text-amber-200" title={r.heldAt ? `Since ${formatDate(r.heldAt)}` : undefined}>
              On hold{r.holdReason ? `: ${r.holdReason}` : ''}
            </p>
          )}
          {/* The customer's material with us a long time (days since their challan) */}
          {r.ownerType === 'CUSTOMER' && Number(r.qtyAvailable) > 0 && r.ageDays >= 180 && (
            <p className={r.ageDays >= 365 ? 'text-xs font-semibold text-red-600' : 'text-xs font-semibold text-amber-700'}>{r.ageDays} days with us</p>
          )}
        </div>
      ),
    },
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
          {/* Where it went when nothing is left: back to the customer, or into batches */}
          {Number(r.qtyAvailable) <= 0 && (
            <p className={`mt-0.5 text-xs font-semibold ${(r.returns ?? []).length ? 'text-violet-700' : 'text-muted-foreground'}`}>
              {(r.returns ?? []).length ? 'Returned to customer' : 'Used up (in batches)'}
            </p>
          )}
          {(r.returns ?? []).map((x) => (
            <p key={x.id} className="mt-0.5 text-xs">
              <span className="font-semibold text-violet-700">{formatQty(x.qty, r.unit)} returned</span> on{' '}
              <Link to={`/dispatch/return-challans/${x.id}/print`} className="font-mono text-primary hover:underline" onClick={(e) => e.stopPropagation()}>{x.returnNo}</Link>
            </p>
          ))}
        </div>
      ), accessorFn: (record) => [record?.qtyReceived, record?.unit, record?.qtyAvailable].filter(value => value !== null && value !== undefined).join(' ')},
    {
      // The batches made from this lot: batch no. (opens the work order), pieces taken, OK / rejected, status
      id: 'batches', header: 'Batches made from it', size: 300,
      cell: ({ row: { original: r } }) => {
        const list = r.batches ?? []
        if (!list.length) return <span className="text-xs text-muted-foreground">None yet</span>
        return (
          <div className="space-y-1 text-xs">
            {list.map((b) => (
              <div key={b.woId} className="rounded border px-2 py-1">
                <div className="flex items-center justify-between gap-2">
                  <Link to={`/stores/stock/item/${r.itemId}/batches?batch=${b.woId}`} title="Open the batch: lots, operations, dispatches, returns" className="font-mono font-semibold text-primary hover:underline" onClick={(e) => e.stopPropagation()}>{b.batchNo ?? b.woNo}</Link>
                  <WoStatusBadge status={b.status} />
                </div>
                <p className="text-muted-foreground">
                  <Link to={`/production/work-orders/${b.woId}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>{b.woNo}</Link> · took <b className="text-foreground">{formatQty(b.qty, r.unit)}</b> · <span className="font-semibold text-emerald-700">{b.ok} OK</span>
                  {b.rejected > 0 && <span className="font-semibold text-red-600"> · {b.rejected} rej</span>} of {b.woQty}
                </p>
                {/* Where the finished pieces are: ready to move (done, not in FG yet), in finished goods, dispatched */}
                {(b.ready > 0 || b.inFg > 0 || b.dispatched > 0 || b.returned > 0) && (
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {b.ready > 0 && <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">{b.ready} ready to move</span>}
                    {b.inFg > 0 && <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-semibold text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200">{b.inFg} in finished goods</span>}
                    {b.dispatched > 0 && <span className="rounded bg-blue-100 px-1.5 py-0.5 font-semibold text-blue-900 dark:bg-blue-950/50 dark:text-blue-200">{b.dispatched} dispatched</span>}
                    {b.returned > 0 && <span className="rounded bg-violet-100 px-1.5 py-0.5 font-semibold text-violet-900 dark:bg-violet-950/50 dark:text-violet-200">{b.returned} returned to customer</span>}
                    {b.ready > 0 && canPlan && (
                      <Button variant="outline" size="sm" className="ml-auto h-6 px-2 text-xs" onClick={(e) => { e.stopPropagation(); setMoving(b) }}>
                        <PackageCheck className="mr-1 h-3 w-3" />Move to FG
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )
      },
      accessorFn: (r) => (r.batches ?? []).map((b) => `${b.batchNo ?? ''} ${b.woNo}`).join(' '),
    },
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
      id: 'actions', header: '', size: 200, enableResizing: false,
      cell: ({ row: { original: r } }) => (
        <div className="flex flex-col items-stretch gap-1">
          <Button variant="outline" size="sm" disabled={r.status !== 'AVAILABLE'} onClick={() => { reset({ woId: '', qty: '' }); setIssuing(r) }}>
            <Send className="mr-1 h-3 w-3" />Issue
          </Button>
          {canPlan ? (
            <Button variant="outline" size="sm" disabled={r.status !== 'AVAILABLE' || Number(r.qtyAvailable) <= 0} onClick={() => setMaking(r)}>
              <Factory className="mr-1 h-3 w-3" />Make work order
            </Button>
          ) : null}
          {canCorrect && r.status === 'AVAILABLE' && Number(r.qtyAvailable) > 0 && (
            <Button variant="ghost" size="sm" onClick={() => { setHoldReason(''); setHolding(r) }}><Pause className="mr-1 h-3 w-3" />Hold</Button>
          )}
          {canCorrect && r.status === 'QUARANTINE' && (
            <Button variant="outline" size="sm" disabled={release.isPending} onClick={() => release.mutate(r)}><Play className="mr-1 h-3 w-3" />Release</Button>
          )}
          {canCorrect && r.ownerType === 'CUSTOMER' && (
            <Button variant="outline" size="sm" disabled={!['AVAILABLE', 'QUARANTINE'].includes(r.status) || Number(r.qtyAvailable) <= 0}
              onClick={() => { setReturnQty(''); setReturnHead(emptyReturnHeader()); setReturning(r) }}>
              <Undo2 className="mr-1 h-3 w-3" />Return to customer
            </Button>
          )}
          {canCorrect && <Button variant="ghost" size="sm" onClick={() => { setDelta(''); setReason(''); setCorrecting(r) }}>Correct</Button>}
        </div>
      ),
    },
  ]

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
        <div className="mr-auto flex rounded-md border bg-card p-0.5 text-sm" role="group" aria-label="Which lots">
          {([['open', 'With stock'], ['closed', 'Used up / returned'], ['all', 'All lots']] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={stock === k} onClick={() => { setStock(k); tableQuery.resetPage() }}
              className={`rounded px-3 py-1 ${stock === k ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}>{label}</button>
          ))}
        </div>
        <Select value={owner} onValueChange={(v) => { setOwner(v as typeof owner); tableQuery.resetPage() }}>
          <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All owners</SelectItem>
            <SelectItem value="OWN">Own</SelectItem>
            <SelectItem value="CUSTOMER">Customers'</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Lot>(params => storesApi.getItemLots({ itemId, owner: owner === 'ALL' ? undefined : owner, stock, ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search item or lot..."
      />

      <Modal
        open={!!holding}
        onOpenChange={(o) => { if (!o) setHolding(null) }}
        title={`Hold lot ${holding?.lotNo ?? ''}`}
        description="Nothing is issued or made into a work order from it until you release it. It can still go back to the customer."
        footer={<>
          <Button variant="outline" onClick={() => setHolding(null)}>Cancel</Button>
          <Button onClick={() => hold.mutate()} disabled={hold.isPending || holdReason.trim().length < 3}><Pause className="mr-2 h-4 w-4" />{hold.isPending ? 'Saving…' : 'Hold'}</Button>
        </>}
      >
        <FormField label="Why is it held?" required>
          <Input value={holdReason} maxLength={500} onChange={(e) => setHoldReason(e.target.value)} placeholder="e.g. QC check pending, waiting for customer approval" autoFocus />
        </FormField>
      </Modal>
      <Modal
        open={!!returning}
        onOpenChange={(o) => { if (!o) setReturning(null) }}
        title="Return to customer (unworked)"
        description={returning ? `${returning.itemCode} · Lot ${returning.lotNo} · ${returning.customerName ?? ''} · Available ${formatQty(returning.qtyAvailable, returning.unit)}` : ''}
        footer={<>
          <Button variant="outline" onClick={() => setReturning(null)}>Cancel</Button>
          <Button onClick={() => sendBack.mutate()} disabled={sendBack.isPending || !(Number(returnQty) > 0) || Number(returnQty) > Number(returning?.qtyAvailable ?? 0) || returnHead.reason.trim().length < 3}>
            {sendBack.isPending ? 'Saving…' : 'Make return challan'}
          </Button>
        </>}
      >
        <div className="space-y-4">
          <FormField label="Quantity going back" required hint="Pieces already issued to a work order go back from the work order (Return to customer there)">
            <div className="flex gap-2">
              <Input type="number" min={0} max={Number(returning?.qtyAvailable ?? 0)} value={returnQty} onChange={(e) => setReturnQty(e.target.value)} className="h-10 w-40 text-lg font-semibold" />
              <Button type="button" variant="ghost" onClick={() => setReturnQty(String(Number(returning?.qtyAvailable ?? 0)))}>All</Button>
            </div>
          </FormField>
          <ReturnHeaderFields value={returnHead} onChange={setReturnHead} />
        </div>
      </Modal>
      {moving && (
        <FinishedGoodsDialog open woId={moving.woId} woNo={moving.batchNo ?? moving.woNo} available={moving.ready} moved={moving.fgTotal}
          onClose={() => { setMoving(null); qc.invalidateQueries({ queryKey: ['item-lots'] }) }} />
      )}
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
      <MakeWorkOrderDialog lot={making} onClose={() => setMaking(null)} />
    </div>
  )
}

/**
 * Item Stock → Make work order: a work order for this item with the quantity and the production lot number the
 * planner enters; the pieces leave this stock lot at once and show under "In production".
 */
function MakeWorkOrderDialog({ lot, onClose }: { lot: Lot | null; onClose: () => void }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [qty, setQty] = useState('')
  const [lotNo, setLotNo] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [priority, setPriority] = useState('NORMAL')
  const available = Number(lot?.qtyAvailable ?? 0)
  const whole = isPieceUnit(lot?.unit)
  const [shownFor, setShownFor] = useState<string | null>(null)
  if (lot && shownFor !== lot.id) {
    setShownFor(lot.id); setQty(String(available)); setLotNo(''); setDueDate(''); setPriority('NORMAL')
  }
  const n = Number(qty)
  const qtyError = !qty ? 'Required' : !(n > 0) ? 'More than 0' : whole && !Number.isInteger(n) ? 'Whole pieces only' : n > available ? `Only ${available} available` : undefined
  // Blank = the automatic batch no.: <customer part code>-<count of its batches>-<batch size>
  const lotError = lotNo.trim() && !/^[A-Za-z0-9][A-Za-z0-9/_.-]*$/.test(lotNo.trim()) ? 'Letters, digits and - / _ . only' : undefined
  const { data: next } = useQuery({
    queryKey: ['next-batch-no', lot?.itemId, n],
    queryFn: () => productionApi.getNextBatchNo(lot!.itemId, n),
    enabled: !!lot && n > 0 && Number.isInteger(n),
  })

  const make = useMutation({
    mutationFn: () => productionApi.createWorkOrder({
      itemId: lot!.itemId, qty: n, lotNo: lotNo.trim() || undefined, fromItemLotId: lot!.id,
      dueDate: dueDate || undefined, priority,
    }),
    onSuccess: (wo: { id: string; woNo: string; lotNo?: string | null }) => {
      for (const k of ['item-lots', 'item-stock-ledger', 'work-orders', 'next-batch-no']) qc.invalidateQueries({ queryKey: [k] })
      toast({ title: `Batch ${wo.lotNo ?? lotNo.trim()} made (${wo.woNo})`, description: `${n} pcs taken from ${lot!.lotNo}. Release it to start production.` })
      onClose()
      navigate(`/production/work-orders/${wo.id}`)
    },
    onError: (e: { response?: { data?: { message?: string } } }) => toast({ title: 'Work order not created', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  return (
    <Modal
      open={!!lot}
      onOpenChange={(o) => { if (!o) onClose() }}
      title="Make work order (batch)"
      description={lot ? `${lot.itemCode} · ${lot.itemName} · from stock lot ${lot.lotNo} (${formatQty(lot.qtyAvailable, lot.unit)} available)` : ''}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => make.mutate()} disabled={make.isPending || !!qtyError || !!lotError}>{make.isPending ? 'Creating…' : `Make batch${!lotNo.trim() && next ? ` ${next.batchNo}` : ''}`}</Button>
      </>}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField label={`Quantity (${lot?.unit ?? 'pcs'})`} required error={qty ? qtyError : undefined} hint="Taken out of this stock lot now">
            <Input aria-label="Work order quantity" type="number" min="1" step={whole ? 1 : 0.001} value={qty} onChange={(e) => setQty(e.target.value)} />
          </FormField>
          <FormField label="Batch no." error={lotError}
            hint={next ? `Leave blank → ${next.batchNo} (customer part code - batch count - batch size). Pieces, tasks, finished goods and dispatch carry it` : 'Leave blank for the automatic number: customer part code - batch count - batch size'}>
            <Input aria-label="Batch number" className="font-mono uppercase" value={lotNo} onChange={(e) => setLotNo(e.target.value.toUpperCase())} placeholder={next?.batchNo ?? 'Automatic'} />
          </FormField>
          <FormField label="Due date">
            <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </FormField>
          <FormField label="Priority">
            <Select value={priority} onValueChange={setPriority}>
              <SelectTrigger aria-label="Priority"><SelectValue /></SelectTrigger>
              <SelectContent>
                {['LOW', 'NORMAL', 'HIGH', 'URGENT'].map((p) => <SelectItem key={p} value={p}>{p.charAt(0) + p.slice(1).toLowerCase()}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
        </div>
        <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          The batch no. is fixed now and used everywhere (pieces' serials, operator panel, finished goods, dispatch). The operations come from the item's routing when you release the work order. Stock goes down now and shows here under "In production" until the work order is done.
        </p>
      </div>
    </Modal>
  )
}

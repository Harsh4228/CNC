import { ColumnDef } from '@tanstack/react-table'
import { DataTable } from '@/components/shared/DataTable'
import { useParams, useSearchParams } from 'react-router-dom'
import { ReceiptNumbersPreview } from '@/components/procurement/ReceiptNumbersPreview'
import { AmendPoDialog, ClosePoDialog, type PoLine } from '@/components/procurement/PoChangeDialogs'
import { usePermissions } from '@/hooks/usePermissions'
import { Checkbox } from '@/components/ui/checkbox'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useForm, Controller, useFieldArray } from 'react-hook-form'
import { Truck, Send, XCircle, CheckCircle, Plus, Trash2, PackageCheck, Printer, FilePen } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { MaterialCombobox } from '@/components/shared/MaterialCombobox'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { toast } from '@/components/ui/use-toast'
import { procurementApi } from '@/lib/api'
import { formatDate, formatCurrency, formatQty, isPieceUnit } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'

/** What a PO line buys: a raw material, a bought item (casting, forging, bought part) or a service */
type LineKind = 'MATERIAL' | 'ITEM' | 'OTHER'
type AddItemForm = {
  materialId: string
  itemId: string
  description: string
  qty: string
  unitPrice: string
  taxPct: string
  notes: string
}

type ReceiveForm = {
  challanNo: string
  vehicleNo: string
  transportName: string
  transporter: string
  loadingName: string
  arrivalTime: string
  notes: string
  items: Array<{
    poItemId: string
    qtyReceived: string
    qtyAccepted: string
    qtyRejected: string
    rejectionReason: string
    supplierLotNo: string
    expiryDate: string
    storageLocation: string
  }>
}

export default function PurchaseOrderDetail() {
  const { id = '' } = useParams<{ id: string }>()
  const qc = useQueryClient()

  const [addItemOpen, setAddItemOpen] = useState(false)
  const [receiveOpen, setReceiveOpen] = useState(false)
  const [cancelConfirm, setCancelConfirm] = useState(false)
  // Close (the rest will not come) and Amend (after sending)
  const [closeOpen, setCloseOpen] = useState(false)
  const [amendOpen, setAmendOpen] = useState(false)
  // Add item on a sent PO is an amendment: it needs the reason
  const [addReason, setAddReason] = useState('')
  // Receipt above the pending quantity: an approver may accept the extra
  const [acceptExcess, setAcceptExcess] = useState(false)
  const canApprove = usePermissions().can('procurement.approve')
  const [sendConfirm, setSendConfirm] = useState(false)

  const { data: po, isLoading , error: tableReadError0, refetch: retryReadTable0 } = useQuery({
    queryKey: ['po', id],
    queryFn: () => procurementApi.getPurchaseOrder(id),
    enabled: !!id,
    // An item line shows like a material line (name, code, unit); isItem tells them apart
    select: (d: any) => d && { ...d, items: (d.items ?? []).map((i: any) => ({ ...i, material: i.material ?? i.item, isItem: !!i.item })) },
  })

  // Add Item form
  const { register: regItem, handleSubmit: submitItem, control: ctrlItem, reset: resetItem, watch: watchItem, setValue: setValueItem, formState: { errors: itemErrors } } = useForm<AddItemForm>({
    defaultValues: { materialId: '', itemId: '', description: '', qty: '', unitPrice: '', taxPct: '18', notes: '' },
  })
  const [kind, setKind] = useState<LineKind>('ITEM')
  const matId = watchItem('materialId') || watchItem('itemId')
  const [pickedMat, setPickedMat] = useState<{ unit: string; weightPerPieceKg?: string | null } | null>({ unit: 'pcs' })
  const qtyUnit = pickedMat?.unit
  const qtyWhole = isPieceUnit(qtyUnit)

  // Receive form — pre-fill with PO items
  const { register: regRcv, handleSubmit: submitRcv, control: ctrlRcv, reset: resetRcv, watch: watchRcv } = useForm<ReceiveForm>({
    defaultValues: { challanNo: '', vehicleNo: '', transportName: '', transporter: '', loadingName: '', arrivalTime: '', notes: '', items: [] },
  })
  const { fields: rcvFields } = useFieldArray({ control: ctrlRcv, name: 'items' })
  const rcvItems = watchRcv('items')

  const addItemMutation = useMutation({
    mutationFn: (form: AddItemForm) => {
      const line = {
        materialId: kind === 'MATERIAL' ? form.materialId || null : null,
        itemId: kind === 'ITEM' ? form.itemId || null : null,
        description: form.description || null,
        qty: form.qty,
        unitPrice: form.unitPrice,
        taxPct: form.taxPct,
        notes: form.notes || null,
      }
      // A sent PO: the new line is an amendment (Rev n) with its reason
      return po?.status === 'DRAFT' ? procurementApi.addPoItem(id, line) : procurementApi.amendPO(id, { reason: addReason.trim(), add: [line] })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['po', id] })
      toast({ title: po?.status === 'DRAFT' ? 'Line item added' : 'Line added — PO amended. Print it again for the vendor.' })
      setAddReason('')
      setAddItemOpen(false)
      resetItem()
      setPickedMat(null)
    },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
  })

  const removeItemMutation = useMutation({
    mutationFn: (itemId: string) => procurementApi.removePoItem(id, itemId),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['po', id] }); toast({ title: 'Item removed' }) },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
  })

  const sendMutation = useMutation({
    mutationFn: () => procurementApi.sendPO(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['po', id] }); toast({ title: 'PO sent to vendor' }); setSendConfirm(false) },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
  })

  const cancelMutation = useMutation({
    mutationFn: () => procurementApi.cancelPO(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['po', id] }); toast({ title: 'PO cancelled' }); setCancelConfirm(false) },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
  })

  const receiveMutation = useMutation({
    mutationFn: (form: ReceiveForm) => procurementApi.receiveGRN(id, {
      challanNo: form.challanNo || null,
      vehicleNo: form.vehicleNo || null,
      transportName: form.transportName || null, transporter: form.transporter || null,
      loadingName: form.loadingName || null, arrivalTime: form.arrivalTime || null,
      notes: form.notes || null,
      acceptExcess: acceptExcess || undefined,
      items: form.items.map(i => ({
        poItemId: i.poItemId,
        qtyReceived: i.qtyReceived,
        qtyAccepted: i.qtyAccepted || i.qtyReceived,
        qtyRejected: i.qtyRejected || '0',
        rejectionReason: i.rejectionReason || null,
        supplierLotNo: i.supplierLotNo || null,
        expiryDate: i.expiryDate || null,
        storageLocation: i.storageLocation || null,
      })),
    }),
    onSuccess: (result: any) => {
      qc.invalidateQueries({ queryKey: ['po', id] })
      qc.invalidateQueries({ queryKey: ['grns'] })
      toast({ title: `GRN ${result.grnNo} created — PO is now ${result.status}` })
      setReceiveOpen(false)
      resetRcv()
    },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
  })

  const openReceiveModal = () => {
    if (!po?.items?.length) { toast({ title: 'No items in this PO', variant: 'destructive' }); return }
    setAcceptExcess(false)
    resetRcv({
      challanNo: '', vehicleNo: '', transportName: '', transporter: '', loadingName: '', arrivalTime: '', notes: '',
      items: (po.items as any[]).map((i: any) => ({
        poItemId: i.id,
        qtyReceived: String(i.pendingQty ?? 0),
        qtyAccepted: String(i.pendingQty ?? 0),
        qtyRejected: '0',
        rejectionReason: '',
        supplierLotNo: '',
        expiryDate: '',
        storageLocation: '',
      })),
    })
    setReceiveOpen(true)
  }

  const isDraft = po?.status === 'DRAFT'
  const canReceive = po?.status === 'SENT' || po?.status === 'PARTIAL'
  // Goods Receipt → Receive against PO opens here with ?receive=1: the receive form opens once the PO is loaded
  const [params, setParams] = useSearchParams()
  const autoOpened = useRef(false)
  useEffect(() => {
    if (autoOpened.current || params.get('receive') !== '1' || !po) return
    autoOpened.current = true
    setParams({}, { replace: true })
    if (canReceive) openReceiveModal()
    else toast({ title: `PO ${po.poNo} is ${po.status}`, description: 'Only a sent or part-received PO can be received.', variant: 'destructive' })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [po, params])
  const canSend = po?.status === 'DRAFT'
  // Nothing received yet: it may be cancelled; once goods came it is closed (the rest will not come) instead
  const canCancel = po?.status === 'DRAFT' || (po?.status === 'SENT' && !Number(po?.summary?.totalReceived ?? 0))
  const canClose = po?.status === 'SENT' || po?.status === 'PARTIAL' || po?.status === 'RECEIVED'
  // After sending: more quantity, a new rate or GST, new lines (Rev 1, 2 …)
  const canAmend = po?.status === 'SENT' || po?.status === 'PARTIAL' || po?.status === 'RECEIVED'

  // Receipt progress, pending qty and line totals are computed by the API
  const money = (v: unknown) => (v === undefined || v === null ? '-' : formatCurrency(Number(v)))
  const totalItems = po?.summary?.itemCount ?? 0
  const receiptPct = po?.summary?.receiptPct ?? 0

  if (isLoading) return <MachineLoader label="Loading purchase order..." />
  if (!po) return <div className="p-8 text-center text-muted-foreground">PO not found</div>

  return (
    <div className="space-y-6">
      <PageHeader
        title={`PO: ${po.poNo}`}
        description={po.vendor?.name ?? ''}
        breadcrumbs={[
          { label: 'Purchase' },
          { label: 'Purchase Orders', href: '/procurement/purchase-orders' },
          { label: po.poNo },
        ]}
        backHref="/procurement/purchase-orders"
        actions={
          <div className="flex flex-wrap gap-2">
            {/* Any status, before it is sent too: print, or "Save as PDF" in the print dialog to download */}
            <Button variant="outline" asChild>
              <a href={`/procurement/purchase-orders/${po.id}/print`} target="_blank" rel="noreferrer"><Printer className="mr-2 h-4 w-4" />Print / Download PDF</a>
            </Button>
            {canSend && (
              <Button variant="outline" onClick={() => setSendConfirm(true)}>
                <Send className="mr-2 h-4 w-4" />Send to Vendor
              </Button>
            )}
            {canReceive && (
              <Button onClick={openReceiveModal}>
                <Truck className="mr-2 h-4 w-4" />Receive
              </Button>
            )}
            {canAmend && (
              <Button variant="outline" onClick={() => setAmendOpen(true)}>
                <FilePen className="mr-2 h-4 w-4" />Amend PO
              </Button>
            )}
            {canClose && (
              <Button variant="outline" onClick={() => setCloseOpen(true)}>
                <CheckCircle className="mr-2 h-4 w-4" />{po.status === 'RECEIVED' ? 'Close PO' : 'Close — rest will not come'}
              </Button>
            )}
            {canCancel && (
              <Button variant="outline" className="text-destructive" onClick={() => setCancelConfirm(true)}>
                <XCircle className="mr-2 h-4 w-4" />Cancel
              </Button>
            )}
          </div>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card>
          <CardContent className="pt-5">
            <p className="text-xs text-muted-foreground">Status</p>
            <div className="mt-1"><StatusBadge status={po.status} /></div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <p className="text-xs text-muted-foreground">Order Value</p>
            <p className="mt-1 text-xl font-bold">{money(po.totalAmount)}</p>
            <p className="text-xs text-muted-foreground">Tax: {money(po.taxAmount)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <p className="text-xs text-muted-foreground">Receipt Progress</p>
            <p className="mt-1 text-xl font-bold">{receiptPct}%</p>
            <Progress value={receiptPct} className="mt-1 h-1.5" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <p className="text-xs text-muted-foreground">Expected Delivery</p>
            <p className="mt-1 font-medium">{formatDate(po.expectedDelivery) || '—'}</p>
            <p className="text-xs text-muted-foreground">PO Date: {formatDate(po.poDate)}</p>
          </CardContent>
        </Card>
      </div>

      {/* Vendor + Details */}
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Vendor</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Name</span><span className="font-medium">{po.vendor?.name}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Code</span><span className="font-mono">{po.vendor?.code}</span></div>
            {po.vendor?.phone && <div className="flex justify-between"><span className="text-muted-foreground">Phone</span><span>{po.vendor.phone}</span></div>}
            {po.vendor?.email && <div className="flex justify-between"><span className="text-muted-foreground">Email</span><span>{po.vendor.email}</span></div>}
            {po.vendor?.gstNumber && <div className="flex justify-between"><span className="text-muted-foreground">GST</span><span className="font-mono">{po.vendor.gstNumber}</span></div>}
            {po.vendor?.paymentTerms && <div className="flex justify-between"><span className="text-muted-foreground">Payment Terms</span><span>{po.vendor.paymentTerms}</span></div>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">PO Details</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">PO Type</span><Badge variant="outline">{po.poType}</Badge></div>
            <div className="flex justify-between"><span className="text-muted-foreground">PO Date</span><span>{formatDate(po.poDate)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Expected Delivery</span><span>{formatDate(po.expectedDelivery) || '—'}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Line Items</span><span>{totalItems}</span></div>
            {po.notes && <div><p className="text-muted-foreground">Notes</p><p className="mt-0.5">{po.notes}</p></div>}
          </CardContent>
        </Card>
      </div>

      {/* Line Items */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Line Items{po.amendmentNo > 0 && <span className="ml-2 align-middle text-sm font-normal text-muted-foreground">Rev {po.amendmentNo}</span>}</CardTitle>
          {(isDraft || canAmend) && (
            <Button size="sm" onClick={() => setAddItemOpen(true)}>
              <Plus className="mr-1 h-3.5 w-3.5" />Add Item
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {(po.items as any[]).length === 0 ? (
            <div className="py-10 text-center text-muted-foreground">
              <PackageCheck className="mx-auto mb-2 h-8 w-8 opacity-40" />
              <p className="text-sm">No items yet. {isDraft && 'Add items to this PO.'}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <><DataTable<NonNullable<any[]>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-procurement-purchase-order-detail-detail-po-items-as-any" data={(po.items as any[]) ?? []} columns={[
                  {
                      id: 'material', header: "Material / Description", accessorFn: (item) => [item?.material?.name, item?.material?.code, item?.material?.unit, item?.description]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          return <div className="py-2">{item.material ? (<div>
                                            <p className="font-medium">{item.material.name}</p>
                                            <p className="text-xs text-muted-foreground font-mono">{item.material.code} • {item.material.unit}</p>
                                          </div>) : (<p className="text-muted-foreground">{item.description || '—'}</p>)}</div>;
                      }
                  },
                  {
                      id: 'qty', header: "Qty", accessorFn: (item) => item?.qty, meta: { filterType: 'number' }, cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          return <div className="py-2 text-right">{formatQty(item.qty, item.material?.unit)}</div>;
                      }
                  },
                  {
                      id: 'qtyReceived', header: "Received", accessorFn: (item) => item?.qtyReceived, cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          return <div className="py-2 text-right text-green-600">{formatQty(item.qtyReceived, item.material?.unit)}</div>;
                      }
                  },
                  {
                      id: 'material3', header: "Pending", accessorFn: (item) => { const pending = Number(item?.pendingQty ?? 0); return pending; }, cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          const pending = Number(item.pendingQty ?? 0);
                          return <div className="py-2 text-right"><span className={pending > 0 ? 'text-orange-600' : 'text-muted-foreground'}>
                                          {pending > 0 ? formatQty(pending, item.material?.unit) : '—'}
                                        </span></div>;
                      }
                  },
                  {
                      id: 'shortClosed', header: "Closed short", accessorFn: (item) => Number(item?.qtyShortClosed ?? 0), cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          const short = Number(item.qtyShortClosed ?? 0);
                          return <div className="py-2 text-right">{short > 0
                            ? <span title={item.shortCloseReason ?? ''}>{formatQty(short, item.material?.unit)}<span className="block text-xs text-muted-foreground">{item.shortCloseReason}</span></span>
                            : <span className="text-muted-foreground">—</span>}</div>;
                      }
                  },
                  {
                      id: 'unitPrice', header: "Unit Price", accessorFn: (item) => item?.unitPrice, meta: { filterType: 'number' }, cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          return <div className="py-2 text-right">{money(item.unitPrice)}</div>;
                      }
                  },
                  {
                      id: 'taxPct', header: "Tax %", accessorFn: (item) => item?.taxPct ?? 18, cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          return <div className="py-2 text-right">{item.taxPct ?? 18}%</div>;
                      }
                  },
                  {
                      id: 'lineTotal', header: "Line Total", accessorFn: (item) => item?.lineTotal, cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          return <div className="py-2 text-right font-medium">{money(item.lineTotal)}</div>;
                      }, meta: { filterType: 'number' }
                  },
                  ...(isDraft ? [{
                          id: 'actions7', header: "", enableSorting: false, enableColumnFilter: false, cell: ({ row: tableRow }) => {
                              const item = tableRow.original;
                              return <div className="py-2"><Button variant="ghost" size="sm" onClick={() => removeItemMutation.mutate(item.id)} disabled={removeItemMutation.isPending}>
                                            <Trash2 className="h-3.5 w-3.5 text-destructive"/>
                                          </Button></div>;
                          }
                      } satisfies ColumnDef<NonNullable<any[]>[number], unknown>] : [])
              ]} /><div>
                  <div className="flex items-center justify-end gap-4 border-t font-medium">
                    <div className="pt-2 text-right text-muted-foreground">Total (incl. tax)</div>
                    <div className="pt-2 text-right text-lg">{money(po.totalAmount)}</div>
                  </div>
                </div></>
            </div>
          )}
        </CardContent>
      </Card>

      {/* What changed after sending, and why the rest did not come */}
      {(po.amendments?.length > 0 || po.closeReason) && (
        <Card>
          <CardHeader><CardTitle>Changes after sending</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            {po.closeReason && <p><b>Closed:</b> {po.closeReason}</p>}
            {(po.amendments ?? []).map((a: { id: string; amendmentNo: number; reason: string; createdAt: string; changes: { line: string; field: string; before: unknown; after: unknown }[] }) => (
              <div key={a.id} className="rounded-md border p-2">
                <p><b>Rev {a.amendmentNo}</b> · {formatDate(a.createdAt)} · {a.reason}</p>
                <ul className="mt-1 text-xs text-muted-foreground">
                  {a.changes.map((c, i) => (
                    <li key={i}>{c.line}: {c.field === 'added' ? 'line added' : `${c.field} ${String(c.before)} → ${String(c.after)}`}</li>
                  ))}
                </ul>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Add Line Item Modal */}
      <Modal
        open={addItemOpen}
        onOpenChange={(o) => { setAddItemOpen(o); if (!o) { resetItem(); setPickedMat({ unit: 'pcs' }); setKind('ITEM') } }}
        title={isDraft ? 'Add Line Item' : `Add a line — amendment Rev ${(po.amendmentNo ?? 0) + 1}`}
        description={isDraft ? 'Add a material, a bought item or a service to this purchase order.' : 'The PO is already sent: the new line is an amendment. Print the PO again for the vendor.'}
        footer={
          <>
            <Button variant="outline" onClick={() => { setAddItemOpen(false); resetItem(); setPickedMat({ unit: 'pcs' }); setKind('ITEM') }}>Cancel</Button>
            <Button
              onClick={submitItem((d) => addItemMutation.mutate(d))}
              disabled={addItemMutation.isPending || (!isDraft && !addReason.trim())}
            >
              {addItemMutation.isPending ? 'Adding...' : 'Add Item'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {!isDraft && (
            <FormField label="Why is this line added?" required>
              <Input value={addReason} onChange={(e) => setAddReason(e.target.value)} placeholder="e.g. Customer added 50 more pieces" />
            </FormField>
          )}
          <FormField label="What are you buying?">
            <div className="grid gap-2 sm:grid-cols-3">
              {([['ITEM', 'Item', 'Casting, forging, bought part'], ['MATERIAL', 'Material', 'Bar, plate, consumables'], ['OTHER', 'Service / other', 'Job work, labour']] as const).map(([k, label, sub]) => (
                <button key={k} type="button" aria-pressed={kind === k}
                  onClick={() => { setKind(k); setValueItem('materialId', ''); setValueItem('itemId', ''); setPickedMat(k === 'ITEM' ? { unit: 'pcs' } : null) }}
                  className={cn('rounded-md border px-3 py-2 text-left text-sm', kind === k ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-muted')}>
                  <span className="block font-medium">{label}</span>
                  <span className="block text-xs text-muted-foreground">{sub}</span>
                </button>
              ))}
            </div>
          </FormField>
          {kind === 'ITEM' && (
            <FormField label="Item" required hint="Received into Item Stock as a lot when you book the GRN">
              <Controller
                control={ctrlItem}
                name="itemId"
                rules={{ validate: (v) => kind !== 'ITEM' || !!v || 'Select the item' }}
                render={({ field }) => <ItemCombobox addNew value={field.value} onChange={(id) => field.onChange(id)} />}
              />
            </FormField>
          )}
          {kind === 'MATERIAL' && <FormField label="Material">
            <Controller
              control={ctrlItem}
              name="materialId"
              render={({ field }) => (
                <MaterialCombobox
                  addNew
                  value={field.value}
                  onChange={(id, m) => { field.onChange(id); setPickedMat(m ? { unit: m.unit, weightPerPieceKg: m.weightPerPieceKg } : null) }}
                />
              )}
            />
          </FormField>}
          <FormField label="Description">
            <Input {...regItem('description')} placeholder="e.g. MS Round Bar 50mm, Turning job work..." />
          </FormField>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <FormField
              label={qtyUnit ? `Qty (${qtyUnit})` : 'Qty'}
              required
              error={itemErrors.qty?.message}
              hint={qtyWhole ? 'Number of pieces' : qtyUnit ? 'Quantity in ' + qtyUnit : undefined}
            >
              <Input
                {...regItem('qty', {
                  required: 'Required',
                  validate: (v) => !qtyWhole || Number.isInteger(Number(v)) || 'Must be a whole number of pieces',
                })}
                type="number"
                step={qtyWhole ? 1 : 0.001}
                min={qtyWhole ? 1 : 0.001}
                placeholder={qtyWhole ? '0' : '0.000'}
              />
            </FormField>
            <FormField label="Unit Price (₹)" required error={itemErrors.unitPrice?.message}>
              <Input {...regItem('unitPrice', { required: true })} type="number" step="0.01" placeholder="0.00" />
            </FormField>
            <FormField label="Tax %">
              <Input {...regItem('taxPct')} type="number" step="0.5" placeholder="18" />
            </FormField>
          </div>
          {qtyWhole && Number(pickedMat?.weightPerPieceKg) > 0 && Number(watchItem('qty')) > 0 && (
            <p className="text-xs text-muted-foreground">
              Total weight: {formatQty(watchItem('qty'), qtyUnit, pickedMat?.weightPerPieceKg)}
            </p>
          )}
          {matId && (
            <div className="rounded-md bg-muted/50 px-3 py-2 text-sm">
              <span className="text-muted-foreground">Line Total (est.): </span>
              <span className="font-medium">
                {formatCurrency(
                  (Number(watchItem('qty') || 0) * Number(watchItem('unitPrice') || 0)) *
                  (1 + Number(watchItem('taxPct') || 18) / 100)
                )}
              </span>
            </div>
          )}
          <FormField label="Notes">
            <Input {...regItem('notes')} placeholder="Specification, grade, size..." />
          </FormField>
        </div>
      </Modal>

      {/* Receive Material Modal */}
      <Modal
        open={receiveOpen}
        onOpenChange={(o) => { setReceiveOpen(o); if (!o) resetRcv() }}
        title="Receive — Create GRN"
        description={`GRN for PO ${po.poNo}. Enter delivery challan details and inspection quantities.`}
        footer={
          <>
            <Button variant="outline" onClick={() => { setReceiveOpen(false); resetRcv() }}>Cancel</Button>
            <Button
              onClick={submitRcv((d) => receiveMutation.mutate(d), () => toast({ title: 'Enter the vendor challan no.', description: 'The lot numbers are made from it.', variant: 'destructive' }))}
              disabled={receiveMutation.isPending || !watchRcv('challanNo')?.trim()}
            >
              {receiveMutation.isPending ? 'Creating GRN...' : 'Create GRN'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <ReceiptNumbersPreview vendorId={po.vendorId} challanNo={watchRcv('challanNo')}
            qtys={(rcvItems ?? []).map((i) => Number(i.qtyAccepted || i.qtyReceived) || 0)} />
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Vendor Challan No." required hint="Names the lots: L<vendor prefix><challan>-001-<qty>">
              <Input {...regRcv('challanNo', { required: true })} placeholder="DC-12345" className="font-mono" aria-required />
            </FormField>
            <FormField label="Vehicle No.">
              <Input {...regRcv('vehicleNo')} placeholder="GJ-01-AB-1234" className="font-mono" />
            </FormField>
            {/* Printed on the receipt note like the paper challan */}
            <FormField label="Transport Name"><Input {...regRcv('transportName')} placeholder="Who brought it" /></FormField>
            <FormField label="Transport"><Input {...regRcv('transporter')} placeholder="e.g. Activa, tempo, courier" /></FormField>
            <FormField label="Loading Name"><Input {...regRcv('loadingName')} placeholder="Who unloaded it" /></FormField>
            <FormField label="Time"><Input type="time" {...regRcv('arrivalTime')} /></FormField>
          </div>

          <div className="space-y-3">
            <p className="text-sm font-medium">Item-wise Receipt</p>
            {rcvFields.map((field, idx) => {
              const poItem = (po.items as any[])[idx]
              return (
                <div key={field.id} className="rounded-md border p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium">
                      {poItem?.material?.name || poItem?.description || `Item ${idx + 1}`}
                    </p>
                    <span className="text-xs text-muted-foreground font-mono">
                      Ordered: {formatQty(poItem?.qty, poItem?.material?.unit)} | Prev received: {formatQty(poItem?.qtyReceived, poItem?.material?.unit)}
                    </span>
                  </div>
                  <input type="hidden" {...regRcv(`items.${idx}.poItemId`)} />
                  {Number(rcvItems[idx]?.qtyReceived) > Number(poItem?.pendingQty ?? 0) && (
                    <p className="rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-900">
                      {Number(rcvItems[idx]?.qtyReceived) - Number(poItem?.pendingQty ?? 0)} more than pending ({formatQty(poItem?.pendingQty ?? 0, poItem?.material?.unit)}).
                      Accepted only within the company's tolerance, or with "Accept the extra" below — or amend the PO first.
                    </p>
                  )}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    <FormField label="Qty Received">
                      <Input {...regRcv(`items.${idx}.qtyReceived`)} type="number" step={isPieceUnit(poItem?.material?.unit) ? 1 : 0.001} />
                    </FormField>
                    <FormField label="Qty Accepted">
                      <Input {...regRcv(`items.${idx}.qtyAccepted`)} type="number" step={isPieceUnit(poItem?.material?.unit) ? 1 : 0.001} />
                    </FormField>
                    <FormField label="Qty Rejected">
                      <Input {...regRcv(`items.${idx}.qtyRejected`)} type="number" step={isPieceUnit(poItem?.material?.unit) ? 1 : 0.001} defaultValue="0" />
                    </FormField>
                  </div>
                  {Number(rcvItems[idx]?.qtyRejected) > 0 && (
                    <FormField label="Rejection Reason">
                      <Input {...regRcv(`items.${idx}.rejectionReason`)} placeholder="Dimensional out of tolerance, surface damage..." />
                    </FormField>
                  )}
                  {poItem?.material && (
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 border-t pt-2">
                      <FormField label="Supplier Lot No." hint="Vendor's heat/batch number">
                        <Input {...regRcv(`items.${idx}.supplierLotNo`)} placeholder="HT-2024-001" className="font-mono text-xs" />
                      </FormField>
                      <FormField label="Storage Location">
                        <Input {...regRcv(`items.${idx}.storageLocation`)} placeholder="Rack A-3, Bin 12..." />
                      </FormField>
                      {!poItem?.isItem && <FormField label="Expiry Date">
                        <Input {...regRcv(`items.${idx}.expiryDate`)} type="date" />
                      </FormField>}
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          <FormField label="Notes">
            <Textarea {...regRcv('notes')} rows={2} placeholder="Condition of material, any observations..." />
          </FormField>
          {(rcvItems ?? []).some((it, i) => Number(it?.qtyReceived) > Number((po.items as any[])[i]?.pendingQty ?? 0)) && (
            canApprove ? (
              <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm">
                <Checkbox checked={acceptExcess} onCheckedChange={(v) => setAcceptExcess(v === true)} aria-label="Accept the extra quantity" />
                <span>Accept the extra quantity (more than ordered). It is recorded on the receipt as extra.</span>
              </label>
            ) : (
              <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
                More than ordered: above the company's tolerance only someone who approves purchases can accept it. Receive the pending quantity, or ask for the PO to be amended.
              </p>
            )
          )}
        </div>
      </Modal>

      {/* Confirm dialogs */}
      <ConfirmDialog
        open={sendConfirm}
        onOpenChange={setSendConfirm}
        title="Send PO to Vendor?"
        description={`This will mark PO ${po.poNo} as SENT. The vendor will be considered notified. You cannot edit line items after sending.`}
        confirmLabel="Send PO"
        variant="default"
        onConfirm={() => sendMutation.mutate()}
        isLoading={sendMutation.isPending}
      />
      <ConfirmDialog
        open={cancelConfirm}
        onOpenChange={setCancelConfirm}
        title="Cancel Purchase Order?"
        description={`Cancel PO ${po.poNo}? This cannot be undone.`}
        confirmLabel="Cancel PO"
        onConfirm={() => cancelMutation.mutate()}
        isLoading={cancelMutation.isPending}
      />
      {closeOpen && <ClosePoDialog poId={po.id} poNo={po.poNo} lines={po.items as PoLine[]} onClose={() => setCloseOpen(false)} />}
      {amendOpen && <AmendPoDialog poId={po.id} poNo={po.poNo} amendmentNo={po.amendmentNo ?? 0} lines={po.items as PoLine[]} onClose={() => setAmendOpen(false)} />}
    </div>
  )
}

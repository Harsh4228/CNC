import { ColumnDef } from '@tanstack/react-table'
import { DataTable } from '@/components/shared/DataTable'
import { useState } from 'react'
import { Link, useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { StatTile, StatTileRow } from '@/components/sales/DocBlocks'
import { Plus, Trash2, XCircle, CheckCircle2, Package, Factory } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { FormField } from '@/components/shared/FormField'
import { LineEntryPanel, LineGroup } from '@/components/shared/LineEntryPanel'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DeliverySchedulePanel } from '@/components/sales/DeliverySchedulePanel'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Progress } from '@/components/ui/progress'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { productionApi, salesApi } from '@/lib/api'
import { formatDate, formatCurrency } from '@/lib/utils'
import { usePermissions } from '@/hooks/usePermissions'
import { WoStatusBadge, qtyOnWorkOrders } from '@/components/production/board/boardUi'
import { apiMessage } from '@/lib/errors'
import { DateInput } from '@/components/ui/date-input'

type AddItemForm = { itemId: string; qty: string; unitPrice: string; drawingRev: string; deliveryDate: string }

interface LineWo { id: string; woNo: string; qty: string; qtyCompleted: string; status: string; soItemId: string | null }

export default function SalesOrderDetail() {
  const { id = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [addItemModal, setAddItemModal] = useState(false)
  const [removeItemId, setRemoveItemId] = useState<string | null>(null)

  const { data: so, isLoading , error: tableReadError0, refetch: retryReadTable0 } = useQuery({
    queryKey: ['sales-order', id],
    queryFn: () => salesApi.getOrder(id),
    enabled: !!id,
  })

  // Batches raised against this SO, grouped per line
  const { can, canEdit } = usePermissions()
  const canPlan = can('production.edit')
  const { data: soWos = [] } = useQuery<LineWo[]>({
    queryKey: ['so-work-orders', id],
    queryFn: () => productionApi.getWorkOrders({ soId: id, pageSize: 500 }).then((r: { items?: LineWo[] }) => r?.items ?? []),
    enabled: !!id,
  })
  const mayRaiseWo = canPlan && !!so?.status && !['CANCELLED', 'CLOSED'].includes(so.status)

  const isOpen = so?.status === 'OPEN'
  // A schedule can still change while goods are going out; not on a closed or cancelled order
  const canEditSchedule = canEdit('sales') && !!so && !['CANCELLED', 'CLOSED'].includes(so.status)
  const canCancel = so?.status && ['OPEN', 'IN_PROGRESS'].includes(so.status)
  const canClose = so?.status && ['DISPATCHED', 'INVOICED'].includes(so.status)
  const items: any[] = so?.items ?? []

  // Totals and progress are computed by the API (so.summary / per-line fields)
  const totalAmount: number = so?.summary?.totalAmount ?? 0
  const totalDispatched: number = so?.summary?.dispatchedQty ?? 0
  const totalOrdered: number = so?.summary?.totalQty ?? 0
  const totalRemaining: number = so?.summary?.remainingQty ?? 0
  const dispatchPct: number = so?.summary?.dispatchPct ?? 0

  // Add item form
  const { control, register, handleSubmit, reset: resetAdd, watch: watchAdd, formState: { errors: addErrors } } = useForm<AddItemForm>({
    defaultValues: { itemId: '', qty: '1', unitPrice: '', drawingRev: '', deliveryDate: '' },
  })

  const addItemMutation = useMutation({
    mutationFn: (data: AddItemForm) => salesApi.addSoItem(id, {
      itemId: data.itemId,
      qty: data.qty,
      unitPrice: data.unitPrice,
      drawingRev: data.drawingRev || undefined,
      deliveryDate: data.deliveryDate || undefined,
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sales-order', id] })
      setAddItemModal(false)
      resetAdd({ itemId: '', qty: '1', unitPrice: '', drawingRev: '', deliveryDate: '' })
      toast({ title: 'Item added to Sales Order' })
    },
    onError: (err: unknown) => toast({ title: 'Error', description: apiMessage(err), variant: 'destructive' }),
  })

  const removeItemMutation = useMutation({
    mutationFn: (itemId: string) => salesApi.removeSoItem(id, itemId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sales-order', id] })
      setRemoveItemId(null)
      toast({ title: 'Item removed from Sales Order' })
    },
    onError: (err: unknown) => toast({ title: 'Error', description: apiMessage(err), variant: 'destructive' }),
  })

  const cancelMutation = useMutation({
    mutationFn: () => salesApi.cancelOrder(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['sales-order', id] }); setConfirmCancel(false); toast({ title: 'Sales Order cancelled' }) },
    onError: (err: unknown) => toast({ title: 'Error', description: apiMessage(err), variant: 'destructive' }),
  })

  const closeMutation = useMutation({
    mutationFn: () => salesApi.closeOrder(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['sales-order', id] }); setConfirmClose(false); toast({ title: 'Sales Order closed' }) },
    onError: (err: unknown) => toast({ title: 'Error', description: apiMessage(err), variant: 'destructive' }),
  })

  if (isLoading) return <MachineLoader label="Loading sales order..." />

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${(so as { isJobWork?: boolean } | undefined)?.isJobWork ? 'Job Work Order' : 'SO'}: ${so?.soNo || ''}`}
        description={so?.customer?.name}
        breadcrumbs={[
          { label: 'Sales' },
          { label: 'Sales Orders', href: '/sales/orders' },
          { label: so?.soNo || '' },
        ]}
        backHref="/sales/orders"
        actions={
          <>
            {canCancel && (
              <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setConfirmCancel(true)}>
                <XCircle className="mr-2 h-4 w-4" />Cancel order
              </Button>
            )}
            {canClose && (
              <Button onClick={() => setConfirmClose(true)}>
                <CheckCircle2 className="mr-2 h-4 w-4" />Close order
              </Button>
            )}
          </>
        }
      />

      {/* Summary: status, value, how much has gone, when it is due */}
      <StatTileRow>
        <StatTile label="Status"><StatusBadge status={so?.status || ''} /></StatTile>
        <StatTile label="Order value" hint={`${items.length} line(s)`}>{formatCurrency(totalAmount)}</StatTile>
        <StatTile label="Dispatched" hint={`${totalDispatched.toLocaleString()} of ${totalOrdered.toLocaleString()} pcs`}>
          <div className="flex items-center gap-2">
            <Progress value={dispatchPct} className="h-2 flex-1" />
            <span className="text-sm">{dispatchPct}%</span>
          </div>
        </StatTile>
        <StatTile label="Delivery date" tone={so?.deliveryDate && new Date(so.deliveryDate) < new Date() && canCancel ? 'danger' : 'default'}
          hint={so?.deliveryDate && new Date(so.deliveryDate) < new Date() && canCancel ? 'Past the promised date' : undefined}>
          {so?.deliveryDate ? formatDate(so.deliveryDate) : <span className="text-muted-foreground">Not set</span>}
        </StatTile>
      </StatTileRow>

      <Tabs defaultValue="items">
        <TabsList>
          <TabsTrigger value="items">Items ({items.length})</TabsTrigger>
          <TabsTrigger value="schedule">Delivery schedule</TabsTrigger>
          <TabsTrigger value="details">Order Details</TabsTrigger>
        </TabsList>

        <TabsContent value="schedule" className="mt-4">
          {id && <DeliverySchedulePanel soId={id} editable={canEditSchedule} />}
        </TabsContent>

        {/* Items Tab */}
        <TabsContent value="items" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <Package className="h-5 w-5" />Line Items
                </span>
                {isOpen && !addItemModal && (
                  <Button size="sm" onClick={() => { resetAdd({ itemId: '', qty: '1', unitPrice: '', drawingRev: '', deliveryDate: so?.deliveryDate ? String(so.deliveryDate).slice(0, 10) : '' }); setAddItemModal(true) }}>
                    <Plus className="mr-1 h-3.5 w-3.5" />Add item
                  </Button>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {items.length === 0 ? (!addItemModal && (
                <div className="py-10 text-center text-sm text-muted-foreground">
                  <Package className="mx-auto mb-2 h-8 w-8 opacity-30" />
                  <p>No items on this order.</p>
                  {isOpen && <p className="mt-1">Press "Add item" above to add the first line.</p>}
                </div>
              )) : (
                <div className="min-w-0">
                  <><DataTable<NonNullable<typeof items>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-sales-sales-order-detail-detail-items" data={items ?? []} columns={[
                      {
                          id: 'item', header: "Item", accessorFn: (item) => [item?.item?.name || item?.itemId, item?.item?.code, item?.drawingRev && <div className="text-xs text-muted-foreground">Rev: {item?.drawingRev}</div>, item?.drawingRev]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row: tableRow }) => {
                              const item = tableRow.original;
                              return <div className="py-2"><div className="font-medium">{item.item?.name || item.itemId}</div><div className="text-xs text-muted-foreground">{item.item?.code}</div>{item.drawingRev && <div className="text-xs text-muted-foreground">Rev: {item.drawingRev}</div>}</div>;
                          }
                      },
                      {
                          id: 'column1', header: "Ordered", accessorFn: (item) => { const qty = Number(item?.qty ?? 0); return qty; }, cell: ({ row: tableRow }) => {
                              const item = tableRow.original;
                              const qty = Number(item.qty ?? 0);
                              return <div className="py-2 text-right font-medium">{qty.toLocaleString()}</div>;
                          }, meta: { filterType: 'number' }
                      },
                      {
                          id: 'column2', header: "Dispatched", accessorFn: (item) => { const dispatched = Number(item?.qtyDispatched ?? 0); return dispatched; }, cell: ({ row: tableRow }) => {
                              const item = tableRow.original;
                              const dispatched = Number(item.qtyDispatched ?? 0);
                              return <div className="py-2 text-right text-green-600 font-medium">{dispatched.toLocaleString()}</div>;
                          }, meta: { filterType: 'number' }
                      },
                      {
                          id: 'column3', header: "Remaining", accessorFn: (item) => { const remaining = Number(item?.remainingQty ?? 0); return remaining; }, cell: ({ row: tableRow }) => {
                              const item = tableRow.original;
                              const remaining = Number(item.remainingQty ?? 0);
                              return <div className="py-2 text-right text-muted-foreground">{remaining.toLocaleString()}</div>;
                          }, meta: { filterType: 'number' }
                      },
                      {
                          id: 'unitPrice', header: "Unit Price", accessorFn: (item) => Number(item?.unitPrice), meta: { filterType: 'number' }, cell: ({ row: tableRow }) => {
                              const item = tableRow.original;
                              return <div className="py-2 text-right">{item.unitPrice != null ? formatCurrency(Number(item.unitPrice)) : '-'}</div>;
                          }
                      },
                      {
                          id: 'lineTotal', header: "Line Total", accessorFn: (item) => item?.lineTotal, cell: ({ row: tableRow }) => {
                              const item = tableRow.original;
                              return <div className="py-2 text-right font-medium">{item.lineTotal != null ? formatCurrency(item.lineTotal) : '-'}</div>;
                          }, meta: { filterType: 'number' }
                      },
                      {
                          id: 'deliveryDate', header: "Delivery", accessorFn: (item) => item?.deliveryDate, cell: ({ row: tableRow }) => {
                              const item = tableRow.original;
                              return <div className="py-2 text-muted-foreground">{item.deliveryDate ? formatDate(item.deliveryDate) : '—'}</div>;
                          }
                      },
                      {
                          id: 'column7', header: "Progress", accessorFn: (item) => { const pct = Number(item?.dispatchPct ?? 0); return pct; }, cell: ({ row: tableRow }) => {
                              const item = tableRow.original;
                              const qty = Number(item.qty ?? 0);
                              const dispatched = Number(item.qtyDispatched ?? 0);
                              const pct = Number(item.dispatchPct ?? 0);
                              const lineStatus = dispatched >= qty && qty > 0 ? 'COMPLETED' : dispatched > 0 ? 'IN_PROGRESS' : 'PENDING';
                              return <div className="py-2"><div className="flex items-center gap-2">
                                                  <Progress value={pct} className="h-2 w-20"/>
                                                  <Badge variant={lineStatus === 'COMPLETED' ? 'default' : lineStatus === 'IN_PROGRESS' ? 'outline' : 'secondary'} className="text-xs">
                                                    {pct}%
                                                  </Badge>
                                                </div></div>;
                          }, meta: { filterType: 'number' }
                      },
                      ...(isOpen ? [{
                              id: 'actions8', header: "", enableSorting: false, enableColumnFilter: false, cell: ({ row: tableRow }) => {
                                  const item = tableRow.original;
                                  return <div className="py-2"><Button variant="ghost" size="icon" className="h-7 w-7 text-destructive hover:text-destructive" onClick={() => setRemoveItemId(item.id)}>
                                                    <Trash2 className="h-3.5 w-3.5"/>
                                                  </Button></div>;
                              }
                          } satisfies ColumnDef<NonNullable<typeof items>[number], unknown>] : []),
                      {
                          id: 'details', header: 'Details', enableSorting: false, cell: ({ row: tableRow }) => {
                              const item = tableRow.original;
                              const qty = Number(item.qty ?? 0);
                              const lineWos = soWos.filter((w) => w.soItemId === item.id);
                              const onWos = qtyOnWorkOrders(soWos, item.id);
                              return <>{(lineWos.length > 0 || mayRaiseWo) && (<div className="border-t-0 bg-muted/20">
                                                <div className="px-2 py-2">
                                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                                    <span className="flex items-center gap-1 font-medium text-muted-foreground">
                                                      <Factory className="h-3.5 w-3.5"/>Batches · {onWos.toLocaleString()} of {qty.toLocaleString()} pcs planned
                                                    </span>
                                                    {lineWos.map((w) => (<Link key={w.id} to={`/production/work-orders/${w.id}`} className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 hover:border-primary">
                                                        <span className="font-mono font-semibold text-primary">{w.woNo}</span>
                                                        <span className="text-muted-foreground">{Number(w.qtyCompleted ?? 0)}/{Number(w.qty ?? 0)} pcs</span>
                                                        <WoStatusBadge status={w.status}/>
                                                      </Link>))}
                                                    {lineWos.length === 0 && <span className="text-muted-foreground">none yet</span>}
                                                    {mayRaiseWo && (<Button size="sm" variant="outline" className="ml-auto h-7" onClick={() => navigate(`/production/work-orders/new?soId=${id}&soItemId=${item.id}`)}>
                                                        <Plus className="mr-1 h-3.5 w-3.5"/>Create batch
                                                      </Button>)}
                                                  </div>
                                                </div>
                                              </div>)}</>;
                          }
                      }
                  ]} /><div>
                      <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 border-t pt-3 font-semibold tabular-nums">
                        <div>Ordered: {totalOrdered.toLocaleString()}</div>
                        <div className="text-green-600">Dispatched: {totalDispatched.toLocaleString()}</div>
                        <div className="text-muted-foreground">Remaining: {totalRemaining.toLocaleString()}</div>
                        <div className="text-base">Total: {formatCurrency(totalAmount)}</div>
                      </div>
                    </div></>
                </div>
              )}
              {/* Add a line right here, under the lines (no popup) */}
              {addItemModal && (
                <LineEntryPanel
                  title={`Add line ${items.length + 1}`}
                  hint="The price is what the customer agreed; the delivery date defaults to the order's."
                  onCancel={() => setAddItemModal(false)}
                  onSave={handleSubmit((d) => addItemMutation.mutate(d))}
                  saving={addItemMutation.isPending}
                  saveLabel="Add line"
                  footerAside={Number(watchAdd('qty')) > 0 && Number(watchAdd('unitPrice')) > 0 && (
                    <span className="text-muted-foreground">Line total <b className="ml-1 text-base tabular-nums text-foreground">{formatCurrency(Number(watchAdd('qty')) * Number(watchAdd('unitPrice')))}</b></span>
                  )}
                >
                  <LineGroup title="Item and quantity" className="sm:grid-cols-[minmax(0,3fr)_minmax(0,1fr)_minmax(0,1fr)]">
                    <FormField label="Part / Item" required error={addErrors.itemId?.message} className="col-span-2 sm:col-span-1">
                      <Controller
                        name="itemId"
                        control={control}
                        rules={{ required: 'Item is required' }}
                        render={({ field }) => (
                          <ItemCombobox value={field.value} onChange={field.onChange} placeholder="Search part..." addNew />
                        )}
                      />
                    </FormField>
                    <FormField label="Qty (pcs)" required error={addErrors.qty?.message}>
                      <Input {...register('qty', { required: 'Qty required' })} type="number" min="1" className="text-right tabular-nums" />
                    </FormField>
                    <FormField label="Unit price (₹/pc)" required error={addErrors.unitPrice?.message}>
                      <Input {...register('unitPrice', { required: 'Unit price required' })} type="number" step="0.01" min="0" placeholder="0.00" className="text-right tabular-nums" />
                    </FormField>
                  </LineGroup>
                  <LineGroup title="Drawing and delivery" className="sm:grid-cols-4">
                    <FormField label="Drawing rev">
                      <Input {...register('drawingRev')} placeholder="Rev A" className="font-mono" />
                    </FormField>
                    <FormField label="Delivery date">
                      <DateInput {...register('deliveryDate')} />
                    </FormField>
                  </LineGroup>
                </LineEntryPanel>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Details Tab */}
        <TabsContent value="details" className="mt-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader><CardTitle>Order Information</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">SO Number</span>
                  <span className="font-mono font-medium">{so?.soNo}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Customer</span>
                  <span>{so?.customer?.name || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Customer PO No.</span>
                  <span className="font-mono">{so?.customerPoNo || <span className="text-muted-foreground">—</span>}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Order Date</span>
                  <span>{formatDate(so?.soDate)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Delivery Date</span>
                  <span>{so?.deliveryDate ? formatDate(so.deliveryDate) : <span className="text-muted-foreground">—</span>}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Status</span>
                  <StatusBadge status={so?.status || ''} />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle>References</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-sm">
                {so?.quotationId ? (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Quotation</span>
                    <button
                      className="text-primary hover:underline text-xs"
                      onClick={() => navigate(`/sales/quotations/${so.quotationId}`)}
                    >
                      View Quotation →
                    </button>
                  </div>
                ) : (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Quotation</span>
                    <span className="text-muted-foreground">Direct order</span>
                  </div>
                )}
                {so?.customer?.gstNumber && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Customer GSTIN</span>
                    <span className="font-mono text-xs">{so.customer.gstNumber}</span>
                  </div>
                )}
                {so?.notes && (
                  <div className="pt-1">
                    <p className="text-muted-foreground mb-1">Notes</p>
                    <p className="rounded-md bg-muted p-2 text-xs">{so.notes}</p>
                  </div>
                )}

                {/* Status timeline */}
                <div className="pt-3">
                  <p className="text-muted-foreground mb-2 font-medium">Order Status Flow</p>
                  <div className="flex gap-1 flex-wrap">
                    {['OPEN', 'IN_PROGRESS', 'DISPATCHED', 'INVOICED', 'CLOSED'].map((s) => {
                      const statuses = ['OPEN', 'IN_PROGRESS', 'DISPATCHED', 'INVOICED', 'CLOSED', 'CANCELLED']
                      const currentIdx = statuses.indexOf(so?.status || '')
                      const stepIdx = statuses.indexOf(s)
                      const isCurrent = s === so?.status
                      const isPast = stepIdx < currentIdx
                      return (
                        <Badge
                          key={s}
                          variant={isCurrent ? 'default' : isPast ? 'secondary' : 'outline'}
                          className="text-xs"
                        >
                          {s}
                        </Badge>
                      )
                    })}
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={!!removeItemId}
        onOpenChange={(v) => { if (!v) setRemoveItemId(null) }}
        title="Remove Item"
        description="Remove this item from the Sales Order?"
        onConfirm={() => removeItemId && removeItemMutation.mutate(removeItemId)}
        isLoading={removeItemMutation.isPending}
        confirmLabel="Remove"
      />

      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title="Cancel Sales Order"
        description="Are you sure you want to cancel this sales order? This action cannot be undone."
        onConfirm={() => cancelMutation.mutate()}
        isLoading={cancelMutation.isPending}
        confirmLabel="Cancel Order"
      />

      <ConfirmDialog
        open={confirmClose}
        onOpenChange={setConfirmClose}
        title="Close Sales Order"
        description="Mark this sales order as CLOSED. Use this when all items have been dispatched and invoiced."
        onConfirm={() => closeMutation.mutate()}
        isLoading={closeMutation.isPending}
        confirmLabel="Close Order"
        variant="default"
      />
    </div>
  )
}

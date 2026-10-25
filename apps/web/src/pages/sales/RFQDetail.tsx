import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, FileText, Plus, Trash2 } from 'lucide-react'
import { useForm, Controller } from 'react-hook-form'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { salesApi, masterApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

type AddItemForm = { itemId: string; qty: string; lotSize: string; drawingNo: string; notes: string }

export default function RFQDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [removeItemId, setRemoveItemId] = useState<string | null>(null)
  const [creatingQuot, setCreatingQuot] = useState(false)

  const { data: rfq, isLoading } = useQuery({
    queryKey: ['rfq', id],
    queryFn: () => salesApi.getRFQ(id!),
    enabled: !!id,
  })

  const isOpen = rfq?.status === 'OPEN'

  // Add item form
  const { control, register, handleSubmit, reset: resetAdd, watch: watchAdd, setValue: setAddValue, formState: { errors: addErrors } } = useForm<AddItemForm>({
    defaultValues: { itemId: '', qty: '', lotSize: '', drawingNo: '', notes: '' },
  })

  // The picked item: its primary drawing goes on the line, the rest is shown so the right part is quoted
  const pickedItemId = watchAdd('itemId')
  const { data: pickedItem, isFetching: pickedLoading } = useQuery({
    queryKey: ['item', pickedItemId],
    queryFn: () => masterApi.getItem(pickedItemId),
    enabled: !!pickedItemId,
  })
  const picked = pickedItemId && pickedItem?.id === pickedItemId ? pickedItem : null
  const primaryDrawing = picked?.drawings?.find((d: any) => d.isPrimary) ?? picked?.drawings?.[0] ?? null
  const rfqCustomerId = rfq?.customer?.id ?? rfq?.customerId
  useEffect(() => {
    setAddValue('drawingNo', primaryDrawing?.drawingNo ?? '')
  }, [pickedItemId, primaryDrawing?.drawingNo]) // eslint-disable-line react-hooks/exhaustive-deps

  const addItemMutation = useMutation({
    mutationFn: (data: AddItemForm) =>
      salesApi.addRfqItems(id!, [{ itemId: data.itemId, qty: data.qty, lotSize: data.lotSize || undefined, drawingNo: data.drawingNo || undefined, notes: data.notes || undefined }]),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['rfq', id] })
      resetAdd({ itemId: '', qty: '', lotSize: '', drawingNo: '', notes: '' })
      toast({ title: 'Item added to RFQ' })
    },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const removeItemMutation = useMutation({
    mutationFn: (itemId: string) => salesApi.removeRfqItem(id!, itemId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['rfq', id] })
      setRemoveItemId(null)
      toast({ title: 'Item removed from RFQ' })
    },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const createQuotMutation = useMutation({
    mutationFn: () => salesApi.createQuotationFromRfq(id!),
    onSuccess: (quot: any) => {
      qc.invalidateQueries({ queryKey: ['rfq', id] })
      toast({ title: 'Quotation created from RFQ', description: quot?.warnings?.length ? quot.warnings.join(' · ') : undefined })
      setCreatingQuot(false)
      if (quot?.id) navigate(`/sales/quotations/${quot.id}`)
    },
    onError: (err: any) => {
      setCreatingQuot(false)
      toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' })
    },
  })

  const items: any[] = rfq?.items ?? []
  const canCreateQuot = isOpen && items.length > 0

  if (isLoading) return <div className="flex h-48 items-center justify-center text-muted-foreground">Loading…</div>

  return (
    <div className="space-y-6">
      <PageHeader
        title={`RFQ: ${rfq?.rfqNo || ''}`}
        description={rfq?.customer?.name}
        breadcrumbs={[
          { label: 'Sales' },
          { label: 'RFQ', href: '/sales/rfq' },
          { label: rfq?.rfqNo || '' },
        ]}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => navigate('/sales/rfq')}>
              <ArrowLeft className="mr-2 h-4 w-4" />Back
            </Button>
            {canCreateQuot && (
              <Button onClick={() => setCreatingQuot(true)} disabled={createQuotMutation.isPending}>
                <FileText className="mr-2 h-4 w-4" />
                {createQuotMutation.isPending ? 'Creating…' : 'Create Quotation'}
              </Button>
            )}
          </div>
        }
      />

      <div className="grid gap-6 md:grid-cols-2">
        {/* RFQ Details */}
        <Card>
          <CardHeader><CardTitle>RFQ Details</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">RFQ No.</span>
              <span className="font-mono font-medium">{rfq?.rfqNo}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Customer</span>
              <span>{rfq?.customer?.name || '-'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Received Date</span>
              <span>{formatDate(rfq?.receivedDate)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Required By</span>
              <span className={rfq?.requiredBy && new Date(rfq.requiredBy) < new Date() && isOpen ? 'text-destructive font-medium' : ''}>
                {rfq?.requiredBy ? formatDate(rfq.requiredBy) : <span className="text-muted-foreground">—</span>}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Status</span>
              <StatusBadge status={rfq?.status || ''} />
            </div>
            {rfq?.notes && (
              <div className="pt-1">
                <p className="text-muted-foreground mb-1">Notes</p>
                <p className="rounded-md bg-muted p-2 text-xs">{rfq.notes}</p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Items */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span>Line Items</span>
              <Badge variant="outline">{items.length} items</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {items.length === 0 ? (
              <p className="text-sm text-muted-foreground py-4">No items added yet. Add items below to proceed.</p>
            ) : (
              <div className="space-y-2">
                {items.map((item: any) => (
                  <div key={item.id} className="flex items-start justify-between rounded-md border p-3 gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium truncate">{item.item?.name || item.itemId}</p>
                      <p className="text-xs text-muted-foreground">{item.item?.code}</p>
                      {item.drawingNo && <p className="text-xs text-muted-foreground">Dwg: {item.drawingNo}</p>}
                      {item.notes && <p className="text-xs text-muted-foreground">{item.notes}</p>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-medium text-sm">{Number(item.qty).toLocaleString()} pcs{item.lotSize ? <span className="ml-1 text-xs font-normal text-muted-foreground">(lot {item.lotSize})</span> : null}</span>
                      {isOpen && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-destructive hover:text-destructive"
                          onClick={() => setRemoveItemId(item.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Add item form */}
            {isOpen && (
              <form
                className="mt-4 space-y-3 rounded-md border border-dashed p-3"
                onSubmit={handleSubmit((d) => addItemMutation.mutate(d))}
              >
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Add Item</p>
                <FormField label="Part / Item" required error={addErrors.itemId?.message}>
                  <Controller
                    name="itemId"
                    control={control}
                    rules={{ required: 'Item is required' }}
                    render={({ field }) => (
                      <ItemCombobox value={field.value} onChange={field.onChange} placeholder="Search part..." addNew />
                    )}
                  />
                </FormField>
                <div className="grid grid-cols-2 gap-2">
                  <FormField label="Qty (pcs)" required error={addErrors.qty?.message}>
                    <Input
                      {...register('qty', { required: 'Qty is required' })}
                      type="number"
                      min="1"
                      placeholder="100"
                    />
                  </FormField>
                  <FormField label="Lot size (pcs / setup)" hint="Blank = whole qty">
                    <Input {...register('lotSize')} type="number" min="1" placeholder="= qty" />
                  </FormField>
                </div>
                {pickedItemId && (
                  <div className="space-y-1.5 rounded-md bg-muted/50 p-2.5 text-xs">
                    {!picked ? (
                      <p className="text-muted-foreground">{pickedLoading ? 'Loading item…' : 'Item details not available'}</p>
                    ) : (
                      <>
                        <div>
                          <span className="text-muted-foreground">Drawing: </span>
                          {primaryDrawing ? (
                            <>
                              <span className="font-mono font-medium">{primaryDrawing.drawingNo}</span>
                              {primaryDrawing.title && <span> — {primaryDrawing.title}</span>}
                              {primaryDrawing.currentRevision && <span className="text-muted-foreground"> · Rev {primaryDrawing.currentRevision}</span>}
                              {primaryDrawing.isPrimary && <Badge variant="outline" className="ml-1.5 text-[10px]">Primary</Badge>}
                            </>
                          ) : <span className="text-amber-700">no drawing on this item</span>}
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-muted-foreground">
                          {picked.customerPartNo && <span>Customer part: <span className="font-mono text-foreground">{picked.customerPartNo}</span></span>}
                          {picked.materialSpec && <span>Material: <span className="text-foreground">{picked.materialSpec}</span></span>}
                          {picked.weightKg && <span>Finish weight: <span className="text-foreground">{Number(picked.weightKg)} kg</span></span>}
                          {picked.customer?.name && <span>Customer: <span className="text-foreground">{picked.customer.name}</span></span>}
                        </div>
                        {picked.status !== 'RELEASED' && (
                          <p className="flex items-center gap-1 text-amber-700"><AlertTriangle className="h-3 w-3" />Item is still Draft — release it (approved drawing + routing) before it can be quoted</p>
                        )}
                        {picked.customerId && rfqCustomerId && picked.customerId !== rfqCustomerId && (
                          <p className="flex items-center gap-1 text-amber-700"><AlertTriangle className="h-3 w-3" />This item belongs to another customer ({picked.customer?.name ?? 'other'})</p>
                        )}
                      </>
                    )}
                  </div>
                )}
                <FormField label="Notes">
                  <Input {...register('notes')} placeholder="Special requirements..." />
                </FormField>
                <Button type="submit" size="sm" disabled={addItemMutation.isPending}>
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  {addItemMutation.isPending ? 'Adding…' : 'Add Item'}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Confirm remove item */}
      <ConfirmDialog
        open={!!removeItemId}
        onOpenChange={(v) => { if (!v) setRemoveItemId(null) }}
        title="Remove Item"
        description="Remove this item from the RFQ?"
        onConfirm={() => removeItemId && removeItemMutation.mutate(removeItemId)}
        isLoading={removeItemMutation.isPending}
        confirmLabel="Remove"
      />

      {/* Confirm create quotation */}
      <ConfirmDialog
        open={creatingQuot}
        onOpenChange={setCreatingQuot}
        title="Create Quotation from RFQ"
        description="This will auto-calculate costs from BOM and routing and create a DRAFT quotation. You can adjust costs before sending."
        onConfirm={() => createQuotMutation.mutate()}
        isLoading={createQuotMutation.isPending}
        confirmLabel="Create Quotation"
        variant="default"
      />
    </div>
  )
}

import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { ArrowLeft, Send, Check, X, Plus, Edit2, Trash2, Calculator } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { FormField } from '@/components/shared/FormField'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import { formatDate, formatCurrency } from '@/lib/utils'

type ItemFormData = {
  id?: string
  itemId: string
  qty: string
  materialCost: string
  machineCost: string
  toolingCost: string
  overheadPct: string
  marginPct: string
  unitPrice: string
}

export default function QuotationDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [confirmSend, setConfirmSend] = useState(false)
  const [confirmAccept, setConfirmAccept] = useState(false)
  const [confirmReject, setConfirmReject] = useState(false)
  const [itemModal, setItemModal] = useState(false)
  const [removeItemId, setRemoveItemId] = useState<string | null>(null)

  const { data: quot, isLoading } = useQuery({
    queryKey: ['quotation', id],
    queryFn: () => salesApi.getQuotation(id!),
    enabled: !!id,
  })

  const isDraft = quot?.status === 'DRAFT'
  const isSent = quot?.status === 'SENT'
  const items: any[] = quot?.items ?? []

  // Totals are computed by the API (quot.summary); the page only displays them.
  const summary = quot?.summary
  // Cost breakdown columns are only sent to cost roles (ADMIN / MANAGER / FINANCE)
  const showCosts = items.some((i) => i.materialCost !== undefined)

  // Item form
  const { control, register, watch, handleSubmit, reset: resetItem, formState: { errors: itemErrors } } = useForm<ItemFormData>({
    defaultValues: { itemId: '', qty: '1', materialCost: '0', machineCost: '0', toolingCost: '0', overheadPct: '15', marginPct: '20', unitPrice: '' },
  })
  const watchedFields = watch(['qty', 'materialCost', 'machineCost', 'toolingCost', 'overheadPct', 'marginPct'])
  const [wQty, wMat, wMac, wTool, wOh, wMargin] = watchedFields
  // Live price preview from the server (same formula used when the line is saved)
  const { data: preview } = useQuery({
    queryKey: ['quotation-calc', wQty, wMat, wMac, wTool, wOh, wMargin],
    queryFn: () => salesApi.calculateQuotationItem({
      qty: wQty, materialCost: wMat, machineCost: wMac, toolingCost: wTool, overheadPct: wOh, marginPct: wMargin,
    }),
    enabled: itemModal,
    placeholderData: (prev) => prev,
    staleTime: 60_000,
  })
  const previewUnitPrice: number | undefined = preview?.unitPrice

  const openAddItem = () => {
    resetItem({ itemId: '', qty: '1', materialCost: '0', machineCost: '0', toolingCost: '0', overheadPct: '15', marginPct: '20', unitPrice: '' })
    setItemModal(true)
  }

  const openEditItem = (item: any) => {
    resetItem({
      id: item.id,
      itemId: item.itemId,
      qty: String(item.qty),
      materialCost: String(item.materialCost ?? 0),
      machineCost: String(item.machineCost ?? 0),
      toolingCost: String(item.toolingCost ?? 0),
      overheadPct: String(item.overheadPct ?? 15),
      marginPct: String(item.marginPct ?? 20),
      unitPrice: String(item.unitPrice ?? ''),
    })
    setItemModal(true)
  }

  const upsertItemMutation = useMutation({
    mutationFn: (data: ItemFormData) => {
      if (data.id) {
        return salesApi.updateQuotationItem(id!, data.id, data)
      }
      return salesApi.addQuotationItem(id!, data)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quotation', id] })
      setItemModal(false)
      toast({ title: 'Line item saved' })
    },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const removeItemMutation = useMutation({
    mutationFn: (itemId: string) => salesApi.removeQuotationItem(id!, itemId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quotation', id] })
      setRemoveItemId(null)
      toast({ title: 'Line item removed' })
    },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const sendMutation = useMutation({
    mutationFn: () => salesApi.sendQuotation(id!),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['quotation', id] }); setConfirmSend(false); toast({ title: 'Quotation sent to customer' }) },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const acceptMutation = useMutation({
    mutationFn: () => salesApi.acceptQuotation(id!),
    onSuccess: (so: any) => {
      qc.invalidateQueries({ queryKey: ['quotation', id] })
      setConfirmAccept(false)
      toast({ title: 'Quotation accepted — Sales Order created' })
      if (so?.id) navigate(`/sales/orders/${so.id}`)
    },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const rejectMutation = useMutation({
    mutationFn: () => salesApi.rejectQuotation(id!),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['quotation', id] }); setConfirmReject(false); toast({ title: 'Quotation rejected' }) },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  if (isLoading) return <div className="flex h-48 items-center justify-center text-muted-foreground">Loading…</div>

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Quotation: ${quot?.quotNo || ''}`}
        description={quot?.customer?.name}
        breadcrumbs={[
          { label: 'Sales' },
          { label: 'Quotations', href: '/sales/quotations' },
          { label: quot?.quotNo || '' },
        ]}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => navigate('/sales/quotations')}>
              <ArrowLeft className="mr-2 h-4 w-4" />Back
            </Button>
            {isDraft && (
              <>
                {items.length > 0 && (
                  <Button variant="outline" onClick={() => setConfirmSend(true)}>
                    <Send className="mr-2 h-4 w-4" />Send to Customer
                  </Button>
                )}
              </>
            )}
            {isSent && (
              <>
                <Button variant="outline" onClick={() => setConfirmAccept(true)}>
                  <Check className="mr-2 h-4 w-4" />Accept
                </Button>
                <Button variant="destructive" onClick={() => setConfirmReject(true)}>
                  <X className="mr-2 h-4 w-4" />Reject
                </Button>
              </>
            )}
          </div>
        }
      />

      {/* Summary */}
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Quotation Details</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Quot No.</span>
              <span className="font-mono font-medium">{quot?.quotNo}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Customer</span>
              <span>{quot?.customer?.name || '-'}</span>
            </div>
            {quot?.rfqId && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">RFQ</span>
                <button
                  className="text-primary hover:underline text-xs font-mono"
                  onClick={() => navigate(`/sales/rfq/${quot.rfqId}`)}
                >
                  View RFQ →
                </button>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-muted-foreground">Valid Until</span>
              <span className={quot?.validUntil && new Date(quot.validUntil) < new Date() ? 'text-destructive font-medium' : ''}>
                {quot?.validUntil ? formatDate(quot.validUntil) : <span className="text-muted-foreground">—</span>}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Status</span>
              <StatusBadge status={quot?.status || ''} />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Amount Summary</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Subtotal</span>
              <span>{formatCurrency(summary?.subtotal)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Discount ({summary?.discountPct ?? 0}%)</span>
              <span className="text-destructive">- {formatCurrency(summary?.discountAmount)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Tax ({summary?.taxPct ?? 0}%)</span>
              <span>{formatCurrency(summary?.taxAmount)}</span>
            </div>
            <div className="flex justify-between border-t pt-2">
              <span className="font-semibold">Grand Total</span>
              <span className="text-lg font-bold">{formatCurrency(summary?.grandTotal)}</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Line Items */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between">
            <span>Line Items</span>
            {isDraft && (
              <Button size="sm" onClick={openAddItem}>
                <Plus className="mr-1 h-3.5 w-3.5" />Add Item
              </Button>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {items.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              <p>No line items yet.</p>
              {isDraft && <p className="mt-1">Click "Add Item" to start building the quotation.</p>}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="pb-2 text-left font-medium text-muted-foreground">Item</th>
                    <th className="pb-2 text-right font-medium text-muted-foreground">Qty</th>
                    {showCosts && (
                      <>
                        <th className="pb-2 text-right font-medium text-muted-foreground">Material</th>
                        <th className="pb-2 text-right font-medium text-muted-foreground">Machine</th>
                        <th className="pb-2 text-right font-medium text-muted-foreground">Tooling</th>
                        <th className="pb-2 text-right font-medium text-muted-foreground">OH%</th>
                        <th className="pb-2 text-right font-medium text-muted-foreground">Margin%</th>
                      </>
                    )}
                    <th className="pb-2 text-right font-medium text-muted-foreground">Unit Price</th>
                    <th className="pb-2 text-right font-medium text-muted-foreground">Total</th>
                    {isDraft && <th className="pb-2 w-16" />}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {items.map((item: any) => (
                    <tr key={item.id}>
                      <td className="py-2">
                        <p className="font-medium">{item.item?.name || item.itemId}</p>
                        <p className="text-xs text-muted-foreground">{item.item?.code}</p>
                      </td>
                      <td className="py-2 text-right">{Number(item.qty).toLocaleString()}</td>
                      {showCosts && (
                        <>
                          <td className="py-2 text-right">{formatCurrency(Number(item.materialCost ?? 0))}</td>
                          <td className="py-2 text-right">{formatCurrency(Number(item.machineCost ?? 0))}</td>
                          <td className="py-2 text-right">{formatCurrency(Number(item.toolingCost ?? 0))}</td>
                          <td className="py-2 text-right">{item.overheadPct ?? '-'}%</td>
                          <td className="py-2 text-right">{item.marginPct ?? '-'}%</td>
                        </>
                      )}
                      <td className="py-2 text-right font-medium">{formatCurrency(Number(item.unitPrice ?? 0))}</td>
                      <td className="py-2 text-right font-bold">{formatCurrency(Number(item.totalPrice ?? 0))}</td>
                      {isDraft && (
                        <td className="py-2">
                          <div className="flex gap-1 justify-end">
                            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEditItem(item)}>
                              <Edit2 className="h-3.5 w-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive hover:text-destructive" onClick={() => setRemoveItemId(item.id)}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t font-semibold">
                    <td colSpan={showCosts ? 8 : 3} className="pt-3 text-right">Subtotal</td>
                    <td className="pt-3 text-right">{formatCurrency(summary?.subtotal)}</td>
                    {isDraft && <td />}
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add/Edit Item Modal */}
      <Modal
        open={itemModal}
        onOpenChange={setItemModal}
        title="Line Item Cost Breakdown"
        footer={
          <>
            <Button variant="outline" onClick={() => setItemModal(false)}>Cancel</Button>
            <Button onClick={handleSubmit((d) => upsertItemMutation.mutate(d))} disabled={upsertItemMutation.isPending}>
              {upsertItemMutation.isPending ? 'Saving…' : 'Save Item'}
            </Button>
          </>
        }
      >
        <form className="space-y-4">
          <FormField label="Part / Item" required error={itemErrors.itemId?.message}>
            <Controller
              name="itemId"
              control={control}
              rules={{ required: 'Item is required' }}
              render={({ field }) => (
                <ItemCombobox value={field.value} onChange={field.onChange} placeholder="Search part..." />
              )}
            />
          </FormField>

          <FormField label="Quantity (pcs)" required error={itemErrors.qty?.message}>
            <Input {...register('qty', { required: 'Qty required' })} type="number" min="1" />
          </FormField>

          <div className="grid grid-cols-3 gap-3">
            <FormField label="Material Cost (₹)">
              <Input {...register('materialCost')} type="number" step="0.01" min="0" placeholder="0" />
            </FormField>
            <FormField label="Machine Cost (₹)">
              <Input {...register('machineCost')} type="number" step="0.01" min="0" placeholder="0" />
            </FormField>
            <FormField label="Tooling Cost (₹)">
              <Input {...register('toolingCost')} type="number" step="0.01" min="0" placeholder="0" />
            </FormField>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <FormField label="Overhead %">
              <Input {...register('overheadPct')} type="number" step="0.1" min="0" max="100" placeholder="15" />
            </FormField>
            <FormField label="Margin %">
              <Input {...register('marginPct')} type="number" step="0.1" min="0" max="100" placeholder="20" />
            </FormField>
            <FormField label="Override Unit Price (₹)">
              <Input {...register('unitPrice')} type="number" step="0.01" min="0" placeholder="Auto" />
            </FormField>
          </div>

          <div className="flex items-center gap-2 rounded-md bg-muted px-3 py-2">
            <Calculator className="h-4 w-4 text-muted-foreground" />
            <span className="text-sm text-muted-foreground">Calculated unit price:</span>
            <span className="font-bold">{previewUnitPrice !== undefined ? formatCurrency(previewUnitPrice) : '-'}</span>
            <span className="text-xs text-muted-foreground">(before override)</span>
            {preview?.totalPrice !== undefined && (
              <span className="ml-auto text-xs text-muted-foreground">Line total: {formatCurrency(preview.totalPrice)}</span>
            )}
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={confirmSend}
        onOpenChange={setConfirmSend}
        title="Send Quotation"
        description="This will mark the quotation as SENT and share it with the customer. You will no longer be able to edit line items."
        onConfirm={() => sendMutation.mutate()}
        isLoading={sendMutation.isPending}
        confirmLabel="Send to Customer"
        variant="default"
      />

      <ConfirmDialog
        open={confirmAccept}
        onOpenChange={setConfirmAccept}
        title="Accept Quotation"
        description="This will accept the quotation and automatically create a Sales Order. You will be redirected to the new sales order."
        onConfirm={() => acceptMutation.mutate()}
        isLoading={acceptMutation.isPending}
        confirmLabel="Accept & Create SO"
        variant="default"
      />

      <ConfirmDialog
        open={confirmReject}
        onOpenChange={setConfirmReject}
        title="Reject Quotation"
        description="The quotation will be marked as REJECTED. If it was linked to an RFQ, the RFQ will revert to OPEN so a new quotation can be created."
        onConfirm={() => rejectMutation.mutate()}
        isLoading={rejectMutation.isPending}
        confirmLabel="Reject"
      />

      <ConfirmDialog
        open={!!removeItemId}
        onOpenChange={(v) => { if (!v) setRemoveItemId(null) }}
        title="Remove Line Item"
        description="Remove this item from the quotation? The totals will be recalculated."
        onConfirm={() => removeItemId && removeItemMutation.mutate(removeItemId)}
        isLoading={removeItemMutation.isPending}
        confirmLabel="Remove"
      />
    </div>
  )
}

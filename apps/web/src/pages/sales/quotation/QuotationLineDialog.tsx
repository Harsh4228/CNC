// Quotation → add / edit a line: costs from the item's routing (or typed in), rejection, overhead, margin, packing,
// freight and a live price from the server (the same formula it saves with).
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { AlertTriangle, Calculator } from 'lucide-react'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { FormField } from '@/components/shared/FormField'
import { Modal } from '@/components/shared/Modal'
import { RejectionInput, rejectionText } from '@/components/sales/RejectionInput'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { salesApi, financeApi } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'
import type { CostingSettings, ItemCostEstimate, QuotationItem, ShopOverhead } from '@/types'

type ItemFormData = {
  id?: string
  itemId: string
  qty: string
  lotSize: string
  materialCost: string
  machineCost: string
  toolingCost: string
  outsourcingCost: string
  handlingCost: string
  otherCost: string
  scrapPct: string
  nreCost: string
  overheadPct: string
  /** ₹/pc; blank on a routing line = from Shop costs × machine time */
  overheadCost: string
  marginPct: string
  packingPct: string
  freightCost: string
  unitPrice: string
}

/** Costs that come from the routing when a line is costed automatically */
const ROUTING_COSTS = ['materialCost', 'machineCost', 'toolingCost', 'outsourcingCost', 'handlingCost'] as const

export function QuotationLineDialog({ quotationId, line, items, settings, showCosts, onClose }: {
  quotationId: string
  /** 'new' = add a line; a line = edit it; null = closed */
  line: QuotationItem | 'new' | null
  items: QuotationItem[]
  settings: CostingSettings | undefined
  showCosts: boolean
  onClose: () => void
}) {
  const qc = useQueryClient()
  const open = line !== null
  const defaultOh = String(settings?.defaultOverheadPercent ?? 15)
  const defaultMargin = String(settings?.defaultMarginPercent ?? 20)
  // Line form: costs from the routing (auto) vs typed in; recost = re-read the routing on save
  const [autoCost, setAutoCost] = useState(true)
  const [recost, setRecost] = useState(false)
  const [editingCosted, setEditingCosted] = useState(false)

  // ── Line form ──
  const emptyLine = (): ItemFormData => ({
    itemId: '', qty: '1', lotSize: '', materialCost: '', machineCost: '', toolingCost: '', outsourcingCost: '', handlingCost: '',
    otherCost: '', scrapPct: '', nreCost: '', overheadPct: defaultOh, overheadCost: '', marginPct: defaultMargin,
    packingPct: String(settings?.packingPercent ?? 0), freightCost: '', unitPrice: '',
  })
  const { control, register, watch, handleSubmit, reset: resetItem, formState: { errors: itemErrors, dirtyFields } } = useForm<ItemFormData>({
    defaultValues: emptyLine(),
  })
  const form = watch()
  const usesRouting = editingCosted || (!form.id && autoCost)

  // Routing build-up for the picked item (new line in auto mode, or recalculating an edited one)
  const wantEstimate = open && !!form.itemId && (form.id ? recost : autoCost)
  const { data: estimate, isFetching: estimating, error: estimateError } = useQuery<ItemCostEstimate>({
    queryKey: ['quote-estimate', form.itemId, form.qty, form.lotSize],
    queryFn: () => salesApi.estimateItem({ itemId: form.itemId, qty: Number(form.qty) || 1, lotSize: form.lotSize ? Number(form.lotSize) : undefined }),
    enabled: wantEstimate,
    retry: false,
    staleTime: 30_000,
  })
  const routingValues = wantEstimate && estimate ? estimate : null
  // Overhead in ₹/pc once Shop costs exist (Finance → Shop costs), else the old %
  const { data: shopOh } = useQuery<ShopOverhead>({ queryKey: ['shop-overhead'], queryFn: financeApi.getShopOverhead, enabled: open && showCosts, staleTime: 60_000 })
  const editingLine = form.id ? items.find(i => i.id === form.id) : undefined
  const overheadInRupees = (shopOh?.monthly ?? 0) > 0 || routingValues?.overheadCost != null || (editingLine?.overheadCost ?? null) !== null
  const autoOverhead = routingValues?.overheadCost ?? null
  // Freight from the finished weight when the shop quotes freight per kg (the server applies the same default)
  const weightKg = estimate?.breakdown?.weightKg ?? null
  const autoFreight = !form.id && settings?.freightPerKg && weightKg ? Math.round(settings.freightPerKg * weightKg * 100) / 100 : undefined

  // Live price preview from the server (same formula used when the line is saved)
  const previewInput = {
    qty: form.qty,
    materialCost: routingValues ? routingValues.materialCost : form.materialCost,
    machineCost: routingValues ? routingValues.machineCost : form.machineCost,
    toolingCost: routingValues ? routingValues.toolingCost : form.toolingCost,
    outsourcingCost: routingValues ? routingValues.outsourcingCost : form.outsourcingCost,
    handlingCost: routingValues ? routingValues.handlingCost : form.handlingCost,
    otherCost: form.otherCost,
    scrapPct: form.scrapPct !== '' ? form.scrapPct : routingValues?.scrapPct,
    nreCost: form.nreCost,
    overheadPct: form.overheadPct,
    overheadCost: !overheadInRupees ? undefined : form.overheadCost !== '' ? form.overheadCost : autoOverhead ?? undefined,
    marginPct: form.marginPct,
    packingPct: form.packingPct,
    freightCost: form.freightCost !== '' ? form.freightCost : autoFreight,
  }
  const { data: preview } = useQuery({
    queryKey: ['quotation-calc', previewInput],
    queryFn: () => salesApi.calculateQuotationItem(previewInput),
    enabled: open,
    placeholderData: (prev) => prev,
    staleTime: 60_000,
  })
  const previewUnitPrice: number | undefined = preview?.unitPrice

  // Opening the dialog: a blank line, or the stored line's values
  useEffect(() => {
    if (line === 'new') {
      resetItem(emptyLine())
      setAutoCost(true)
      setRecost(false)
      setEditingCosted(false)
      return
    }
    if (!line) return
    const item = line
    const s = (v: unknown, fallback = '') => (v === null || v === undefined ? fallback : String(v))
    resetItem({
      id: item.id,
      itemId: item.itemId,
      qty: s(item.qty),
      lotSize: s(item.lotSize),
      materialCost: s(item.materialCost, '0'),
      machineCost: s(item.machineCost, '0'),
      toolingCost: s(item.toolingCost, '0'),
      outsourcingCost: s(item.outsourcingCost, '0'),
      handlingCost: s(item.handlingCost, '0'),
      otherCost: s(item.otherCost, '0'),
      scrapPct: s(item.scrapPct, '0'),
      nreCost: s(item.nreCost, '0'),
      overheadPct: s(item.overheadPct, defaultOh),
      overheadCost: s(item.overheadCost),
      marginPct: s(item.marginPct, defaultMargin),
      packingPct: s(item.packingPct, '0'),
      freightCost: s(item.freightCost, '0'),
      // The stored price is not kept as an override: leave blank to recalculate, type to override
      unitPrice: '',
    })
    setEditingCosted(!!item.costedAt)
    setRecost(false)
  }, [line]) // eslint-disable-line react-hooks/exhaustive-deps

  const upsertItemMutation = useMutation({
    mutationFn: (data: ItemFormData) => {
      if (data.id) {
        // Send what changed; the server merges it over the stored line (qty / lot size changes re-cost a routing line)
        const changed = Object.fromEntries(
          (Object.keys(dirtyFields) as (keyof ItemFormData)[])
            .filter(k => !(editingCosted && (ROUTING_COSTS as readonly string[]).includes(k)))
            .map(k => [k, data[k]]),
        )
        return salesApi.updateQuotationItem(quotationId, data.id, { ...changed, qty: data.qty, unitPrice: data.unitPrice, ...(recost && { recost: true }) })
      }
      const { id: _id, overheadCost: ohCost, ...rest } = data
      const line = { ...rest, overheadCost: ohCost === '' || !overheadInRupees ? undefined : ohCost }
      const payload = autoCost
        ? { ...line, materialCost: undefined, machineCost: undefined, toolingCost: undefined, outsourcingCost: undefined, handlingCost: undefined, autoCost: true }
        : { ...line, autoCost: false }
      return salesApi.addQuotationItem(quotationId, payload)
    },
    onSuccess: (res: { warnings?: string[] } | undefined) => {
      qc.invalidateQueries({ queryKey: ['quotation', quotationId] })
      onClose()
      const warnings: string[] = res?.warnings ?? []
      toast({ title: 'Line item saved', description: warnings.length ? warnings.join(' · ') : undefined })
    },
    onError: (err) => toast({ title: 'Error', description: apiMessage(err), variant: 'destructive' }),
  })

  const costInput = (name: keyof ItemFormData, label: string, fromRouting?: number) => (
    <FormField label={label}>
      <Input
        {...register(name)}
        type="number" step="0.01" min="0"
        disabled={usesRouting && fromRouting !== undefined}
        {...(usesRouting && routingValues && fromRouting !== undefined ? { value: String(fromRouting) } : {})}
        placeholder="0"
      />
    </FormField>
  )

  return (
        <Modal
          open={open}
          onOpenChange={(o) => { if (!o) onClose() }}
          title="Line Item Cost Breakdown"
          size="lg"
          footer={
            <>
              <Button variant="outline" onClick={onClose}>Cancel</Button>
              <Button onClick={handleSubmit((d) => upsertItemMutation.mutate(d))} disabled={upsertItemMutation.isPending || (wantEstimate && !!estimateError)}>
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
                  <ItemCombobox value={field.value} onChange={field.onChange} placeholder="Search part..." addNew />
                )}
              />
            </FormField>

            <div className="grid grid-cols-2 gap-3">
              <FormField label="Quantity (pcs)" required error={itemErrors.qty?.message}>
                <Input {...register('qty', { required: 'Qty required' })} type="number" min="1" />
              </FormField>
              <FormField label="Lot size (pcs per setup)">
                <Input {...register('lotSize')} type="number" min="1" placeholder={`= qty (${form.qty || 1})`} />
              </FormField>
            </div>

            {!form.id ? (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={autoCost} onCheckedChange={v => setAutoCost(!!v)} />
                Cost from routing (material, machining, tooling, outsourcing)
              </label>
            ) : editingCosted ? (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={recost} onCheckedChange={v => setRecost(!!v)} />
                Recalculate from the current routing, rates and tools
                <span className="text-xs text-muted-foreground">(changing qty or lot size does this too)</span>
              </label>
            ) : null}

            {wantEstimate && (
              <div className="rounded-md border px-3 py-2 text-xs">
                {estimating && <p className="text-muted-foreground">Costing from routing…</p>}
                {estimateError && <p className="text-destructive">{apiMessage(estimateError) ?? 'Cannot cost this item'}</p>}
                {estimate && !estimateError && (
                  <div className="space-y-1">
                    <p>
                      {estimate.routingId ? 'From routing' : 'No routing'}
                      {estimate.isEstimate && <Badge variant="warning" className="ml-2 text-2xs">Estimate — routing not approved</Badge>}
                      {estimate.drawingNo && <span className="ml-2 text-muted-foreground">Dwg {estimate.drawingNo} rev {estimate.drawingRevision}</span>}
                      <span className="ml-2 text-muted-foreground">Rejection {rejectionText(estimate.scrapPct)} ({estimate.breakdown?.scrap.source === 'HISTORY' ? 'history' : 'default'})</span>
                    </p>
                    {estimate.breakdown?.warnings.map((w, i) => (
                      <p key={i} className="flex items-start gap-1 text-yellow-800"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{w}</p>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {costInput('materialCost', 'Material (₹/pc)', routingValues?.materialCost ?? (usesRouting ? Number(form.materialCost) : undefined))}
              {costInput('machineCost', 'Machining (₹/pc)', routingValues?.machineCost ?? (usesRouting ? Number(form.machineCost) : undefined))}
              {costInput('toolingCost', 'Tooling (₹/pc)', routingValues?.toolingCost ?? (usesRouting ? Number(form.toolingCost) : undefined))}
              {costInput('outsourcingCost', 'Outsourced (₹/pc)', routingValues?.outsourcingCost ?? (usesRouting ? Number(form.outsourcingCost) : undefined))}
              {(Number(routingValues?.handlingCost ?? form.handlingCost) > 0) && costInput('handlingCost', 'Handling (₹/pc)', routingValues?.handlingCost ?? (usesRouting ? Number(form.handlingCost) : undefined))}
            </div>
            {usesRouting && !form.id && !form.itemId && (
              <p className="-mt-2 text-xs text-muted-foreground">Pick an item — these come from its routing and BOM.</p>
            )}

            <div className="grid gap-3 sm:grid-cols-3">
              {costInput('otherCost', 'Other (₹/pc)')}
              <FormField label="Rejection" className="col-span-2" hint="Empty = item history / shop default">
                <Controller name="scrapPct" control={control} render={({ field }) => (
                  <RejectionInput value={field.value ?? ''} onChange={field.onChange}
                    placeholderPct={routingValues ? routingValues.scrapPct : settings?.defaultScrapPercent ?? 0} />
                )} />
              </FormField>
              <FormField label="NRE — one-time (₹)">
                <Input {...register('nreCost')} type="number" step="0.01" min="0" placeholder="Fixture, CAM…" />
              </FormField>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <FormField label="Packing & forwarding %">
                <Input {...register('packingPct')} type="number" step="0.1" min="0" max="50" placeholder={String(settings?.packingPercent ?? 0)} />
              </FormField>
              <FormField label="Freight (₹/pc)">
                <Input {...register('freightCost')} type="number" step="0.01" min="0"
                  placeholder={autoFreight !== undefined ? `${autoFreight} (${settings?.freightPerKg}/kg × ${weightKg} kg)` : 'Ex-works'} />
              </FormField>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              {overheadInRupees ? (
                <FormField label="Overhead (₹/pc)" hint={autoOverhead != null && routingValues?.breakdown?.overhead
                  ? `${routingValues.breakdown.overhead.minutesPerPiece} machine min × ₹${routingValues.breakdown.overhead.perMachineHour}/hr`
                  : 'Shop costs × machine time'}>
                  <Input {...register('overheadCost')} type="number" step="0.01" min="0"
                    placeholder={autoOverhead != null ? `${autoOverhead.toFixed(2)} (auto)` : '0'} />
                </FormField>
              ) : (
                <FormField label="Overhead %" hint="Enter Shop costs to charge overhead in ₹">
                  <Input {...register('overheadPct')} type="number" step="0.1" min="0" max="100" placeholder={defaultOh} />
                </FormField>
              )}
              <FormField label="Margin %">
                <Input {...register('marginPct')} type="number" step="0.1" min="0" max="100" placeholder={defaultMargin} />
              </FormField>
              <FormField label="Override Unit Price (₹)">
                <Input {...register('unitPrice')} type="number" step="0.01" min="0" placeholder="Auto" />
              </FormField>
            </div>

            <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-2">
              <Calculator className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">Calculated unit price:</span>
              <span className="font-bold">{previewUnitPrice !== undefined ? formatCurrency(previewUnitPrice) : '-'}</span>
              <span className="text-xs text-muted-foreground">(before override)</span>
              {preview?.totalPrice !== undefined && (
                <span className="ml-auto text-xs text-muted-foreground">Line total: {formatCurrency(preview.totalPrice)}</span>
              )}
              {preview && (
                <p className="w-full text-xs text-muted-foreground">
                  Base {formatCurrency(preview.baseCost)} + rejection {formatCurrency(preview.scrapAmount)} + overhead {formatCurrency(preview.overheadAmount)}
                  {' '}+ margin {formatCurrency(preview.marginAmount)}
                  {preview.packingAmount ? ` + P&F ${formatCurrency(preview.packingAmount)}` : ''}
                  {preview.freightCost ? ` + freight ${formatCurrency(preview.freightCost)}` : ''}
                  {preview.nrePerPiece ? ` + NRE ${formatCurrency(preview.nrePerPiece)}/pc` : ''}
                </p>
              )}
            </div>
          </form>
        </Modal>
  )
}

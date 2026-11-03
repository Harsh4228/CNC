import { DataTable } from '@/components/shared/DataTable'
import { Fragment, useState, type ReactNode } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import {
  Send, Check, X, Plus, Edit2, Trash2, Calculator, RefreshCw, GitBranch, CalendarClock,
  AlertTriangle, ListTree, Printer, ChevronRight, ChevronsUpDown,
} from 'lucide-react'
import { QuotationTermsCard } from '@/components/sales/QuotationTermsCard'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { FormField } from '@/components/shared/FormField'
import { Modal } from '@/components/shared/Modal'
import { CostBreakdownModal } from '@/components/sales/CostBreakdownModal'
import { RejectionInput, rejectionText } from '@/components/sales/RejectionInput'
import { LostQuoteDialog, ValidityDialog, LOST_REASON_LABEL, type LostQuoteInput } from '@/components/sales/QuotationDialogs'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { salesApi, financeApi } from '@/lib/api'
import { formatDate, formatCurrency } from '@/lib/utils'
import type { CostingSettings, ItemCostEstimate, Quotation, QuotationItem, ShopOverhead } from '@/types'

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

const errMsg = (err: any) => err?.response?.data?.message

export default function QuotationDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [confirmSend, setConfirmSend] = useState(false)
  const [confirmAccept, setConfirmAccept] = useState(false)
  const [confirmRevise, setConfirmRevise] = useState(false)
  const [lostOpen, setLostOpen] = useState(false)
  const [validityOpen, setValidityOpen] = useState(false)
  const [itemModal, setItemModal] = useState(false)
  const [removeItemId, setRemoveItemId] = useState<string | null>(null)
  const [breakdownLine, setBreakdownLine] = useState<QuotationItem | null>(null)
  // Lines opened to show their price build-up
  const [openLines, setOpenLines] = useState<Set<string>>(new Set())
  const toggleLine = (lineId: string) => setOpenLines(prev => {
    const next = new Set(prev)
    if (next.has(lineId)) next.delete(lineId); else next.add(lineId)
    return next
  })
  // Line form: costs from the routing (auto) vs typed in; recost = re-read the routing on save
  const [autoCost, setAutoCost] = useState(true)
  const [recost, setRecost] = useState(false)
  const [editingCosted, setEditingCosted] = useState(false)

  const { data: quot, isLoading , error: tableReadError0, refetch: retryReadTable0 } = useQuery<Quotation>({
    queryKey: ['quotation', id],
    queryFn: () => salesApi.getQuotation(id!),
    enabled: !!id,
  })
  const { data: settings } = useQuery<CostingSettings>({
    queryKey: ['costing-settings'],
    queryFn: salesApi.getCostingSettings,
    staleTime: 5 * 60_000,
  })

  const status = quot?.status
  const stored = quot?.storedStatus ?? status
  const isDraft = status === 'DRAFT'
  const isSent = status === 'SENT'
  const isExpired = status === 'EXPIRED'
  const items: QuotationItem[] = quot?.items ?? []
  const blockers = quot?.blockers ?? []
  const revisions = quot?.revisions ?? []
  const latest = revisions[revisions.length - 1]
  const canRevise = quot?.isLatestRevision && (stored === 'SENT' || stored === 'REJECTED' || stored === 'EXPIRED')
  const canExtend = stored === 'DRAFT' || stored === 'SENT'
  const canMarkLost = isSent || (isExpired && stored !== 'EXPIRED') || stored === 'EXPIRED'

  // Totals are computed by the API (quot.summary); the page only displays them.
  const summary = quot?.summary
  // Cost breakdown columns are only sent to cost roles (ADMIN / MANAGER / FINANCE)
  const showCosts = items.some((i) => i.materialCost !== undefined)
  const defaultOh = String(settings?.defaultOverheadPercent ?? 15)
  const defaultMargin = String(settings?.defaultMarginPercent ?? 20)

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
  const wantEstimate = itemModal && !!form.itemId && (form.id ? recost : autoCost)
  const { data: estimate, isFetching: estimating, error: estimateError } = useQuery<ItemCostEstimate>({
    queryKey: ['quote-estimate', form.itemId, form.qty, form.lotSize],
    queryFn: () => salesApi.estimateItem({ itemId: form.itemId, qty: Number(form.qty) || 1, lotSize: form.lotSize ? Number(form.lotSize) : undefined }),
    enabled: wantEstimate,
    retry: false,
    staleTime: 30_000,
  })
  const routingValues = wantEstimate && estimate ? estimate : null
  // Overhead in ₹/pc once Shop costs exist (Finance → Shop costs), else the old %
  const { data: shopOh } = useQuery<ShopOverhead>({ queryKey: ['shop-overhead'], queryFn: financeApi.getShopOverhead, enabled: itemModal && showCosts, staleTime: 60_000 })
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
    enabled: itemModal,
    placeholderData: (prev) => prev,
    staleTime: 60_000,
  })
  const previewUnitPrice: number | undefined = preview?.unitPrice

  const openAddItem = () => {
    resetItem(emptyLine())
    setAutoCost(true)
    setRecost(false)
    setEditingCosted(false)
    setItemModal(true)
  }

  const openEditItem = (item: QuotationItem) => {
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
    setItemModal(true)
  }

  const upsertItemMutation = useMutation({
    mutationFn: (data: ItemFormData) => {
      if (data.id) {
        // Send what changed; the server merges it over the stored line (qty / lot size changes re-cost a routing line)
        const changed = Object.fromEntries(
          (Object.keys(dirtyFields) as (keyof ItemFormData)[])
            .filter(k => !(editingCosted && (ROUTING_COSTS as readonly string[]).includes(k)))
            .map(k => [k, data[k]]),
        )
        return salesApi.updateQuotationItem(id!, data.id, { ...changed, qty: data.qty, unitPrice: data.unitPrice, ...(recost && { recost: true }) })
      }
      const { id: _id, overheadCost: ohCost, ...rest } = data
      const line = { ...rest, overheadCost: ohCost === '' || !overheadInRupees ? undefined : ohCost }
      const payload = autoCost
        ? { ...line, materialCost: undefined, machineCost: undefined, toolingCost: undefined, outsourcingCost: undefined, handlingCost: undefined, autoCost: true }
        : { ...line, autoCost: false }
      return salesApi.addQuotationItem(id!, payload)
    },
    onSuccess: (res: any) => {
      qc.invalidateQueries({ queryKey: ['quotation', id] })
      setItemModal(false)
      const warnings: string[] = res?.warnings ?? []
      toast({ title: 'Line item saved', description: warnings.length ? warnings.join(' · ') : undefined })
    },
    onError: (err: any) => toast({ title: 'Error', description: errMsg(err), variant: 'destructive' }),
  })

  const removeItemMutation = useMutation({
    mutationFn: (itemId: string) => salesApi.removeQuotationItem(id!, itemId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quotation', id] })
      setRemoveItemId(null)
      toast({ title: 'Line item removed' })
    },
    onError: (err: any) => toast({ title: 'Error', description: errMsg(err), variant: 'destructive' }),
  })

  const recostMutation = useMutation({
    mutationFn: () => salesApi.recostQuotation(id!),
    onSuccess: (res: any) => {
      qc.invalidateQueries({ queryKey: ['quotation', id] })
      const r = res
      toast({
        title: `${r?.recosted ?? 0} line(s) recalculated`,
        description: [r?.manual ? `${r.manual} manual line(s) kept` : '', ...(r?.warnings ?? [])].filter(Boolean).join(' · ') || undefined,
      })
    },
    onError: (err: any) => toast({ title: 'Cannot recalculate', description: errMsg(err), variant: 'destructive' }),
  })

  // Lines whose routing cost is missing inputs (price too low until fixed) — shown on the line and before sending
  const lineGaps = items.flatMap((i) => (i.costBreakdown?.gaps ?? []).map((g) => `${i.item?.code ?? 'Item'}: ${g}`))

  const sendMutation = useMutation({
    mutationFn: () => salesApi.sendQuotation(id!),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['quotation', id] }); setConfirmSend(false); toast({ title: 'Quotation sent to customer' }) },
    onError: (err: any) => { setConfirmSend(false); toast({ title: 'Cannot send', description: errMsg(err), variant: 'destructive' }) },
  })

  const acceptMutation = useMutation({
    mutationFn: () => salesApi.acceptQuotation(id!),
    onSuccess: (res: any) => {
      qc.invalidateQueries({ queryKey: ['quotation', id] })
      setConfirmAccept(false)
      toast({ title: 'Quotation accepted — Sales Order created' })
      const so = res
      if (so?.id) navigate(`/sales/orders/${so.id}`)
    },
    onError: (err: any) => { setConfirmAccept(false); toast({ title: 'Cannot accept', description: errMsg(err), variant: 'destructive' }) },
  })

  const lostMutation = useMutation({
    mutationFn: (data: LostQuoteInput) => salesApi.rejectQuotation(id!, data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['quotation', id] }); setLostOpen(false); toast({ title: 'Quotation marked lost' }) },
    onError: (err: any) => toast({ title: 'Error', description: errMsg(err), variant: 'destructive' }),
  })

  const reviseMutation = useMutation({
    mutationFn: () => salesApi.reviseQuotation(id!),
    onSuccess: (res: any) => {
      const created = res
      qc.invalidateQueries({ queryKey: ['quotation'] })
      qc.invalidateQueries({ queryKey: ['quotations'] })
      setConfirmRevise(false)
      toast({ title: `Revision ${created?.quotNo ?? ''} created` })
      if (created?.id) navigate(`/sales/quotations/${created.id}`)
    },
    onError: (err: any) => { setConfirmRevise(false); toast({ title: 'Cannot revise', description: errMsg(err), variant: 'destructive' }) },
  })

  const validityMutation = useMutation({
    mutationFn: (validUntil: string) => salesApi.updateQuotation(id!, { validUntil }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['quotation', id] }); setValidityOpen(false); toast({ title: 'Validity updated' }) },
    onError: (err: any) => toast({ title: 'Error', description: errMsg(err), variant: 'destructive' }),
  })

  if (isLoading) return <MachineLoader label="Loading quotation..." />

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
    <div className="space-y-6">
      <PageHeader
        title={`Quotation: ${quot?.quotNo || ''}`}
        description={quot?.customer?.name}
        breadcrumbs={[
          { label: 'Sales' },
          { label: 'Quotations', href: '/sales/quotations' },
          { label: quot?.quotNo || '' },
        ]}
        backHref="/sales/quotations"
        actions={
          <div className="flex flex-wrap gap-2">
            {items.length > 0 && (
              <Button variant="outline" onClick={() => window.open(`/sales/quotations/${id}/print`, '_blank')}
                title="The customer's copy: prices and terms, no internal costs">
                <Printer className="mr-2 h-4 w-4" />Print / PDF
              </Button>
            )}
            {isDraft && items.length > 0 && (
              <Button variant="outline" onClick={() => recostMutation.mutate()} disabled={recostMutation.isPending}>
                <RefreshCw className={`mr-2 h-4 w-4 ${recostMutation.isPending ? 'animate-spin' : ''}`} />Recalculate
              </Button>
            )}
            {isDraft && items.length > 0 && (
              <Button variant="outline" onClick={() => setConfirmSend(true)} disabled={blockers.length > 0}
                title={blockers.length ? blockers.join('\n') : undefined}>
                <Send className="mr-2 h-4 w-4" />Send to Customer
              </Button>
            )}
            {isSent && (
              <Button variant="outline" onClick={() => setConfirmAccept(true)} disabled={blockers.length > 0}
                title={blockers.length ? blockers.join('\n') : undefined}>
                <Check className="mr-2 h-4 w-4" />Accept
              </Button>
            )}
            {canExtend && (isSent || isExpired) && (
              <Button variant="outline" onClick={() => setValidityOpen(true)}>
                <CalendarClock className="mr-2 h-4 w-4" />Extend Validity
              </Button>
            )}
            {canRevise && (
              <Button variant="outline" onClick={() => setConfirmRevise(true)}>
                <GitBranch className="mr-2 h-4 w-4" />Revise
              </Button>
            )}
            {canMarkLost && (
              <Button variant="destructive" onClick={() => setLostOpen(true)}>
                <X className="mr-2 h-4 w-4" />Mark Lost
              </Button>
            )}
          </div>
        }
      />

      {status === 'SUPERSEDED' && latest && latest.id !== quot?.id && (
        <div className="flex items-center justify-between rounded-md border border-gray-200 bg-gray-50 px-4 py-3 text-sm">
          <span>This revision was superseded by <b className="font-mono">{latest.quotNo}</b>. Only the latest revision can be sent or accepted.</span>
          <Button size="sm" variant="outline" onClick={() => navigate(`/sales/quotations/${latest.id}`)}>Open latest</Button>
        </div>
      )}

      {blockers.length > 0 && (
        <div className="rounded-md border border-yellow-200 bg-yellow-50 px-4 py-3 text-sm text-yellow-900">
          <p className="mb-1 flex items-center gap-2 font-medium"><AlertTriangle className="h-4 w-4" />
            {isDraft ? 'Cannot send yet' : 'Cannot accept yet'}
          </p>
          <ul className="ml-6 list-disc space-y-0.5">{blockers.map((b, i) => <li key={i}>{b}</li>)}</ul>
        </div>
      )}

      {/* Summary */}
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Quotation Details</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Quot No.</span>
              <span className="font-mono font-medium">{quot?.quotNo}{quot?.revisionNo ? <Badge variant="outline" className="ml-2">R{quot.revisionNo}</Badge> : null}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Customer</span>
              <span>{quot?.customer?.name || '-'}</span>
            </div>
            {quot?.rfqId && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">RFQ</span>
                <button className="text-primary hover:underline text-xs font-mono" onClick={() => navigate(`/sales/rfq/${quot.rfqId}`)}>
                  View RFQ →
                </button>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-muted-foreground">Valid Until</span>
              <span className={isExpired ? 'text-destructive font-medium' : ''}>
                {quot?.validUntil ? formatDate(quot.validUntil) : <span className="text-muted-foreground">—</span>}
                {isDraft && (
                  <button className="ml-2 text-xs text-primary hover:underline" onClick={() => setValidityOpen(true)}>change</button>
                )}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Status</span>
              <StatusBadge status={status || ''} />
            </div>
            {status === 'REJECTED' && quot?.lostReason && (
              <div className="rounded-md bg-red-50 p-2 text-xs text-red-900">
                <p><b>Lost:</b> {LOST_REASON_LABEL[quot.lostReason]}
                  {quot.competitorPrice ? ` · competitor ${formatCurrency(Number(quot.competitorPrice))}` : ''}</p>
                {quot.lostNote && <p className="mt-0.5">{quot.lostNote}</p>}
              </div>
            )}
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
              <><DataTable<NonNullable<typeof items>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-sales-quotation-detail-detail-items" onRowClick={showCosts ? (item) => toggleLine(item.id) : undefined} data={items ?? []} columns={[
                  {
                      id: 'column0', header: () => <>{showCosts && items.length > 1 && (<Button variant="ghost" size="icon" className="h-6 w-6" title={openLines.size ? 'Close all' : 'Open all'} onClick={() => setOpenLines(openLines.size ? new Set() : new Set(items.map(i => i.id)))}>
                                        <ChevronsUpDown className="h-3.5 w-3.5"/>
                                      </Button>)}</>, accessorFn: (_row, index) => index + 1, meta: { filterType: 'number' }, cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          const isLineOpen = showCosts && openLines.has(item.id);
                          return <div className="py-2 pl-1">{showCosts && <ChevronRight className={`mt-0.5 h-4 w-4 text-muted-foreground transition-transform ${isLineOpen ? 'rotate-90' : ''}`}/>}</div>;
                      }
                  },
                  {
                      id: 'item', header: "Item", accessorFn: (item, index) => { const check = item?.check; return [item?.item?.name || item?.itemId, item?.item?.code, item?.drawingNo, item?.drawingRevision, check?.currentDrawingRevision, item?.costBreakdown!.gaps!.length, item?.costBreakdown!.gaps!.length === 1 ? '' : 's']?.filter(value => value !== null && value !== undefined)?.join(' '); }, cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          const check = item.check;
                          return <div className="py-2"><p className="font-medium">{item.item?.name || item.itemId}</p><p className="text-xs text-muted-foreground">{item.item?.code}</p><div className="mt-1 flex flex-wrap gap-1">
                                          {item.drawingNo && <Badge variant="outline" className="text-[10px]">Dwg {item.drawingNo} rev {item.drawingRevision ?? '—'}</Badge>}
                                          {item.routingId
                                  ? <Badge variant="outline" className="text-[10px]">From routing</Badge>
                                  : !item.costedAt && <Badge variant="secondary" className="text-[10px]">Manual price</Badge>}
                                          {check?.isEstimate && <Badge variant="warning" className="text-[10px]">Estimate — routing not approved</Badge>}
                                          {check?.needsReview && <Badge variant="error" className="text-[10px]">Routing needs review</Badge>}
                                          {check?.drawingChanged && <Badge variant="warning" className="text-[10px]">Drawing now rev {check.currentDrawingRevision}</Badge>}
                                          {check?.routingChanged && <Badge variant="warning" className="text-[10px]">Routing changed — recalculate</Badge>}
                                          {(item.costBreakdown?.gaps?.length ?? 0) > 0 && (<Badge variant="error" className="cursor-help text-[10px]" title={item.costBreakdown!.gaps!.join('\n')}>
                                              {item.costBreakdown!.gaps!.length} missing input{item.costBreakdown!.gaps!.length === 1 ? '' : 's'} — price too low
                                            </Badge>)}
                                        </div></div>;
                      }
                  },
                  {
                      id: 'qty', header: "Qty", accessorFn: (item, index) => Number(item?.qty), meta: { filterType: 'number' }, cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          return <div className="py-2 text-right whitespace-nowrap">{Number(item.qty).toLocaleString()}pcs
                                        {item.lotSize && Number(item.lotSize) !== Number(item.qty) && (<p className="text-xs text-muted-foreground">lot {item.lotSize}</p>)}</div>;
                      }
                  },
                  {
                      id: 'unitPrice', header: "Price / pc", accessorFn: (item, index) => Number(item?.unitPrice ?? 0), meta: { filterType: 'number' }, cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          return <div className="py-2 text-right font-medium whitespace-nowrap">{formatCurrency(Number(item.unitPrice ?? 0))}</div>;
                      }
                  },
                  {
                      id: 'totalPrice', header: "Total", accessorFn: (item, index) => Number(item?.totalPrice ?? 0), cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          return <div className="py-2 text-right font-bold whitespace-nowrap">{formatCurrency(Number(item.totalPrice ?? 0))}</div>;
                      }, meta: { filterType: 'number' }
                  },
                  {
                      id: 'actions55', header: "", enableSorting: false, enableColumnFilter: false, cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          return <div className="py-2" onClick={e => e.stopPropagation()}><div className="flex gap-1 justify-end">
                                          {showCosts && item.costBreakdown && (<Button variant="ghost" size="icon" className="h-7 w-7" title="Cost build-up per routing step" onClick={() => setBreakdownLine(item)}>
                                              <ListTree className="h-3.5 w-3.5"/>
                                            </Button>)}
                                          {isDraft && (<>
                                              <Button variant="ghost" size="icon" className="h-7 w-7" title="Edit line" onClick={() => openEditItem(item)}>
                                                <Edit2 className="h-3.5 w-3.5"/>
                                              </Button>
                                              <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive hover:text-destructive" title="Remove line" onClick={() => setRemoveItemId(item.id)}>
                                                <Trash2 className="h-3.5 w-3.5"/>
                                              </Button>
                                            </>)}
                                        </div></div>;
                      }
                  },
                  {
                      id: 'details', header: 'Details', enableSorting: false, cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          const isLineOpen = showCosts && openLines.has(item.id);
                          return <>{isLineOpen && (<div className="bg-muted/30">
                                        <div />
                                        <div className="pb-4 pr-2">
                                          <LinePriceBreakdown item={item}/>
                                        </div>
                                      </div>)}</>;
                      }
                  }
              ]} /><div>
                  <div className="flex items-center justify-end gap-4 border-t font-semibold">
                    <div className="pt-3 text-right">Subtotal</div>
                    <div className="pt-3 text-right">{formatCurrency(summary?.subtotal)}</div>
                  </div>
                </div></>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Terms printed on the customer's quotation */}
      {quot && <QuotationTermsCard quotation={quot} editable={isDraft} />}

      {/* Revision history */}
      {revisions.length > 1 && (
        <Card>
          <CardHeader><CardTitle>Revisions</CardTitle></CardHeader>
          <CardContent>
            <DataTable<NonNullable<typeof revisions>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-sales-quotation-detail-detail-2" data={revisions ?? []} columns={[
                {
                    id: 'quotNo', header: "Quotation", accessorFn: (r, index) => [r?.quotNo, r?.revisionNo]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                        const r = row.original;
                        return <div className="py-2"><button className="font-mono text-primary hover:underline" onClick={() => navigate(`/sales/quotations/${r.id}`)}>{r.quotNo}</button><span className="ml-2 text-xs text-muted-foreground">R{r.revisionNo}</span></div>;
                    }
                },
                {
                    id: 'createdAt', header: "Created", accessorFn: (r, index) => r?.createdAt, cell: ({ row }) => {
                        const r = row.original;
                        return <div className="py-2">{formatDate(r.createdAt)}</div>;
                    }
                },
                {
                    id: 'validUntil', header: "Valid until", accessorFn: (r, index) => r?.validUntil, cell: ({ row }) => {
                        const r = row.original;
                        return <div className="py-2">{r.validUntil ? formatDate(r.validUntil) : '—'}</div>;
                    }
                },
                {
                    id: 'status', header: "Status", accessorFn: (r, index) => r?.status, cell: ({ row }) => {
                        const r = row.original;
                        return <div className="py-2"><StatusBadge status={r.status}/></div>;
                    }
                },
                {
                    id: 'totalAmount', header: "Amount", accessorFn: (r, index) => Number(r?.totalAmount ?? 0), meta: { filterType: 'number' }, cell: ({ row }) => {
                        const r = row.original;
                        return <div className="py-2 text-right">{formatCurrency(Number(r.totalAmount ?? 0))}</div>;
                    }
                }
            ]} />
          </CardContent>
        </Card>
      )}

      {/* Add/Edit Item Modal */}
      <Modal
        open={itemModal}
        onOpenChange={setItemModal}
        title="Line Item Cost Breakdown"
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setItemModal(false)}>Cancel</Button>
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
              {estimateError && <p className="text-destructive">{errMsg(estimateError) ?? 'Cannot cost this item'}</p>}
              {estimate && !estimateError && (
                <div className="space-y-1">
                  <p>
                    {estimate.routingId ? 'From routing' : 'No routing'}
                    {estimate.isEstimate && <Badge variant="warning" className="ml-2 text-[10px]">Estimate — routing not approved</Badge>}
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

          <div className="grid grid-cols-4 gap-3">
            {costInput('materialCost', 'Material (₹/pc)', routingValues?.materialCost ?? (usesRouting ? Number(form.materialCost) : undefined))}
            {costInput('machineCost', 'Machining (₹/pc)', routingValues?.machineCost ?? (usesRouting ? Number(form.machineCost) : undefined))}
            {costInput('toolingCost', 'Tooling (₹/pc)', routingValues?.toolingCost ?? (usesRouting ? Number(form.toolingCost) : undefined))}
            {costInput('outsourcingCost', 'Outsourced (₹/pc)', routingValues?.outsourcingCost ?? (usesRouting ? Number(form.outsourcingCost) : undefined))}
            {(Number(routingValues?.handlingCost ?? form.handlingCost) > 0) && costInput('handlingCost', 'Handling (₹/pc)', routingValues?.handlingCost ?? (usesRouting ? Number(form.handlingCost) : undefined))}
          </div>
          {usesRouting && !form.id && !form.itemId && (
            <p className="-mt-2 text-xs text-muted-foreground">Pick an item — these come from its routing and BOM.</p>
          )}

          <div className="grid grid-cols-3 gap-3">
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

          <div className="grid grid-cols-3 gap-3">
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

      <CostBreakdownModal
        open={!!breakdownLine}
        onOpenChange={(v) => { if (!v) setBreakdownLine(null) }}
        title={`Cost build-up — ${breakdownLine?.item?.code ?? ''}`}
        breakdown={breakdownLine?.costBreakdown}
        costedAt={breakdownLine?.costedAt}
      />

      <ConfirmDialog
        open={confirmSend}
        onOpenChange={setConfirmSend}
        title="Send Quotation"
        description={(lineGaps.length
          ? `Some prices are too low — costing inputs are missing:\n• ${lineGaps.join('\n• ')}\n\nFix them and Recalculate, or send anyway. `
          : '') + 'This marks the quotation as SENT. Line items can no longer be edited (use Revise for changes).'}
        onConfirm={() => sendMutation.mutate()}
        isLoading={sendMutation.isPending}
        confirmLabel={lineGaps.length ? 'Send anyway' : 'Send to Customer'}
        variant="default"
      />

      <ConfirmDialog
        open={confirmAccept}
        onOpenChange={setConfirmAccept}
        title="Accept Quotation"
        description="This will accept the quotation and create a Sales Order. Each order line keeps the drawing revision and routing it was priced on."
        onConfirm={() => acceptMutation.mutate()}
        isLoading={acceptMutation.isPending}
        confirmLabel="Accept & Create SO"
        variant="default"
      />

      <ConfirmDialog
        open={confirmRevise}
        onOpenChange={setConfirmRevise}
        title="Revise Quotation"
        description={`A new draft revision R${(latest?.revisionNo ?? quot?.revisionNo ?? 0) + 1} will be created with the same lines and a fresh validity. This one becomes SUPERSEDED.`}
        onConfirm={() => reviseMutation.mutate()}
        isLoading={reviseMutation.isPending}
        confirmLabel="Create Revision"
        variant="default"
      />

      <LostQuoteDialog open={lostOpen} onOpenChange={setLostOpen} onSubmit={(d) => lostMutation.mutate(d)} isLoading={lostMutation.isPending} />

      <ValidityDialog
        open={validityOpen}
        onOpenChange={setValidityOpen}
        current={quot?.validUntil}
        defaultDays={settings?.quoteValidityDays ?? 30}
        onSubmit={(d) => validityMutation.mutate(d)}
        isLoading={validityMutation.isPending}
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

/**
 * A line's price per piece, built up the same way the API prices it (sales/quotationLine.ts):
 * direct cost → + rejection → + overhead → + margin = ex-works → + packing & forwarding + freight + one-time ÷ qty.
 */
function LinePriceBreakdown({ item }: { item: QuotationItem }) {
  const n = (v: unknown) => Number(v ?? 0) || 0
  const qty = n(item.qty) || 1
  const direct = n(item.materialCost) + n(item.machineCost) + n(item.toolingCost) + n(item.outsourcingCost) + n(item.handlingCost) + n(item.otherCost)
  const rejPct = Math.min(n(item.scrapPct), 50)
  const rejection = direct * (rejPct / (100 - rejPct))
  const ohRupees = item.overheadCost !== null && item.overheadCost !== undefined
  const overhead = ohRupees ? n(item.overheadCost) : (direct + rejection) * (n(item.overheadPct) / 100)
  const ohInfo = item.costBreakdown?.overhead
  const cost = direct + rejection + overhead
  const margin = cost * (n(item.marginPct) / 100)
  const exWorks = cost + margin
  const packing = exWorks * (n(item.packingPct) / 100)
  const freight = n(item.freightCost)
  const nrePerPc = n(item.nreCost) / qty
  const calculated = exWorks + packing + freight + nrePerPc
  const unitPrice = n(item.unitPrice)
  const setByHand = Math.abs(unitPrice - calculated) > 0.01

  const row = (label: ReactNode, value: number, opts: { strong?: boolean; muted?: boolean; sign?: string } = {}) => (
    <div className={`flex justify-between gap-4 py-0.5 ${opts.strong ? 'border-t pt-1.5 font-semibold' : ''} ${opts.muted ? 'text-muted-foreground' : ''}`}>
      <span>{label}</span>
      <span className="whitespace-nowrap">{opts.sign ?? ''}{formatCurrency(value)}</span>
    </div>
  )
  return (
    <div className="grid gap-3 pt-1 text-xs md:grid-cols-2">
      <div className="rounded-md border bg-background p-3">
        <p className="mb-1.5 font-medium uppercase tracking-wide text-muted-foreground">Cost to make one piece</p>
        {row('Material', n(item.materialCost))}
        {row('Machining & hand work', n(item.machineCost))}
        {row('Tooling', n(item.toolingCost))}
        {row('Outsourced', n(item.outsourcingCost))}
        {n(item.handlingCost) > 0 && row('Handling charge (customer supplies the material)', n(item.handlingCost))}
        {n(item.otherCost) > 0 && row('Other', n(item.otherCost))}
        {row('Direct cost', direct, { strong: true })}
        {row(`Rejection allowance (${rejectionText(item.scrapPct)})`, rejection, { sign: '+ ' })}
        {row(ohRupees
          ? `Shop overhead${ohInfo ? ` (${ohInfo.minutesPerPiece} machine min × ₹${ohInfo.perMachineHour}/hr)` : ''}`
          : `Overhead (${n(item.overheadPct)}%)`, overhead, { sign: '+ ' })}
        {row('Cost per piece', cost, { strong: true })}
      </div>
      <div className="rounded-md border bg-background p-3">
        <p className="mb-1.5 font-medium uppercase tracking-wide text-muted-foreground">Price for the customer</p>
        {row('Cost per piece', cost)}
        {row(`Margin (${n(item.marginPct)}%)`, margin, { sign: '+ ' })}
        {row('Ex-works price', exWorks, { strong: true })}
        {row(`Packing & forwarding (${n(item.packingPct)}%)`, packing, { sign: '+ ' })}
        {row('Freight', freight, { sign: '+ ' })}
        {n(item.nreCost) > 0 && row(`One-time cost ${formatCurrency(n(item.nreCost))} ÷ ${qty.toLocaleString()} pcs`, nrePerPc, { sign: '+ ' })}
        {setByHand && row('Calculated price', calculated, { strong: true, muted: true })}
        {row(setByHand ? 'Price per piece (set by hand)' : 'Price per piece', unitPrice, { strong: true })}
        {row(`Total for ${qty.toLocaleString()} pcs`, n(item.totalPrice), { muted: true })}
      </div>
    </div>
  )
}

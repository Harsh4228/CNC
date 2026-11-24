import { DataTable } from '@/components/shared/DataTable'
import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { Send, Check, X, Plus, Edit2, Trash2, RefreshCw, GitBranch, CalendarClock, AlertTriangle, ListTree, Printer, ChevronRight, ChevronsUpDown } from 'lucide-react'
import { QuotationTermsCard } from '@/components/sales/QuotationTermsCard'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { CostBreakdownModal } from '@/components/sales/CostBreakdownModal'
import { RejectionInput } from '@/components/sales/RejectionInput'
import { LostQuoteDialog, ValidityDialog, LOST_REASON_LABEL, type LostQuoteInput } from '@/components/sales/QuotationDialogs'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import { formatDate, formatCurrency } from '@/lib/utils'
import type { CostingSettings, Quotation, QuotationItem } from '@/types'
import { apiMessage } from '@/lib/errors'
import { LinePriceBreakdown } from './quotation/LinePriceBreakdown'
import { QuotationLineDialog } from './quotation/QuotationLineDialog'


const errMsg = (err: unknown) => apiMessage(err)

export default function QuotationDetail() {
  const { id = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [confirmSend, setConfirmSend] = useState(false)
  const [confirmAccept, setConfirmAccept] = useState(false)
  const [confirmRevise, setConfirmRevise] = useState(false)
  const [lostOpen, setLostOpen] = useState(false)
  const [validityOpen, setValidityOpen] = useState(false)
  const [lineEdit, setLineEdit] = useState<QuotationItem | 'new' | null>(null)
  const [removeItemId, setRemoveItemId] = useState<string | null>(null)
  const [breakdownLine, setBreakdownLine] = useState<QuotationItem | null>(null)
  // Lines opened to show their price build-up
  const [openLines, setOpenLines] = useState<Set<string>>(new Set())
  const toggleLine = (lineId: string) => setOpenLines(prev => {
    const next = new Set(prev)
    if (next.has(lineId)) next.delete(lineId); else next.add(lineId)
    return next
  })
  // The line dialog: 'new', a line being edited, or closed

  const { data: quot, isLoading , error: tableReadError0, refetch: retryReadTable0 } = useQuery<Quotation>({
    queryKey: ['quotation', id],
    queryFn: () => salesApi.getQuotation(id),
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


  const removeItemMutation = useMutation({
    mutationFn: (itemId: string) => salesApi.removeQuotationItem(id, itemId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quotation', id] })
      setRemoveItemId(null)
      toast({ title: 'Line item removed' })
    },
    onError: (err: any) => toast({ title: 'Error', description: errMsg(err), variant: 'destructive' }),
  })

  const recostMutation = useMutation({
    mutationFn: () => salesApi.recostQuotation(id),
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
    mutationFn: () => salesApi.sendQuotation(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['quotation', id] }); setConfirmSend(false); toast({ title: 'Quotation sent to customer' }) },
    onError: (err: any) => { setConfirmSend(false); toast({ title: 'Cannot send', description: errMsg(err), variant: 'destructive' }) },
  })

  const acceptMutation = useMutation({
    mutationFn: () => salesApi.acceptQuotation(id),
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
    mutationFn: (data: LostQuoteInput) => salesApi.rejectQuotation(id, data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['quotation', id] }); setLostOpen(false); toast({ title: 'Quotation marked lost' }) },
    onError: (err: any) => toast({ title: 'Error', description: errMsg(err), variant: 'destructive' }),
  })

  const reviseMutation = useMutation({
    mutationFn: () => salesApi.reviseQuotation(id),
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
    mutationFn: (validUntil: string) => salesApi.updateQuotation(id, { validUntil }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['quotation', id] }); setValidityOpen(false); toast({ title: 'Validity updated' }) },
    onError: (err: any) => toast({ title: 'Error', description: errMsg(err), variant: 'destructive' }),
  })

  if (isLoading) return <MachineLoader label="Loading quotation..." />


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
              <Button size="sm" onClick={() => setLineEdit('new')}>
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
                      id: 'item', header: "Item", accessorFn: (item) => { const check = item?.check; return [item?.item?.name || item?.itemId, item?.item?.code, item?.drawingNo, item?.drawingRevision, check?.currentDrawingRevision, item?.costBreakdown!.gaps!.length, item?.costBreakdown!.gaps!.length === 1 ? '' : 's']?.filter(value => value !== null && value !== undefined)?.join(' '); }, cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          const check = item.check;
                          return <div className="py-2"><p className="font-medium">{item.item?.name || item.itemId}</p><p className="text-xs text-muted-foreground">{item.item?.code}</p><div className="mt-1 flex flex-wrap gap-1">
                                          {item.drawingNo && <Badge variant="outline" className="text-2xs">Dwg {item.drawingNo} rev {item.drawingRevision ?? '—'}</Badge>}
                                          {item.routingId
                                  ? <Badge variant="outline" className="text-2xs">From routing</Badge>
                                  : !item.costedAt && <Badge variant="secondary" className="text-2xs">Manual price</Badge>}
                                          {check?.isEstimate && <Badge variant="warning" className="text-2xs">Estimate — routing not approved</Badge>}
                                          {check?.needsReview && <Badge variant="error" className="text-2xs">Routing needs review</Badge>}
                                          {check?.drawingChanged && <Badge variant="warning" className="text-2xs">Drawing now rev {check.currentDrawingRevision}</Badge>}
                                          {check?.routingChanged && <Badge variant="warning" className="text-2xs">Routing changed — recalculate</Badge>}
                                          {(item.costBreakdown?.gaps?.length ?? 0) > 0 && (<Badge variant="error" className="cursor-help text-2xs" title={item.costBreakdown!.gaps!.join('\n')}>
                                              {item.costBreakdown!.gaps!.length} missing input{item.costBreakdown!.gaps!.length === 1 ? '' : 's'} — price too low
                                            </Badge>)}
                                        </div></div>;
                      }
                  },
                  {
                      id: 'qty', header: "Qty", accessorFn: (item) => Number(item?.qty), meta: { filterType: 'number' }, cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          return <div className="py-2 text-right whitespace-nowrap">{Number(item.qty).toLocaleString()}pcs
                                        {item.lotSize && Number(item.lotSize) !== Number(item.qty) && (<p className="text-xs text-muted-foreground">lot {item.lotSize}</p>)}</div>;
                      }
                  },
                  {
                      id: 'unitPrice', header: "Price / pc", accessorFn: (item) => Number(item?.unitPrice ?? 0), meta: { filterType: 'number' }, cell: ({ row: tableRow }) => {
                          const item = tableRow.original;
                          return <div className="py-2 text-right font-medium whitespace-nowrap">{formatCurrency(Number(item.unitPrice ?? 0))}</div>;
                      }
                  },
                  {
                      id: 'totalPrice', header: "Total", accessorFn: (item) => Number(item?.totalPrice ?? 0), cell: ({ row: tableRow }) => {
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
                                              <Button variant="ghost" size="icon" className="h-7 w-7" title="Edit line" onClick={() => setLineEdit(item)}>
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
                    id: 'quotNo', header: "Quotation", accessorFn: (r) => [r?.quotNo, r?.revisionNo]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                        const r = row.original;
                        return <div className="py-2"><button className="font-mono text-primary hover:underline" onClick={() => navigate(`/sales/quotations/${r.id}`)}>{r.quotNo}</button><span className="ml-2 text-xs text-muted-foreground">R{r.revisionNo}</span></div>;
                    }
                },
                {
                    id: 'createdAt', header: "Created", accessorFn: (r) => r?.createdAt, cell: ({ row }) => {
                        const r = row.original;
                        return <div className="py-2">{formatDate(r.createdAt)}</div>;
                    }
                },
                {
                    id: 'validUntil', header: "Valid until", accessorFn: (r) => r?.validUntil, cell: ({ row }) => {
                        const r = row.original;
                        return <div className="py-2">{r.validUntil ? formatDate(r.validUntil) : '—'}</div>;
                    }
                },
                {
                    id: 'status', header: "Status", accessorFn: (r) => r?.status, cell: ({ row }) => {
                        const r = row.original;
                        return <div className="py-2"><StatusBadge status={r.status}/></div>;
                    }
                },
                {
                    id: 'totalAmount', header: "Amount", accessorFn: (r) => Number(r?.totalAmount ?? 0), meta: { filterType: 'number' }, cell: ({ row }) => {
                        const r = row.original;
                        return <div className="py-2 text-right">{formatCurrency(Number(r.totalAmount ?? 0))}</div>;
                    }
                }
            ]} />
          </CardContent>
        </Card>
      )}

      <QuotationLineDialog quotationId={id} line={lineEdit} items={items} settings={settings} showCosts={showCosts} onClose={() => setLineEdit(null)} />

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

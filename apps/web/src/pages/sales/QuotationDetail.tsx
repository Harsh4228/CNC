import { DataTable } from '@/components/shared/DataTable'
import { Fragment, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Send, Check, X, Plus, Edit2, Trash2, RefreshCw, GitBranch, CalendarClock, AlertTriangle, ListTree, Printer, ChevronRight, ChevronsUpDown } from 'lucide-react'
import { StatTile, StatTileRow, Section, Facts, Fact, MoreMenu } from '@/components/sales/DocBlocks'
import { quotationPrimary, daysLeft } from '@/components/sales/docLogic'
import { QuotationTermsCard } from '@/components/sales/QuotationTermsCard'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { CostBreakdownModal } from '@/components/sales/CostBreakdownModal'
import { LostQuoteDialog, ValidityDialog, LOST_REASON_LABEL, type LostQuoteInput } from '@/components/sales/QuotationDialogs'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import { cn, formatDate, formatCurrency } from '@/lib/utils'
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
  const primary = quotationPrimary(status, items.length, blockers.length)
  const left = daysLeft(quot?.validUntil)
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
          <>
            {items.length > 0 && (
              <Button variant="outline" onClick={() => window.open(`/sales/quotations/${id}/print`, '_blank')}
                title="The customer's copy: prices and terms, no internal costs">
                <Printer className="mr-2 h-4 w-4" />Print / PDF
              </Button>
            )}
            <MoreMenu actions={[
              { label: 'Recalculate prices', icon: <RefreshCw className="h-4 w-4" />, hidden: !(isDraft && items.length > 0) || recostMutation.isPending, onSelect: () => recostMutation.mutate() },
              { label: 'Extend validity', icon: <CalendarClock className="h-4 w-4" />, hidden: !(canExtend && (isSent || isExpired)), onSelect: () => setValidityOpen(true) },
              { label: 'Make a revision', icon: <GitBranch className="h-4 w-4" />, hidden: !canRevise, onSelect: () => setConfirmRevise(true) },
              { label: 'Mark as lost', icon: <X className="h-4 w-4" />, hidden: !canMarkLost, danger: true, onSelect: () => setLostOpen(true) },
            ]} />
            {primary.key !== 'none' && (
              <Button onClick={() => (primary.key === 'send' ? setConfirmSend(true) : setConfirmAccept(true))} disabled={primary.disabled}
                title={blockers.length ? blockers.join('\n') : undefined}>
                {primary.key === 'send' ? <Send className="mr-2 h-4 w-4" /> : <Check className="mr-2 h-4 w-4" />}{primary.label}
              </Button>
            )}
          </>
        }
      />

      {status === 'SUPERSEDED' && latest && latest.id !== quot?.id && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-gray-200 bg-gray-50 px-4 py-3 text-sm">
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

      {/* Summary: status, customer, validity and the total at a glance */}
      <StatTileRow>
        <StatTile label="Status"><StatusBadge status={status || ''} /></StatTile>
        <StatTile label="Customer">{quot?.customer?.name || '-'}</StatTile>
        <StatTile label="Valid until" tone={isExpired ? 'danger' : 'default'}
          hint={left === null ? undefined : left < 0 ? `Expired ${-left} day(s) ago` : `${left} day(s) left`}>
          {quot?.validUntil ? formatDate(quot.validUntil) : <span className="text-muted-foreground">Not set</span>}
        </StatTile>
        <StatTile label="Grand total" hint={`${items.length} line(s), tax included`}>{formatCurrency(summary?.grandTotal)}</StatTile>
      </StatTileRow>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Quotation details" hint="Who it is for and where it came from">
          <Facts>
            <Fact label="Quotation no." mono>{quot?.quotNo}{quot?.revisionNo ? <Badge variant="outline" className="ml-2">R{quot.revisionNo}</Badge> : null}</Fact>
            <Fact label="Customer">{quot?.customer?.name || '-'}</Fact>
            {quot?.rfqId && (
              <Fact label="Enquiry (RFQ)">
                <button className="text-primary hover:underline" onClick={() => navigate(`/sales/rfq/${quot.rfqId}`)}>Open the enquiry</button>
              </Fact>
            )}
            <Fact label="Valid until">
              {quot?.validUntil ? formatDate(quot.validUntil) : '—'}
              {isDraft && <button className="ml-2 text-xs font-normal text-primary hover:underline" onClick={() => setValidityOpen(true)}>change</button>}
            </Fact>
          </Facts>
          {status === 'REJECTED' && quot?.lostReason && (
            <div className="mt-3 rounded-md bg-red-50 p-2 text-xs text-red-900">
              <p><b>Lost:</b> {LOST_REASON_LABEL[quot.lostReason]}
                {quot.competitorPrice ? ` · competitor ${formatCurrency(Number(quot.competitorPrice))}` : ''}</p>
              {quot.lostNote && <p className="mt-0.5">{quot.lostNote}</p>}
            </div>
          )}
        </Section>

        <Section title="Amount" hint="Worked out by the system from the lines below">
          <Facts>
            <Fact label="Subtotal">{formatCurrency(summary?.subtotal)}</Fact>
            <Fact label={`Discount (${summary?.discountPct ?? 0}%)`}><span className="text-destructive">- {formatCurrency(summary?.discountAmount)}</span></Fact>
            <Fact label={`Tax (${summary?.taxPct ?? 0}%)`}>{formatCurrency(summary?.taxAmount)}</Fact>
            <div className="flex items-baseline justify-between gap-4 border-t pt-2.5">
              <dt className="font-semibold">Grand total</dt>
              <dd className="text-lg font-bold tabular-nums">{formatCurrency(summary?.grandTotal)}</dd>
            </div>
          </Facts>
        </Section>
      </div>

      {/* Line Items */}
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center justify-between gap-2">
            <span>Line items <span className="text-sm font-normal text-muted-foreground">({items.length})</span></span>
            {isDraft && lineEdit === null && (
              <Button size="sm" onClick={() => setLineEdit('new')}>
                <Plus className="mr-1 h-3.5 w-3.5" />Add item
              </Button>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {items.length === 0 ? (lineEdit === null && (
            <div className="py-10 text-center text-sm text-muted-foreground">
              <p className="font-medium text-foreground">No lines on this quotation yet.</p>
              {isDraft && <p className="mt-1">Press "Add item" above to price the first part.</p>}
            </div>
          )) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[760px] border-collapse text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs font-medium text-muted-foreground">
                    <th className="w-10 px-3 py-2 font-medium">
                      {showCosts && items.length > 1 ? (
                        <Button variant="ghost" size="icon" className="h-6 w-6" title={openLines.size ? 'Close all' : 'Open all'} aria-label={openLines.size ? 'Close all' : 'Open all'}
                          onClick={() => setOpenLines(openLines.size ? new Set() : new Set(items.map(i => i.id)))}>
                          <ChevronsUpDown className="h-3.5 w-3.5" />
                        </Button>
                      ) : '#'}
                    </th>
                    <th className="px-2 py-2 font-medium">Item</th>
                    <th className="w-28 px-2 py-2 text-right font-medium">Qty</th>
                    <th className="w-32 px-2 py-2 text-right font-medium">Price / pc</th>
                    <th className="w-36 px-2 py-2 text-right font-medium">Total</th>
                    <th className="w-28 px-2 py-2"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item, i) => {
                    const check = item.check
                    const gaps = item.costBreakdown?.gaps ?? []
                    const isLineOpen = showCosts && openLines.has(item.id)
                    const editingThis = lineEdit !== null && lineEdit !== 'new' && lineEdit.id === item.id
                    return (
                      <Fragment key={item.id}>
                        <tr className={cn('border-b align-top', showCosts && 'cursor-pointer hover:bg-muted/30', (isLineOpen || editingThis) && 'bg-muted/20')}
                          onClick={showCosts ? () => toggleLine(item.id) : undefined}>
                          <td className="px-3 py-3 text-xs text-muted-foreground">
                            <span className="flex items-center gap-1">
                              {showCosts && <ChevronRight className={cn('h-4 w-4 transition-transform', isLineOpen && 'rotate-90')} aria-hidden />}
                              {i + 1}
                            </span>
                          </td>
                          <td className="px-2 py-3">
                            <p className="font-medium">{item.item?.name || item.itemId}</p>
                            <p className="font-mono text-xs text-muted-foreground">{item.item?.code}</p>
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {item.drawingNo && <Badge variant="outline" className="text-2xs">Dwg {item.drawingNo} rev {item.drawingRevision ?? '—'}</Badge>}
                              {item.routingId
                                ? <Badge variant="outline" className="text-2xs">From routing</Badge>
                                : !item.costedAt && <Badge variant="secondary" className="text-2xs">Manual price</Badge>}
                              {check?.isEstimate && <Badge variant="warning" className="text-2xs">Estimate — routing not approved</Badge>}
                              {check?.needsReview && <Badge variant="error" className="text-2xs">Routing needs review</Badge>}
                              {check?.drawingChanged && <Badge variant="warning" className="text-2xs">Drawing now rev {check.currentDrawingRevision}</Badge>}
                              {check?.routingChanged && <Badge variant="warning" className="text-2xs">Routing changed — recalculate</Badge>}
                              {gaps.length > 0 && (
                                <Badge variant="error" className="cursor-help text-2xs" title={gaps.join('\n')}>
                                  {gaps.length} missing input{gaps.length === 1 ? '' : 's'} — price too low
                                </Badge>
                              )}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-2 py-3 text-right tabular-nums">
                            {Number(item.qty).toLocaleString('en-IN')} pcs
                            {item.lotSize && Number(item.lotSize) !== Number(item.qty) && <p className="text-xs text-muted-foreground">lot {item.lotSize}</p>}
                          </td>
                          <td className="whitespace-nowrap px-2 py-3 text-right tabular-nums">{formatCurrency(Number(item.unitPrice ?? 0))}</td>
                          <td className="whitespace-nowrap px-2 py-3 text-right font-semibold tabular-nums">{formatCurrency(Number(item.totalPrice ?? 0))}</td>
                          <td className="px-2 py-2.5" onClick={e => e.stopPropagation()}>
                            <div className="flex justify-end gap-1">
                              {showCosts && item.costBreakdown && (
                                <Button variant="ghost" size="icon" className="h-8 w-8" title="Cost per routing step" aria-label="Cost per routing step" onClick={() => setBreakdownLine(item)}>
                                  <ListTree className="h-4 w-4" />
                                </Button>
                              )}
                              {isDraft && (
                                <>
                                  <Button variant="ghost" size="icon" className="h-8 w-8" title="Edit line" aria-label="Edit line" onClick={() => setLineEdit(item)}>
                                    <Edit2 className="h-4 w-4" />
                                  </Button>
                                  <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive" title="Remove line" aria-label="Remove line" onClick={() => setRemoveItemId(item.id)}>
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                        {isLineOpen && (
                          <tr className="border-b bg-muted/20">
                            <td />
                            <td colSpan={5} className="px-2 pb-4 pt-1"><LinePriceBreakdown item={item} /></td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 bg-muted/40 text-sm font-semibold">
                    <td className="px-3 py-2.5" />
                    <td className="px-2 py-2.5">
                      Subtotal
                      <span className="ml-2 text-xs font-normal text-muted-foreground">{items.length} line{items.length === 1 ? '' : 's'}, before discount and tax</span>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums">{items.reduce((s, it) => s + Number(it.qty || 0), 0).toLocaleString('en-IN')} pcs</td>
                    <td />
                    <td className="whitespace-nowrap px-2 py-2.5 text-right text-base tabular-nums">{formatCurrency(summary?.subtotal)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
          {/* Add / edit a line right here, under the lines (no popup) */}
          <QuotationLineDialog quotationId={id} line={lineEdit} items={items} settings={settings} showCosts={showCosts} onClose={() => setLineEdit(null)} />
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

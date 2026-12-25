// Dispatch → Return Challans: every challan of material that went out as it is — the customer's material back
// ("Jobwork In Issue": from a batch part-way, a store lot unworked, or rejected at the gate) and our own goods
// sent as they are ("Delivery Challan", with their tax invoice). Print, e-way bill and billing from one list.
// Money and goods that answer a challan: a debit note (to the supplier) or a credit note (to the customer, e.g. for
// pieces we spoilt) is made from here and stays linked; replacement pieces the customer sent show here too.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Printer, Receipt, Search } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Input } from '@/components/ui/input'
import { EwayBillButton } from '@/components/dispatch/EwayBillButton'
import { BillReturnDialog } from '@/components/production/board/ReturnToCustomerDialog'
import { usePermissions } from '@/hooks/usePermissions'
import { productionApi, type MaterialReturnRow } from '@/lib/api'
import { cn, formatDate } from '@/lib/utils'

const SOURCES = { ALL: 'All', WORK_ORDER: 'From batches (part-way)', LOT: 'From store lots (unworked)', INWARD_REJECT: 'Rejected at the gate' } as const
type SourceKey = keyof typeof SOURCES

export default function ReturnChallans() {
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  const [source, setSource] = useState<SourceKey>('ALL')
  const [billing, setBilling] = useState<MaterialReturnRow | null>(null)
  const { can } = usePermissions()
  const canBill = can('finance.edit')
  const canDebit = can('procurement.edit')
  useEffect(() => { const t = setTimeout(() => setSearch(text.trim()), 300); return () => clearTimeout(t) }, [text])
  const { data, isLoading, error } = useQuery({ queryKey: ['material-returns', 'register', search], queryFn: () => productionApi.getMaterialReturns({ search: search || undefined }) })
  const all = data ?? []
  const rows = source === 'ALL' ? all : all.filter((r) => r.source === source)
  const toBill = all.filter((r) => r.source === 'WORK_ORDER' && r.itemType === 'JOB_WORK' && !r.invoiceNo).length

  return (
    <div className="space-y-4">
      <PageHeader title="Return Challans" description="Material that went out as it is: the customer's material back (Jobwork In Issue), our own goods sent as they are (Delivery Challan), and bought goods back to the supplier (purchase return)"
        breadcrumbs={[{ label: 'Dispatch' }, { label: 'Return Challans' }]} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Challan no., item, customer…" className="pl-9" aria-label="Search challans" />
        </div>
        <div className="flex flex-wrap gap-1">
          {(Object.keys(SOURCES) as SourceKey[]).map((k) => (
            <button key={k} type="button" onClick={() => setSource(k)}
              className={cn('rounded-full border px-3 py-1 text-xs font-medium', source === k ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>
              {SOURCES[k]}{k !== 'ALL' ? ` (${all.filter((r) => r.source === k).length})` : ''}
            </button>
          ))}
        </div>
        {toBill > 0 && <span className="ml-auto rounded bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">{toBill} with work done not billed yet</span>}
      </div>

      {isLoading ? <MachineLoader label="Loading challans…" /> : error ? (
        <p className="rounded-lg border border-destructive/40 p-6 text-center text-sm text-destructive">Could not load the challans.</p>
      ) : !rows.length ? (
        <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
          No return challan yet. They are made from a batch (Send to customer as it is), a store lot (Return to customer) or an inward receipt (Return rejected).
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Challan</th>
                <th className="px-3 py-2 text-left font-medium">Customer · item</th>
                <th className="px-3 py-2 text-left font-medium">From</th>
                <th className="px-3 py-2 text-right font-medium">Qty</th>
                <th className="px-3 py-2 text-left font-medium">Billing</th>
                <th className="px-3 py-2 text-left font-medium">Credit / debit · replacements</th>
                <th className="px-3 py-2 text-right font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => {
                const jobWork = r.itemType === 'JOB_WORK'
                return (
                  <tr key={r.id} className="align-top">
                    <td className="px-3 py-2">
                      <Link to={`/dispatch/return-challans/${r.id}/print`} className="font-mono font-semibold text-primary hover:underline">{r.returnNo}</Link>
                      <p className="text-xs text-muted-foreground">{formatDate(r.returnDate)} · {r.returnType === 'SUPPLIER' ? 'Return to supplier' : jobWork ? 'Jobwork In Issue' : 'Delivery Challan'}</p>
                    </td>
                    <td className="px-3 py-2">
                      <p className="font-medium">{r.customerName}</p>
                      <p className="text-xs text-muted-foreground"><span className="font-mono">{r.itemCode}</span> {r.itemName}</p>
                      <p className="text-xs text-muted-foreground">{r.reason}</p>
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {r.source === 'WORK_ORDER' && r.woId && <>Batch <Link to={`/production/work-orders/${r.woId}`} className="font-mono text-primary hover:underline">{r.woNo}</Link></>}
                      {r.source === 'LOT' && <>Store lot <span className="font-mono">{r.lotNo}</span> (unworked)</>}
                      {r.source === 'MATERIAL_LOT' && <>Raw material lot <span className="font-mono">{r.lotNo ?? ''}</span> back to supplier</>}
                      {r.source === 'GRN_REJECT' && <>Rejected on GRN, back to supplier</>}
                      {r.source === 'INWARD_REJECT' && <>Rejected at the gate{r.receiptNo ? <> · <span className="font-mono">{r.receiptNo}</span></> : ''}</>}
                      <p className="mt-0.5 text-muted-foreground">{r.lines.map((l) => `${l.qty} ${l.stage.toLowerCase()}`).join(', ')}</p>
                    </td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{r.qty}</td>
                    <td className="px-3 py-2 text-xs">
                      {r.invoiceNo ? <Link to="/dispatch/invoices" className="font-semibold text-emerald-700 hover:underline">Invoice {r.invoiceNo}</Link>
                        : r.returnType === 'SUPPLIER' ? <span className="text-muted-foreground">Purchase return — money back by debit note</span>
                        : r.source !== 'WORK_ORDER' ? <span className="text-muted-foreground">Nothing to bill — no work was done</span>
                        : canBill ? <button type="button" className="inline-flex items-center gap-1 font-semibold text-primary hover:underline" onClick={() => setBilling(r)}><Receipt className="h-3.5 w-3.5" />Bill work done</button>
                        : <span className="font-semibold text-amber-700">Work done not billed</span>}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {/* What already answers this challan, then the button for the note still to make */}
                      {(r.linkedNotes ?? []).map((n) => (
                        <p key={n.noteNo}><Link to={n.kind === 'DEBIT' ? '/procurement/debit-notes' : '/dispatch/credit-notes'} className="font-mono text-primary hover:underline">{n.noteNo}</Link> · {n.kind === 'DEBIT' ? 'debit' : 'credit'} {n.qty}{n.status === 'DRAFT' ? ' (draft)' : ''}</p>
                      ))}
                      {(r.replacements ?? []).map((x) => <p key={x.receiptNo}>Replacement <span className="font-mono">{x.receiptNo}</span> · {x.qty} received</p>)}
                      {r.returnType === 'SUPPLIER' && canDebit && (
                        <Link to={`/procurement/debit-notes/new?returnId=${r.id}`} className="font-semibold text-primary hover:underline">Make debit note</Link>
                      )}
                      {/* Case 2: their own material goes back — only when we already billed that item is there anything to credit */}
                      {r.returnType !== 'SUPPLIER' && r.source === 'WORK_ORDER' && canBill && r.invoiced && (
                        <Link to={`/dispatch/credit-notes/new?materialReturnId=${r.id}`} className="font-semibold text-primary hover:underline" title="We already invoiced this item to the customer: credit the pieces that went back">Make credit note</Link>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-col items-end gap-1 text-xs">
                        <Link to={`/dispatch/return-challans/${r.id}/print`} className="inline-flex items-center gap-1 text-primary hover:underline"><Printer className="h-3.5 w-3.5" />Print</Link>
                        {jobWork && <EwayBillButton url={`/production/material-returns/${r.id}/eway-bill`} />}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <BillReturnDialog ret={billing} onClose={() => setBilling(null)} />
    </div>
  )
}

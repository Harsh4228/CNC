// One customer return (/dispatch/customer-returns/:id): what came back and, after inspection, the decision per line —
// good / rework / scrap (the pieces) and replace (the order). Credit for pieces that are not replaced is a credit note
// made from here, against the dispatch note's invoice.
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { dispatchApi } from '@/lib/api'
import { formatCurrency, formatDate } from '@/lib/utils'
import { serverMessage } from '@/lib/gstNotes'

interface Line {
  id: string; itemCode: string; itemName: string; unit: string | null; qtyReceived: number; reason: string | null
  okQty: number | null; reworkQty: number | null; scrapQty: number | null; replaceQty: number | null; decidedAt: string | null
  creditedQty: number; scrapLedgerId: string | null
}
interface Detail {
  id: string; returnNo: string; status: 'OPEN' | 'CLOSED'; receivedAt: string; customerName: string; dnNo: string
  customerRef: string | null; vehicleNo: string | null; notes: string | null; complaintNo: string | null
  invoice: { id: string; invNo: string; status: string } | null
  creditNotes: { id: string; noteNo: string; status: string; totalAmount: string }[]
  lines: Line[]
}
type Split = { ok: string; rework: string; scrap: string; replace: string }
const n = (v: unknown) => Number(v) || 0

export default function CustomerReturnDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { canEdit } = usePermissions()
  const editable = canEdit('dispatch')
  const [split, setSplit] = useState<Record<string, Split>>({})
  const [confirming, setConfirming] = useState(false)

  const { data: ret, isLoading, error, refetch } = useQuery<Detail>({
    queryKey: ['customer-return', id],
    enabled: !!id,
    queryFn: () => dispatchApi.getCustomerReturn(id as string),
  })
  const open = (ret?.lines ?? []).filter(l => !l.decidedAt)
  const splitOf = (l: Line): Split => split[l.id] ?? { ok: '', rework: '', scrap: '', replace: '' }
  const setPart = (l: Line, patch: Partial<Split>) => setSplit(s => ({ ...s, [l.id]: { ...splitOf(l), ...patch } }))
  const accounted = (l: Line) => n(splitOf(l).ok) + n(splitOf(l).rework) + n(splitOf(l).scrap)
  const ready = open.filter(l => Math.abs(accounted(l) - l.qtyReceived) < 1e-9 && n(splitOf(l).replace) <= l.qtyReceived)

  const decide = useMutation({
    mutationFn: () => dispatchApi.decideCustomerReturn(id as string, ready.map(l => ({
      id: l.id, okQty: n(splitOf(l).ok), reworkQty: n(splitOf(l).rework), scrapQty: n(splitOf(l).scrap), replaceQty: n(splitOf(l).replace),
    }))),
    onSuccess: (r: { closed: boolean; scrapSkipped: string[] }) => {
      setConfirming(false)
      setSplit({})
      qc.invalidateQueries({ queryKey: ['customer-return', id] })
      qc.invalidateQueries({ queryKey: ['customer-returns'] })
      if (r.scrapSkipped.length) {
        toast({ title: 'Decided — scrap not booked for every line', description: `${r.scrapSkipped.join('; ')}. Book it from Scrap → Stock.`, variant: 'destructive' })
      } else toast({ title: r.closed ? 'Return decided and closed' : 'Decision saved' })
    },
    onError: (e) => { setConfirming(false); toast({ title: 'Not saved', description: serverMessage(e), variant: 'destructive' }) },
  })

  if (isLoading) return <MachineLoader label="Loading the return…" />
  if (error || !ret) return (
    <div className="p-10 text-center">
      <p className="text-destructive">Could not load this return.</p>
      <Button variant="outline" className="mt-3" onClick={() => { void refetch() }}>Try again</Button>
    </div>
  )
  const creditable = ret.lines.some(l => l.decidedAt && l.qtyReceived - n(l.replaceQty) - l.creditedQty > 0)

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Return ${ret.returnNo}`}
        description={`${ret.customerName} · dispatch note ${ret.dnNo} · received ${formatDate(ret.receivedAt)}`}
        breadcrumbs={[{ label: 'Dispatch' }, { label: 'Customer Returns', href: '/dispatch/customer-returns' }, { label: ret.returnNo }]}
        actions={editable && ret.invoice && creditable && (
          <Button variant="outline" onClick={() => navigate(`/dispatch/credit-notes/new?invoiceId=${ret.invoice?.id}&returnId=${ret.id}`)}>Make credit note</Button>
        )}
      />
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <StatusBadge status={ret.status === 'OPEN' ? 'AWAITING_DECISION' : 'CLOSED'} />
        {ret.customerRef && <span>Customer ref.: <b>{ret.customerRef}</b></span>}
        {ret.vehicleNo && <span>Vehicle: {ret.vehicleNo}</span>}
        {ret.complaintNo && <span>Complaint: <span className="font-mono">{ret.complaintNo}</span></span>}
        {ret.invoice && <span>Invoice: <span className="font-mono">{ret.invoice.invNo}</span></span>}
      </div>
      {ret.notes && <p className="whitespace-pre-line text-sm text-muted-foreground">{ret.notes}</p>}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Pieces and decision</CardTitle>
          <CardDescription>
            Split every piece into good (back to stock), rework (held in Finished goods until reworked) or scrap. "Replace" re-opens
            the order so a new dispatch note can send them; pieces not replaced can be credited.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="p-3">Item</th><th className="p-3 text-right">Back</th><th className="p-3">Good</th><th className="p-3">Rework</th>
                <th className="p-3">Scrap</th><th className="p-3">Replace</th><th className="p-3 text-right">Credited</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {ret.lines.map(l => {
                const s = splitOf(l)
                const label = `${l.itemCode} ${l.itemName}`
                const cell = (key: keyof Split, decided: number | null, name: string) => l.decidedAt
                  ? <span className="tabular-nums">{decided ?? 0}</span>
                  : <Input type="number" min={0} step="any" className="h-9 w-20" disabled={!editable} value={s[key]} placeholder="0"
                      onChange={(e) => setPart(l, { [key]: e.target.value })} aria-label={`${name} pieces of ${label}`} />
                const off = !l.decidedAt && (s.ok || s.rework || s.scrap) && Math.abs(accounted(l) - l.qtyReceived) > 1e-9
                return (
                  <tr key={l.id}>
                    <td className="p-3">
                      <span className="font-mono text-xs">{l.itemCode}</span> {l.itemName}
                      {l.reason && <p className="text-xs text-muted-foreground">{l.reason}</p>}
                      {off && <p role="alert" className="text-xs text-destructive">Good + rework + scrap must be {l.qtyReceived} (now {accounted(l)})</p>}
                      {l.decidedAt && !!n(l.scrapQty) && !l.scrapLedgerId && <p className="text-xs text-amber-700">Scrap not booked automatically</p>}
                    </td>
                    <td className="p-3 text-right tabular-nums font-medium">{l.qtyReceived} {l.unit ?? ''}</td>
                    <td className="p-3">{cell('ok', l.okQty, 'Good')}</td>
                    <td className="p-3">{cell('rework', l.reworkQty, 'Rework')}</td>
                    <td className="p-3">{cell('scrap', l.scrapQty, 'Scrap')}</td>
                    <td className="p-3">{cell('replace', l.replaceQty, 'Replace')}</td>
                    <td className="p-3 text-right tabular-nums">{l.creditedQty || '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
      {editable && open.length > 0 && (
        <div className="flex justify-end">
          <Button disabled={!ready.length || decide.isPending} onClick={() => setConfirming(true)}>
            Save decision{ready.length ? ` (${ready.length} ${ready.length === 1 ? 'line' : 'lines'})` : ''}
          </Button>
        </div>
      )}

      {ret.creditNotes.length > 0 && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Credit notes for this return</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {ret.creditNotes.map(c => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-mono">{c.noteNo}</span>
                <span className="flex items-center gap-3">{formatCurrency(n(c.totalAmount))}<StatusBadge status={c.status} />
                  <Button size="sm" variant="outline" onClick={() => navigate(`/dispatch/credit-notes/${c.id}/print`)}>Print</Button></span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Save the decision?"
        description={'Good pieces go back to finished goods, rework pieces are put on hold there, scrap goes to scrap stock, and replaced pieces re-open the sales order. This cannot be changed afterwards.'}
        confirmLabel="Save decision"
        variant="default"
        isLoading={decide.isPending}
        onConfirm={() => decide.mutate()}
      />
    </div>
  )
}

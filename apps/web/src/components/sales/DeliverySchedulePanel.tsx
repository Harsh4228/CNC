// Delivery schedule of a sales order (Sales order → Delivery schedule tab): per order line, the dated quantities the
// customer wants, how much of each is covered by what was dispatched (earliest first) and what is short / overdue.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarRange, Plus, Trash2 } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { serverMessage } from '@/lib/gstNotes'
import { DateInput } from '@/components/ui/date-input'

export interface ScheduleRow { id: string; dueDate: string; qty: number; covered: number; short: number; state: 'DONE' | 'SHORT' | 'OVERDUE' | 'DUE'; notes: string | null }
interface OrderLine { id: string; itemCode: string; itemName: string; unit: string | null; qty: number; qtyDispatched: number; scheduledQty: number; schedule: ScheduleRow[] }
interface Draft { key: string; dueDate: string; qty: string; notes: string }

export const SCHEDULE_STATE: Record<ScheduleRow['state'], string> = { DONE: 'COMPLETED', SHORT: 'PARTIAL', OVERDUE: 'OVERDUE', DUE: 'PENDING' }
let seq = 0
const key = () => `d${++seq}`

export function DeliverySchedulePanel({ soId, editable }: { soId: string; editable: boolean }) {
  const [editing, setEditing] = useState<OrderLine | null>(null)
  const { data, isLoading, error, refetch } = useQuery<OrderLine[]>({
    queryKey: ['so-schedules', soId],
    queryFn: () => salesApi.getOrderSchedules(soId),
  })
  if (isLoading) return <MachineLoader label="Loading schedule…" size="sm" />
  if (error) return <p role="alert" className="text-sm text-destructive">Could not load the schedule. <Button variant="link" className="h-auto p-0" onClick={() => { void refetch() }}>Try again</Button></p>
  if (!data?.length) return <p className="py-8 text-center text-sm text-muted-foreground">No lines on this order yet.</p>
  return (
    <div className="space-y-4">
      {data.map(l => (
        <Card key={l.id}>
          <CardHeader className="pb-2">
            <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
              <span><span className="font-mono text-sm">{l.itemCode}</span> {l.itemName}</span>
              {editable && <Button size="sm" variant="outline" onClick={() => setEditing(l)}><CalendarRange className="mr-1 h-3.5 w-3.5" />Edit schedule</Button>}
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Ordered {l.qty} · dispatched {l.qtyDispatched} · scheduled {l.scheduledQty}
              {l.scheduledQty < l.qty && <span className="text-amber-700"> · {Math.round((l.qty - l.scheduledQty) * 1000) / 1000} without a date</span>}
            </p>
          </CardHeader>
          <CardContent>
            {l.schedule.length === 0
              ? <p className="text-sm text-muted-foreground">No schedule: the whole quantity is due on the order's delivery date.{editable && ' Press "Edit schedule" to split it by date.'}</p>
              : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[520px] text-sm">
                    <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="p-2">Due</th><th className="p-2 text-right">Qty</th><th className="p-2 text-right">Sent</th><th className="p-2 text-right">Short</th><th className="p-2">State</th><th className="p-2">Notes</th></tr></thead>
                    <tbody className="divide-y">
                      {l.schedule.map(s => (
                        <tr key={s.id}>
                          <td className="p-2">{formatDate(s.dueDate)}</td>
                          <td className="p-2 text-right tabular-nums">{s.qty}</td>
                          <td className="p-2 text-right tabular-nums">{s.covered}</td>
                          <td className="p-2 text-right tabular-nums">{s.short || '—'}</td>
                          <td className="p-2"><StatusBadge status={SCHEDULE_STATE[s.state]} /></td>
                          <td className="p-2 text-xs text-muted-foreground">{s.notes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
          </CardContent>
        </Card>
      ))}
      <EditScheduleDialog soId={soId} line={editing} onClose={() => setEditing(null)} />
    </div>
  )
}

function EditScheduleDialog({ soId, line, onClose }: { soId: string; line: OrderLine | null; onClose: () => void }) {
  const qc = useQueryClient()
  const [rows, setRows] = useState<Draft[]>([])
  const [openFor, setOpenFor] = useState<string | null>(null)
  const [splitN, setSplitN] = useState('3')
  const [splitFrom, setSplitFrom] = useState('')
  if (line && openFor !== line.id) {
    setOpenFor(line.id)
    setRows(line.schedule.length ? line.schedule.map(s => ({ key: key(), dueDate: s.dueDate, qty: String(s.qty), notes: s.notes ?? '' })) : [{ key: key(), dueDate: '', qty: String(line.qty), notes: '' }])
  }
  if (!line && openFor) setOpenFor(null)
  const total = Math.round(rows.reduce((s, r) => s + (Number(r.qty) || 0), 0) * 1000) / 1000

  /** Splits the order quantity into N monthly deliveries from a date (the remainder goes on the last) */
  const split = () => {
    const n = Math.max(1, Math.min(24, Number(splitN) || 1))
    if (!line || !splitFrom) return
    const each = Math.floor(line.qty / n)
    const start = new Date(`${splitFrom}T00:00:00Z`)
    setRows(Array.from({ length: n }, (_, i) => {
      const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, start.getUTCDate()))
      // d is built in UTC on purpose (Date.UTC above), so its UTC day is the right one here
      return { key: key(), dueDate: d.toISOString().slice(0, 10), qty: String(i === n - 1 ? Math.round((line.qty - each * (n - 1)) * 1000) / 1000 : each), notes: '' }
    }))
  }

  const save = useMutation({
    mutationFn: () => salesApi.saveOrderSchedule(soId, line?.id ?? '', rows.filter(r => r.dueDate || r.qty).map(r => ({ dueDate: r.dueDate, qty: Number(r.qty), notes: r.notes || null }))),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['so-schedules', soId] })
      qc.invalidateQueries({ queryKey: ['delivery-schedule'] })
      toast({ title: 'Delivery schedule saved' })
      onClose()
    },
    onError: (e) => toast({ title: 'Not saved', description: serverMessage(e), variant: 'destructive' }),
  })
  const set = (k: string, patch: Partial<Draft>) => setRows(rs => rs.map(r => (r.key === k ? { ...r, ...patch } : r)))
  return (
    <Modal open={!!line} onOpenChange={(o) => { if (!o) onClose() }} size="lg" title={`Delivery schedule — ${line?.itemCode ?? ''}`}
      description={line ? `Ordered ${line.qty}. Dispatches cover the earliest dates first.` : undefined}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => save.mutate()} disabled={save.isPending || (!!line && total > line.qty)}>{save.isPending ? 'Saving…' : 'Save schedule'}</Button>
      </>}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-2 rounded-md border bg-muted/30 p-3 text-sm">
          <span className="w-full text-xs text-muted-foreground">Quick fill: split the order into monthly deliveries</span>
          <Input type="number" min={1} max={24} className="h-9 w-20" value={splitN} onChange={(e) => setSplitN(e.target.value)} aria-label="Number of deliveries" />
          <span className="pb-2">deliveries from</span>
          <DateInput className="h-9 w-40" value={splitFrom} onChange={(e) => setSplitFrom(e.target.value)} aria-label="First delivery date" />
          <Button type="button" variant="outline" size="sm" onClick={split} disabled={!splitFrom}>Split</Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <thead><tr className="text-left text-xs text-muted-foreground"><th className="p-1">Due date</th><th className="p-1">Qty</th><th className="p-1">Notes</th><th className="w-10" /></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.key}>
                  <td className="p-1"><DateInput className="h-9" value={r.dueDate} onChange={(e) => set(r.key, { dueDate: e.target.value })} aria-label={`Due date of line ${i + 1}`} /></td>
                  <td className="p-1"><Input type="number" min={0} step="any" className="h-9 w-28" value={r.qty} onChange={(e) => set(r.key, { qty: e.target.value })} aria-label={`Quantity of line ${i + 1}`} /></td>
                  <td className="p-1"><Input className="h-9" maxLength={255} value={r.notes} onChange={(e) => set(r.key, { notes: e.target.value })} aria-label={`Notes of line ${i + 1}`} /></td>
                  <td className="p-1"><Button type="button" size="icon" variant="ghost" className="h-8 w-8" onClick={() => setRows(rs => rs.filter(x => x.key !== r.key))} aria-label={`Remove line ${i + 1}`}><Trash2 className="h-3.5 w-3.5" /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setRows(rs => [...rs, { key: key(), dueDate: '', qty: '', notes: '' }])}><Plus className="mr-1 h-3 w-3" />Add date</Button>
          <p className={`text-sm ${line && total > line.qty ? 'font-medium text-destructive' : ''}`}>Scheduled {total} of {line?.qty ?? 0}{line && total > line.qty ? ' — more than ordered' : ''}</p>
        </div>
      </div>
    </Modal>
  )
}

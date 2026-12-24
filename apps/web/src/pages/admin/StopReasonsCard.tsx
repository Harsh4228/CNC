// Admin → Operator panel → Machine pause / stop reasons: the buttons the operator taps when the machine stops — add
// your own, rename, reorder, colour or hide them, like the work timers. The report column is where the time counts on
// the downtime reports (a Breakdown raises a maintenance ticket); "Shown on" says on which popup it is offered.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { adminApi, shopfloorApi } from '@/lib/api'
import type { DowntimeReason, StopReason } from '@/types/production'
import { apiMessage } from '@/lib/errors'
import { cn } from '@/lib/utils'
import { TIMER_TONE } from '@/components/shopfloor/task/TaskTimers'
import { reasonColor, reasonTone } from '@/components/shopfloor/task/StopReasonPicker'

/** The downtime columns a reason can count in on the reports */
const CATEGORIES: [DowntimeReason, string][] = [
  ['BREAKDOWN', 'Breakdown (raises maintenance ticket)'], ['POWER_CUT', 'Power cut'], ['AIR_FAULT', 'Air fault'],
  ['CUTTING_OIL', 'Cutting oil'], ['NO_LOAD', 'No load'], ['SCRAP_REMOVE', 'Scrap removal'], ['NO_MATERIAL', 'No material'],
  ['CHANGEOVER', 'Changeover / setting'], ['WAITING_INSPECTION', 'Waiting inspection'], ['NO_OPERATOR', 'No operator'],
  ['PLANNED_MAINTENANCE', 'Planned maintenance'], ['OTHER', 'Other'],
]
const USES: [StopReason['use'], string][] = [['BOTH', 'Pause & Stop'], ['PAUSE', 'Pause only'], ['STOP', 'Stop only']]
const COLORS = Object.keys(TIMER_TONE) as NonNullable<StopReason['color']>[]

export function StopReasonsCard() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['stop-reasons'], queryFn: shopfloorApi.getStopReasons })
  const [rows, setRows] = useState<StopReason[]>([])
  useEffect(() => { if (data) setRows(data.map((r) => ({ ...r, color: reasonColor(r), active: r.active !== false }))) }, [data])

  const save = useMutation({
    mutationFn: () => adminApi.saveStopReasons(rows.map((r) => ({ ...r, label: r.label.trim() })).filter((r) => r.label)),
    onSuccess: (saved) => { qc.setQueryData(['stop-reasons'], saved); toast({ title: 'Stop reasons saved', description: 'Tablets show them on the next refresh.' }) },
    onError: (e: unknown) => toast({ title: 'Cannot save', description: apiMessage(e), variant: 'destructive' }),
  })
  const set = (i: number, patch: Partial<StopReason>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const move = (i: number, d: -1 | 1) => setRows((rs) => {
    const j = i + d
    if (j < 0 || j >= rs.length) return rs
    const next = [...rs]
    ;[next[i], next[j]] = [next[j], next[i]]
    return next
  })
  const labels = rows.map((r) => r.label.trim().toLowerCase())
  const dup = labels.some((l, i) => l && labels.indexOf(l) !== i)
  const tooShort = rows.some((r) => r.label.trim().length > 0 && r.label.trim().length < 2)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Machine pause / stop reasons</CardTitle>
        <CardDescription>
          The buttons the operator taps when the machine stops, in this order. "Shown on" picks the popup (Pause, Urgent stop or both);
          the report column is where the time counts on the downtime reports — a Breakdown also raises a maintenance ticket. Switch one off to hide it without deleting it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="hidden grid-cols-[4.5rem_1fr_14rem_9rem_9rem_5rem_2.5rem] gap-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground xl:grid">
          <span>Order</span><span>Reason (operator sees)</span><span>Report column</span><span>Shown on</span><span>Colour</span><span>Shown</span><span />
        </div>
        {rows.map((r, i) => (
          <div key={i} className={cn('grid grid-cols-2 items-center gap-2 rounded-lg border p-2 xl:grid-cols-[4.5rem_1fr_14rem_9rem_9rem_5rem_2.5rem] xl:border-0 xl:p-0', r.active === false && 'opacity-60')}>
            <div className="flex">
              <Button variant="ghost" size="icon" className="h-9 w-9" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp className="h-4 w-4" /></Button>
              <Button variant="ghost" size="icon" className="h-9 w-9" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown className="h-4 w-4" /></Button>
            </div>
            <Input aria-label="Reason name" value={r.label} maxLength={60} placeholder="e.g. Tool broken" onChange={(e) => set(i, { label: e.target.value })} />
            <Select value={r.category} onValueChange={(v) => set(i, { category: v as DowntimeReason })}>
              <SelectTrigger aria-label="Report column"><SelectValue /></SelectTrigger>
              <SelectContent>{CATEGORIES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={r.use} onValueChange={(v) => set(i, { use: v as StopReason['use'] })}>
              <SelectTrigger aria-label="Shown on"><SelectValue /></SelectTrigger>
              <SelectContent>{USES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
            </Select>
            <div className="flex flex-wrap items-center gap-1">
              {COLORS.map((c) => (
                <button key={c} type="button" aria-label={c} onClick={() => set(i, { color: c })}
                  className={cn('h-5 w-5 rounded-full', TIMER_TONE[c], r.color === c && 'ring-2 ring-foreground ring-offset-1')} />
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm"><Switch aria-label="Show reason" checked={r.active !== false} onCheckedChange={(v) => set(i, { active: v })} /><span className="xl:hidden">Shown</span></label>
            <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-red-600" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} aria-label="Remove">
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
        {dup && <p className="text-sm text-red-600">Two reasons have the same name — give each a different name.</p>}
        {tooShort && <p className="text-sm text-red-600">A reason needs at least 2 letters.</p>}

        {/* What the operator sees, in order */}
        {rows.some((r) => r.active !== false && r.label.trim()) && (
          <div className="rounded-lg border bg-muted/30 p-2">
            <p className="mb-1.5 text-xs font-semibold text-muted-foreground">On the tablet</p>
            <div className="flex flex-wrap gap-1.5">
              {rows.filter((r) => r.active !== false && r.label.trim()).map((r, i) => (
                <span key={i} className={cn('rounded-lg border px-2 py-1 text-xs font-bold', reasonTone(r))}>{r.label}</span>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap justify-between gap-2 pt-1">
          <Button variant="outline" onClick={() => setRows((rs) => [...rs, { label: '', category: 'OTHER', use: 'BOTH', color: 'amber', active: true }])}>
            <Plus className="mr-2 h-4 w-4" />Add reason
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || dup || tooShort || !rows.some((r) => r.label.trim().length >= 2)}>
            <Save className="mr-2 h-4 w-4" />{save.isPending ? 'Saving…' : 'Save reasons'}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

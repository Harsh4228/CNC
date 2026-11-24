import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Save, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { adminApi, shopfloorApi } from '@/lib/api'
import type { DowntimeReason, StopReason } from '@/types/production'
import { apiMessage } from '@/lib/errors'

/** The downtime columns a reason can count in on the reports */
const CATEGORIES: [DowntimeReason, string][] = [
  ['BREAKDOWN', 'Breakdown (raises maintenance ticket)'], ['POWER_CUT', 'Power cut'], ['AIR_FAULT', 'Air fault'],
  ['CUTTING_OIL', 'Cutting oil'], ['NO_LOAD', 'No load'], ['SCRAP_REMOVE', 'Scrap removal'], ['NO_MATERIAL', 'No material'],
  ['CHANGEOVER', 'Changeover / setting'], ['WAITING_INSPECTION', 'Waiting inspection'], ['NO_OPERATOR', 'No operator'],
  ['PLANNED_MAINTENANCE', 'Planned maintenance'], ['OTHER', 'Other'],
]
const USES: [StopReason['use'], string][] = [['BOTH', 'Pause & Stop'], ['PAUSE', 'Pause only'], ['STOP', 'Stop only']]

/** Admin → Settings: the reasons the operator picks when pausing or stopping a machine */
export function StopReasonsCard() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['stop-reasons'], queryFn: shopfloorApi.getStopReasons })
  const [rows, setRows] = useState<StopReason[]>([])
  useEffect(() => { if (data) setRows(data) }, [data])

  const save = useMutation({
    mutationFn: () => adminApi.saveStopReasons(rows.map((r) => ({ ...r, label: r.label.trim() })).filter((r) => r.label)),
    onSuccess: (saved) => { qc.setQueryData(['stop-reasons'], saved); toast({ title: 'Stop reasons saved' }) },
    onError: (e: unknown) => toast({ title: 'Cannot save', description: apiMessage(e), variant: 'destructive' }),
  })
  const set = (i: number, patch: Partial<StopReason>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const labels = rows.map((r) => r.label.trim().toLowerCase())
  const dup = labels.some((l, i) => l && labels.indexOf(l) !== i)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Machine pause / stop reasons</CardTitle>
        <CardDescription>The buttons the operator sees when pressing Pause machine or Stop machine. The report column decides where the time counts on the downtime reports.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="hidden grid-cols-[1fr_14rem_10rem_2.5rem] gap-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground lg:grid">
          <span>Reason (operator sees)</span><span>Report column</span><span>Shown on</span><span />
        </div>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[1fr_2.5rem] gap-2 rounded-lg border p-2 lg:grid-cols-[1fr_14rem_10rem_2.5rem] lg:border-0 lg:p-0">
            <Input value={r.label} maxLength={60} placeholder="e.g. Tool broken" onChange={(e) => set(i, { label: e.target.value })} className="col-span-1" />
            <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-red-600 lg:order-last" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} aria-label="Remove">
              <Trash2 className="h-4 w-4" />
            </Button>
            <Select value={r.category} onValueChange={(v) => set(i, { category: v as DowntimeReason })}>
              <SelectTrigger className="col-span-2 lg:col-span-1" aria-label="Category"><SelectValue /></SelectTrigger>
              <SelectContent>{CATEGORIES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={r.use} onValueChange={(v) => set(i, { use: v as StopReason['use'] })}>
              <SelectTrigger className="col-span-2 lg:col-span-1" aria-label="Used for"><SelectValue /></SelectTrigger>
              <SelectContent>{USES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        ))}
        {dup && <p className="text-sm text-red-600">Two reasons have the same name — give each a different name.</p>}
        <div className="flex flex-wrap justify-between gap-2 pt-1">
          <Button variant="outline" onClick={() => setRows((rs) => [...rs, { label: '', category: 'OTHER', use: 'BOTH' }])}>
            <Plus className="mr-2 h-4 w-4" />Add reason
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || dup || !rows.some((r) => r.label.trim().length >= 2)}>
            <Save className="mr-2 h-4 w-4" />{save.isPending ? 'Saving…' : 'Save reasons'}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

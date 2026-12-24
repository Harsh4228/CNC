// Admin → Settings: the work timer buttons on the operator's job screen. Add your own (chip cleaning, waiting for
// crane…), rename, reorder, colour or hide them. The category is where the time counts on the reports; "per piece"
// books it on the piece being made.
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
import { cn } from '@/lib/utils'
import type { ActivityType } from '@/types'
import type { WorkTimer } from '@/types/production'
import { TIMER_TONE } from '@/components/shopfloor/task/TaskTimers'
import { apiMessage } from '@/lib/errors'

const CATEGORIES: [ActivityType, string][] = [
  ['SETUP', 'Setup'], ['FIRST_PIECE', 'First piece'], ['LOADING', 'Loading'], ['CYCLE', 'Cycle (machining)'],
  ['UNLOADING', 'Unloading'], ['INSPECTION', 'Inspection / measuring'], ['DEBURRING', 'Deburring'],
  ['TOOL_CHANGE', 'Tool / insert change'], ['WAITING', 'Waiting'], ['OTHER', 'Other'],
]
const COLORS = Object.keys(TIMER_TONE) as WorkTimer['color'][]

export function WorkTimersCard() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['work-timers'], queryFn: shopfloorApi.getWorkTimers })
  const [rows, setRows] = useState<WorkTimer[]>([])
  useEffect(() => { if (data) setRows(data) }, [data])

  const save = useMutation({
    mutationFn: () => adminApi.saveWorkTimers(rows.map((r) => ({ ...r, label: r.label.trim() })).filter((r) => r.label)),
    onSuccess: (saved) => { qc.setQueryData(['work-timers'], saved); toast({ title: 'Work timers saved', description: 'Tablets show them on the next refresh.' }) },
    onError: (e: unknown) => toast({ title: 'Cannot save', description: apiMessage(e), variant: 'destructive' }),
  })
  const set = (i: number, patch: Partial<WorkTimer>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const move = (i: number, d: -1 | 1) => setRows((rs) => {
    const next = [...rs]
    const j = i + d
    if (j < 0 || j >= next.length) return rs
    ;[next[i], next[j]] = [next[j], next[i]]
    return next
  })
  const labels = rows.map((r) => r.label.trim().toLowerCase())
  const dup = labels.some((l, i) => l && labels.indexOf(l) !== i)
  const tooShort = rows.some((r) => r.label.trim().length > 0 && r.label.trim().length < 2)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Work timers</CardTitle>
        <CardDescription>
          The timer buttons on the operator's job screen. Tapping one starts its clock and ends the one running; tapping it again stops it (idle).
          The category is where the time counts on the reports. "Per piece" books the time on the piece being made.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="hidden grid-cols-[4.5rem_1fr_13rem_6rem_9rem_5rem_2.5rem] gap-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground xl:grid">
          <span>Order</span><span>Button (operator sees)</span><span>Counts as</span><span>Per piece</span><span>Colour</span><span>Shown</span><span />
        </div>
        {rows.map((r, i) => (
          <div key={i} className={cn('grid grid-cols-2 items-center gap-2 rounded-lg border p-2 xl:grid-cols-[4.5rem_1fr_13rem_6rem_9rem_5rem_2.5rem] xl:border-0 xl:p-0', !r.active && 'opacity-60')}>
            <div className="flex gap-1">
              <Button variant="ghost" size="icon" className="h-9 w-9" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp className="h-4 w-4" /></Button>
              <Button variant="ghost" size="icon" className="h-9 w-9" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown className="h-4 w-4" /></Button>
            </div>
            <Input aria-label="Timer name" value={r.label} maxLength={30} placeholder="e.g. Chip cleaning" onChange={(e) => set(i, { label: e.target.value })} />
            <Select value={r.category} onValueChange={(v) => set(i, { category: v as ActivityType })}>
              <SelectTrigger aria-label="Counts as"><SelectValue /></SelectTrigger>
              <SelectContent>{CATEGORIES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
            </Select>
            <label className="flex items-center gap-2 text-sm"><Switch aria-label="Per piece" checked={r.perPiece} onCheckedChange={(v) => set(i, { perPiece: v })} /><span className="xl:hidden">Per piece</span></label>
            <div className="flex flex-wrap gap-1">
              {COLORS.map((c) => (
                <button key={c} type="button" aria-label={c} onClick={() => set(i, { color: c })}
                  className={cn('h-5 w-5 rounded-full', TIMER_TONE[c], r.color === c && 'ring-2 ring-foreground ring-offset-1')} />
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm"><Switch aria-label="Show timer" checked={r.active} onCheckedChange={(v) => set(i, { active: v })} /><span className="xl:hidden">Shown</span></label>
            <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-red-600" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} aria-label="Remove">
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
        {dup && <p className="text-sm text-red-600">Two timers have the same name — give each a different name.</p>}
        {tooShort && <p className="text-sm text-red-600">Each name needs at least 2 letters.</p>}
        <div className="flex flex-wrap justify-between gap-2 pt-1">
          <Button variant="outline" disabled={rows.length >= 16}
            onClick={() => setRows((rs) => [...rs, { label: '', category: 'OTHER', perPiece: false, color: 'slate', active: true }])}>
            <Plus className="mr-2 h-4 w-4" />Add timer
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || dup || tooShort || !rows.some((r) => r.label.trim().length >= 2)}>
            <Save className="mr-2 h-4 w-4" />{save.isPending ? 'Saving…' : 'Save timers'}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

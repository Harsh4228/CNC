// Operator shift report → Fill time: when the panel was not used for an hour (software / network down, tablet off,
// forgotten), a supervisor writes what happened afterwards — the batch and setup, then line by line what was done from
// when to when (setting, loading, machining, measuring…) or why the machine stood. Saved like the panel's own timers
// and stops, so the hour adds up with the real work instead of lost time.
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { MachineCombobox } from '@/components/shared/MachineCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import api from '@/lib/api/client'
import { apiMessage } from '@/lib/errors'

/** What a line can be: work (a timer activity) or a stop with its reason */
const KINDS: { value: string; label: string; group: 'Work' | 'Machine stopped' }[] = [
  { value: 'W:SETUP', label: 'Setting (part & tools)', group: 'Work' }, { value: 'W:FIRST_PIECE', label: 'First piece', group: 'Work' },
  { value: 'W:LOADING', label: 'Loading', group: 'Work' }, { value: 'W:CYCLE', label: 'Machining (M/C time)', group: 'Work' },
  { value: 'W:UNLOADING', label: 'Unloading', group: 'Work' }, { value: 'W:INSPECTION', label: 'Measurement', group: 'Work' },
  { value: 'W:TOOL_CHANGE', label: 'Insert & tool change', group: 'Work' }, { value: 'W:DEBURRING', label: 'Deburring', group: 'Work' },
  { value: 'W:OTHER', label: 'Other work', group: 'Work' }, { value: 'W:WAITING', label: 'Waiting', group: 'Work' },
  { value: 'S:BREAKDOWN', label: 'Breakdown', group: 'Machine stopped' }, { value: 'S:NO_MATERIAL', label: 'No material', group: 'Machine stopped' },
  { value: 'S:POWER_CUT', label: 'Power cut', group: 'Machine stopped' }, { value: 'S:CHANGEOVER', label: 'Changeover', group: 'Machine stopped' },
  { value: 'S:WAITING_INSPECTION', label: 'Waiting for inspection', group: 'Machine stopped' }, { value: 'S:PLANNED_MAINTENANCE', label: 'Maintenance', group: 'Machine stopped' },
  { value: 'S:URGENT_JOB', label: 'Urgent job', group: 'Machine stopped' }, { value: 'S:OTHER', label: 'Other stop', group: 'Machine stopped' },
]
const hhmm = (ms: number, tz: string) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false })
const wallMin = (ms: number, tz: string) => { const [h, m] = hhmm(ms, tz).split(':').map(Number); return h * 60 + m }
const minOf = (hm: string) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m }

export interface FillSlot { start: string; end: string; lostMin: number }
interface Task { id: string; taskNo: string; batchNo: string; setup: number; operation: string; itemCode: string; machineId: string | null; machineCode: string | null }
interface Line { kind: string; from: string; to: string }

export function FillTimeDialog({ slot, operatorId, shiftId, date, tz, onClose }: {
  slot: FillSlot | null; operatorId: string; shiftId: string; date: string; tz: string; onClose: () => void
}) {
  const qc = useQueryClient()
  const base = slot ? new Date(slot.start).getTime() : 0
  const first: Line = useMemo(() => ({ kind: 'W:CYCLE', from: slot ? hhmm(base, tz) : '', to: slot ? hhmm(new Date(slot.end).getTime(), tz) : '' }), [slot, base, tz])
  const [lines, setLines] = useState<Line[] | null>(null)
  const rows = lines ?? [first]
  const [taskId, setTaskId] = useState('')
  const [machineId, setMachineId] = useState('')
  const [note, setNote] = useState('')
  const tasks = useQuery({ queryKey: ['manual-time-tasks', date], enabled: !!slot, queryFn: () => api.get('/reports/manual-time/tasks', { params: { date } }).then((r) => r.data as Task[]) })
  const task = tasks.data?.find((t) => t.id === taskId)
  /** HH:MM near this hour → the instant (night shifts cross midnight: the wall-clock difference is applied to the hour's start) */
  const at = (hm: string) => { let d = minOf(hm) - wallMin(base, tz); if (d < -12 * 60) d += 24 * 60; return new Date(base + d * 60_000) }
  const total = rows.reduce((s, l) => (/^\d\d:\d\d$/.test(l.from) && /^\d\d:\d\d$/.test(l.to) && l.to > l.from ? s + minOf(l.to) - minOf(l.from) : s), 0)
  const hasWork = rows.some((l) => l.kind.startsWith('W:'))
  const hasStop = rows.some((l) => l.kind.startsWith('S:'))
  const valid = rows.every((l) => /^\d\d:\d\d$/.test(l.from) && /^\d\d:\d\d$/.test(l.to) && l.to > l.from) && (!hasWork || !!taskId) && (!hasStop || !!(machineId || task?.machineId))
  const set = (i: number, p: Partial<Line>) => setLines(rows.map((l, k) => (k === i ? { ...l, ...p } : l)))
  const close = () => { setLines(null); setTaskId(''); setMachineId(''); setNote(''); onClose() }
  const save = useMutation({
    mutationFn: () => api.post('/reports/manual-time', {
      operatorId, shiftId, taskId: taskId || null, machineId: machineId || null, note: note.trim() || null,
      lines: rows.map((l) => ({
        kind: l.kind.startsWith('W:') ? 'WORK' : 'STOP',
        ...(l.kind.startsWith('W:') ? { activity: l.kind.slice(2) } : { reason: l.kind.slice(2) }),
        start: at(l.from).toISOString(), end: at(l.to).toISOString(),
      })),
    }),
    onSuccess: () => {
      toast({ title: `${total} min filled in`, description: 'The hour now shows this time in its columns.' })
      void qc.invalidateQueries({ queryKey: ['operator-shift-report'] })
      close()
    },
    onError: (e: unknown) => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' }),
  })
  return (
    <Modal open={!!slot} onOpenChange={(o) => { if (!o) close() }} size="lg" title="Fill the time of this hour"
      description={slot ? `${hhmm(base, tz)}–${hhmm(new Date(slot.end).getTime(), tz)} · ${slot.lostMin} min not booked — write what was done, line by line` : ''}
      footer={<>
        <span className="mr-auto text-sm text-muted-foreground">Filling <b className="text-foreground">{total} min</b>{slot ? ` of ${slot.lostMin} empty` : ''}</span>
        <Button variant="outline" onClick={close}>Cancel</Button>
        <Button disabled={!valid || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save'}</Button>
      </>}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Batch · setup" required={hasWork} hint="The job the work was on">
            <select aria-label="Batch and setup" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={taskId}
              onChange={(e) => { setTaskId(e.target.value); const t = tasks.data?.find((x) => x.id === e.target.value); if (t?.machineId && !machineId) setMachineId(t.machineId) }}>
              <option value="">{tasks.isLoading ? 'Loading…' : '— pick —'}</option>
              {(tasks.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.batchNo} · Setup {t.setup} {t.operation} · {t.itemCode}{t.machineCode ? ` · ${t.machineCode}` : ''}</option>)}
            </select>
          </FormField>
          <FormField label="Machine" required={hasStop}><MachineCombobox value={machineId} onChange={setMachineId} /></FormField>
        </div>
        <div className="space-y-2">
          {rows.map((l, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_7rem_7rem_auto] items-end gap-2">
              <div>{i === 0 && <p className="mb-1 text-sm font-medium">What was done</p>}
                <select aria-label="What was done" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={l.kind} onChange={(e) => set(i, { kind: e.target.value })}>
                  {(['Work', 'Machine stopped'] as const).map((g) => (
                    <optgroup key={g} label={g}>{KINDS.filter((k) => k.group === g).map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</optgroup>
                  ))}
                </select>
              </div>
              <div>{i === 0 && <p className="mb-1 text-sm font-medium">From</p>}<Input type="time" aria-label="From" value={l.from} onChange={(e) => set(i, { from: e.target.value })} /></div>
              <div>{i === 0 && <p className="mb-1 text-sm font-medium">To</p>}<Input type="time" aria-label="To" value={l.to} onChange={(e) => set(i, { to: e.target.value })} /></div>
              <Button type="button" variant="ghost" size="icon" aria-label="Remove line" disabled={rows.length === 1} onClick={() => setLines(rows.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={() => setLines([...rows, { kind: 'W:LOADING', from: rows[rows.length - 1]?.to ?? '', to: '' }])}>
            <Plus className="mr-1 h-4 w-4" />Add line
          </Button>
        </div>
        <FormField label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. software was down 10:00–11:00, written from the paper slip" /></FormField>
      </div>
    </Modal>
  )
}

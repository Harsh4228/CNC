import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowRightLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Modal } from '@/components/shared/Modal'
import { toast } from '@/components/ui/use-toast'
import { masterApi, shopfloorApi } from '@/lib/api'
import { errMsg, timerScope } from './taskUi'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  taskId: string
  machineId: string
  /** Operator who has the task now (null: nobody yet = late start) */
  currentOperator: { id: string; name: string | null } | null
  onDone: () => void
}

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
/** Today at HH:MM on the tablet's clock; a time later than now is taken as yesterday (night shift). */
const atToday = (time: string) => {
  const [h, m] = time.split(':').map(Number)
  const d = new Date()
  d.setHours(h, m, 0, 0)
  if (d.getTime() > Date.now() + 60_000) d.setDate(d.getDate() - 1)
  return d.toISOString()
}

/** Hand the machine over: who takes it, when the outgoing operator stopped and when the incoming one started. */
export function HandoverDialog({ open, onOpenChange, taskId, machineId, currentOperator, onDone }: Props) {
  const lateStart = !currentOperator
  const [toId, setToId] = useState('')
  const [kind, setKind] = useState<'OPERATOR_CHANGE' | 'SHIFT_CHANGE'>('OPERATOR_CHANGE')
  const [stoppedAt, setStoppedAt] = useState('')
  const [startedAt, setStartedAt] = useState('')
  const [notes, setNotes] = useState('')
  useEffect(() => {
    if (!open) return
    const now = hhmm(new Date())
    setToId(''); setKind('OPERATOR_CHANGE'); setStoppedAt(now); setStartedAt(now); setNotes('')
  }, [open])

  const employees = useQuery({ queryKey: ['employees-pick'], queryFn: () => masterApi.getEmployees({ pageSize: 500 }), enabled: open })
  const people = ((Array.isArray(employees.data) ? employees.data : employees.data?.items) ?? []) as { id: string; code: string; name: string }[]
  const options = people.filter(p => p.id !== currentOperator?.id)

  const stoppedIso = !lateStart && stoppedAt ? atToday(stoppedAt) : undefined
  const startedIso = startedAt ? atToday(startedAt) : undefined
  // Same-day clock times: the incoming operator cannot start before the outgoing one stopped
  const order = !!stoppedIso && !!startedIso && new Date(startedIso) < new Date(stoppedIso)
  const gapMin = stoppedIso && startedIso && !order ? Math.round((new Date(startedIso).getTime() - new Date(stoppedIso).getTime()) / 60000) : 0

  const save = useMutation({
    scope: timerScope(taskId),
    mutationFn: () => shopfloorApi.handover({
      machineId, taskId, toOperatorId: toId, fromOperatorId: currentOperator?.id,
      kind: lateStart ? undefined : kind, endedAt: stoppedIso, startedAt: startedIso, notes: notes.trim() || undefined,
    }),
    onSuccess: (r: { midCycle?: boolean }) => {
      onOpenChange(false)
      toast({ title: lateStart ? 'Start recorded' : 'Handover recorded', description: r?.midCycle ? 'The piece in the machine carries on under the new operator.' : undefined })
      onDone()
    },
    onError: (e) => { toast({ title: 'Cannot record the handover', description: errMsg(e), variant: 'destructive' }); onDone() },
  })

  return (
    <Modal open={open} onOpenChange={onOpenChange} size="md" title={lateStart ? 'Who is starting on this machine?' : `Hand over from ${currentOperator?.name ?? 'the operator'}`}
      footer={<>
        <Button variant="outline" className="h-12 px-6" onClick={() => onOpenChange(false)} disabled={save.isPending}>Cancel</Button>
        <Button className="h-12 px-6 text-base" disabled={!toId || !startedAt || order || save.isPending} onClick={() => save.mutate()}>
          <ArrowRightLeft className="mr-2 h-5 w-5" />{save.isPending ? 'Saving…' : 'Record'}
        </Button>
      </>}>
      <div className="space-y-4">
        <div>
          <Label className="mb-1 block">{lateStart ? 'Operator starting' : 'Taking over'}</Label>
          <Select value={toId} onValueChange={setToId}>
            <SelectTrigger className="h-12"><SelectValue placeholder="Choose operator" /></SelectTrigger>
            <SelectContent>{options.map(p => <SelectItem key={p.id} value={p.id}>{p.name} ({p.code})</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {!lateStart && (
          <div className="grid grid-cols-2 gap-2">
            {([['OPERATOR_CHANGE', 'Operator change'], ['SHIFT_CHANGE', 'Shift change']] as const).map(([k, t]) => (
              <button key={k} type="button" onClick={() => setKind(k)}
                className={`h-12 rounded-lg border-2 text-sm font-semibold ${kind === k ? 'border-sky-500 bg-sky-50 text-sky-900' : 'border-slate-200 hover:border-slate-400'}`}>{t}</button>
            ))}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          {!lateStart && (
            <div>
              <Label className="mb-1 block">Outgoing stopped at</Label>
              <Input type="time" className="h-12 text-base" value={stoppedAt} onChange={e => setStoppedAt(e.target.value)} />
            </div>
          )}
          <div className={lateStart ? 'col-span-2' : ''}>
            <Label className="mb-1 block">{lateStart ? 'Started at' : 'Incoming started at'}</Label>
            <Input type="time" className="h-12 text-base" value={startedAt} onChange={e => setStartedAt(e.target.value)} />
          </div>
        </div>
        {order && <p className="text-sm text-red-600">The incoming operator cannot start before the outgoing one stopped.</p>}
        {gapMin > 0 && <p className="text-sm text-amber-700">{gapMin} min with nobody on the machine will show on the reports.</p>}
        <Textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="Note for the next operator (optional)" rows={2} className="text-base" />
      </div>
    </Modal>
  )
}

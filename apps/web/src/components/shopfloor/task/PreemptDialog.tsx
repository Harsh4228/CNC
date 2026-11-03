import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Modal } from '@/components/shared/Modal'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { toast } from '@/components/ui/use-toast'
import { cn } from '@/lib/utils'
import { productionApi, shopfloorApi } from '@/lib/api'
import { errMsg, timerScope } from './taskUi'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The task running on the machine now */
  runningTaskId: string
  machineId: string
  machineType: string | null
  onDone: () => void
}

/** Supervisor: a P1 lot has to run now — pick its task; the running one is paused and the P1 task goes first on the machine. */
export function PreemptDialog({ open, onOpenChange, runningTaskId, machineId, machineType, onDone }: Props) {
  const [p1, setP1] = useState('')
  const [notes, setNotes] = useState('')
  useEffect(() => { if (open) { setP1(''); setNotes('') } }, [open])

  const queues = useQuery({
    queryKey: ['machine-queues', machineType],
    queryFn: () => productionApi.getMachineQueues(machineType ?? undefined),
    enabled: open,
  })
  // Candidates: waiting tasks on this machine, plus tasks not given a machine yet
  const onMachine = queues.data?.machines.find(m => m.machine.id === machineId)?.tasks ?? []
  const candidates = [...onMachine, ...(queues.data?.unassigned ?? [])]
    .filter(t => t.id !== runningTaskId && (t.status === 'OPEN' || t.status === 'ASSIGNED' || t.status === 'PAUSED') && !(t.machine && t.machine.id !== machineId))

  const go = useMutation({
    scope: timerScope(runningTaskId),
    mutationFn: () => shopfloorApi.preemptTask(runningTaskId, { p1TaskId: p1, notes: notes.trim() || undefined }),
    onSuccess: () => { onOpenChange(false); toast({ title: 'P1 lot is first on the machine', description: 'The running task is paused and stays in the queue.' }); onDone() },
    onError: (e) => { toast({ title: 'Cannot move the P1 lot first', description: errMsg(e), variant: 'destructive' }); onDone() },
  })

  return (
    <Modal open={open} onOpenChange={onOpenChange} size="md" title="Run a P1 lot first"
      footer={<>
        <Button variant="outline" className="h-12 px-6" onClick={() => onOpenChange(false)} disabled={go.isPending}>Cancel</Button>
        <Button className="h-12 bg-red-600 px-6 text-base text-white hover:bg-red-700" disabled={!p1 || go.isPending} onClick={() => go.mutate()}>
          <Zap className="mr-2 h-5 w-5" />{go.isPending ? 'Moving…' : 'Pause and run P1'}
        </Button>
      </>}>
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">The task running now is paused with its piece left in the machine. It goes back to the queue and the P1 task is next.</p>
        {queues.isLoading && <MachineLoader label="Loading tasks..." size="sm" />}
        {!queues.isLoading && candidates.length === 0 && <p className="text-sm text-muted-foreground">No other task is waiting for this machine.</p>}
        <div className="max-h-64 space-y-2 overflow-y-auto">
          {candidates.map(t => (
            <button key={t.id} type="button" onClick={() => setP1(t.id)}
              className={cn('w-full rounded-lg border-2 p-3 text-left text-sm', p1 === t.id ? 'border-red-500 bg-red-50' : 'border-slate-200 hover:border-slate-400')}>
              <span className="font-semibold">{t.taskNo}</span> · {t.woNo} · {t.itemCode ?? ''}
              <span className="block text-xs text-muted-foreground">{t.operationName ?? ''} · {t.plannedQty} pcs</span>
            </button>
          ))}
        </div>
        <Textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="Note (optional)" rows={2} className="text-base" />
      </div>
    </Modal>
  )
}

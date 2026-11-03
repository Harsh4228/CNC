import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { AlertCircle, CheckCircle2, Scissors } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/shared/Modal'
import { toast } from '@/components/ui/use-toast'
import { shopfloorApi } from '@/lib/api'
import type { CompleteTaskResult, TaskDetail } from '@/types/production'
import { errMsg, timerScope } from './taskUi'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  taskId: string
  taskNo: string
  counts: TaskDetail['counts']
  /** The task is DONE */
  onFinished: (result: CompleteTaskResult) => void
  /** Something changed but the task stays open */
  onChanged: () => void
}

/**
 * Finish the task. Pieces still to do here (ready / waiting / rework) keep it open unless they are moved to a new task
 * (splitRemaining). Pieces in process must be recorded first.
 */
export function FinishTaskDialog({ open, onOpenChange, taskId, taskNo, counts, onFinished, onChanged }: Props) {
  /** Set when the API answered "not finished: N pieces left" */
  const [left, setLeft] = useState<{ remaining: number; message?: string } | null>(null)
  useEffect(() => { if (open) setLeft(null) }, [open])

  const busyHere = counts.inProcess + counts.atVendor
  const openHere = counts.ready + counts.waiting + counts.rework
  const remaining = left?.remaining ?? openHere

  const finish = useMutation({
    // After any timer tap still on the way (same queue as the taps)
    scope: timerScope(taskId),
    mutationFn: (splitRemaining: boolean) => shopfloorApi.completeTask(taskId, { splitRemaining }),
    onSuccess: (r) => {
      if (r.completed) {
        toast({
          title: `Task ${r.taskNo} finished`,
          description: r.splitTo ? `${remaining} remaining piece${remaining === 1 ? '' : 's'} moved to new task ${r.splitTo.taskNo} for the planner.` : undefined,
        })
        onFinished(r)
      } else {
        setLeft({ remaining: r.remainingPieces, message: r.message })
        onChanged()
      }
    },
    onError: (e) => { toast({ title: 'Cannot finish the task', description: errMsg(e), variant: 'destructive' }); onChanged() },
  })

  const showChoice = !!left || openHere > 0

  return (
    <Modal open={open} onOpenChange={onOpenChange} size="md" title={`Finish task ${taskNo}?`}>
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-emerald-50 p-3"><p className="text-3xl font-bold text-emerald-700">{counts.ok}</p><p className="text-xs text-emerald-700">OK</p></div>
          <div className="rounded-lg bg-red-50 p-3"><p className="text-3xl font-bold text-red-700">{counts.rejected}</p><p className="text-xs text-red-700">Rejected</p></div>
          <div className="rounded-lg bg-muted p-3"><p className="text-3xl font-bold text-foreground">{remaining}</p><p className="text-xs text-muted-foreground">Still to do</p></div>
        </div>

        {busyHere > 0 && (
          <div className="flex items-start gap-2 rounded-lg border border-sky-300 bg-sky-50 p-3 text-sm text-sky-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            {counts.inProcess > 0 ? `${counts.inProcess} piece${counts.inProcess === 1 ? ' is' : 's are'} in process — record ${counts.inProcess === 1 ? 'it' : 'them'} OK, reject or rework first.` : `${counts.atVendor} piece(s) are at the vendor.`}
          </div>
        )}

        {showChoice ? (
          <>
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <b>{remaining} piece{remaining === 1 ? '' : 's'}</b> of this task {remaining === 1 ? 'is' : 'are'} not done here
              {counts.waiting > 0 ? ` (${counts.waiting} still at the previous operation)` : ''}.
              {left?.message && <p className="mt-1 text-amber-800">{left.message}</p>}
              {counts.rework > 0 && <p className="mt-1 font-medium">{counts.rework} rework piece{counts.rework === 1 ? '' : 's'} must be finished before the rest can be moved.</p>}
            </div>
            <div className="grid gap-2">
              <Button className="h-16 text-lg" disabled={finish.isPending || busyHere > 0 || counts.rework > 0} onClick={() => finish.mutate(true)}>
                <Scissors className="mr-2 h-5 w-5" />Finish — move {remaining} remaining to a new task
              </Button>
              <Button variant="outline" className="h-14 text-base" disabled={finish.isPending} onClick={() => onOpenChange(false)}>
                Keep the task open
              </Button>
            </div>
          </>
        ) : (
          <div className="grid gap-2">
            <Button className="h-16 bg-emerald-600 text-lg text-white hover:bg-emerald-700" disabled={finish.isPending || busyHere > 0} onClick={() => finish.mutate(false)}>
              <CheckCircle2 className="mr-2 h-5 w-5" />{finish.isPending ? 'Finishing…' : 'Finish task'}
            </Button>
            <Button variant="outline" className="h-14 text-base" onClick={() => onOpenChange(false)}>Cancel</Button>
          </div>
        )}
      </div>
    </Modal>
  )
}

// Assign a task: machine (of the operation's machine type), operator and its place in the machine's queue.
import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { WithAdd } from '@/components/shared/AddNewButton'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { TaskSummary } from '@/types/production'
import { MachinePicker, OperatorPicker } from './pickers'
import { errMsg, humanize, useRefreshProduction } from './boardUi'

type Focus = 'all' | 'machine' | 'operator'

export function AssignTaskDialog({ task, focus = 'all', onClose }: {
  task: TaskSummary | null
  /** machine queues: "Move to another machine" / "Assign operator" show one field */
  focus?: Focus
  onClose: () => void
}) {
  const refresh = useRefreshProduction()
  const [machineId, setMachineId] = useState('')
  const [operatorId, setOperatorId] = useState('')
  const [front, setFront] = useState(false)

  useEffect(() => {
    setMachineId(task?.machine?.id ?? '')
    setOperatorId(task?.operator?.id ?? '')
    setFront(false)
  }, [task])

  const started = task?.status === 'IN_PROGRESS' || task?.status === 'PAUSED'
  const machineChanged = !!task && machineId !== (task.machine?.id ?? '')

  const save = useMutation({
    mutationFn: async () => {
      const t = task!
      const data: { machineId?: string | null; operatorId?: string | null } = {}
      if (focus !== 'operator') data.machineId = machineId || null
      if (focus !== 'machine') data.operatorId = operatorId || null
      await productionApi.assignTask(t.id, data)
      if (front && machineId) await productionApi.reorderMachineQueue(machineId, [t.id])
    },
    onSuccess: () => {
      toast({ title: `${task?.taskNo} assigned`, description: machineId ? undefined : 'No machine — the task stays in the Unassigned list' })
      refresh()
      onClose()
    },
    onError: (e) => toast({ title: 'Could not assign the task', description: errMsg(e), variant: 'destructive' }),
  })

  const title = focus === 'machine' ? 'Move to another machine' : focus === 'operator' ? 'Assign operator' : 'Assign task'

  return (
    <Modal open={!!task} onOpenChange={(o) => { if (!o) onClose() }} title={`${title} — ${task?.taskNo ?? ''}`}
      description={task ? `Op ${task.sequence}${task.operationName ? ` · ${task.operationName}` : ''} · ${task.plannedQty} pcs${task.machineType ? ` · needs a ${humanize(task.machineType)} machine` : ''}` : undefined}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => save.mutate()} disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</Button>
      </>}>
      <div className="space-y-4">
        {focus !== 'operator' && (
          <FormField label="Machine" hint={started ? 'This task has started — split off the pieces not started to move them to another machine.' : undefined}>
            <WithAdd entity="machine" tall>
              <MachinePicker machineType={task?.machineType} value={machineId} onChange={setMachineId}
                clearLabel="No machine (back to Unassigned)" disabled={started} />
            </WithAdd>
          </FormField>
        )}
        {focus !== 'machine' && (
          <FormField label="Operator">
            <WithAdd entity="employee" tall><OperatorPicker value={operatorId} onChange={setOperatorId} /></WithAdd>
          </FormField>
        )}
        {focus !== 'operator' && machineId && !started && (
          <FormField label="Place in the machine's queue">
            <div className="grid grid-cols-2 gap-2">
              {[{ v: false, l: machineChanged ? 'End of the queue' : 'Keep its place' }, { v: true, l: 'First in the queue' }].map((o) => (
                <button key={o.l} type="button" onClick={() => setFront(o.v)}
                  className={cn('rounded-md border px-3 py-2 text-sm font-medium', front === o.v ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted')}>
                  {o.l}
                </button>
              ))}
            </div>
          </FormField>
        )}
      </div>
    </Modal>
  )
}

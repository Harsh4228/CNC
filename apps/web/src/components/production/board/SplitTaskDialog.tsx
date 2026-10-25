// Split a task: some of its not-started pieces go to a new task of the same operation, optionally straight onto
// another machine / operator — "100 pcs: 40 on L-01, 60 on L-03" is one step.
import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { WithAdd } from '@/components/shared/AddNewButton'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { TaskSummary } from '@/types/production'
import { MachinePicker, OperatorPicker, PiecePicker, useActiveMachines, useTaskPieces } from './pickers'
import { errMsg, humanize, useRefreshProduction } from './boardUi'

export function SplitTaskDialog({ task, onClose }: { task: TaskSummary | null; onClose: () => void }) {
  const refresh = useRefreshProduction()
  const [mode, setMode] = useState<'count' | 'pieces'>('count')
  const [count, setCount] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [machineId, setMachineId] = useState('')
  const [operatorId, setOperatorId] = useState('')
  const { data: machines = [] } = useActiveMachines()
  const pieces = useTaskPieces(task && mode === 'pieces' ? task.id : null)

  /** Pieces not started (ready or waiting) — only these can move */
  const movable = task ? task.readyQty + task.waitingQty : 0
  useEffect(() => {
    setMode('count')
    setCount(task ? String(Math.floor(movable / 2) || '') : '')
    setPicked(new Set())
    setMachineId('')
    setOperatorId('')
  }, [task]) // eslint-disable-line react-hooks/exhaustive-deps

  const n = mode === 'count' ? Math.floor(Number(count) || 0) : picked.size
  const keeps = task ? task.plannedQty - n : 0
  const tooMany = n > movable || keeps < 1
  const machine = machines.find((m) => m.id === machineId)

  const split = useMutation({
    mutationFn: () => productionApi.splitTask(task!.id, {
      // By number: the pieces the task held when the dialog showed it — a retry after a lost answer is refused
      ...(mode === 'count' ? { count: n, expectedPieceCount: task!.plannedQty } : { pieceIds: [...picked] }),
      machineId: machineId || null,
      operatorId: operatorId || null,
    }),
    onSuccess: (r) => {
      toast({ title: `${r.moved} pcs moved to the new task ${r.task.taskNo}`, description: `${r.from.taskNo} keeps the rest` })
      refresh()
      onClose()
    },
    onError: (e) => toast({ title: 'Could not split the task', description: errMsg(e), variant: 'destructive' }),
  })

  return (
    <Modal open={!!task} onOpenChange={(o) => { if (!o) onClose() }} size="lg"
      title={`Split ${task?.taskNo ?? ''}`}
      description={task ? `Op ${task.sequence}${task.operationName ? ` · ${task.operationName}` : ''} · ${task.plannedQty} pcs, ${movable} not started (only those can move)` : undefined}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => split.mutate()} disabled={split.isPending || n < 1 || tooMany}>
          {split.isPending ? 'Splitting…' : `Split off ${n || ''} pcs`}
        </Button>
      </>}>
      <div className="space-y-4">
        <div className="inline-flex rounded-md border p-0.5">
          {(['count', 'pieces'] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMode(m)}
              className={cn('rounded px-3 py-1.5 text-sm font-medium', mode === m ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
              {m === 'count' ? 'By number of pieces' : 'Choose the pieces'}
            </button>
          ))}
        </div>

        {mode === 'count' ? (
          <FormField label="Pieces for the new task" hint="The highest piece numbers that are not started go to the new task.">
            <Input type="number" min={1} max={movable} value={count} onChange={(e) => setCount(e.target.value)} className="h-11 w-40 text-lg font-semibold" autoFocus />
          </FormField>
        ) : (
          <FormField label="Pieces for the new task">
            <PiecePicker pieces={pieces.data} isLoading={pieces.isLoading} allowed={['READY', 'WAITING']} selected={picked} onChange={setPicked}
              emptyText="Every piece of this task has started or is done — nothing can be split off." />
          </FormField>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          {!task?.isExternal && (
            <FormField label="Machine for the new task" hint={task?.machineType ? `${humanize(task.machineType)} machines` : undefined}>
              <WithAdd entity="machine" tall><MachinePicker machineType={task?.machineType} value={machineId} onChange={setMachineId} clearLabel="No machine yet (Unassigned)" /></WithAdd>
            </FormField>
          )}
          {!task?.isExternal && (
            <FormField label="Operator for the new task">
              <WithAdd entity="employee" tall><OperatorPicker value={operatorId} onChange={setOperatorId} /></WithAdd>
            </FormField>
          )}
        </div>

        {task && n > 0 && (
          <div className={cn('flex flex-wrap items-center gap-3 rounded-md border p-3 text-sm', tooMany ? 'border-red-200 bg-red-50 text-red-800' : 'bg-muted/40')}>
            {tooMany ? (
              <span>{keeps < 1 ? `Leave at least 1 piece in ${task.taskNo} — to move the whole task, assign it to the other machine instead.` : `Only ${movable} pieces are not started.`}</span>
            ) : (<>
              <span><b>{task.taskNo}</b> keeps <b>{keeps}</b> pcs{task.machine ? ` on ${task.machine.code}` : ''}</span>
              <ArrowRight className="h-4 w-4 text-muted-foreground" />
              <span>New task gets <b>{n}</b> pcs{machine ? <> on <b>{machine.code}</b></> : ' (unassigned)'}</span>
            </>)}
          </div>
        )}
      </div>
    </Modal>
  )
}

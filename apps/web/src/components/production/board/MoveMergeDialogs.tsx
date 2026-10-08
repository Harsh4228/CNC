// Move not-started pieces to another task of the same operation, or merge another task into this one.
import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import type { TaskSummary } from '@/types/production'
import { PiecePicker, SearchPicker, useTaskPieces } from './pickers'
import { TASK_CLOSED, errMsg, useRefreshProduction } from './boardUi'

/** Other open tasks of the same operation and lot (pieces stay with their lot) */
export const siblingTasks = (task: TaskSummary, all: TaskSummary[]) =>
  all.filter((t) => t.id !== task.id && t.operationId === task.operationId && t.lotId === task.lotId && !TASK_CLOSED.includes(t.status))

const taskOption = (t: TaskSummary) => ({
  value: t.id,
  label: `${t.taskNo} — ${t.isExternal ? (t.vendor?.name ?? 'vendor') : (t.machine?.code ?? 'Unassigned')}`,
  sub: `${t.plannedQty} pcs · ${t.operator?.name ?? 'no operator'} · ${t.readyQty + t.waitingQty} not started`,
})

export function MovePiecesDialog({ task, siblings, onClose }: { task: TaskSummary | null; siblings: TaskSummary[]; onClose: () => void }) {
  const refresh = useRefreshProduction()
  const [toTaskId, setToTaskId] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const pieces = useTaskPieces(task?.id)
  useEffect(() => { setToTaskId(siblings.length === 1 ? siblings[0].id : ''); setPicked(new Set()) }, [task]) // eslint-disable-line react-hooks/exhaustive-deps
  const target = siblings.find((t) => t.id === toTaskId)

  const move = useMutation({
    mutationFn: () => productionApi.moveTaskPieces(task!.id, { pieceIds: [...picked], toTaskId }),
    onSuccess: (r: { moved?: number; from?: { emptied?: boolean } }) => {
      toast({
        title: `${r?.moved ?? picked.size} pcs moved to ${target?.taskNo ?? 'the other task'}`,
        description: r?.from?.emptied ? `${task?.taskNo} had nothing left and was closed` : undefined,
      })
      refresh()
      onClose()
    },
    onError: (e) => toast({ title: 'Could not move the pieces', description: errMsg(e), variant: 'destructive' }),
  })

  return (
    <Modal open={!!task} onOpenChange={(o) => { if (!o) onClose() }} size="lg" title={`Move pieces from ${task?.taskNo ?? ''}`}
      description="Only pieces not started yet (ready or waiting) can move to another task of this operation."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => move.mutate()} disabled={move.isPending || !toTaskId || !picked.size}>
          {move.isPending ? 'Moving…' : `Move ${picked.size || ''} pcs`}
        </Button>
      </>}>
      <div className="space-y-4">
        <FormField label="Move to task" required>
          <SearchPicker value={toTaskId} onChange={setToTaskId} options={siblings.map(taskOption)} placeholder="Choose the task…"
            emptyText="No other open task at this operation — split this task first" />
        </FormField>
        <FormField label="Pieces to move" required>
          <PiecePicker pieces={pieces.data} isLoading={pieces.isLoading} allowed={['READY', 'WAITING']} selected={picked} onChange={setPicked}
            emptyText="Every piece of this task has started or is done — nothing can move." />
        </FormField>
      </div>
    </Modal>
  )
}

export function MergeTasksDialog({ task, siblings, onClose }: { task: TaskSummary | null; siblings: TaskSummary[]; onClose: () => void }) {
  const refresh = useRefreshProduction()
  const [fromTaskId, setFromTaskId] = useState('')
  useEffect(() => { setFromTaskId(siblings.length === 1 ? siblings[0].id : '') }, [task]) // eslint-disable-line react-hooks/exhaustive-deps
  const from = siblings.find((t) => t.id === fromTaskId)
  const movable = from ? from.readyQty + from.waitingQty : 0

  const merge = useMutation({
    mutationFn: () => productionApi.mergeTasks(task!.id, fromTaskId),
    onSuccess: (r: { moved?: number; from?: { cancelled?: boolean } }) => {
      toast({
        title: `${r?.moved ?? movable} pcs merged into ${task?.taskNo}`,
        description: r?.from?.cancelled ? `${from?.taskNo} was empty and is closed` : `${from?.taskNo} keeps the pieces already started`,
      })
      refresh()
      onClose()
    },
    onError: (e) => toast({ title: 'Could not merge the tasks', description: errMsg(e), variant: 'destructive' }),
  })

  return (
    <Modal open={!!task} onOpenChange={(o) => { if (!o) onClose() }} title={`Merge into ${task?.taskNo ?? ''}`}
      description="All not-started pieces of the other task move into this one. The other task is closed when nothing is left in it."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => merge.mutate()} disabled={merge.isPending || !fromTaskId || movable < 1}>
          {merge.isPending ? 'Merging…' : 'Merge'}
        </Button>
      </>}>
      <div className="space-y-3">
        <FormField label="Task to merge in" required>
          <SearchPicker value={fromTaskId} onChange={setFromTaskId} options={siblings.map(taskOption)} placeholder="Choose the task…"
            emptyText="No other open task at this operation" />
        </FormField>
        {from && (
          <p className="rounded-md bg-muted/50 p-3 text-sm">
            {movable > 0
              ? <><b>{movable}</b> pcs of {from.taskNo} move into {task?.taskNo}{from.plannedQty > movable ? `; ${from.plannedQty - movable} pcs already started or done stay with ${from.taskNo}` : ''}.</>
              : <>{from.taskNo} has no pieces that are not started — nothing to merge.</>}
          </p>
        )}
      </div>
    </Modal>
  )
}

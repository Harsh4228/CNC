// Dialogs with a typed answer: override first-off (reason), cancel a batch (reason), move to finished goods (qty).
import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { AlertTriangle, PackageCheck } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import type { TaskSummary } from '@/types/production'
import { FirstOffBadge, errMsg, useRefreshProduction } from './boardUi'

export function OverrideFirstOffDialog({ task, onClose }: { task: TaskSummary | null; onClose: () => void }) {
  const refresh = useRefreshProduction()
  const [reason, setReason] = useState('')
  useEffect(() => setReason(''), [task])
  const save = useMutation({
    mutationFn: () => productionApi.overrideFirstOff(task!.id, reason.trim()),
    onSuccess: () => { toast({ title: `First-off of ${task?.taskNo} overridden`, description: 'Pieces may now be recorded OK.' }); refresh(); onClose() },
    onError: (e) => toast({ title: 'Could not override the first-off', description: errMsg(e), variant: 'destructive' }),
  })
  return (
    <Modal open={!!task} onOpenChange={(o) => { if (!o) onClose() }} title={`Override first-off — ${task?.taskNo ?? ''}`}
      description="Supervisor decision: production continues without a first-off approval. The reason is kept in the audit log."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button variant="destructive" onClick={() => save.mutate()} disabled={save.isPending || reason.trim().length < 3}>
          {save.isPending ? 'Saving…' : 'Override first-off'}
        </Button>
      </>}>
      <div className="space-y-3">
        {task && <div className="flex items-center gap-2 text-sm">Now: <FirstOffBadge status={task.firstOffStatus} /></div>}
        <FormField label="Reason" required hint="At least 3 characters">
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500}
            placeholder="e.g. Same setup as yesterday's batch, QC not on shift — checked by supervisor" autoFocus />
        </FormField>
      </div>
    </Modal>
  )
}

export function CancelWorkOrderDialog({ open, woId, woNo, onClose }: { open: boolean; woId: string; woNo: string; onClose: () => void }) {
  const refresh = useRefreshProduction()
  const [reason, setReason] = useState('')
  useEffect(() => { if (open) setReason('') }, [open])
  const cancel = useMutation({
    mutationFn: () => productionApi.cancelWorkOrder(woId, reason.trim() || undefined),
    onSuccess: (r: { cancelledTasks?: number; returned?: { lotNo: string; qty: number }[] }) => {
      const back = (r?.returned ?? []).map((l) => `${l.qty} back to ${l.lotNo}`).join(' · ')
      toast({ title: `${woNo} cancelled`, description: [r?.cancelledTasks ? `${r.cancelledTasks} open tasks cancelled` : '', back].filter(Boolean).join(' · ') || undefined })
      refresh()
      onClose()
    },
    onError: (e) => toast({ title: 'Could not cancel the batch', description: errMsg(e), variant: 'destructive' }),
  })
  return (
    <Modal open={open} onOpenChange={(o) => { if (!o) onClose() }} title={`Cancel ${woNo}?`}
      footer={<>
        <Button variant="outline" onClick={onClose}>Keep it</Button>
        <Button variant="destructive" onClick={() => cancel.mutate()} disabled={cancel.isPending || reason.trim().length < 3}>
          {cancel.isPending ? 'Cancelling…' : 'Cancel batch'}
        </Button>
      </>}>
      <div className="space-y-3">
        <div className="flex gap-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <p>Every open task of this batch is cancelled, running timers stop and the machines are freed. <b>Every piece it took goes back to its stock lot.</b> Not possible once pieces are in finished goods or out at a vendor. This cannot be undone.</p>
        </div>
        <FormField label="Reason" required>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={1000} placeholder="Why is it cancelled?" autoFocus />
        </FormField>
      </div>
    </Modal>
  )
}

export function FinishedGoodsDialog({ open, woId, woNo, available, moved, onClose }: {
  open: boolean; woId: string; woNo: string; available: number; moved: number; onClose: () => void
}) {
  const refresh = useRefreshProduction()
  const [qty, setQty] = useState('')
  const [location, setLocation] = useState('')
  useEffect(() => { if (open) { setQty(String(available)); setLocation('') } }, [open, available])
  const n = Math.floor(Number(qty) || 0)
  const move = useMutation({
    // expectedMoved: the total shown — a retry after a lost answer is refused instead of moving the pieces twice
    mutationFn: () => productionApi.moveToFinishedGoods(woId, { qty: n, expectedMoved: moved, ...(location.trim() ? { storageLocation: location.trim() } : {}) }),
    onSuccess: (r) => {
      toast({ title: `${n} pcs moved to finished goods`, description: r.created.map((c) => `${c.lotNo ?? ''} · ${Number(c.qty)} pcs`).join(', ') || undefined })
      refresh()
      onClose()
    },
    onError: (e) => toast({ title: 'Could not move to finished goods', description: errMsg(e), variant: 'destructive' }),
  })
  return (
    <Modal open={open} onOpenChange={(o) => { if (!o) onClose() }} title={`Move to finished goods — ${woNo}`}
      description="Pieces OK at the last operation go to the finished goods store (one entry per lot)."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => move.mutate()} disabled={move.isPending || n < 1 || n > available}>
          <PackageCheck className="mr-2 h-4 w-4" />{move.isPending ? 'Moving…' : `Move ${n || ''} pcs`}
        </Button>
      </>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 text-center">
          <div className="rounded-md border p-3"><p className="text-2xl font-bold text-green-700">{available}</p><p className="text-xs text-muted-foreground">available to move</p></div>
          <div className="rounded-md border p-3"><p className="text-2xl font-bold">{moved}</p><p className="text-xs text-muted-foreground">already in finished goods</p></div>
        </div>
        <FormField label="Pieces to move" required error={n > available ? `Only ${available} pcs are available` : undefined}>
          <Input type="number" min={1} max={available} value={qty} onChange={(e) => setQty(e.target.value)} className="h-11 w-40 text-lg font-semibold" />
        </FormField>
        <FormField label="Storage location">
          <Input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={255} placeholder="e.g. FG rack A-3 (optional)" />
        </FormField>
      </div>
    </Modal>
  )
}

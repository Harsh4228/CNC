import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { OctagonX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Modal } from '@/components/shared/Modal'
import { toast } from '@/components/ui/use-toast'
import { cn } from '@/lib/utils'
import { shopfloorApi } from '@/lib/api'
import { errMsg, timerScope } from './taskUi'
import type { StopReason } from '@/types/production'
import { StopReasonPicker, reasonText, useStopReasons } from './StopReasonPicker'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  taskId: string
  onDone: () => void
}

/** Stop the machine now: pick the reason (Admin → Settings) and decide what happens to the piece that is in it. */
export function UrgentStopDialog({ open, onOpenChange, taskId, onDone }: Props) {
  const { reasons, isLoading } = useStopReasons('STOP')
  const [picked, setPicked] = useState<StopReason | null>(null)
  const [details, setDetails] = useState('')
  const [piece, setPiece] = useState<'KEEP' | 'REWORK'>('KEEP')
  useEffect(() => { if (open) { setPicked(null); setDetails(''); setPiece('KEEP') } }, [open])
  const reason = picked ? reasonText(picked, details.trim()) : ''

  const stop = useMutation({
    scope: timerScope(taskId),
    mutationFn: () => shopfloorApi.urgentStop(taskId, { reason: reason.slice(0, 300), piece }),
    onSuccess: (r: { piecesKept?: number; piecesToRework?: number }) => {
      onOpenChange(false)
      toast({
        title: 'Machine stopped',
        description: r?.piecesToRework ? `${r.piecesToRework} piece(s) sent to rework.` : r?.piecesKept ? 'The piece stays in the machine — resume the task to carry on.' : undefined,
      })
      onDone()
    },
    onError: (e) => { toast({ title: 'Cannot stop the machine', description: errMsg(e), variant: 'destructive' }); onDone() },
  })

  return (
    <Modal open={open} onOpenChange={onOpenChange} size="md" title="Stop the machine — why?"
      footer={<>
        <Button variant="outline" className="h-12 px-6" onClick={() => onOpenChange(false)} disabled={stop.isPending}>Cancel</Button>
        <Button variant="destructive" className="h-12 px-6 text-base" disabled={!picked || stop.isPending} onClick={() => stop.mutate()}>
          <OctagonX className="mr-2 h-5 w-5" />{stop.isPending ? 'Stopping…' : 'Stop the machine'}
        </Button>
      </>}>
      <div className="space-y-4">
        <StopReasonPicker reasons={reasons} value={picked} onChange={setPicked} loading={isLoading} tone="red" />
        <Textarea value={details} onChange={e => setDetails(e.target.value)} placeholder="Details (optional)" rows={2} className="text-base" />
        <div>
          <p className="mb-2 text-sm font-semibold">The piece in the machine</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setPiece('KEEP')}
              className={cn('h-16 rounded-lg border-2 px-2 text-sm font-semibold', piece === 'KEEP' ? 'border-emerald-500 bg-emerald-50 text-emerald-900' : 'border-slate-200 hover:border-slate-400')}>
              Keep it
              <span className="block text-xs font-normal">continue later, same machine</span>
            </button>
            <button type="button" onClick={() => setPiece('REWORK')}
              className={cn('h-16 rounded-lg border-2 px-2 text-sm font-semibold', piece === 'REWORK' ? 'border-amber-500 bg-amber-50 text-amber-900' : 'border-slate-200 hover:border-slate-400')}>
              Send to rework
              <span className="block text-xs font-normal">to be redone</span>
            </button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">To scrap the piece, record it as rejected after stopping.</p>
        </div>
      </div>
    </Modal>
  )
}

import { useEffect, useState } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/shared/Modal'
import { cn } from '@/lib/utils'
import { REJECT_REASONS, compactNos } from './taskUi'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Piece numbers to reject */
  pieceNos: number[]
  pending?: boolean
  onConfirm: (reason: string) => void
}

/** Why are these pieces rejected? Big reason buttons + what will happen. */
export function RejectReasonDialog({ open, onOpenChange, pieceNos, pending, onConfirm }: Props) {
  const [reason, setReason] = useState('')
  useEffect(() => { if (open) setReason('') }, [open])
  const n = pieceNos.length

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={`Reject ${n} piece${n === 1 ? '' : 's'} — why?`}
      footer={<>
        <Button variant="outline" className="h-12 px-6" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
        <Button variant="destructive" className="h-12 px-6 text-base" disabled={!reason || pending || !n} onClick={() => onConfirm(reason)}>
          <X className="mr-2 h-5 w-5" />{pending ? 'Rejecting…' : `Reject ${n} piece${n === 1 ? '' : 's'}`}
        </Button>
      </>}
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          <p className="font-semibold">Pieces {compactNos(pieceNos, 20)}</p>
          <p className="mt-1 flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            Rejected pieces stop here — they do not go to the next operation. A non-conformance report is raised for QC.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {REJECT_REASONS.map((r) => (
            <button key={r} type="button" onClick={() => setReason(r)}
              className={cn('h-14 rounded-lg border-2 text-sm font-semibold', reason === r ? 'border-red-500 bg-red-50 text-red-800' : 'border-slate-200 hover:border-slate-400')}>
              {r.replace(/_/g, ' ')}
            </button>
          ))}
        </div>
      </div>
    </Modal>
  )
}

import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, ShieldAlert, XCircle } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import type { FirstOffRequest } from '@/types/production'

export type FirstOffDecision = 'approve' | 'reject' | 'override'

const errMsg = (e: unknown) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Something went wrong'

const COPY: Record<FirstOffDecision, { title: string; confirm: string; noteLabel: string; placeholder: string; required: boolean }> = {
  approve: {
    title: 'Approve first piece',
    confirm: 'Approve',
    noteLabel: 'Note (optional)',
    placeholder: 'e.g. All dimensions within limits',
    required: false,
  },
  reject: {
    title: 'Reject first piece',
    confirm: 'Reject first piece',
    noteLabel: 'What is wrong? (required — the operator sees this)',
    placeholder: 'e.g. OD 25.08 over limit, correct tool offset T3',
    required: true,
  },
  override: {
    title: 'Override first-off',
    confirm: 'Override',
    noteLabel: 'Reason (required — kept in the audit log)',
    placeholder: 'e.g. Repeat job, same setup verified by supervisor',
    required: true,
  },
}

/** Approve / reject (QC) or override (supervisor) the first-off of one task. */
export function FirstOffDecisionDialog({
  request, decision, onOpenChange, onDone,
}: {
  request: FirstOffRequest | null
  decision: FirstOffDecision | null
  onOpenChange: (open: boolean) => void
  onDone: (decision: FirstOffDecision, request: FirstOffRequest) => void
}) {
  const qc = useQueryClient()
  const [note, setNote] = useState('')
  const open = !!request && !!decision
  useEffect(() => { if (open) setNote('') }, [open, request?.id, decision])

  const mutation = useMutation({
    mutationFn: async () => {
      const text = note.trim()
      if (decision === 'override') return productionApi.overrideFirstOff(request!.id, text)
      return productionApi.decideFirstOff(request!.id, { approved: decision === 'approve', note: text || undefined })
    },
    onSuccess: () => {
      const what = decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'overridden'
      toast({
        title: `First-off ${what}`,
        description: `${request!.taskNo} · ${request!.woNo} · Op ${request!.sequence}${decision === 'reject' ? ' — the operator corrects and asks again' : ''}`,
      })
      onDone(decision!, request!)
      onOpenChange(false)
    },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['first-off-requests'] }) },
    onError: (e) => toast({ title: 'Could not save the decision', description: errMsg(e), variant: 'destructive' }),
  })

  if (!decision) return null
  const copy = COPY[decision]
  const missingNote = copy.required && !note.trim()

  return (
    <Modal
      open={open}
      onOpenChange={(o) => { if (!mutation.isPending) onOpenChange(o) }}
      title={copy.title}
      description={request ? `${request.taskNo} · ${request.woNo} · Op ${request.sequence} ${request.operationName ?? ''}` : undefined}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>Cancel</Button>
          <Button
            variant={decision === 'approve' ? 'default' : 'destructive'}
            className={decision === 'approve' ? 'bg-green-600 hover:bg-green-700' : undefined}
            onClick={() => mutation.mutate()}
            disabled={mutation.isPending || missingNote}
          >
            {decision === 'approve' ? <CheckCircle2 className="mr-2 h-4 w-4" /> : decision === 'reject' ? <XCircle className="mr-2 h-4 w-4" /> : <ShieldAlert className="mr-2 h-4 w-4" />}
            {mutation.isPending ? 'Saving…' : copy.confirm}
          </Button>
        </>
      }
    >
      {request && (
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border bg-muted/40 p-3">
            <div><dt className="text-xs text-muted-foreground">Item</dt><dd className="font-medium">{request.itemCode ?? '—'}{request.itemName ? ` · ${request.itemName}` : ''}</dd></div>
            <div><dt className="text-xs text-muted-foreground">First piece</dt><dd className="font-mono font-medium">{request.piece?.serialNo ?? '—'}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Machine</dt><dd>{request.machine ? [request.machine.code, request.machine.name].filter(Boolean).join(' · ') : '—'}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Operator</dt><dd>{request.operator?.name ?? '—'}</dd></div>
          </dl>
          {decision === 'reject' && (
            <p className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-800">
              The task stays blocked: no piece can be recorded OK until a new first piece is approved.
            </p>
          )}
          {decision === 'override' && (
            <p className="rounded-md border border-purple-200 bg-purple-50 p-2 text-xs text-purple-800">
              Override clears the first-off without a QC check. Use only when the setup is verified another way.
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="first-off-note">{copy.noteLabel}</Label>
            <Textarea id="first-off-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={copy.placeholder} autoFocus />
          </div>
        </div>
      )}
    </Modal>
  )
}

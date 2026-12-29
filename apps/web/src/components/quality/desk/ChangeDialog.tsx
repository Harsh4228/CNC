import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { ACTION, type DeskAction, type DeskPiece, type Setup } from './types'

const WHAT: Record<DeskAction, string> = {
  OK: 'The setup is taken as done. A rejected piece is taken back and goes on to the next setup.',
  REWORK: 'Full sequence: this setup and every later one are done again, one after the other. The operator sees them as rework pieces.',
  REWORK_ONE: 'Only this setup is done again. The setups after it keep their result, so the piece is back where it was once this one is redone. Until then it is not counted as ready for dispatch.',
  REJECT: 'The pieces stop at this setup. An NCR is raised, and their material counts as scrap when the batch completes.',
  MOVE: 'Back: the pieces are redone from that setup. Forward: the pieces wait at that setup, and the setups before it are taken as OK by quality.',
}

/** Sets the result of the picked pieces at one setup (OK, rework, reject) or moves them there; always with a reason. */
export function ChangeDialog({ action, pieces, setup, setups, locked, onClose, onDone }: {
  action: DeskAction; pieces: DeskPiece[]; setup: Setup; setups: Setup[]; onClose: () => void; onDone: () => void
  /** The setup to move to was already picked (from the piece's menu): do not ask again */
  locked?: boolean
}) {
  const [reason, setReason] = useState('')
  const [notes, setNotes] = useState('')
  const [toId, setToId] = useState(setup.id)
  const dest = action === 'MOVE' ? setups.find((x) => x.id === toId) ?? setup : setup
  const save = useMutation({
    mutationFn: () => qualityApi.deskChange({ pieceIds: pieces.map((p) => p.id), action, jobCardId: dest.id, reason: reason.trim(), notes: notes.trim() || undefined }),
    onSuccess: (r: { pieces: number; ncrNos: string[] }) => {
      toast({ title: `${r.pieces} piece${r.pieces === 1 ? '' : 's'} ${ACTION[action].done}`, description: r.ncrNos.length ? `NCR ${r.ncrNos.join(', ')} raised` : undefined })
      onDone()
    },
    onError: (e: unknown) => toast({ title: 'Could not change the pieces', description: apiMessage(e), variant: 'destructive' }),
  })
  const listed = pieces.slice(0, 8).map((p) => p.serialNo.split('-').slice(-1)[0]).join(', ') + (pieces.length > 8 ? ` … (${pieces.length})` : '')
  const rejected = pieces.filter((p) => p.status === 'REJECTED').length
  const unrun = action === 'MOVE' ? 0 : pieces.filter((p) => p.cells[setup.id]?.status === 'QUEUED').length
  return (
    <Modal
      open onOpenChange={(o) => { if (!o) onClose() }} title={`${ACTION[action].label.replace('here', dest.name)} · ${pieces.length} piece${pieces.length === 1 ? '' : 's'}`}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button variant={action === 'REJECT' ? 'destructive' : 'default'} disabled={!reason.trim() || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Saving...' : 'Confirm'}
        </Button>
      </>}
    >
      <div className="space-y-4">
        {action === 'MOVE' && !locked && (
          <FormField label="Move to setup" hint="Any setup: forward (the setups before it are taken as OK) or back (redone from there).">
            <Select value={toId} onValueChange={setToId}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{setups.map((x) => <SelectItem key={x.id} value={x.id}>{x.sequence} · {x.name}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
        )}
        <p className="text-sm text-muted-foreground">Pieces {listed} · setup {dest.sequence} {dest.name}</p>
        <p className={`rounded-md px-3 py-2 text-sm ${action === 'REJECT' ? 'bg-destructive/10 text-foreground' : 'bg-muted text-muted-foreground'}`}>{WHAT[action]}</p>
        {unrun > 0 && (
          <p className="rounded-md bg-muted px-3 py-2 text-sm">
            {action === 'OK'
              ? `${unrun} of these pieces have not reached this setup. It is taken as OK without being run, and so are the setups before it that are not OK yet. Nothing is booked to the machine or operator.`
              : `${unrun} of these pieces have not reached this setup. ${action === 'REJECT' ? 'The reject' : 'The rework'} is applied at the setup each piece is at now.`}
          </p>
        )}
        {action === 'OK' && rejected > 0 && <p className="rounded-md bg-muted px-3 py-2 text-sm">{rejected} of these pieces were rejected. The NCR raised earlier stays: close it in Quality → NCR.</p>}
        <FormField label={action === 'OK' ? 'Why it is OK' : action === 'MOVE' ? 'Why they are moved' : 'What is wrong'} required>
          <Input maxLength={200} placeholder={action === 'OK' ? 'e.g. measured again, within limits' : 'e.g. bore oversize by 0.06'} value={reason} onChange={(e) => setReason(e.target.value)} />
        </FormField>
        <FormField label="Notes">
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </FormField>
      </div>
    </Modal>
  )
}

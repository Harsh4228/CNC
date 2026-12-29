import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import type { LotPiece } from './lotTypes'

const REASONS = ['Casting defect', 'Blow hole / porosity', 'Crack', 'Wrong size', 'Damaged in handling', 'Other']

export type BulkAction = 'reject' | 'restore' | 'rework' | 'ok'
const TITLE: Record<BulkAction, string> = { reject: 'Reject', restore: 'Put back as accepted', rework: 'Mark for rework', ok: 'Rework done: accepted' }

/** Changes the ticked pieces of a stock lot (reject, put back, rework, back to OK); always with a reason. */
export function LotBulkDialog({ action, pieces, onClose, onDone }: { action: BulkAction; pieces: LotPiece[]; onClose: () => void; onDone: () => void }) {
  const [preset, setPreset] = useState(REASONS[0])
  const [detail, setDetail] = useState('')
  const reason = action === 'reject' ? [preset === 'Other' ? '' : preset, detail.trim()].filter(Boolean).join(': ') : detail.trim()
  const save = useMutation({
    mutationFn: () => {
      const pieceIds = pieces.map((p) => p.id)
      return action === 'reject' ? qualityApi.deskRejectPieces({ pieceIds, reason }) : action === 'restore' ? qualityApi.deskRestorePieces({ pieceIds, reason }) : qualityApi.deskReworkPieces({ pieceIds, reason, to: action === 'rework' ? 'REWORK' : 'OK' })
    },
    onSuccess: () => { toast({ title: `${pieces.length} piece${pieces.length === 1 ? '' : 's'} saved: ${TITLE[action].toLowerCase()}`, description: action === 'reject' ? 'See Dispatch → Rejects & Returns.' : undefined }); onDone() },
    onError: (e: unknown) => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' }),
  })
  const nos = pieces.slice(0, 12).map((p) => p.pieceNo).join(', ') + (pieces.length > 12 ? ` … (${pieces.length})` : '')
  return (
    <Modal
      open onOpenChange={(o) => { if (!o) onClose() }} title={`${TITLE[action]} · ${pieces.length} piece${pieces.length === 1 ? '' : 's'}`} size="md"
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button variant={action === 'reject' ? 'destructive' : 'default'} disabled={!reason || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving...' : 'Confirm'}</Button>
      </>}
    >
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">Pieces {nos}</p>
        <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
          {action === 'rework' ? 'The pieces stay in the lot\'s stock but are marked as needing rework.'
            : action === 'ok' ? 'The pieces are accepted again after rework.'
            : action === 'reject'
            ? 'The pieces leave the lot\'s stock now and are listed in Dispatch → Rejects & Returns, to go back on a challan or be kept as scrap.'
            : 'The pieces come back into the lot\'s stock. This works only while they are still waiting in Dispatch → Rejects & Returns.'}
        </p>
        {action === 'reject' && (
          <FormField label="What is wrong" required>
            <Select value={preset} onValueChange={setPreset}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{REASONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
        )}
        <FormField label={action === 'reject' ? (preset === 'Other' ? 'Describe it' : 'More detail (optional)') : 'Why they are put back'} required={action === 'restore' || preset === 'Other'}>
          <Input maxLength={200} placeholder={action === 'reject' ? 'e.g. found on the first cut, heat no. 24-118' : 'e.g. measured again, within limits'} value={detail} onChange={(e) => setDetail(e.target.value)} />
        </FormField>
      </div>
    </Modal>
  )
}

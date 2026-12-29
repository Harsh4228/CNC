import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Link } from 'react-router-dom'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { formatDateTime } from '@/lib/utils'
import { limitsText, readingText, type Reading } from './types'
import { PIECE_WORD, type LotPiece } from './lotTypes'

type Dim = {
  id: string; balloonNo: string | null; name: string; unit: string | null; nominal: number | null; lower: number | null; upper: number | null
  reading: (NonNullable<Reading> & { at: string }) | null
}
type EventRow = { id: string; kind: string; reason: string | null; detail: { characteristic?: string; was?: { measured: number | null; text: string | null }; now?: { measured: number | null; text: string | null } } | null; at: string; by: string | null }
type Data = {
  piece: { id: string; pieceNo: number; serialNo: string; status: string; rejectReason: string | null }
  lot: { id: string; lotNo: string; itemCode: string; status: string }
  dimensions: Dim[]; events: EventRow[]
}
type Status = 'OK' | 'REWORK' | 'REJECTED'
const KIND: Record<string, string> = { REJECT: 'Rejected', RESTORE: 'Put back as accepted', READING: 'Reading changed', REWORK: 'Marked for rework', REWORKED: 'Rework done, accepted' }

const resultBadge = (r: string | null | undefined) =>
  r === 'OK' ? <Badge variant="success">OK</Badge> : r === 'NG' ? <Badge variant="error">NG</Badge> : <span className="text-muted-foreground">-</span>
const valueOf = (v: { measured: number | null; text: string | null } | undefined) => (v ? (v.measured !== null ? String(v.measured) : v.text ?? '-') : '-')

/**
 * One stock piece. Its dimensions are shown (read only: readings are taken and corrected in Production Check). Its status is a
 * field: pick the new status and the reason, then save. Accept or reject; rework is decided in Production Check.
 */
export function LotPieceDialog({ piece, canEdit, hasNext, onClose, onDone }: {
  piece: LotPiece; canEdit: boolean; hasNext: boolean; onClose: () => void; onDone: (next: boolean) => void
}) {
  const { data, isLoading, error } = useQuery<Data>({ queryKey: ['desk-lot-piece', piece.id], queryFn: () => qualityApi.deskLotPiece(piece.id) })
  const [status, setStatus] = useState<Status | null>(null)
  const [reason, setReason] = useState('')
  const current = (data?.piece.status ?? piece.status) as Status
  const to = status ?? current
  const changed = to !== current
  const dims = data?.dimensions ?? []

  const save = useMutation({
    mutationFn: async (_next: boolean) => {
      const pieceIds = [piece.id]; const r = reason.trim()
      if (to === 'REJECTED') return qualityApi.deskRejectPieces({ pieceIds, reason: r })
      if (current === 'REJECTED') return qualityApi.deskRestorePieces({ pieceIds, reason: r, as: to === 'REWORK' ? 'REWORK' : 'OK' })
      return qualityApi.deskReworkPieces({ pieceIds, reason: r, to: to === 'REWORK' ? 'REWORK' : 'OK' })
    },
    onSuccess: (_d, next) => { toast({ title: `Piece ${piece.pieceNo} is now ${PIECE_WORD[to].toLowerCase()}` }); onDone(next) },
    onError: (e: unknown) => toast({ title: 'Could not change the status', description: apiMessage(e), variant: 'destructive' }),
  })
  const blocked = !changed || !reason.trim() || save.isPending || isLoading
  const hint = to === 'REJECTED' ? 'Leaves the lot\'s stock; waits in Dispatch → Rejects & Returns.'
    : current === 'REJECTED' ? 'Comes back into the lot\'s stock (only while it still waits in Rejects & Returns).' : 'The piece stays in the lot\'s stock.'

  return (
    <Modal
      open onOpenChange={(o) => { if (!o) onClose() }} title={`Piece ${piece.pieceNo} · ${data?.piece.serialNo ?? piece.serialNo}`} size="xl"
      footer={<>
        <Button variant="outline" onClick={onClose}>Close</Button>
        {canEdit && hasNext && <Button variant="outline" disabled={blocked} onClick={() => save.mutate(true)}>Save and next piece</Button>}
        {canEdit && <Button disabled={blocked} onClick={() => save.mutate(false)}>{save.isPending ? 'Saving...' : 'Save'}</Button>}
      </>}
    >
      {isLoading && <p className="text-sm text-muted-foreground">Loading...</p>}
      {error && <p className="text-sm text-destructive">{apiMessage(error)}</p>}
      {data && (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">Lot {data.lot.lotNo} · {data.lot.itemCode}</p>
          {canEdit ? (
            <div className="grid gap-3 md:grid-cols-2">
              <FormField label="Status" hint={changed ? hint : data.piece.rejectReason ?? undefined}>
                <Select value={to} onValueChange={(v) => setStatus(v as Status)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="OK">Accepted</SelectItem>
                    {current === 'REWORK' && <SelectItem value="REWORK">Needs rework (set earlier)</SelectItem>}
                    <SelectItem value="REJECTED">Rejected</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Why" required={changed} hint={changed ? 'Kept with the change.' : 'Asked when the status is changed.'}>
                <Input maxLength={200} disabled={!changed} placeholder="e.g. blow hole seen on the bore" value={reason} onChange={(e) => setReason(e.target.value)} />
              </FormField>
            </div>
          ) : <div className="flex items-center gap-2 text-sm"><span className="text-muted-foreground">Status</span><StatusBadge status={current} /></div>}

          <div>
            <p className="mb-1 text-sm font-medium">Dimensions</p>
            {!dims.length && <p className="text-sm text-muted-foreground">This item has no dimensions on its drawing yet (Engineering → Drawings).</p>}
            {dims.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3">#</th><th className="pr-3">Dimension</th><th className="pr-3">Limits</th><th className="pr-3">Reading</th><th>Result</th></tr></thead>
                  <tbody>
                    {dims.map((d) => (
                      <tr key={d.id} className="border-b last:border-0">
                        <td className="py-2 pr-3 font-mono text-xs">{d.balloonNo ?? ''}</td>
                        <td className="pr-3">{d.name}{d.unit ? <span className="text-xs text-muted-foreground"> ({d.unit})</span> : null}</td>
                        <td className="pr-3 font-mono text-xs">{limitsText(d)}</td>
                        <td className="pr-3 font-mono">{readingText(d.reading)}</td>
                        <td>{resultBadge(d.reading?.result)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              Readings are taken and corrected in <Link className="text-primary hover:underline" to={`/quality/production-check`}>Production Check</Link> once the pieces are in a batch.
            </p>
          </div>

          {data.events.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">What was done to this piece</p>
              <ul className="space-y-1 text-xs">
                {data.events.map((e) => (
                  <li key={e.id} className="flex flex-wrap gap-x-2">
                    <span className="font-medium">{KIND[e.kind] ?? e.kind}</span>
                    {e.kind === 'READING' && e.detail && <span>{e.detail.characteristic}: {valueOf(e.detail.was)} → {valueOf(e.detail.now)}</span>}
                    {e.reason && <span className="text-muted-foreground">{e.reason}</span>}
                    <span className="text-muted-foreground">{e.by ?? ''} · {formatDateTime(e.at)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

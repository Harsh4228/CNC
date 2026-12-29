import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { formatDateTime } from '@/lib/utils'
import { judge, limitsText, readingText, toReadingValue, type Reading } from './types'
import type { LotPiece } from './lotTypes'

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
type Result = 'KEEP' | 'REJECT' | 'RESTORE' | 'RESTORE_REWORK' | 'REWORK' | 'OK'
const KIND: Record<string, string> = { REJECT: 'Rejected', RESTORE: 'Put back as OK', READING: 'Reading changed', REWORK: 'Marked for rework', REWORKED: 'Rework done, OK' }

const resultBadge = (r: string | null | undefined) =>
  r === 'OK' ? <Badge variant="success">OK</Badge> : r === 'NG' ? <Badge variant="error">NG</Badge> : <span className="text-muted-foreground">-</span>
const valueOf = (v: { measured: number | null; text: string | null } | undefined) => (v ? (v.measured !== null ? String(v.measured) : v.text ?? '-') : '-')

/**
 * One stock piece: every dimension of the drawing with its reading (type or correct it), and what happens to the piece:
 * reject it, or put it back as OK. One save does both. A changed reading keeps its old value and why.
 */
export function LotPieceDialog({ piece, canEdit, hasNext, onClose, onDone }: {
  piece: LotPiece; canEdit: boolean; hasNext: boolean; onClose: () => void; onDone: (next: boolean) => void
}) {
  const { data, isLoading, error } = useQuery<Data>({ queryKey: ['desk-lot-piece', piece.id], queryFn: () => qualityApi.deskLotPiece(piece.id) })
  const [vals, setVals] = useState<Record<string, string>>({})
  const [reason, setReason] = useState('')
  const [result, setResult] = useState<Result>('KEEP')
  useEffect(() => { setVals({}) }, [data])

  const dims = data?.dimensions ?? []
  const rows = dims.flatMap((d) => {
    const v = (vals[d.id] ?? '').trim()
    return v ? [{ dimensionId: d.id, ...toReadingValue(v, d), existing: !!d.reading }] : []
  })
  const rejected = data?.piece.status === 'REJECTED'
  const needsReason = result !== 'KEEP' || rows.some((r) => r.existing)

  const save = useMutation({
    mutationFn: async (_next: boolean) => {
      if (rows.length) await qualityApi.deskLotReadings({ readings: rows.map(({ existing: _e, ...r }) => ({ ...r, pieceId: piece.id })), reason: reason.trim() || undefined })
      if (result === 'REJECT') await qualityApi.deskRejectPieces({ pieceIds: [piece.id], reason: reason.trim() })
      if (result === 'RESTORE') await qualityApi.deskRestorePieces({ pieceIds: [piece.id], reason: reason.trim() })
      if (result === 'RESTORE_REWORK') await qualityApi.deskRestorePieces({ pieceIds: [piece.id], reason: reason.trim(), as: 'REWORK' })
      if (result === 'REWORK' || result === 'OK') await qualityApi.deskReworkPieces({ pieceIds: [piece.id], reason: reason.trim(), to: result })
    },
    onSuccess: (_d, next) => { toast({ title: `Piece ${piece.pieceNo} saved` }); onDone(next) },
    onError: (e: unknown) => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' }),
  })
  const nothing = rows.length === 0 && result === 'KEEP'
  const blocked = nothing || (needsReason && !reason.trim()) || save.isPending || isLoading

  return (
    <Modal
      open onOpenChange={(o) => { if (!o) onClose() }} title={`Piece ${piece.pieceNo} · ${data?.piece.serialNo ?? piece.serialNo}`} size="xl"
      footer={<>
        <Button variant="outline" onClick={onClose}>Close</Button>
        {canEdit && hasNext && <Button variant="outline" disabled={blocked} onClick={() => save.mutate(true)}>Save and next piece</Button>}
        {canEdit && <Button disabled={blocked} onClick={() => save.mutate(false)}>{save.isPending ? 'Saving...' : 'Save'}</Button>}
      </>}
    >
      {isLoading && <p className="text-sm text-muted-foreground">Loading the readings...</p>}
      {error && <p className="text-sm text-destructive">{apiMessage(error)}</p>}
      {data && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">Lot {data.lot.lotNo} · {data.lot.itemCode}</span><StatusBadge status={data.piece.status} />
            {rejected && data.piece.rejectReason && <span className="text-muted-foreground">· {data.piece.rejectReason}</span>}
          </div>
          {!dims.length && <p className="text-sm text-muted-foreground">This item has no dimensions on its drawing yet (Engineering → Drawings). The piece can still be rejected or put back.</p>}
          {dims.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3">#</th><th className="pr-3">Dimension</th><th className="pr-3">Limits</th><th className="pr-3">Reading</th><th className="pr-3">{canEdit ? 'New value' : ''}</th><th>Now</th>
                </tr></thead>
                <tbody>
                  {dims.map((d) => {
                    const attribute = d.lower === null && d.upper === null
                    const typed = vals[d.id] ?? ''
                    const live = typed.trim() ? (attribute ? resultBadge(typed.toUpperCase() === 'OK' ? 'OK' : typed.toUpperCase() === 'NG' ? 'NG' : null) : resultBadge(judge(typed, d.lower, d.upper))) : resultBadge(d.reading?.result)
                    return (
                      <tr key={d.id} className="border-b last:border-0">
                        <td className="py-2 pr-3 font-mono text-xs">{d.balloonNo ?? ''}</td>
                        <td className="pr-3">{d.name}{d.unit ? <span className="text-xs text-muted-foreground"> ({d.unit})</span> : null}</td>
                        <td className="pr-3 font-mono text-xs">{limitsText(d)}</td>
                        <td className="pr-3"><span className="font-mono">{readingText(d.reading)}</span> {resultBadge(d.reading?.result)}</td>
                        <td className="pr-3">
                          {canEdit && (attribute
                            ? <Select value={typed || 'none'} onValueChange={(v) => setVals((s) => ({ ...s, [d.id]: v === 'none' ? '' : v }))}>
                              <SelectTrigger className="h-8 w-24"><SelectValue /></SelectTrigger>
                              <SelectContent><SelectItem value="none">-</SelectItem><SelectItem value="OK">OK</SelectItem><SelectItem value="NG">NG</SelectItem></SelectContent>
                            </Select>
                            : <Input className="h-8 w-28 font-mono" inputMode="decimal" value={typed} onChange={(e) => setVals((s) => ({ ...s, [d.id]: e.target.value }))} />)}
                        </td>
                        <td>{live}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {canEdit && (
            <div className="grid gap-3 md:grid-cols-2">
              <FormField label="What happens to this piece" hint={rejected ? 'Put back as OK returns it to the lot\'s stock.' : 'Reject takes it out of the lot\'s stock; it waits in Dispatch → Rejects & Returns.'}>
                <Select value={result} onValueChange={(v) => setResult(v as Result)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="KEEP">Leave as it is</SelectItem>
                    {rejected && <SelectItem value="RESTORE">Put back as OK</SelectItem>}
                    {rejected && <SelectItem value="RESTORE_REWORK">Put back, needs rework</SelectItem>}
                    {data.piece.status === 'OK' && <SelectItem value="REWORK">Mark for rework</SelectItem>}
                    {data.piece.status === 'REWORK' && <SelectItem value="OK">Rework done: OK</SelectItem>}
                    {!rejected && <SelectItem value="REJECT">Reject this piece</SelectItem>}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Why" required={needsReason} hint={needsReason ? 'Kept with the change.' : 'Needed when a reading is changed or the piece is rejected / put back.'}>
                <Input maxLength={200} placeholder="e.g. blow hole seen on the bore" value={reason} onChange={(e) => setReason(e.target.value)} />
              </FormField>
            </div>
          )}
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

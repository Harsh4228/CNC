import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { judge, limitsText, readingText, toReadingValue, type Dimension, type DeskPiece, type Reading, type Setup } from './types'

type Row = { id: string; pieceNo: number; serialNo: string; status: string; process: Reading; final: Reading }

const resultBadge = (r: string | null | undefined) =>
  r === 'OK' ? <Badge variant="success">OK</Badge> : r === 'NG' ? <Badge variant="error">NG</Badge> : <span className="text-muted-foreground">-</span>

/**
 * One dimension at one setup for many pieces: the operator typed it wrong for the batch, quality types the right values
 * (or one value for all, or pastes a column from Excel). The old values are kept with the reason.
 */
export function ColumnReadingsDialog({ lotId, setups, dimensions: allDimensions, pieces, initialSetupId, onClose, onDone }: {
  lotId: string; setups: Setup[]; dimensions: Dimension[]; pieces: DeskPiece[]; initialSetupId: string; onClose: () => void; onDone: () => void
}) {
  const [setupId, setSetupId] = useState(initialSetupId || setups[0]?.id || '')
  const dimensions = allDimensions.filter((d) => setups.find((x) => x.id === setupId)?.dimensionIds.includes(d.id))
  const [dimId, setDimId] = useState(dimensions[0]?.id ?? '')
  const [values, setValues] = useState<Record<string, string>>({})
  const [same, setSame] = useState('')
  const [reason, setReason] = useState('')
  const dim = dimensions.find((d) => d.id === dimId)
  const { data, isLoading, error } = useQuery<Row[]>({
    queryKey: ['desk-column', lotId, setupId, dimId], queryFn: () => qualityApi.deskColumn(lotId, setupId, dimId), enabled: !!setupId && !!dimId,
  })
  useEffect(() => { setValues({}); setSame('') }, [setupId, dimId])
  useEffect(() => { if (!dimensions.some((d) => d.id === dimId)) setDimId(dimensions[0]?.id ?? '') }, [setupId]) // eslint-disable-line react-hooks/exhaustive-deps
  const wanted = useMemo(() => new Set(pieces.map((p) => p.id)), [pieces])
  const rows = (data ?? []).filter((r) => wanted.has(r.id))
  const changed = rows.filter((r) => (values[r.id] ?? '').trim() !== '')
  const overwrites = changed.some((r) => r.process !== null)

  const applySame = () => setValues(Object.fromEntries(rows.map((r) => [r.id, same.trim()])))
  const paste = (startIdx: number, text: string) => {
    const parts = text.split(/\r?\n|\t/).map((t) => t.trim()).filter((t) => t !== '')
    if (parts.length < 2) return false
    setValues((s) => { const next = { ...s }; parts.forEach((v, i) => { const r = rows[startIdx + i]; if (r) next[r.id] = v }); return next })
    return true
  }

  const save = useMutation({
    mutationFn: () => {
      if (!dim) throw new Error('Pick the dimension')
      return qualityApi.deskReadings({
        readings: changed.map((r) => ({ pieceId: r.id, jobCardId: setupId, dimensionId: dimId, stage: 'PROCESS', ...toReadingValue(values[r.id], dim) })),
        reason: reason.trim() || undefined,
      })
    },
    onSuccess: (r: { changed: number; added: number }) => { toast({ title: `${r.changed} reading${r.changed === 1 ? '' : 's'} corrected, ${r.added} added` }); onDone() },
    onError: (e: unknown) => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' }),
  })

  return (
    <Modal
      open onOpenChange={(o) => { if (!o) onClose() }} title="Correct a reading for many pieces" size="xl"
      footer={<>
        <Button variant="outline" onClick={onClose}>Close</Button>
        <Button disabled={!changed.length || !dim || (overwrites && !reason.trim()) || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Saving...' : `Save ${changed.length} reading${changed.length === 1 ? '' : 's'}`}
        </Button>
      </>}
    >
      <div className="space-y-4">
        <div className="grid gap-3 md:grid-cols-2">
          <FormField label="Setup">
            <Select value={setupId} onValueChange={setSetupId}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{setups.map((s) => <SelectItem key={s.id} value={s.id}>{s.sequence} · {s.name}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Dimension">
            <Select value={dimId} onValueChange={setDimId}>
              <SelectTrigger><SelectValue placeholder="Pick the dimension" /></SelectTrigger>
              <SelectContent>{dimensions.map((d) => <SelectItem key={d.id} value={d.id}>{d.balloonNo ? `${d.balloonNo} · ` : ''}{d.name}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
        </div>
        {!dimensions.length && <p className="text-sm text-muted-foreground">No dimension is assigned to this setup. Assign dimensions to the routing step in Engineering → Drawings.</p>}
        {dim && (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <p className="text-sm text-muted-foreground">Limits <span className="font-mono text-foreground">{limitsText(dim)}</span> {dim.unit ?? ''} · {rows.length} piece{rows.length === 1 ? '' : 's'}</p>
              <div className="ml-auto flex items-end gap-2">
                <FormField label="Same value for all"><Input className="h-8 w-28 font-mono" inputMode="decimal" value={same} onChange={(e) => setSame(e.target.value)} /></FormField>
                <Button size="sm" variant="outline" disabled={!same.trim()} onClick={applySame}>Fill</Button>
              </div>
            </div>
            {isLoading && <p className="text-sm text-muted-foreground">Loading the readings...</p>}
            {error && <p className="text-sm text-destructive">{apiMessage(error)}</p>}
            <div className="max-h-[50vh] overflow-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted"><tr className="text-left text-xs text-muted-foreground">
                  <th className="px-3 py-2">Piece</th><th className="pr-3">Operator read</th><th className="pr-3">Quality read</th><th className="pr-3">Correct to</th><th>Now</th>
                </tr></thead>
                <tbody>
                  {rows.map((r, i) => {
                    const typed = values[r.id] ?? ''
                    const attribute = dim.lower === null && dim.upper === null
                    return (
                      <tr key={r.id} className="border-t">
                        <td className="px-3 py-1.5 font-mono text-xs">{r.serialNo.split('-').slice(-1)[0]}<span className="ml-1 text-muted-foreground">{r.status === 'REJECTED' ? 'rejected' : ''}</span></td>
                        <td className="pr-3"><span className="font-mono">{readingText(r.process)}</span> {resultBadge(r.process?.result)}</td>
                        <td className="pr-3"><span className="font-mono">{readingText(r.final)}</span> {resultBadge(r.final?.result)}</td>
                        <td className="pr-3">
                          <Input
                            className="h-8 w-28 font-mono" inputMode={attribute ? 'text' : 'decimal'} value={typed}
                            onChange={(e) => setValues((s) => ({ ...s, [r.id]: e.target.value }))}
                            onPaste={(e) => { if (paste(i, e.clipboardData.getData('text'))) e.preventDefault() }}
                          />
                        </td>
                        <td>{typed.trim() ? (attribute ? resultBadge(typed.toUpperCase() === 'OK' ? 'OK' : typed.toUpperCase() === 'NG' ? 'NG' : null) : resultBadge(judge(typed, dim.lower, dim.upper))) : resultBadge((r.final ?? r.process)?.result)}</td>
                      </tr>
                    )
                  })}
                  {!rows.length && !isLoading && <tr><td className="px-3 py-6 text-center text-muted-foreground" colSpan={5}>No pieces</td></tr>}
                </tbody>
              </table>
            </div>
            <FormField label="Why" required={overwrites} hint="Needed when a reading that exists is changed. The old value is kept with this reason.">
              <Input maxLength={200} placeholder="e.g. operator used the wrong gauge for this batch" value={reason} onChange={(e) => setReason(e.target.value)} />
            </FormField>
            <p className="text-xs text-muted-foreground">Tip: copy a column of values from Excel and paste it into the first box to fill the pieces in order. This changes the operator's reading; pieces' results are set separately.</p>
          </>
        )}
      </div>
    </Modal>
  )
}

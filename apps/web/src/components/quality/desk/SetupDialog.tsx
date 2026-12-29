import { useState } from 'react'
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
import { judge, limitsText, readingText, toReadingValue, type Dimension, type DeskPiece, type Reading, type Setup } from './types'

type Dim = {
  id: string; balloonNo: string | null; name: string; unit: string | null; nominal: number | null; lower: number | null; upper: number | null
  process: (NonNullable<Reading> & { at: string }) | null; final: (NonNullable<Reading> & { at: string }) | null
  changed: { times: number; reason: string; at: string; stage: string; was: number | string | null; wasResult: string | null } | null
}
type Data = {
  piece: { id: string; serialNo: string; status: string }
  setup: { id: string; sequence: number; name: string; status: string; notes: string | null; rejectReason: string | null }
  dimensions: Dim[]
}
type Result = 'KEEP' | 'OK' | 'REWORK' | 'REJECT' | 'MOVE'

const resultBadge = (r: string | null | undefined) =>
  r === 'OK' ? <Badge variant="success">OK</Badge> : r === 'NG' ? <Badge variant="error">NG</Badge> : <span className="text-muted-foreground">-</span>
const typedBadge = (typed: string, d: Dim) => {
  if (d.lower === null && d.upper === null) return resultBadge(typed.toUpperCase() === 'OK' ? 'OK' : typed.toUpperCase() === 'NG' ? 'NG' : null)
  return resultBadge(judge(typed, d.lower, d.upper))
}

/**
 * One piece at one setup: the operator's readings and quality's, side by side. Quality can correct the operator's value,
 * type its own, and set the piece's result at this setup, all in one save. A changed reading keeps its old value and why.
 */
export function SetupDialog({ piece, setup: firstSetup, setups, dimensions, canChange, canCorrect, onJourney, onClose, onDone }: {
  piece: DeskPiece; setup: Setup; setups: Setup[]; dimensions: Dimension[]; onJourney: () => void; canChange: boolean; canCorrect: boolean; onClose: () => void; onDone: () => void
}) {
  // The setup the readings and the result belong to. It starts as the one clicked and can be changed here.
  const [setupId, setSetupId] = useState(firstSetup.id)
  const setup = setups.find((x) => x.id === setupId) ?? firstSetup
  const { data, isLoading, error } = useQuery<Data>({ queryKey: ['desk-setup', piece.id, setup.id], queryFn: () => qualityApi.deskSetup(piece.id, setup.id) })
  const [extra, setExtra] = useState<string[]>([])
  const [op, setOp] = useState<Record<string, string>>({})
  const [qc, setQc] = useState<Record<string, string>>({})
  const [reason, setReason] = useState('')
  const [result, setResult] = useState<Result>('KEEP')
  const [moveTo, setMoveTo] = useState('')

  // Dimensions the drawing has but this setup does not list: added by hand, they are saved at the chosen setup
  const listed = data?.dimensions ?? []
  const added: Dim[] = extra.filter((id) => !listed.some((d) => d.id === id)).flatMap((id) => {
    const d = dimensions.find((x) => x.id === id)
    return d ? [{ ...d, process: null, final: null, changed: null }] : []
  })
  const dims = [...listed, ...added]
  const addable = dimensions.filter((d) => !dims.some((x) => x.id === d.id))
  const rows = dims.flatMap((d) => {
    const out: { dimensionId: string; stage: 'PROCESS' | 'FINAL'; measured?: number; measuredText?: string; existing: boolean }[] = []
    const o = (op[d.id] ?? '').trim(); const q = (qc[d.id] ?? '').trim()
    if (o) out.push({ dimensionId: d.id, stage: 'PROCESS', ...toReadingValue(o, d), existing: !!d.process })
    if (q) out.push({ dimensionId: d.id, stage: 'FINAL', ...toReadingValue(q, d), existing: !!d.final })
    return out
  })
  const needsReason = result !== 'KEEP' || rows.some((r) => r.existing)

  const save = useMutation({
    mutationFn: async () => {
      if (rows.length) {
        await qualityApi.deskReadings({ readings: rows.map(({ existing: _e, ...r }) => ({ ...r, pieceId: piece.id, jobCardId: setup.id })), reason: reason.trim() || undefined })
      }
      if (result !== 'KEEP') await qualityApi.deskChange({ pieceIds: [piece.id], action: result, jobCardId: result === 'MOVE' ? moveTo : setup.id, reason: reason.trim() })
    },
    onSuccess: () => { toast({ title: `${piece.serialNo} saved` }); onDone() },
    onError: (e: unknown) => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' }),
  })
  const nothing = (rows.length === 0 && result === 'KEEP') || (result === 'MOVE' && !moveTo)

  return (
    <Modal
      open onOpenChange={(o) => { if (!o) onClose() }} title={`${piece.serialNo} · setup ${setup.sequence} ${setup.name}`} size="2xl"
      footer={<>
        <Button variant="outline" onClick={onJourney}>Full history</Button>
        <Button variant="outline" onClick={onClose}>Close</Button>
        <Button onClick={() => save.mutate()} disabled={nothing || (needsReason && !reason.trim()) || save.isPending || isLoading}>{save.isPending ? 'Saving...' : 'Save'}</Button>
      </>}
    >
      {isLoading && <p className="text-sm text-muted-foreground">Loading the readings...</p>}
      {error && <p className="text-sm text-destructive">{apiMessage(error)}</p>}
      {data && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">Piece</span><StatusBadge status={data.piece.status} />
            <span className="text-muted-foreground">At this setup</span><StatusBadge status={data.setup.status} />
            {data.setup.rejectReason && <span className="text-muted-foreground">· {data.setup.rejectReason}</span>}
          </div>
          {canCorrect && (
            <div className="grid gap-3 md:grid-cols-2">
              <FormField label="Readings are saved at setup" hint="Change it to put the readings at another setup.">
                <Select value={setup.id} onValueChange={setSetupId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{setups.map((x) => <SelectItem key={x.id} value={x.id}>{x.sequence} · {x.name}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              {addable.length > 0 && (
                <FormField label="Add a dimension" hint="Any dimension of the drawing, not only this setup's.">
                  <Select value="none" onValueChange={(v) => { if (v !== 'none') setExtra((e) => [...e, v]) }}>
                    <SelectTrigger><SelectValue placeholder="Pick a dimension" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Pick a dimension</SelectItem>
                      {addable.map((d) => <SelectItem key={d.id} value={d.id}>{d.balloonNo ? `${d.balloonNo} · ` : ''}{d.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </FormField>
              )}
            </div>
          )}
          {!dims.length && <p className="text-sm text-muted-foreground">No dimension is listed for this setup. Use Add a dimension above{dimensions.length ? '' : ' (this item has none on its drawing yet: Engineering → Drawings)'}.</p>}
          {dims.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3">#</th><th className="pr-3">Dimension</th><th className="pr-3">Limits</th>
                  <th className="pr-3">Operator read</th><th className="pr-3">Operator, correct to</th><th className="pr-3">Quality read</th><th className="pr-3">Quality, measure</th><th>Now</th>
                </tr></thead>
                <tbody>
                  {dims.map((d) => {
                    const attribute = d.lower === null && d.upper === null
                    const field = (store: Record<string, string>, set: (f: (s: Record<string, string>) => Record<string, string>) => void, disabled: boolean) => attribute
                      ? <Select value={store[d.id] || 'none'} onValueChange={(v) => set((s) => ({ ...s, [d.id]: v === 'none' ? '' : v }))} disabled={disabled}>
                        <SelectTrigger className="h-8 w-24"><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="none">-</SelectItem><SelectItem value="OK">OK</SelectItem><SelectItem value="NG">NG</SelectItem></SelectContent>
                      </Select>
                      : <Input className="h-8 w-24 font-mono" inputMode="decimal" disabled={disabled} value={store[d.id] ?? ''} onChange={(e) => set((s) => ({ ...s, [d.id]: e.target.value }))} />
                    const live = (op[d.id] ?? '').trim() ? typedBadge(op[d.id], d) : (qc[d.id] ?? '').trim() ? typedBadge(qc[d.id], d) : resultBadge((d.final ?? d.process)?.result)
                    return (
                      <tr key={d.id} className="border-b last:border-0 align-top">
                        <td className="py-2 pr-3 font-mono text-xs">{d.balloonNo ?? ''}</td>
                        <td className="pr-3">{d.name}{d.unit ? <span className="text-xs text-muted-foreground"> ({d.unit})</span> : null}</td>
                        <td className="pr-3 font-mono text-xs">{limitsText(d)}</td>
                        <td className="pr-3">
                          <span className="font-mono">{readingText(d.process)}</span> {resultBadge(d.process?.result)}
                          {d.changed?.stage === 'PROCESS' && <p className="text-xs text-muted-foreground" title={`${d.changed.reason} · ${formatDateTime(d.changed.at)}`}>was {d.changed.was ?? '-'} · {d.changed.reason}</p>}
                        </td>
                        <td className="pr-3">{field(op, setOp, !canCorrect)}</td>
                        <td className="pr-3">
                          <span className="font-mono">{readingText(d.final)}</span> {resultBadge(d.final?.result)}
                          {d.changed?.stage === 'FINAL' && <p className="text-xs text-muted-foreground" title={`${d.changed.reason} · ${formatDateTime(d.changed.at)}`}>was {d.changed.was ?? '-'} · {d.changed.reason}</p>}
                        </td>
                        <td className="pr-3">{field(qc, setQc, !canCorrect)}</td>
                        <td>{live}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            {canChange && (
              <FormField label="Piece state" hint="Set OK also takes a rejection back. Rework redoes this setup and every later one.">
                <Select value={result === 'MOVE' ? 'KEEP' : result} onValueChange={(v) => { setResult(v as Result); setMoveTo('') }}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="KEEP">Leave as it is</SelectItem>
                    <SelectItem value="OK">Set OK</SelectItem>
                    <SelectItem value="REWORK">Send for rework from here</SelectItem>
                    <SelectItem value="REJECT">Reject</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
            )}
            {canChange && (
              <FormField label="Move piece to setup" hint="Forward: the setups before it are taken as OK. Back: redone from there.">
                <Select value={moveTo || 'none'} onValueChange={(v) => { setMoveTo(v === 'none' ? '' : v); setResult(v === 'none' ? 'KEEP' : 'MOVE') }}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Do not move</SelectItem>
                    {setups.filter((x) => x.id !== setup.id).map((x) => <SelectItem key={x.id} value={x.id}>{x.sequence} · {x.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
            )}
            <FormField label="Why" required={needsReason} hint={needsReason ? 'Kept with the change.' : 'Needed when a reading is changed or a result is set.'}>
              <Input maxLength={200} placeholder="e.g. operator typed 25.4 instead of 24.5" value={reason} onChange={(e) => setReason(e.target.value)} />
            </FormField>
          </div>
        </div>
      )}
    </Modal>
  )
}

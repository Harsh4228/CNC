import { useState } from 'react'
import { Plus } from 'lucide-react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { cn } from '@/lib/utils'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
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
const resultBadge = (r: string | null | undefined) =>
  r === 'OK' ? <Badge variant="success">OK</Badge> : r === 'NG' ? <Badge variant="error">NG</Badge> : <span className="text-muted-foreground">-</span>
const typedBadge = (typed: string, d: Dim) => {
  if (d.lower === null && d.upper === null) return resultBadge(typed.toUpperCase() === 'OK' ? 'OK' : typed.toUpperCase() === 'NG' ? 'NG' : null)
  return resultBadge(judge(typed, d.lower, d.upper))
}

const rawOf = (r: Reading) => (r ? (r.measured !== null ? String(r.measured) : r.text ?? '') : '')

/** A number box, or OK / NG buttons for a dimension that has no limits */
function ReadingInput({ d, value, disabled, onChange }: { d: Dim; value: string; disabled: boolean; onChange: (v: string) => void }) {
  if (d.lower === null && d.upper === null) {
    return (
      <div className="flex gap-1" role="group" aria-label={`${d.name} OK or NG`}>
        {['OK', 'NG'].map((v) => (
          <Button key={v} type="button" size="sm" disabled={disabled} variant={value.toUpperCase() === v ? (v === 'NG' ? 'destructive' : 'default') : 'outline'} className="h-8 w-12" onClick={() => onChange(value.toUpperCase() === v ? '' : v)}>{v}</Button>
        ))}
      </div>
    )
  }
  return <Input className="h-8 w-24 font-mono" inputMode="decimal" disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} />
}

/**
 * One piece, straight to its dimensions at a setup: what the operator and quality measured is filled in and can be edited
 * right there. The setup chips switch the setup the readings belong to; "Add dimension" brings in any dimension of the drawing.
 * A changed reading keeps its old value and why. The piece's state and moves are on its right-click menu.
 */
export function SetupDialog({ piece, setup: firstSetup, setups, dimensions, canCorrect, onJourney, onClose, onDone }: {
  piece: DeskPiece; setup: Setup; setups: Setup[]; dimensions: Dimension[]; onJourney: () => void; canChange?: boolean; canCorrect: boolean; onClose: () => void; onDone: () => void
}) {
  const [setupId, setSetupId] = useState(firstSetup.id)
  const setup = setups.find((x) => x.id === setupId) ?? firstSetup
  const { data, isLoading, error } = useQuery<Data>({ queryKey: ['desk-setup', piece.id, setup.id], queryFn: () => qualityApi.deskSetup(piece.id, setup.id) })
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [extra, setExtra] = useState<string[]>([])
  const [reason, setReason] = useState('')

  const listed = data?.dimensions ?? []
  const added: Dim[] = extra.filter((id) => !listed.some((d) => d.id === id)).flatMap((id) => {
    const d = dimensions.find((x) => x.id === id)
    return d ? [{ ...d, process: null, final: null, changed: null }] : []
  })
  const dims = [...listed, ...added]
  const addable = dimensions.filter((d) => !dims.some((x) => x.id === d.id))
  const keyOf = (d: Dim, stage: 'PROCESS' | 'FINAL') => `${d.id}:${stage}`
  const valueOf = (d: Dim, stage: 'PROCESS' | 'FINAL') => typed[keyOf(d, stage)] ?? rawOf(stage === 'PROCESS' ? d.process : d.final)

  // Only what was really changed or typed is sent
  const rows = dims.flatMap((d) => (['PROCESS', 'FINAL'] as const).flatMap((stage) => {
    const t = typed[keyOf(d, stage)]
    const old = stage === 'PROCESS' ? d.process : d.final
    if (t === undefined || !t.trim() || t.trim().toUpperCase() === rawOf(old).toUpperCase()) return []
    return [{ dimensionId: d.id, stage, ...toReadingValue(t, d), existing: !!old }]
  }))
  const needsReason = rows.some((r) => r.existing)

  const save = useMutation({
    mutationFn: () => qualityApi.deskReadings({ readings: rows.map(({ existing: _e, ...r }) => ({ ...r, pieceId: piece.id, jobCardId: setup.id })), reason: reason.trim() || undefined }),
    onSuccess: () => { toast({ title: `${piece.serialNo} saved` }); onDone() },
    onError: (e: unknown) => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' }),
  })

  return (
    <Modal
      open onOpenChange={(o) => { if (!o) onClose() }} title={`${piece.serialNo} · dimensions`} size="2xl"
      footer={<>
        <Button variant="outline" onClick={onJourney}>Full history</Button>
        <Button variant="outline" onClick={onClose}>Close</Button>
        {canCorrect && <Button onClick={() => save.mutate()} disabled={rows.length === 0 || (needsReason && !reason.trim()) || save.isPending || isLoading}>{save.isPending ? 'Saving...' : 'Save'}</Button>}
      </>}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Setup">
          {setups.map((x) => (
            <Button
              key={x.id} type="button" size="sm" variant={x.id === setup.id ? 'default' : 'outline'} disabled={!canCorrect && x.id !== setup.id}
              className={cn('h-8', x.id !== setup.id && x.id === firstSetup.id && 'border-primary')} onClick={() => setSetupId(x.id)}
            >{x.sequence} · {x.name}</Button>
          ))}
          {data && <span className="ml-2 flex items-center gap-2 text-sm"><StatusBadge status={data.piece.status} /><span className="text-muted-foreground">at this setup</span><StatusBadge status={data.setup.status} /></span>}
        </div>
        {data?.setup.rejectReason && <p className="text-sm text-muted-foreground">{data.setup.rejectReason}</p>}
        {isLoading && <p className="text-sm text-muted-foreground">Loading the readings...</p>}
        {error && <p className="text-sm text-destructive">{apiMessage(error)}</p>}
        {data && (
          <>
            {dims.length === 0
              ? <p className="text-sm text-muted-foreground">No dimension is listed for this setup{dimensions.length ? '. Use Add dimension.' : ' (this item has none on its drawing yet: Engineering → Drawings).'}</p>
              : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="py-2 pr-3">#</th><th className="pr-3">Dimension</th><th className="pr-3">Limits</th><th className="pr-3">Operator</th><th className="pr-3">Quality</th><th>Now</th>
                    </tr></thead>
                    <tbody>
                      {dims.map((d) => {
                        const op = valueOf(d, 'PROCESS'); const qc = valueOf(d, 'FINAL')
                        const live = qc.trim() ? typedBadge(qc, d) : op.trim() ? typedBadge(op, d) : resultBadge(null)
                        return (
                          <tr key={d.id} className="border-b last:border-0 align-top">
                            <td className="py-2 pr-3 font-mono text-xs">{d.balloonNo ?? ''}</td>
                            <td className="pr-3">{d.name}{d.unit ? <span className="text-xs text-muted-foreground"> ({d.unit})</span> : null}</td>
                            <td className="pr-3 font-mono text-xs">{limitsText(d)}</td>
                            <td className="pr-3">
                              <ReadingInput d={d} value={op} disabled={!canCorrect} onChange={(v) => setTyped((t) => ({ ...t, [keyOf(d, 'PROCESS')]: v }))} />
                              {d.changed?.stage === 'PROCESS' && <p className="text-xs text-muted-foreground" title={`${d.changed.reason} · ${formatDateTime(d.changed.at)}`}>was {d.changed.was ?? '-'} · {d.changed.reason}</p>}
                            </td>
                            <td className="pr-3">
                              <ReadingInput d={d} value={qc} disabled={!canCorrect} onChange={(v) => setTyped((t) => ({ ...t, [keyOf(d, 'FINAL')]: v }))} />
                              {d.changed?.stage === 'FINAL' && <p className="text-xs text-muted-foreground" title={`${d.changed.reason} · ${formatDateTime(d.changed.at)}`}>was {d.changed.was ?? '-'} · {d.changed.reason}</p>}
                            </td>
                            <td>{live}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            {canCorrect && addable.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button size="sm" variant="outline"><Plus className="mr-1 h-4 w-4" />Add dimension</Button></DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {addable.map((d) => <DropdownMenuItem key={d.id} onSelect={() => setExtra((e) => [...e, d.id])}>{d.balloonNo ? `${d.balloonNo} · ` : ''}{d.name}</DropdownMenuItem>)}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {needsReason && (
              <FormField label="Why the reading is changed" required hint="Kept with the change, and the old value stays in the piece's history.">
                <Input maxLength={200} placeholder="e.g. operator typed 25.4 instead of 24.5" value={reason} onChange={(e) => setReason(e.target.value)} />
              </FormField>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

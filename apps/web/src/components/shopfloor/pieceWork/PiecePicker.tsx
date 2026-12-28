// Piece picker and the small stat tile of the piece panel.
import { useEffect, useState } from 'react'
import { ArrowRight, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/shared/Modal'
import { cn } from '@/lib/utils'
import type { JobPiece } from '@/types'
import { STATE_DOT, STATE_LABEL, WORKABLE, workOrder } from '../PieceWorkPanel'

/** Choose the piece: suggested next one, type its number, or pick from the list. */
export function PiecePicker({ open, onOpenChange, pieces, lots, selectedId, onChoose }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  pieces: JobPiece[]
  lots: { id: string; lotNo: string }[]
  selectedId: string | null
  onChoose: (p: JobPiece, startLoading: boolean) => void
}) {
  const [lotId, setLotId] = useState<string>('')
  const [typed, setTyped] = useState('')
  const [showBlocked, setShowBlocked] = useState(false)
  useEffect(() => { if (open) { setTyped(''); setLotId(lots.length === 1 ? lots[0].id : ''); setShowBlocked(false) } }, [open, lots])

  const inLot = pieces.filter((p) => !lotId || p.lotId === lotId)
  const workable = inLot.filter((p) => WORKABLE.includes(p.state)).sort(workOrder)
  const continuing = workable.filter((p) => p.state !== 'AVAILABLE')
  const ready = workable.filter((p) => p.state === 'AVAILABLE')
  const blocked = inLot.filter((p) => !WORKABLE.includes(p.state))
  const next = workable.find((p) => p.id !== selectedId) ?? null
  const lotNo = (id: string) => lots.find((l) => l.id === id)?.lotNo ?? ''

  const typedPiece = typed ? inLot.find((p) => p.pieceNo === Number(typed)) : undefined
  const typedProblem = typed && !typedPiece ? `No piece ${typed}${lotId ? ' in this batch' : ''}`
    : typedPiece && !WORKABLE.includes(typedPiece.state) ? `Piece ${typed}: ${STATE_LABEL[typedPiece.state].toLowerCase()}` : ''

  const row = (p: JobPiece) => (
    <button key={p.id} type="button" onClick={() => onChoose(p, true)}
      className={cn('flex w-full items-center justify-between gap-3 rounded-lg border px-4 py-3 text-left hover:border-primary hover:bg-primary/5',
        p.id === selectedId && 'border-primary bg-primary/5')}>
      <span className="flex items-center gap-3">
        <span className={cn('h-3 w-3 rounded-full', STATE_DOT[p.state])} />
        <span className="text-2xl font-bold tabular-nums">{p.pieceNo}</span>
        <span className="font-mono text-xs text-muted-foreground">{p.serialNo}</span>
      </span>
      <span className="flex items-center gap-2 text-sm text-muted-foreground">{STATE_LABEL[p.state]}<ArrowRight className="h-4 w-4" /></span>
    </button>
  )

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Which piece are you working on?" size="md">
      <div className="max-h-[70vh] space-y-4 overflow-y-auto pr-1">
        {lots.length > 1 && (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setLotId('')} className={cn('rounded-full border px-3 py-1.5 text-sm', !lotId && 'border-primary bg-primary/10 font-semibold')}>All pieces</button>
            {lots.map((l) => (
              <button key={l.id} type="button" onClick={() => setLotId(l.id)}
                className={cn('rounded-full border px-3 py-1.5 font-mono text-sm', lotId === l.id && 'border-primary bg-primary/10 font-semibold')}>{l.lotNo}</button>
            ))}
          </div>
        )}

        {next && (
          <Button className="h-16 w-full text-lg" onClick={() => onChoose(next, true)}>
            <Play className="mr-2 h-5 w-5" />Next: piece {next.pieceNo}{lots.length > 1 ? ` (${lotNo(next.lotId)})` : ''} — start loading
          </Button>
        )}

        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (typedPiece && !typedProblem) onChoose(typedPiece, true) }}>
          <Input inputMode="numeric" pattern="[0-9]*" placeholder="Type piece number" value={typed}
            onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))} className="h-14 text-xl" aria-label="Piece number" />
          <Button type="submit" className="h-14 px-6" disabled={!typedPiece || !!typedProblem}>Go</Button>
        </form>
        {typedProblem && <p className="-mt-2 text-sm text-destructive">{typedProblem}</p>}

        {continuing.length > 0 && (
          <section className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Continue — started or rework</p>
            {continuing.map(row)}
          </section>
        )}
        <section className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Ready ({ready.length})</p>
          {ready.length ? ready.slice(0, 60).map(row) : <p className="text-sm text-muted-foreground">No ready pieces.</p>}
          {ready.length > 60 && <p className="text-xs text-muted-foreground">+{ready.length - 60} more — type the piece number above.</p>}
        </section>
        {blocked.length > 0 && (
          <section className="space-y-2">
            <button type="button" className="text-xs font-semibold uppercase tracking-widest text-muted-foreground" onClick={() => setShowBlocked((v) => !v)}>
              Not available here ({blocked.length}) {showBlocked ? '▲' : '▼'}
            </button>
            {showBlocked && (
              <ul className="space-y-1 text-sm text-muted-foreground">
                {blocked.map((p) => (
                  <li key={p.id} className="flex items-center gap-2"><span className={cn('h-2.5 w-2.5 rounded-full', STATE_DOT[p.state])} />
                    Piece {p.pieceNo} · {STATE_LABEL[p.state]}</li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </Modal>
  )
}

export function Stat({ label, value, plan }: { label: string; value: string; plan?: string }) {
  return (
    <div className="rounded-lg border bg-muted/50 p-2.5">
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="font-semibold tabular-nums">{value}</p>
      {plan && <p className="text-xs text-muted-foreground">plan {plan}</p>}
    </div>
  )
}

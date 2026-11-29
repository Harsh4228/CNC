// "+1": which pieces are done — every piece of the job as a numbered card. Tap the ones finished now (one or
// several), then Done: they are recorded OK. Pieces already done show green; pieces not reached yet show grey.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useHotkeys } from '@/hooks/useHotkeys'
import { X, Check } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import type { TaskPiece } from '@/types/production'
import { usePieceClaims } from './pieceClaims'

const CAN_DO: TaskPiece['state'][] = ['READY', 'IN_PROCESS', 'REWORK']

export function PiecesDoneDialog({ open, onOpenChange, pieces, pending, onSave, onReject, taskId }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Every piece of the task */
  pieces: TaskPiece[]
  pending?: boolean
  /** The pieces picked as done */
  onSave: (pieceIds: string[]) => void
  /** The picked pieces are bad: asks the reason, then rejects them */
  onReject?: (pieceIds: string[]) => void
  /** For the live "in use by …" of pieces other operators have open */
  taskId?: string
}) {
  const busy = usePieceClaims(taskId ?? '', open && !!taskId)
  const list = useMemo(() => [...pieces].sort((a, b) => a.pieceNo - b.pieceNo), [pieces])
  const doable = (p: TaskPiece) => CAN_DO.includes(p.state) && !p.lockedReason && !busy[p.id]
  const [picked, setPicked] = useState<Set<string>>(new Set())
  // Opens with the next piece to make already picked (the one in process, else the lowest ready one)
  useEffect(() => {
    if (!open) return
    const next = list.find((p) => p.state === 'IN_PROCESS' && doable(p)) ?? list.find(doable)
    setPicked(new Set(next ? [next.id] : []))
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  // Keyboard: digits pick the piece with that number (typed within a moment: 1, 2 → piece 12), A = all, Enter = Done
  const typed = useRef<{ text: string; at: number }>({ text: '', at: 0 })
  useHotkeys({
    ...Object.fromEntries('0123456789'.split('').map((d) => [d, () => {
      const now = Date.now()
      const text = now - typed.current.at < 900 ? typed.current.text + d : d
      typed.current = { text, at: now }
      const p = list.find((x) => String(x.pieceNo) === text)
      if (p && doable(p)) setPicked((s) => new Set(s).add(p.id))
    }])),
    a: () => setPicked(new Set(list.filter(doable).map((p) => p.id))),
    enter: () => { if (picked.size && !pending) onSave([...picked]) },
  }, open)
  const left = list.filter(doable).length
  const nos = list.filter((p) => picked.has(p.id)).map((p) => p.pieceNo)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[96dvh] max-w-2xl flex-col gap-0 overflow-hidden p-0">
        <DialogTitle className="flex items-baseline justify-between gap-2 border-b px-4 py-3 text-lg font-bold">
          Which pieces are done?
          <span className="text-sm font-normal text-muted-foreground">{left} left to make<span className="ml-2 hidden text-xs md:inline">· type a number · A all · Enter done</span></span>
        </DialogTitle>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(4.25rem,1fr))] gap-2">
            {list.map((p) => {
              const can = doable(p)
              const on = picked.has(p.id)
              const done = p.state === 'OK'
              const bad = p.state === 'REJECTED' || p.state === 'REJECTED_EARLIER'
              return (
                <button key={p.id} type="button" disabled={!can} onClick={() => toggle(p.id)}
                  title={`${p.serialNo}${busy[p.id] ? ` — in use by ${busy[p.id]}` : can ? '' : done ? ' — done' : bad ? ' — rejected' : ' — not ready yet'}`}
                  className={cn('relative flex h-16 flex-col items-center justify-center rounded-xl border-2 font-black tabular-nums transition-all active:scale-95 disabled:cursor-not-allowed',
                    on ? 'border-emerald-600 bg-emerald-600 text-white shadow-md'
                      : can ? (p.state === 'REWORK' ? 'border-amber-400 bg-amber-50 text-amber-900' : p.state === 'IN_PROCESS' ? 'border-sky-400 bg-sky-50 text-sky-900' : 'border-border bg-background text-foreground hover:border-emerald-400')
                        : done ? 'border-emerald-200 bg-emerald-50 text-emerald-700/70'
                          : bad ? 'border-red-200 bg-red-50 text-red-400 line-through'
                            : 'border-dashed border-border bg-muted/40 text-muted-foreground/50')}>
                  <span className="text-2xl leading-none">{p.pieceNo}</span>
                  <span className="mt-1 text-2xs font-semibold uppercase tracking-wide">
                    {busy[p.id] ? `🔒 ${busy[p.id].split(' ')[0]}` : on ? 'done ✓' : done ? 'OK' : bad ? 'rejected' : p.state === 'IN_PROCESS' ? 'on machine' : p.state === 'REWORK' ? 'rework' : can ? '' : 'waiting'}
                  </span>
                  {done && <Check className="absolute right-1 top-1 h-3.5 w-3.5" />}
                </button>
              )
            })}
          </div>
          {!list.length && <p className="py-8 text-center text-muted-foreground">No pieces in this job.</p>}
        </div>
        {/* Always visible at the bottom */}
        <div className={cn('grid shrink-0 gap-2 border-t bg-muted/30 p-3', onReject ? 'grid-cols-[1fr_1fr_2fr]' : 'grid-cols-[1fr_2fr]')}>
          <button type="button" onClick={() => onOpenChange(false)}
            className="h-14 rounded-xl border bg-background text-base font-bold text-muted-foreground active:scale-[0.99]">Cancel</button>
          {onReject && (
            <button type="button" disabled={!picked.size || pending} onClick={() => onReject([...picked])}
              className="flex h-14 items-center justify-center gap-1.5 rounded-xl border-2 border-red-500 bg-background text-base font-bold text-red-700 active:scale-[0.99] disabled:opacity-40">
              <X className="h-5 w-5" />Reject
            </button>
          )}
          <button type="button" disabled={!picked.size || pending} onClick={() => onSave([...picked])}
            className="flex h-14 flex-col items-center justify-center rounded-xl bg-emerald-600 font-black text-white shadow active:scale-[0.99] disabled:opacity-40">
            <span className="flex items-center gap-1.5 text-lg leading-none"><Check className="h-5 w-5" />{pending ? 'Saving…' : 'Done'}</span>
            <span className="mt-0.5 max-w-full truncate px-2 text-xs font-semibold opacity-90">
              {nos.length ? `Piece${nos.length === 1 ? '' : 's'} ${nos.join(', ')} OK` : 'Tap the pieces done'}
            </span>
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

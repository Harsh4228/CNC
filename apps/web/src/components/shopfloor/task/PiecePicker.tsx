import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Info, Lock, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { TaskPiece, TaskPieceState } from '@/types/production'
import { PIECE_STATE_LABEL, SELECTABLE } from './taskUi'

/** Seat colours — like a bus seat map: white = free to pick, filled = selected, light green / red = done, faded = not available */
const SEAT: Record<TaskPieceState, string> = {
  READY: 'border-slate-300 bg-white text-slate-900 hover:border-primary hover:bg-primary/5',
  IN_PROCESS: 'border-sky-400 bg-sky-50 text-sky-800 hover:border-primary',
  REWORK: 'border-amber-400 bg-amber-50 text-amber-800 hover:border-primary',
  OK: 'border-emerald-300 bg-emerald-100 text-emerald-800',
  REJECTED: 'border-red-300 bg-red-100 text-red-700',
  REJECTED_EARLIER: 'border-red-200 bg-red-50 text-red-400 opacity-60',
  WAITING: 'border-dashed border-slate-300 bg-slate-100 text-slate-400 opacity-50 blur-[0.6px]',
  AT_VENDOR: 'border-violet-300 bg-violet-50 text-violet-500 opacity-60',
}
const SELECTED = 'border-primary bg-primary text-primary-foreground shadow-md shadow-primary/30'

/** The legend, in the order an operator reads it; only states that have pieces are shown */
const LEGEND: { label: string; states: TaskPieceState[]; swatch: string }[] = [
  { label: 'Available', states: ['READY'], swatch: 'border-slate-300 bg-white' },
  { label: 'In process', states: ['IN_PROCESS'], swatch: 'border-sky-400 bg-sky-50' },
  { label: 'Rework', states: ['REWORK'], swatch: 'border-amber-400 bg-amber-50' },
  { label: 'Done OK', states: ['OK'], swatch: 'border-emerald-300 bg-emerald-100' },
  { label: 'Rejected', states: ['REJECTED', 'REJECTED_EARLIER'], swatch: 'border-red-300 bg-red-100' },
  { label: 'Not ready yet', states: ['WAITING'], swatch: 'border-dashed border-slate-300 bg-slate-100 opacity-60' },
  { label: 'At vendor', states: ['AT_VENDOR'], swatch: 'border-violet-300 bg-violet-50 opacity-60' },
]

/** Seats shown before "Show all" */
const SEAT_LIMIT = 300
const LONG_PRESS_MS = 450

interface Props {
  pieces: TaskPiece[]
  selected: string[]
  onChange: (ids: string[]) => void
  /** Piece sent for first-off (marked) */
  firstOffPieceId?: string | null
  /** Piece the running timer is on (marked) */
  runningPieceId?: string | null
  /** One-piece flow: a tap on a free piece goes here (the screen asks start / change) instead of toggling it.
   * Without it, or with "Select many" on, taps toggle the selection. */
  onTap?: (p: TaskPiece) => void
}

/**
 * Pick the pieces to work on from a seat map of every piece in order: free pieces can be tapped,
 * done ones show light green / red, ones not ready yet are faded. Long-press a seat for its serial.
 */
export function PiecePicker({ pieces, selected, onChange, firstOffPieceId, runningPieceId, onTap }: Props) {
  const selectedSet = useMemo(() => new Set(selected), [selected])
  const sorted = useMemo(() => [...pieces].sort((a, b) => a.pieceNo - b.pieceNo), [pieces])
  const counts = useMemo(() => {
    const m = new Map<TaskPieceState, number>()
    for (const p of pieces) m.set(p.state, (m.get(p.state) ?? 0) + 1)
    return m
  }, [pieces])
  const count = (states: TaskPieceState[]) => states.reduce((n, s) => n + (counts.get(s) ?? 0), 0)
  const ready = useMemo(() => sorted.filter((p) => p.state === 'READY' && !p.lockedReason), [sorted])
  const selectable = sorted.filter((p) => SELECTABLE.includes(p.state) && !p.lockedReason)

  const [showAll, setShowAll] = useState(false)
  // "Select many": tap several pieces and record them together (big lots)
  const [many, setMany] = useState(false)
  const multi = many || !onTap
  const [info, setInfo] = useState<TaskPiece | null>(null)
  /** Legend chip tapped = show only those pieces (big lots); null = all */
  const [filter, setFilter] = useState<string | null>(null)
  const filterStates = LEGEND.find((l) => l.label === filter)?.states
  const visible = filterStates ? sorted.filter((p) => filterStates.includes(p.state)) : sorted
  const shown = showAll ? visible : visible.slice(0, SEAT_LIMIT)

  // Keep the piece in hand in view inside the scroll box (it may be far down in a big lot)
  const boxRef = useRef<HTMLDivElement>(null)
  const focusId = runningPieceId ?? (selected.length === 1 ? selected[0] : null)
  useEffect(() => {
    if (!focusId || !boxRef.current) return
    boxRef.current.querySelector<HTMLElement>(`[data-piece="${focusId}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [focusId])

  const toggle = (p: TaskPiece) => {
    if (!SELECTABLE.includes(p.state) || p.lockedReason) { setInfo(p); return }
    if (!multi) { onTap!(p); return }
    onChange(selectedSet.has(p.id) ? selected.filter((id) => id !== p.id) : [...selected, p.id])
  }

  // Long-press = show the piece's serial and state instead of selecting it
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const longPressed = useRef(false)
  const pressStart = (p: TaskPiece) => {
    longPressed.current = false
    if (pressTimer.current) clearTimeout(pressTimer.current)
    pressTimer.current = setTimeout(() => { longPressed.current = true; setInfo(p) }, LONG_PRESS_MS)
  }
  const pressEnd = () => { if (pressTimer.current) clearTimeout(pressTimer.current); pressTimer.current = null }

  const seat = (p: TaskPiece) => {
    const isSel = selectedSet.has(p.id)
    const locked = !!p.lockedReason
    const can = SELECTABLE.includes(p.state) && !locked
    return (
      <button
        key={p.id}
        data-piece={p.id}
        type="button"
        title={`Piece ${p.pieceNo} · ${p.serialNo} · ${PIECE_STATE_LABEL[p.state]}`}
        aria-pressed={can ? isSel : undefined}
        aria-label={`Piece ${p.pieceNo}, ${PIECE_STATE_LABEL[p.state]}${isSel ? ', selected' : ''}`}
        onPointerDown={() => pressStart(p)}
        onPointerUp={pressEnd}
        onPointerLeave={pressEnd}
        onPointerCancel={pressEnd}
        onContextMenu={(e) => { e.preventDefault(); setInfo(p) }}
        onClick={() => { if (longPressed.current) { longPressed.current = false; return } toggle(p) }}
        className={cn(
          // Seat shape: rounded back on top, a cushion line at the bottom
          'relative flex h-14 select-none flex-col items-center justify-center rounded-b-md rounded-t-2xl border-2 pb-1 text-lg font-bold tabular-nums transition-all',
          can ? 'active:scale-95' : 'cursor-default',
          isSel ? SELECTED : locked ? 'border-dashed border-slate-300 bg-slate-100 text-slate-400' : SEAT[p.state],
        )}
      >
        {p.pieceNo}
        <span className={cn('absolute inset-x-2 bottom-1 h-1 rounded-full', isSel ? 'bg-white/50' : 'bg-current opacity-20')} />
        {isSel && <Check className="absolute right-1 top-1 h-3.5 w-3.5" strokeWidth={3} />}
        {!isSel && p.state === 'OK' && <Check className="absolute right-1 top-1 h-3.5 w-3.5 text-emerald-600" strokeWidth={3} />}
        {!isSel && (p.state === 'REJECTED' || p.state === 'REJECTED_EARLIER') && <X className="absolute right-1 top-1 h-3.5 w-3.5 text-red-500" strokeWidth={3} />}
        {locked && <Lock className="absolute -right-1.5 -top-1.5 h-4 w-4 rounded-full bg-white p-0.5 text-slate-500 ring-1 ring-slate-300" />}
        {p.inTrial && !locked && p.id !== firstOffPieceId && (
          <span className="absolute -right-1.5 -top-1.5 rounded-full bg-blue-600 px-1 text-[9px] font-bold leading-4 text-white">1st</span>
        )}
        {p.id === firstOffPieceId && (
          <span className="absolute -left-1.5 -top-1.5 rounded-full bg-blue-600 px-1 text-[9px] font-bold leading-4 text-white">1st</span>
        )}
        {p.id === runningPieceId && (
          <span className="absolute -bottom-1 left-1/2 h-2.5 w-2.5 -translate-x-1/2 animate-pulse rounded-full bg-emerald-500 ring-2 ring-white" />
        )}
      </button>
    )
  }

  const chip = '!min-h-0 flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-sm transition-colors'
  const small = '!min-h-0 h-8 px-3 text-sm'
  return (
    <div className="space-y-2">
      {/* Legend = filters (tap to show only those) + selection tools — one slim row */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={() => setFilter(null)}
          className={cn(chip, !filter ? 'border-primary bg-primary text-primary-foreground' : 'bg-white text-muted-foreground hover:bg-slate-50')}>
          All <b className="tabular-nums">{pieces.length}</b>
        </button>
        {LEGEND.map((l) => {
          const n = count(l.states)
          if (!n) return null
          const on = filter === l.label
          return (
            <button key={l.label} type="button" onClick={() => setFilter(on ? null : l.label)}
              className={cn(chip, on ? 'border-primary bg-primary/10 text-primary' : 'bg-white text-muted-foreground hover:bg-slate-50')}>
              <span className={cn('h-3 w-3 rounded-t-[5px] rounded-b-sm border-2', l.swatch)} />
              {l.label} <b className="tabular-nums text-foreground">{n}</b>
            </button>
          )
        })}
        <div className="ml-auto flex items-center gap-1.5">
          {selected.length > 0 && <span className="text-sm font-semibold text-primary">{selected.length} selected</span>}
          {multi && ready.length > 0 && (
            <Button type="button" variant="outline" size="sm" className={small}
              onClick={() => onChange([...new Set([...selected, ...ready.map((p) => p.id)])])}>
              All available ({ready.length})
            </Button>
          )}
          {selected.length > 0 && multi && (
            <Button type="button" variant="ghost" size="sm" className={small} onClick={() => onChange([])}>Clear</Button>
          )}
          {onTap && (
            <Button type="button" variant={many ? 'default' : 'outline'} size="sm" className={small}
              onClick={() => { setMany(!many); onChange([]) }}>
              {many ? 'Done selecting' : 'Select many'}
            </Button>
          )}
        </div>
      </div>

      {selectable.length === 0 && pieces.length > 0 && (
        <p className="text-sm text-muted-foreground">No piece can be worked on right now{count(['WAITING']) > 0 ? ' — the rest are still at the previous operation' : ''}.</p>
      )}

      {/* Long-press info */}
      {info && (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-950">
          <p className="flex items-start gap-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              <b>Piece {info.pieceNo}</b> · <span className="font-mono">{info.serialNo}</span> · {PIECE_STATE_LABEL[info.state]}
              {info.startedAt && ` · started ${new Date(info.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
              {info.completedAt && ` · finished ${new Date(info.completedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
              {info.rejectReason && ` · ${info.rejectReason.replace(/_/g, ' ').toLowerCase()}`}
              {info.lockedReason && <span className="mt-1 block font-semibold text-amber-800">Locked: {info.lockedReason}</span>}
            </span>
          </p>
          <button type="button" className="!min-h-0 -my-1 -mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded hover:bg-blue-100" aria-label="Close" onClick={() => setInfo(null)}><X className="h-4 w-4" /></button>
        </div>
      )}

      {/* The seat map in a scroll box: about 4 rows high, the rest scrolls (lots of 100+ pieces) */}
      <div ref={boxRef} className="max-h-[17.5rem] overflow-y-auto overscroll-contain rounded-lg border bg-slate-50/60 p-2">
        {shown.length ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(3.5rem,1fr))] gap-2">
            {shown.map(seat)}
          </div>
        ) : (
          <p className="py-6 text-center text-sm text-muted-foreground">No {filter?.toLowerCase()} pieces.</p>
        )}
        {visible.length > shown.length && (
          <Button type="button" variant="ghost" size="sm" className={cn(small, 'mt-2 w-full')} onClick={() => setShowAll(true)}>Show all {visible.length} pieces</Button>
        )}
      </div>
      {shown.length > 24 && <p className="text-right text-xs text-muted-foreground">{shown.length} pieces · scroll for more</p>}
    </div>
  )
}

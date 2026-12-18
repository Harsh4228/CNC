import { useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Info, Lock, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { TaskPiece, TaskPieceState } from '@/types/production'
import { PIECE_CHIP, PIECE_STATE_LABEL, SELECTABLE } from './taskUi'

interface Group {
  key: string
  label: string
  states: TaskPieceState[]
  dot: string
  selectable: boolean
  /** Open when the screen opens */
  open: (count: number) => boolean
  hint?: string
}

const GROUPS: Group[] = [
  { key: 'ready', label: 'Ready to work', states: ['READY'], dot: 'bg-card border-2 border-foreground', selectable: true, open: () => true, hint: 'done at the previous operation — can be worked on' },
  { key: 'inprocess', label: 'In process', states: ['IN_PROCESS'], dot: 'bg-sky-500', selectable: true, open: () => true },
  { key: 'rework', label: 'Rework', states: ['REWORK'], dot: 'bg-amber-500', selectable: true, open: () => true },
  { key: 'waiting', label: 'Waiting', states: ['WAITING'], dot: 'bg-slate-300', selectable: false, open: (n) => n <= 60, hint: 'not done at the previous operation yet' },
  { key: 'atvendor', label: 'At vendor', states: ['AT_VENDOR'], dot: 'bg-violet-500', selectable: false, open: () => false },
  { key: 'ok', label: 'Done OK', states: ['OK'], dot: 'bg-emerald-500', selectable: false, open: () => false },
  { key: 'rejected', label: 'Rejected', states: ['REJECTED', 'REJECTED_EARLIER'], dot: 'bg-red-500', selectable: false, open: () => false },
]

/** Chips shown per group before "Show all" */
const CHIP_LIMIT = 200
const LONG_PRESS_MS = 450

interface Props {
  pieces: TaskPiece[]
  selected: string[]
  onChange: (ids: string[]) => void
  /** Piece sent for first-off (marked) */
  firstOffPieceId?: string | null
  /** Piece the running timer is on (marked) */
  runningPieceId?: string | null
}

/**
 * Pick the pieces to work on: groups Ready / In process / Rework / Waiting / Done / Rejected, tap chips to select.
 * Long-press a chip for its serial.
 */
export function PiecePicker({ pieces, selected, onChange, firstOffPieceId, runningPieceId }: Props) {
  const selectedSet = useMemo(() => new Set(selected), [selected])
  const byState = useMemo(() => {
    const m = new Map<TaskPieceState, TaskPiece[]>()
    for (const p of [...pieces].sort((a, b) => a.pieceNo - b.pieceNo)) {
      const list = m.get(p.state) ?? []
      list.push(p)
      m.set(p.state, list)
    }
    return m
  }, [pieces])
  const of = (states: TaskPieceState[]) => states.flatMap((s) => byState.get(s) ?? [])
  const selectable = useMemo(() => pieces.filter((p) => SELECTABLE.includes(p.state)).sort((a, b) => a.pieceNo - b.pieceNo), [pieces])

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})
  const [showAll, setShowAll] = useState<Record<string, boolean>>({})
  const [info, setInfo] = useState<TaskPiece | null>(null)

  const toggle = (p: TaskPiece) => {
    if (!SELECTABLE.includes(p.state) || p.lockedReason) { setInfo(p); return }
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

  const chip = (p: TaskPiece) => {
    const isSel = selectedSet.has(p.id)
    const locked = !!p.lockedReason
    const can = SELECTABLE.includes(p.state) && !locked
    return (
      <button
        key={p.id}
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
          'relative h-12 min-w-[3rem] select-none rounded-lg border-2 px-2 text-lg font-bold tabular-nums transition-transform active:scale-95',
          isSel ? 'border-primary bg-primary text-primary-foreground ring-2 ring-primary ring-offset-2' : PIECE_CHIP[p.state],
          locked && 'border-dashed border-border bg-muted text-muted-foreground',
          !can && 'cursor-default',
        )}
      >
        {p.pieceNo}
        {locked && <Lock className="absolute -right-1.5 -top-1.5 h-4 w-4 rounded-full bg-card p-0.5 text-muted-foreground ring-1 ring-border" />}
        {p.inTrial && !locked && p.id !== firstOffPieceId && (
          <span className="absolute -right-1.5 -top-1.5 rounded-full bg-blue-600 px-1 text-2xs font-bold leading-4 text-white">1st</span>
        )}
        {p.id === firstOffPieceId && !p.inTrial && (
          <span className="absolute -right-1.5 -top-1.5 rounded-full bg-blue-600 px-1 text-2xs font-bold leading-4 text-white">1st</span>
        )}
        {p.id === runningPieceId && (
          <span className="absolute -bottom-1 left-1/2 h-2 w-2 -translate-x-1/2 animate-pulse rounded-full bg-emerald-500 ring-2 ring-white" />
        )}
      </button>
    )
  }

  return (
    <div className="space-y-4">
      {selectable.length === 0 && pieces.length > 0 && (
        <p className="text-sm text-muted-foreground">No piece can be worked on right now{(byState.get('WAITING')?.length ?? 0) > 0 ? ' — the rest are still at the previous operation' : ''}.</p>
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
          <button type="button" className="-my-1.5 -mr-2 flex h-10 w-10 shrink-0 items-center justify-center rounded hover:bg-blue-100" aria-label="Close" onClick={() => setInfo(null)}><X className="h-4 w-4" /></button>
        </div>
      )}

      {/* Groups */}
      {GROUPS.map((g) => {
        const list = of(g.states)
        if (!list.length && !g.selectable) return null
        if (!list.length && g.key !== 'ready') return null
        const open = openGroups[g.key] ?? g.open(list.length)
        const shown = showAll[g.key] ? list : list.slice(0, CHIP_LIMIT)
        const selInGroup = g.selectable ? list.filter((p) => selectedSet.has(p.id)).length : 0
        return (
          <section key={g.key} className="space-y-2">
            <button type="button" className="flex w-full items-center gap-2 text-left" onClick={() => setOpenGroups((s) => ({ ...s, [g.key]: !open }))}>
              <span className={cn('h-3.5 w-3.5 rounded-full', g.dot)} />
              <span className="text-sm font-bold uppercase tracking-wider">{g.label}</span>
              <span className="rounded-full bg-muted px-2 text-sm font-semibold tabular-nums">{list.length}</span>
              {selInGroup > 0 && <span className="text-sm font-semibold text-primary">{selInGroup} selected</span>}
              {g.hint && <span className="hidden text-xs text-muted-foreground sm:inline">— {g.hint}</span>}
              <span className="ml-auto text-muted-foreground">{open ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}</span>
            </button>
            {open && (
              list.length ? (
                <>
                  <div className="flex flex-wrap gap-2">{shown.map(chip)}</div>
                  {list.length > shown.length && (
                    <Button type="button" variant="ghost" className="h-12" onClick={() => setShowAll((s) => ({ ...s, [g.key]: true }))}>
                      Show all {list.length}
                    </Button>
                  )}
                </>
              ) : (
                <p className="text-sm text-muted-foreground">No ready pieces{(byState.get('WAITING')?.length ?? 0) > 0 ? ' yet — waiting for the previous operation' : ''}.</p>
              )
            )}
          </section>
        )
      })}
    </div>
  )
}

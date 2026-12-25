// A movable window over the page (e.g. Getting started): drag it by its title bar, resize it from any edge or corner, maximise it to
// the screen and back. Position and size are remembered on this browser (storageKey). ✕, Esc or a click outside
// closes it — the outside click only closes (a transparent layer catches it), it does not also press what is under it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type PointerEvent as RPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Maximize2, Minimize2, X } from 'lucide-react'
import { cn } from '@/lib/utils'

interface Box { x: number; y: number; w: number; h: number }
type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

const MIN_W = 320
const MIN_H = 240
/** Part of the title bar that always stays on the screen, so the window can be grabbed again */
const KEEP = 48

const viewport = () => ({ vw: window.innerWidth, vh: window.innerHeight })

/** Size within the screen, and enough of the window left on it to grab */
const clamp = (b: Box): Box => {
  const { vw, vh } = viewport()
  const w = Math.min(Math.max(b.w, Math.min(MIN_W, vw)), vw)
  const h = Math.min(Math.max(b.h, Math.min(MIN_H, vh)), vh)
  const x = Math.min(Math.max(b.x, KEEP - w), vw - KEEP)
  const y = Math.min(Math.max(b.y, 0), vh - KEEP)
  return { x, y, w, h }
}

const load = (key: string): Box | null => {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null')
    return v && [v.x, v.y, v.w, v.h].every((n: unknown) => typeof n === 'number' && Number.isFinite(n)) ? v : null
  } catch { return null }
}
const save = (key: string, b: Box) => { try { localStorage.setItem(key, JSON.stringify(b)) } catch { /* private window: not remembered */ } }

/** Grab areas along the edges (10 px) and at the corners (16 px), inside the window's border */
const HANDLES: { edge: Edge; className: string }[] = [
  { edge: 'n', className: 'top-0 left-4 right-4 h-2.5 cursor-ns-resize' },
  { edge: 's', className: 'bottom-0 left-4 right-4 h-2.5 cursor-ns-resize' },
  { edge: 'e', className: 'right-0 top-4 bottom-4 w-2.5 cursor-ew-resize' },
  { edge: 'w', className: 'left-0 top-4 bottom-4 w-2.5 cursor-ew-resize' },
  { edge: 'ne', className: 'right-0 top-0 h-4 w-4 cursor-nesw-resize' },
  { edge: 'sw', className: 'left-0 bottom-0 h-4 w-4 cursor-nesw-resize' },
  { edge: 'nw', className: 'left-0 top-0 h-4 w-4 cursor-nwse-resize' },
  { edge: 'se', className: 'right-0 bottom-0 h-4 w-4 cursor-nwse-resize' },
]

export function MovableWindow({ open, onClose, title, headerExtra, children, storageKey, defaultBox }: {
  open: boolean
  onClose: () => void
  title: ReactNode
  /** Under the title, inside the fixed header (e.g. tabs) */
  headerExtra?: ReactNode
  children: ReactNode
  /** Remembers position and size on this browser */
  storageKey: string
  /** First position / size, from the screen size */
  defaultBox: () => Box
}) {
  const [box, setBoxState] = useState<Box | null>(null)
  // The latest box, for saving on release (a fast release can come before the last move has re-rendered)
  const latest = useRef<Box | null>(null)
  const setBox = useCallback((next: Box | null) => {
    latest.current = next
    setBoxState(next)
  }, [])
  const [maximised, setMaximised] = useState(false)
  const win = useRef<HTMLDivElement>(null)
  const drag = useRef<{ mode: 'move' | Edge; startX: number; startY: number; start: Box } | null>(null)

  // Opened: where it was last time, else the default; always on the screen
  useLayoutEffect(() => {
    if (open) setBox(clamp(load(storageKey) ?? defaultBox()))
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  // The browser window got smaller: keep the window on the screen
  useEffect(() => {
    if (!open) return
    const onResize = () => { if (latest.current) setBox(clamp(latest.current)) }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [open, setBox])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    win.current?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const start = useCallback((mode: 'move' | Edge) => (e: RPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !box || maximised) return
    // Buttons in the title bar keep working
    if (mode === 'move' && (e.target as HTMLElement).closest('button')) return
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { mode, startX: e.clientX, startY: e.clientY, start: box }
  }, [box, maximised])

  const onMove = (e: RPointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    const s = d.start
    if (d.mode === 'move') { setBox(clamp({ ...s, x: s.x + dx, y: s.y + dy })); return }
    let { x, y, w, h } = s
    if (d.mode.includes('e')) w = s.w + dx
    if (d.mode.includes('s')) h = s.h + dy
    if (d.mode.includes('w')) { w = Math.max(MIN_W, s.w - dx); x = s.x + s.w - w }
    if (d.mode.includes('n')) { h = Math.max(MIN_H, s.h - dy); y = s.y + s.h - h }
    setBox(clamp({ x, y, w, h }))
  }

  const end = (e: RPointerEvent<HTMLElement>) => {
    if (!drag.current) return
    drag.current = null
    ;(e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId)
    if (latest.current) save(storageKey, latest.current)
  }

  if (!open || !box) return null
  const { vw, vh } = viewport()
  const shown = maximised ? { x: 0, y: 0, w: vw, h: vh } : box

  return createPortal(
    <>
      {/* A click outside only closes the window */}
      <div className="fixed inset-0 z-[44]" onPointerDown={onClose} aria-hidden />
      <div
        ref={win}
        role="dialog"
        aria-modal="false"
        tabIndex={-1}
        style={{ left: shown.x, top: shown.y, width: shown.w, height: shown.h }}
        className={cn('fixed z-[45] flex flex-col overflow-hidden border bg-popover text-popover-foreground shadow-2xl outline-none',
          maximised ? 'rounded-none' : 'rounded-lg')}
      >
        <div
          onPointerDown={start('move')} onPointerMove={onMove} onPointerUp={end} onPointerCancel={end}
          onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest('button')) setMaximised(m => !m) }}
          className={cn('shrink-0 select-none border-b bg-muted/40 px-3 pt-2', !maximised && 'cursor-move')}
          title={maximised ? undefined : 'Drag to move · double-click to fill the screen'}
        >
          <div className="flex items-center justify-between gap-2 pb-2">
            <div className="min-w-0 truncate font-semibold">{title}</div>
            <div className="flex shrink-0 items-center gap-0.5">
              <button type="button" onClick={() => setMaximised(m => !m)} aria-label={maximised ? 'Restore size' : 'Fill the screen'}
                title={maximised ? 'Restore size' : 'Fill the screen'}
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
                {maximised ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
              <button type="button" onClick={onClose} aria-label="Close" title="Close"
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          {headerExtra}
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">{children}</div>

        {/* Edges and corners: pull to resize */}
        {!maximised && HANDLES.map(({ edge, className }) => (
          <div key={edge} className={cn('absolute z-10', className)} aria-hidden
            onPointerDown={start(edge)} onPointerMove={onMove} onPointerUp={end} onPointerCancel={end} />
        ))}
        {!maximised && (
          <svg viewBox="0 0 10 10" className="pointer-events-none absolute bottom-0.5 right-0.5 h-2.5 w-2.5 text-muted-foreground/60" aria-hidden>
            <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.2" />
          </svg>
        )}
      </div>
    </>,
    document.body,
  )
}

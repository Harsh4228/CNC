// A round floating button the person can drag anywhere on the screen (mouse, finger or pen). A tap still clicks;
// a drag of more than a few pixels only moves it. The place is kept on this device (per `storageKey`), and the
// button is pulled back inside the window when the window gets smaller.
import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

const SIZE = 48
const MARGIN = 8
const DRAG_PX = 5

type Pos = { x: number; y: number }

const clamp = (p: Pos): Pos => ({
  x: Math.min(Math.max(MARGIN, p.x), Math.max(MARGIN, window.innerWidth - SIZE - MARGIN)),
  y: Math.min(Math.max(MARGIN, p.y), Math.max(MARGIN, window.innerHeight - SIZE - MARGIN)),
})
const home = (): Pos => clamp({ x: window.innerWidth - SIZE - 24, y: window.innerHeight - SIZE - 24 })
const load = (key: string): Pos | null => {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null')
    return v && Number.isFinite(v.x) && Number.isFinite(v.y) ? clamp(v) : null
  } catch { return null }
}

export function DraggableFab({ storageKey, className, onClick, children, ...rest }: {
  /** Where the place is kept, e.g. 'fab:item-drawing' */
  storageKey: string
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'style'>) {
  const [pos, setPos] = useState<Pos>(() => load(storageKey) ?? home())
  const drag = useRef<{ dx: number; dy: number; sx: number; sy: number; moved: boolean } | null>(null)
  const justDragged = useRef(false)

  useEffect(() => {
    const fit = () => setPos(p => clamp(p))
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  const down = (e: React.PointerEvent<HTMLButtonElement>) => {
    drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y, sx: e.clientX, sy: e.clientY, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const move = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d) return
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < DRAG_PX) return
    d.moved = true
    setPos(clamp({ x: e.clientX - d.dx, y: e.clientY - d.dy }))
  }
  const up = useCallback(() => {
    const d = drag.current
    drag.current = null
    if (!d?.moved) return
    justDragged.current = true
    window.setTimeout(() => { justDragged.current = false }, 0)
    setPos(p => { try { localStorage.setItem(storageKey, JSON.stringify(p)) } catch { /* not kept */ } return p })
  }, [storageKey])

  return (
    <button type="button" {...rest}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onClick={(e) => { if (justDragged.current) { e.preventDefault(); return } onClick?.(e) }}
      style={{ left: pos.x, top: pos.y, width: SIZE, height: SIZE, touchAction: 'none' }}
      className={cn('fixed z-20 grid cursor-grab place-items-center rounded-full shadow-lg ring-1 ring-black/5 active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}>
      {children}
    </button>
  )
}

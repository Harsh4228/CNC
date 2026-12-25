// A small window over the page that stays open while you work beside it (e.g. the drawing next to the dimension
// table): drag it by its title bar, resize it from the corner or with Small / Medium / Large. Position and size are
// remembered per window on this device.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Maximize2, Minus, Square, X } from 'lucide-react'

type Box = { x: number; y: number; w: number; h: number }

const PRESETS: { label: string; title: string; icon: ReactNode; box: () => Box }[] = [
  { label: 'S', title: 'Small', icon: <Minus className="h-3.5 w-3.5" />, box: () => ({ w: 420, h: 320, x: window.innerWidth - 440, y: window.innerHeight - 340 }) },
  { label: 'M', title: 'Half the screen (right side)', icon: <Square className="h-3.5 w-3.5" />, box: () => ({ w: Math.round(window.innerWidth / 2) - 16, h: window.innerHeight - 96, x: Math.round(window.innerWidth / 2), y: 80 }) },
  { label: 'L', title: 'Large', icon: <Maximize2 className="h-3.5 w-3.5" />, box: () => ({ w: window.innerWidth - 48, h: window.innerHeight - 48, x: 24, y: 24 }) },
]

/** Keeps the window on the screen (a smaller screen than the one it was last placed on) */
const fit = (b: Box): Box => {
  const w = Math.min(Math.max(b.w, 280), window.innerWidth - 8)
  const h = Math.min(Math.max(b.h, 200), window.innerHeight - 8)
  return { w, h, x: Math.min(Math.max(b.x, 4), window.innerWidth - w - 4), y: Math.min(Math.max(b.y, 4), window.innerHeight - h - 4) }
}

const load = (key: string): Box => {
  try {
    const saved = JSON.parse(localStorage.getItem(`floating-window:${key}`) ?? 'null') as Box | null
    if (saved && [saved.x, saved.y, saved.w, saved.h].every(Number.isFinite)) return fit(saved)
  } catch { /* storage blocked: start at the default place */ }
  return fit(PRESETS[1].box())
}

export function FloatingWindow({ id, title, onClose, children, actions }: {
  /** Remembers this window's place and size (one per kind of window) */
  id: string
  title: ReactNode
  onClose: () => void
  children: ReactNode
  /** Extra buttons in the title bar */
  actions?: ReactNode
}) {
  const [box, setBox] = useState<Box>(() => load(id))
  // While dragging / resizing the content (an iframe) must not catch the mouse
  const [moving, setMoving] = useState(false)
  const start = useRef<{ px: number; py: number; b: Box; mode: 'move' | 'resize' } | null>(null)

  useEffect(() => {
    try { localStorage.setItem(`floating-window:${id}`, JSON.stringify(box)) } catch { /* not kept: fine */ }
  }, [id, box])
  useEffect(() => {
    const onResize = () => setBox(b => fit(b))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const begin = (mode: 'move' | 'resize') => (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    start.current = { px: e.clientX, py: e.clientY, b: box, mode }
    setMoving(true)
  }
  const move = (e: React.PointerEvent) => {
    const s = start.current
    if (!s) return
    const dx = e.clientX - s.px, dy = e.clientY - s.py
    setBox(fit(s.mode === 'move' ? { ...s.b, x: s.b.x + dx, y: s.b.y + dy } : { ...s.b, w: s.b.w + dx, h: s.b.h + dy }))
  }
  const end = () => { start.current = null; setMoving(false) }

  return (
    <div role="dialog" aria-label={typeof title === 'string' ? title : 'Window'}
      className="fixed z-[45] flex flex-col overflow-hidden rounded-lg border bg-background shadow-2xl"
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}>
      <div className="flex cursor-move select-none items-center gap-2 border-b bg-muted/60 px-2 py-1"
        onPointerDown={begin('move')} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
        <span className="min-w-0 flex-1 truncate text-xs font-medium">{title}</span>
        <div className="flex items-center gap-0.5" onPointerDown={e => e.stopPropagation()}>
          {actions}
          {PRESETS.map(p => (
            <button key={p.label} type="button" title={p.title} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => setBox(fit(p.box()))}>{p.icon}</button>
          ))}
          <button type="button" title="Close" className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" onClick={onClose}><X className="h-3.5 w-3.5" /></button>
        </div>
      </div>
      <div className={`relative min-h-0 flex-1 ${moving ? 'pointer-events-none' : ''}`}>{children}</div>
      {/* Resize from the bottom-right corner */}
      <div title="Drag to resize" className="absolute bottom-0 right-0 h-4 w-4 cursor-se-resize"
        style={{ background: 'linear-gradient(135deg, transparent 50%, hsl(var(--muted-foreground) / 0.5) 50%)' }}
        onPointerDown={begin('resize')} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
    </div>
  )
}

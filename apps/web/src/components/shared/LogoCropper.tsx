import { useRef, useState, useCallback, useEffect } from 'react'
import { ZoomIn, ZoomOut, RotateCcw } from 'lucide-react'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

const CROP_SIZE = 260 // visible crop area in px

interface Props {
  src: string
  onConfirm: (dataUrl: string) => void
  onCancel: () => void
}

export function LogoCropper({ src, onConfirm, onCancel }: Props) {
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const dragging = useRef(false)
  const lastPos = useRef({ x: 0, y: 0 })
  const imgRef = useRef<HTMLImageElement>(null)

  /* ── mouse drag ──────────────────────────── */
  const onMouseDown = (e: React.MouseEvent) => {
    dragging.current = true
    lastPos.current = { x: e.clientX, y: e.clientY }
    e.preventDefault()
  }

  const onMouseMove = useCallback((e: MouseEvent) => {
    if (!dragging.current) return
    const dx = e.clientX - lastPos.current.x
    const dy = e.clientY - lastPos.current.y
    lastPos.current = { x: e.clientX, y: e.clientY }
    setOffset(p => ({ x: p.x + dx, y: p.y + dy }))
  }, [])

  const onMouseUp = useCallback(() => { dragging.current = false }, [])

  /* ── touch drag / pinch ──────────────────── */
  const lastTouches = useRef<React.TouchList | null>(null)

  const onTouchStart = (e: React.TouchEvent) => {
    lastTouches.current = e.touches
  }

  const onTouchMove = (e: React.TouchEvent) => {
    if (!lastTouches.current) return
    const prev = lastTouches.current
    const curr = e.touches
    if (curr.length === 1 && prev.length === 1) {
      const dx = curr[0].clientX - prev[0].clientX
      const dy = curr[0].clientY - prev[0].clientY
      setOffset(p => ({ x: p.x + dx, y: p.y + dy }))
    } else if (curr.length === 2 && prev.length === 2) {
      const prevDist = Math.hypot(prev[0].clientX - prev[1].clientX, prev[0].clientY - prev[1].clientY)
      const currDist = Math.hypot(curr[0].clientX - curr[1].clientX, curr[0].clientY - curr[1].clientY)
      const delta = (currDist - prevDist) * 0.01
      setZoom(z => Math.min(4, Math.max(0.5, z + delta)))
    }
    lastTouches.current = curr
    e.preventDefault()
  }

  /* ── scroll to zoom ──────────────────────── */
  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault()
    setZoom(z => Math.min(4, Math.max(0.5, z - e.deltaY * 0.002)))
  }

  useEffect(() => {
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
    return () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }
  }, [onMouseMove, onMouseUp])

  /* ── canvas export ───────────────────────── */
  const handleConfirm = () => {
    const img = imgRef.current
    if (!img) return
    const OUTPUT = 512
    const canvas = document.createElement('canvas')
    canvas.width = OUTPUT
    canvas.height = OUTPUT
    const ctx = canvas.getContext('2d')!

    // Scale to match the CSS preview (objectFit:contain at zoom=1)
    const fitScale = Math.min(CROP_SIZE / img.naturalWidth, CROP_SIZE / img.naturalHeight)
    // Map CROP_SIZE preview → OUTPUT export
    const exportRatio = OUTPUT / CROP_SIZE
    const drawScale = fitScale * zoom * exportRatio

    ctx.save()
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, OUTPUT, OUTPUT)
    ctx.translate(OUTPUT / 2 + offset.x * exportRatio, OUTPUT / 2 + offset.y * exportRatio)
    ctx.scale(drawScale, drawScale)
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2)
    ctx.restore()

    onConfirm(canvas.toDataURL('image/png'))
  }

  const reset = () => { setZoom(1); setOffset({ x: 0, y: 0 }) }

  return (
    <Dialog open onOpenChange={onCancel}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Adjust Logo</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col items-center gap-4 py-1">
          {/* Crop preview */}
          <div
            className="relative overflow-hidden rounded-2xl border-2 border-primary/25 cursor-grab active:cursor-grabbing select-none bg-[#f0f0f0]"
            style={{ width: CROP_SIZE, height: CROP_SIZE }}
            onMouseDown={onMouseDown}
            onWheel={onWheel}
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
          >
            {/* Hidden img for canvas export */}
            <img ref={imgRef} src={src} alt="" className="hidden" crossOrigin="anonymous" />

            {/* Visible preview image */}
            <img
              src={src}
              alt="preview"
              draggable={false}
              className="absolute pointer-events-none"
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
                transformOrigin: 'center center',
              }}
            />

            {/* Rule-of-thirds grid */}
            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                backgroundImage: [
                  `linear-gradient(rgba(255,255,255,0.25) 1px, transparent 1px)`,
                  `linear-gradient(90deg, rgba(255,255,255,0.25) 1px, transparent 1px)`,
                ].join(','),
                backgroundSize: `${CROP_SIZE / 3}px ${CROP_SIZE / 3}px`,
              }}
            />

            {/* Corner marks */}
            {['top-0 left-0', 'top-0 right-0', 'bottom-0 left-0', 'bottom-0 right-0'].map((pos, i) => (
              <div
                key={i}
                className={`absolute ${pos} h-5 w-5 border-primary/70 pointer-events-none`}
                style={{
                  borderTopWidth:    pos.includes('top')    ? 2 : 0,
                  borderBottomWidth: pos.includes('bottom') ? 2 : 0,
                  borderLeftWidth:   pos.includes('left')   ? 2 : 0,
                  borderRightWidth:  pos.includes('right')  ? 2 : 0,
                }}
              />
            ))}
          </div>

          <p className="text-xs text-muted-foreground">Drag to reposition · Scroll or pinch to zoom</p>

          {/* Zoom controls */}
          <div className="flex w-full items-center gap-3 px-1">
            <button
              type="button"
              onClick={() => setZoom(z => Math.max(0.5, z - 0.1))}
              className="text-muted-foreground hover:text-foreground transition-colors"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <input
              type="range" min={0.5} max={4} step={0.05} value={zoom}
              onChange={e => setZoom(Number(e.target.value))}
              className="flex-1 accent-primary h-1.5 rounded cursor-pointer"
            />
            <button
              type="button"
              onClick={() => setZoom(z => Math.min(4, z + 0.1))}
              className="text-muted-foreground hover:text-foreground transition-colors"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={reset}
              className="text-muted-foreground hover:text-foreground transition-colors ml-1"
              title="Reset"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onCancel}>Cancel</Button>
          <Button onClick={handleConfirm}>Use This Photo</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

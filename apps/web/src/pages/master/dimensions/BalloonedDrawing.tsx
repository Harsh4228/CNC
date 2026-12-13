/**
 * The drawing with its balloons: one circle per dimension, numbered as in the table (1 = top left, then
 * clockwise). Click a balloon to find its row, or a row to find it here (its page is opened, the drawing moves to it
 * and the place of the dimension is marked), drag it (in Edit) to move it, "Add balloon" then click to put a new
 * one, "Download" for the ballooned drawing to send to the customer or print for inspection. What a change does is
 * the screen's business: the Dimensions tab saves at once, the Ballooning screen keeps it until Save.
 */
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronUp, CircleDot, Download, ListOrdered, Plus, ZoomIn, ZoomOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { panTo } from '@/lib/ballooning'
import { errMsg, type Dim } from './dimensionParts'

interface Spot { x: number; y: number }
export interface PageSpot extends Spot { page: number }

const spotOf = (d: Dim, side: 'balloon' | 'anchor'): Spot | null => {
  const x = side === 'balloon' ? d.balloonX : d.anchorX
  const y = side === 'balloon' ? d.balloonY : d.anchorY
  return x != null && y != null ? { x: Number(x), y: Number(y) } : null
}

/** The page with its balloons as one picture. */
async function ballooned(blob: Blob, dims: Dim[], page: number): Promise<Blob> {
  const img = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = img.width
  canvas.height = img.height
  const g = canvas.getContext('2d')!
  g.drawImage(img, 0, 0)
  const r = Math.round(img.width * 0.011)
  g.lineWidth = Math.max(2, r / 7)
  g.strokeStyle = '#dc2626'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (const d of dims) {
    const at = spotOf(d, 'balloon')
    if (d.balloonPage !== page || !at) continue
    const anchor = spotOf(d, 'anchor')
    const [x, y] = [at.x * img.width, at.y * img.height]
    if (anchor && Math.hypot(anchor.x * img.width - x, anchor.y * img.height - y) > r) {
      g.beginPath(); g.moveTo(x, y); g.lineTo(anchor.x * img.width, anchor.y * img.height); g.stroke()
    }
    g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI)
    g.fillStyle = '#ffffff'; g.fill(); g.stroke()
    const label = d.balloonNo ?? ''
    g.fillStyle = '#b91c1c'
    g.font = `bold ${Math.round(r * (label.length > 2 ? 0.85 : 1.15))}px Arial`
    g.fillText(label, x, y + r * 0.05)
  }
  return new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('Could not make the picture')), 'image/png'))
}

export function BalloonedDrawing({ pageKey, loadPage, dims, editing, selected, locate, onSelect, onMove, onAdd, onAuto, onRenumber, busy, fileName, tall }: {
  /** Which drawing (cache key of its page pictures) and how to get one */
  pageKey: string; loadPage: (page: number) => Promise<{ blob: Blob; pageCount: number }>
  dims: Dim[]; editing: boolean; selected: string | null; onSelect: (id: string) => void
  /** Goes up each time a row of the list is clicked: bring the drawing into view, also for the same row again */
  locate?: number
  onMove: (id: string, spot: PageSpot) => void | Promise<unknown>
  /** A new balloon at a clicked place */
  onAdd?: (spot: PageSpot) => void
  /** Place the balloons that are not on the drawing / number them all again */
  onAuto?: () => void; onRenumber?: () => void
  busy?: boolean; fileName: string; tall?: boolean
}) {
  const [open, setOpen] = useState(true)
  const [page, setPage] = useState(1)
  const [zoom, setZoom] = useState(1)
  /** The page picture on the screen, and the one the browser has finished drawing */
  const [image, setImage] = useState<{ url: string; page: number } | null>(null)
  const [shown, setShown] = useState<string | null>(null)
  const [drag, setDrag] = useState<{ id: string; spot: Spot } | null>(null)
  /** A dimension without a balloon, waiting for a click on the drawing */
  const [placing, setPlacing] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const sheet = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  /** Still to be brought into view (its page may have to load first) */
  const pending = useRef(false)

  const { data: picture, error, isLoading } = useQuery({
    queryKey: ['drawing-page', pageKey, page],
    queryFn: () => loadPage(page),
    enabled: open,
    staleTime: 600_000,
    retry: false,
  })
  useEffect(() => {
    if (!picture) { setImage(null); return }
    const url = URL.createObjectURL(picture.blob)
    setImage({ url, page })
    return () => URL.revokeObjectURL(url)
  }, [picture]) // eslint-disable-line react-hooks/exhaustive-deps -- a picture belongs to the page it was asked for

  const target = dims.find(d => d.id === selected)
  const targetPage = target?.balloonPage ?? null
  useEffect(() => {
    if (!targetPage) return
    pending.current = true
    setPage(targetPage)
  }, [selected, targetPage, locate])
  useEffect(() => {
    if (!locate) return
    setOpen(true)
    viewport.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [locate])
  useEffect(() => {
    const view = viewport.current
    if (!pending.current || !open || !view || !sheet.current || !target || !image) return
    if (image.page !== targetPage || shown !== image.url) return
    const at = spotOf(target, 'anchor') ?? spotOf(target, 'balloon')
    if (!at) return
    pending.current = false
    const box = sheet.current.getBoundingClientRect()
    const frame = view.getBoundingClientRect()
    const to = panTo(
      box.left - frame.left + view.scrollLeft + at.x * box.width, box.top - frame.top + view.scrollTop + at.y * box.height,
      { left: view.scrollLeft, top: view.scrollTop, width: view.clientWidth, height: view.clientHeight },
    )
    if (to) view.scrollTo(to)
  })

  const move = async (id: string, spot: Spot) => {
    try { await onMove(id, { page, ...spot }) } finally { setDrag(null) }
  }

  const unplaced = dims.filter(d => !d.balloonPage)
  const pageCount = picture?.pageCount ?? 1
  const spotAt = (e: React.PointerEvent | React.MouseEvent): Spot => {
    const box = sheet.current!.getBoundingClientRect()
    const clamp = (v: number) => Math.min(1, Math.max(0, v))
    return { x: clamp((e.clientX - box.left) / box.width), y: clamp((e.clientY - box.top) / box.height) }
  }

  const download = async () => {
    if (!picture) return
    try {
      const out = URL.createObjectURL(await ballooned(picture.blob, dims, page))
      const a = document.createElement('a')
      a.href = out
      a.download = `${fileName}-ballooned${pageCount > 1 ? `-p${page}` : ''}.png`
      a.click()
      URL.revokeObjectURL(out)
    } catch (e) {
      toast({ title: 'Not downloaded', description: errMsg(e), variant: 'destructive' })
    }
  }

  return (
    <div className="rounded-md border">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-3 py-1.5">
        <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <CircleDot className="h-3.5 w-3.5 text-red-600" />Ballooned drawing
          <span className="font-normal">{dims.length - unplaced.length}/{dims.length} on the drawing</span>
          {target && !targetPage && <span role="status" className="font-medium text-amber-700">{target.dimensionName || 'This dimension'} is not on the drawing yet</span>}
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {open && pageCount > 1 && Array.from({ length: pageCount }, (_, i) => i + 1).map(n => (
            <Button key={n} size="sm" variant={n === page ? 'secondary' : 'ghost'} className="h-6 px-2 text-xs" onClick={() => setPage(n)}>Page {n}</Button>
          ))}
          {onAdd && editing && open && (
            <Button size="sm" variant={adding ? 'default' : 'outline'} className="h-6 text-xs" onClick={() => { setAdding(v => !v); setPlacing(null) }}>
              <Plus className="mr-1 h-3 w-3" />{adding ? 'Click on the drawing…' : 'Add balloon'}
            </Button>
          )}
          {onAuto && unplaced.length > 0 && (
            <Button size="sm" variant="outline" className="h-6 text-xs" disabled={busy} onClick={onAuto}>
              <CircleDot className="mr-1 h-3 w-3" />{busy ? 'Placing…' : 'Auto balloon'}
            </Button>
          )}
          {onRenumber && editing && dims.length > 0 && (
            <Button size="sm" variant="outline" className="h-6 text-xs" disabled={busy}
              title="Number 1, 2, 3… again: clockwise from the top left"
              onClick={() => window.confirm('Number all balloons again, 1 at the top left and then clockwise? Numbers already used in reports or printed on the drawing will change.') && onRenumber()}>
              <ListOrdered className="mr-1 h-3 w-3" />Renumber
            </Button>
          )}
          {open && (
            <>
              <button type="button" title="Zoom out" className="rounded p-1 text-muted-foreground hover:bg-accent" onClick={() => setZoom(z => Math.max(0.5, z / 1.25))}><ZoomOut className="h-3.5 w-3.5" /></button>
              <button type="button" title="Zoom in" className="rounded p-1 text-muted-foreground hover:bg-accent" onClick={() => setZoom(z => Math.min(6, z * 1.25))}><ZoomIn className="h-3.5 w-3.5" /></button>
              <Button size="sm" variant="ghost" className="h-6 text-xs" disabled={!picture} onClick={download}><Download className="mr-1 h-3 w-3" />Download</Button>
            </>
          )}
          <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => setOpen(v => !v)}>
            {open ? <><ChevronUp className="mr-1 h-3 w-3" />Hide</> : <><ChevronDown className="mr-1 h-3 w-3" />Show</>}
          </Button>
        </div>
      </div>

      {open && editing && unplaced.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 border-b px-3 py-1.5 text-xs">
          <span className="text-muted-foreground">{placing ? 'Now click its place on the drawing:' : 'Not on the drawing:'}</span>
          {unplaced.map(d => (
            <button key={d.id} type="button" onClick={() => setPlacing(p => p === d.id ? null : d.id)}
              className={`rounded border px-1.5 py-0.5 font-mono ${placing === d.id ? 'border-red-600 bg-red-600 text-white' : selected === d.id ? 'border-amber-500 bg-amber-100' : 'hover:bg-accent'}`}>
              {d.balloonNo ? `${d.balloonNo} · ` : ''}{d.dimensionName}
            </button>
          ))}
        </div>
      )}

      {open && (
        <div ref={viewport} className={`${tall ? 'max-h-[78vh] min-h-[50vh]' : 'max-h-[70vh]'} overflow-auto bg-white p-2`}>
          {isLoading && <p className="py-10 text-center text-xs text-muted-foreground">Loading the drawing…</p>}
          {error != null && <p className="py-10 text-center text-xs text-red-700">{errMsg(error)}</p>}
          {image && (
            <div ref={sheet} className={`relative mx-auto select-none ${placing || adding ? 'cursor-crosshair' : ''}`} style={{ width: `${zoom * 100}%` }}
              onClick={e => {
                if (placing) { void move(placing, spotAt(e)); setPlacing(null) }
                else if (adding) { onAdd?.({ page, ...spotAt(e) }); setAdding(false) }
              }}>
              <img src={image.url} alt={`Drawing page ${page}`} className="block w-full" draggable={false} onLoad={() => setShown(image.url)} />
              <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
                {dims.map(d => {
                  const at = drag?.id === d.id ? drag.spot : spotOf(d, 'balloon')
                  const anchor = spotOf(d, 'anchor')
                  if (d.balloonPage !== page || !at || !anchor) return null
                  return <line key={d.id} x1={at.x * 100} y1={at.y * 100} x2={anchor.x * 100} y2={anchor.y * 100} stroke="#dc2626" strokeWidth={selected === d.id ? 3 : 1.5} vectorEffect="non-scaling-stroke" />
                })}
              </svg>
              {/* Where the picked dimension is written */}
              {target && targetPage === page && spotOf(target, 'anchor') && (
                <span aria-hidden className="pointer-events-none absolute h-12 w-12 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-amber-500 bg-amber-300/30"
                  style={{ left: `${spotOf(target, 'anchor')!.x * 100}%`, top: `${spotOf(target, 'anchor')!.y * 100}%` }} />
              )}
              {dims.map(d => {
                const at = drag?.id === d.id ? drag.spot : spotOf(d, 'balloon')
                if (d.balloonPage !== page || !at) return null
                const on = selected === d.id
                return (
                  <button key={d.id} type="button" title={`${d.balloonNo ?? ''}. ${d.dimensionName}`}
                    style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }}
                    className={`absolute flex h-6 min-w-6 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full border-2 border-red-600 px-1 text-[11px] font-bold leading-none ${on ? 'z-10 scale-125 bg-red-600 text-white ring-2 ring-red-300' : 'bg-white text-red-700'} ${editing ? 'cursor-move' : ''}`}
                    onClick={e => { e.stopPropagation(); onSelect(d.id) }}
                    onPointerDown={e => { if (editing && !placing && !adding) { e.currentTarget.setPointerCapture(e.pointerId) } }}
                    onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setDrag({ id: d.id, spot: spotAt(e) }) }}
                    onPointerUp={e => { if (drag?.id === d.id && e.currentTarget.hasPointerCapture(e.pointerId)) void move(d.id, spotAt(e)) }}>
                    {d.balloonNo}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * The drawing with its balloons: one circle per dimension, numbered as in the table (1 = top left, then
 * clockwise). Click a balloon to find its row, or a row to find it here (its page is opened, the drawing moves to it
 * and the place of the dimension is marked — drag that mark if it is on the wrong value, its corner to fit it round the value), scroll to zoom and drag the drawing to move it, drag a balloon (in Edit) to move it, "Add balloon" then click to put a new
 * one, "Download" for the ballooned drawing to send to the customer or print for inspection. What a change does is
 * the screen's business: the Dimensions tab saves at once, the Ballooning screen keeps it until Save.
 */
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronUp, CircleDot, Download, FileText, ListOrdered, PanelRightOpen, Plus, ZoomIn, ZoomOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { BALLOON_COLOR, BALLOON_SIZE, besideClick, clampZoom, leaderEnd, MARK_SIZE, markFrom, movedWith, panTo } from '@/lib/ballooning'
import { DrawingPicture, FloatingDrawing, errMsg, type Dim } from './dimensionParts'
import { confirmAction } from '@/lib/confirmAction'

interface Spot { x: number; y: number }
export interface PageSpot extends Spot { page: number }

const spotOf = (d: Dim, side: 'balloon' | 'anchor'): Spot | null => {
  const x = side === 'balloon' ? d.balloonX : d.anchorX
  const y = side === 'balloon' ? d.balloonY : d.anchorY
  return x != null && y != null ? { x: Number(x), y: Number(y) } : null
}

const colorOf = (d: Dim): string => d.balloonColor ?? BALLOON_COLOR
const scaleOf = (d: Dim): number => (d.balloonSize ?? BALLOON_SIZE) / 100

/** The room round a value that the line stops at: as stretched by hand, else the usual text */
const boxOf = (d: Dim) => d.markW && d.markH ? { x: Number(d.markW) / 2, y: Number(d.markH) / 2 } : undefined

/** The page with its balloons as one picture. */
async function ballooned(blob: Blob, dims: Dim[], page: number): Promise<Blob> {
  const img = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = img.width
  canvas.height = img.height
  const g = canvas.getContext('2d')!
  g.drawImage(img, 0, 0)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (const d of dims) {
    const at = spotOf(d, 'balloon')
    if (d.balloonPage !== page || !at) continue
    const anchor = spotOf(d, 'anchor')
    const [x, y] = [at.x * img.width, at.y * img.height]
    // The same share of the drawing's width as on the screen
    const r = img.width * 0.012 * scaleOf(d)
    g.lineWidth = Math.max(1, r / 7)
    g.strokeStyle = colorOf(d)
    const end = anchor && leaderEnd(at, anchor, img.width / img.height, boxOf(d))
    if (end) { g.beginPath(); g.moveTo(x, y); g.lineTo(end.x * img.width, end.y * img.height); g.stroke() }
    g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI)
    g.fillStyle = '#ffffff'; g.fill(); g.stroke()
    const label = d.balloonNo ?? ''
    g.fillStyle = colorOf(d)
    g.font = `bold ${Math.round(r * (label.length > 2 ? 0.85 : 1.15))}px Arial`
    g.fillText(label, x, y + r * 0.05)
  }
  return new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('Could not make the picture')), 'image/png'))
}

/** A balloon the check found at the wrong spot: where its dimension really is (null = not found), shown in this colour */
export interface PlaceFlag { page: number; x: number | null; y: number | null }
const FLAG_COLOR = '#ea580c'

/** Pixels the mouse must travel with the button down before it counts as dragging */
const DRAG_PX = 6

export function BalloonedDrawing({ pageKey, loadPage, dims, editing, selected, locate, onSelect, onMove, onMoveMark, onSizeMark, onAdd, onAuto, onRenumber, busy, fileName, tall, wheelZoom, startHidden, fileUrl, onOpenBeside, besideOpen, canRenumber, flags, onAcceptFlag, onDismissFlag }: {
  /** Balloons that look wrong (by dimension id): drawn in another colour; click one to move it to the suggested place */
  flags?: Record<string, PlaceFlag>; onAcceptFlag?: (id: string) => void; onDismissFlag?: (id: string) => void
  /** Which drawing (cache key of its page pictures) and how to get one */
  pageKey: string; loadPage: (page: number) => Promise<{ blob: Blob; pageCount: number }>
  dims: Dim[]; editing: boolean; selected: string | null; onSelect: (id: string) => void
  /** Goes up each time a row of the list is clicked: bring the drawing into view, also for the same row again */
  locate?: number
  onMove: (id: string, spot: PageSpot) => void | Promise<unknown>
  /** The place of a dimension dragged; its circle comes along. Left out: the mark cannot be moved */
  onMoveMark?: (id: string, place: { anchorX: number; anchorY: number; x: number; y: number; page?: number }) => void
  /** The mark stretched by its corner to fit the value */
  onSizeMark?: (id: string, size: { markW: number; markH: number }) => void
  /** A new balloon at a clicked place */
  onAdd?: (spot: PageSpot) => void
  /** Place the balloons that are not on the drawing / number them all again */
  onAuto?: () => void; onRenumber?: () => void
  busy?: boolean; fileName: string; tall?: boolean
  /** The mouse wheel alone zooms (a screen that is mainly the drawing). Otherwise Ctrl + wheel, so the page still scrolls */
  wheelZoom?: boolean
  /** Starts folded (Show opens it); a row clicked in the list still brings it into view */
  startHidden?: boolean
  /** The drawing file: given, this is the page's one drawing panel — Ballooned / Plain switch and "Open beside" */
  fileUrl?: string | null
  /** The page opens the one "beside" window itself (so only one is open at a time); besideOpen disables the button */
  onOpenBeside?: () => void; besideOpen?: boolean
  /** Show Renumber also outside editing (the page switches to editing when it is clicked) */
  canRenumber?: boolean
}) {
  const [open, setOpen] = useState(!startHidden)
  /** Plain = the drawing file as it is, without balloons (only with fileUrl) */
  const [plain, setPlain] = useState(false)
  const [floating, setFloating] = useState(false)
  const showBalloons = open && !plain
  const [page, setPage] = useState(1)
  const [zoom, setZoom] = useState(1)
  /** The page picture on the screen, and the one the browser has finished drawing */
  const [image, setImage] = useState<{ url: string; page: number } | null>(null)
  const [shown, setShown] = useState<string | null>(null)
  /** Width / height of the page on the screen */
  const [aspect, setAspect] = useState(1.414)
  const [drag, setDrag] = useState<{ id: string; spot: Spot; mark?: boolean } | null>(null)
  /** Where on the mark it was taken hold of, so it does not jump to the mouse */
  const grab = useRef<Spot>({ x: 0, y: 0 })
  /** Where the mouse went down on a balloon or a mark: a click shakes a few pixels, and that is not a move */
  const pressed = useRef<{ x: number; y: number } | null>(null)
  const pressAt = (e: React.PointerEvent) => { pressed.current = { x: e.clientX, y: e.clientY } }
  const dragging = (e: React.PointerEvent) => !!pressed.current && Math.hypot(e.clientX - pressed.current.x, e.clientY - pressed.current.y) > DRAG_PX
  /** A dimension without a balloon, waiting for a click on the drawing */
  const [placing, setPlacing] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  /** A balloon whose dimension is to be pointed out on the drawing by one click ("Place by hand") */
  const [relocating, setRelocating] = useState<string | null>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  /** Still to be brought into view (its page may have to load first) */
  const pending = useRef(false)
  /** The place under the mouse, to stay there while the zoom changes */
  const keep = useRef<{ fx: number; fy: number; x: number; y: number } | null>(null)
  /** The spot the wheel started on: held while the mouse stays there, also while the page is still too small to scroll */
  const aimed = useRef<{ fx: number; fy: number; x: number; y: number } | null>(null)
  const pan = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null)

  const { data: picture, error, isLoading } = useQuery({
    queryKey: ['drawing-page', pageKey, page],
    queryFn: () => loadPage(page),
    enabled: showBalloons,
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
    setPlain(false)
    viewport.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [locate])
  useEffect(() => {
    const view = viewport.current
    if (!pending.current || !showBalloons || !view || !sheet.current || !target || !image) return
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

  useEffect(() => {
    const view = viewport.current
    if (!view) return
    // Added by hand: React's own wheel handler cannot stop the page from scrolling
    const wheel = (e: WheelEvent) => {
      if (!sheet.current || !(wheelZoom || e.ctrlKey || e.metaKey)) return
      e.preventDefault()
      const box = sheet.current.getBoundingClientRect()
      if (aimed.current?.x !== e.clientX || aimed.current.y !== e.clientY) {
        aimed.current = { fx: (e.clientX - box.left) / box.width, fy: (e.clientY - box.top) / box.height, x: e.clientX, y: e.clientY }
      }
      keep.current = aimed.current
      setZoom(z => clampZoom(z * Math.exp(-e.deltaY * 0.0015)))
    }
    view.addEventListener('wheel', wheel, { passive: false })
    return () => view.removeEventListener('wheel', wheel)
  }, [showBalloons, wheelZoom])
  useLayoutEffect(() => {
    const at = keep.current
    const view = viewport.current
    if (!at || !view || !sheet.current) return
    keep.current = null
    const box = sheet.current.getBoundingClientRect()
    view.scrollLeft += box.left + at.fx * box.width - at.x
    view.scrollTop += box.top + at.fy * box.height - at.y
  }, [zoom])
  const zoomBy = (factor: number) => { keep.current = null; aimed.current = null; setZoom(z => clampZoom(z * factor)) }
  const fit = () => { keep.current = null; aimed.current = null; setZoom(1); viewport.current?.scrollTo({ left: 0, top: 0 }) }

  // Dragging the drawing itself moves it (a finger already does this by scrolling)
  const panStart = (e: React.PointerEvent) => {
    const view = viewport.current
    pan.current = view && e.pointerType === 'mouse' && e.button === 0 && !(e.target as Element).closest('button')
      ? { x: e.clientX, y: e.clientY, left: view.scrollLeft, top: view.scrollTop, moved: false } : null
  }
  const panMove = (e: React.PointerEvent) => {
    const from = pan.current
    const view = viewport.current
    if (!from || !view || !(e.buttons & 1)) return
    const [dx, dy] = [e.clientX - from.x, e.clientY - from.y]
    if (!from.moved && Math.hypot(dx, dy) < 5) return
    if (!from.moved) view.setPointerCapture(e.pointerId)
    from.moved = true
    aimed.current = null
    view.scrollLeft = from.left - dx
    view.scrollTop = from.top - dy
  }

  const move = async (id: string, spot: Spot) => {
    try { await onMove(id, { page, ...spot }) } finally { setDrag(null) }
  }

  /** The circle and the place of a dimension, as they are while something is being dragged */
  const anchorAt = (d: Dim) => drag?.mark && drag.id === d.id ? drag.spot : spotOf(d, 'anchor')
  const balloonAt = (d: Dim) => {
    const at = spotOf(d, 'balloon')
    if (drag?.id !== d.id) return at
    const from = spotOf(d, 'anchor')
    return drag.mark ? at && from && movedWith(at, from, drag.spot) : drag.spot
  }

  const [sizing, setSizing] = useState<{ id: string; markW: number; markH: number } | null>(null)
  const shaped = (d: Dim): Dim => sizing?.id === d.id ? { ...d, ...sizing } : d
  /** The size the mark would have with its corner at the mouse */
  const sizeAt = (e: React.PointerEvent, d: Dim) => {
    const box = sheet.current!.getBoundingClientRect()
    const middle = anchorAt(d)!
    return markFrom((e.clientX - box.left - middle.x * box.width) / box.width, (e.clientY - box.top - middle.y * box.height) / box.width)
  }

  const flagOf = (d: Dim) => flags?.[d.id] ?? null
  /** One click on the dimension: its place and its circle move there (the circle keeps its distance) */
  const relocateTo = (id: string, to: Spot) => {
    const d = dims.find(x => x.id === id)
    if (!d) return
    const from = spotOf(d, 'anchor'); const circle = spotOf(d, 'balloon')
    onMoveMark?.(id, { anchorX: to.x, anchorY: to.y, page, ...(circle && from ? movedWith(circle, from, to) : besideClick(to.x, to.y, d.balloonSize ?? BALLOON_SIZE)) })
  }
  const flagged = dims.filter(d => flagOf(d) && d.balloonX != null).length
  const unplaced = dims.filter(d => d.balloonX == null)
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
      <div data-keeps-pick className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-3 py-1.5">
        <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          {fileUrl
            ? <><FileText className="h-3.5 w-3.5" />Drawing</>
            : <><CircleDot className="h-3.5 w-3.5 text-red-600" />Ballooned drawing</>}
          <span className="font-normal"><CircleDot className="mr-0.5 inline h-3 w-3 text-red-600" aria-hidden />{dims.length - unplaced.length}/{dims.length} balloons on the drawing</span>
          {flagged > 0 && <span role="status" className="font-medium" style={{ color: FLAG_COLOR }}>{flagged} look{flagged === 1 ? 's' : ''} wrong (orange)</span>}
          {target && !targetPage && <span role="status" className="font-medium text-amber-700">{target.dimensionName || 'This dimension'} is not on the drawing yet</span>}
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {fileUrl && open && (
            <div role="group" aria-label="Show the drawing" className="mr-1 inline-flex rounded-md border bg-background p-0.5">
              {([[false, 'Ballooned'], [true, 'Plain']] as const).map(([v, label]) => (
                <button key={label} type="button" aria-pressed={plain === v} onClick={() => setPlain(v)}
                  className={`rounded px-2 py-0.5 text-xs ${plain === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent'}`}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {showBalloons && pageCount > 1 && Array.from({ length: pageCount }, (_, i) => i + 1).map(n => (
            <Button key={n} size="sm" variant={n === page ? 'secondary' : 'ghost'} className="h-6 px-2 text-xs" onClick={() => setPage(n)}>Page {n}</Button>
          ))}
          {onMoveMark && editing && showBalloons && target && target.balloonX != null && (
            <Button size="sm" variant={relocating ? 'default' : 'outline'} className="h-6 text-xs" title="Then click the dimension on the drawing: the balloon and its place go there"
              onClick={() => { setRelocating(r => r ? null : target.id); setAdding(false); setPlacing(null) }}>
              {relocating ? 'Click the dimension… (cancel)' : `Place ${target.balloonNo ?? 'it'} by hand`}
            </Button>
          )}
          {onAdd && editing && showBalloons && (
            <Button size="sm" variant={adding ? 'default' : 'outline'} className="h-6 text-xs" onClick={() => { setAdding(v => !v); setPlacing(null) }}>
              <Plus className="mr-1 h-3 w-3" />{adding ? 'Click on the drawing…' : 'Add balloon'}
            </Button>
          )}
          {onAuto && (unplaced.length > 0 || (editing && dims.length > 0)) && (
            <Button size="sm" variant="outline" className="h-6 text-xs" disabled={busy} onClick={onAuto}>
              <CircleDot className="mr-1 h-3 w-3" />{busy ? 'Placing…' : 'Auto balloon'}
            </Button>
          )}
          {onRenumber && (editing || canRenumber) && dims.length > 0 && (
            <Button size="sm" variant="outline" className="h-6 text-xs" disabled={busy}
              title="Number 1, 2, 3… again: clockwise from the top left"
              onClick={() => void confirmAction('Number all balloons again, 1 at the top left and then clockwise? Numbers already used in reports or printed on the drawing will change.').then((ok) => ok && onRenumber())}>
              <ListOrdered className="mr-1 h-3 w-3" />Renumber
            </Button>
          )}
          {showBalloons && (
            <>
              <button type="button" title="Zoom out" aria-label="Zoom out" className="rounded p-1 text-muted-foreground hover:bg-accent" onClick={() => zoomBy(1 / 1.25)}><ZoomOut className="h-3.5 w-3.5" /></button>
              <button type="button" title="Fit the page to the width" aria-label="Fit the page to the width" className="min-w-[3rem] rounded px-1 py-0.5 text-xs tabular-nums text-muted-foreground hover:bg-accent" onClick={fit}>{Math.round(zoom * 100)}%</button>
              <button type="button" title={wheelZoom ? 'Zoom in (or scroll on the drawing)' : 'Zoom in (or Ctrl + scroll on the drawing)'} aria-label="Zoom in" className="rounded p-1 text-muted-foreground hover:bg-accent" onClick={() => zoomBy(1.25)}><ZoomIn className="h-3.5 w-3.5" /></button>
              <Button size="sm" variant="ghost" className="h-6 text-xs" disabled={!picture} onClick={download}><Download className="mr-1 h-3 w-3" />Download</Button>
            </>
          )}
          {fileUrl && (
            <Button size="sm" variant="ghost" className="h-6 text-xs" disabled={besideOpen}
              title={besideOpen ? 'A drawing window is already open: close it first' : 'Open the drawing in a window beside the table'}
              onClick={() => { if (onOpenBeside) onOpenBeside(); else setFloating(true); setOpen(false) }}>
              <PanelRightOpen className="mr-1 h-3 w-3" />Open beside
            </Button>
          )}
          <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => { setOpen(v => !v); setFloating(false) }}>
            {open ? <><ChevronUp className="mr-1 h-3 w-3" />Hide</> : <><ChevronDown className="mr-1 h-3 w-3" />Show</>}
          </Button>
        </div>
      </div>

      {open && plain && fileUrl && <DrawingPicture url={fileUrl} fill={false} />}
      {floating && fileUrl && <FloatingDrawing url={fileUrl} onClose={() => setFloating(false)} />}

      {showBalloons && editing && unplaced.length > 0 && (
        <div data-keeps-pick className="flex flex-wrap items-center gap-1 border-b px-3 py-1.5 text-xs">
          <span className="text-muted-foreground">{placing ? 'Now click its place on the drawing:' : 'Not on the drawing:'}</span>
          {unplaced.map(d => (
            <button key={d.id} type="button" onClick={() => setPlacing(p => p === d.id ? null : d.id)}
              className={`rounded border px-1.5 py-0.5 font-mono ${placing === d.id ? 'border-red-600 bg-red-600 text-white' : selected === d.id ? 'border-amber-500 bg-amber-100' : 'hover:bg-accent'}`}>
              {d.balloonNo ? `${d.balloonNo} · ` : ''}{d.dimensionName}
            </button>
          ))}
        </div>
      )}

      {showBalloons && (
        <div ref={viewport} onPointerDown={panStart} onPointerMove={panMove}
          // The click that ends a drag of the drawing must not put a balloon there
          onClickCapture={e => { if (pan.current?.moved) e.stopPropagation(); pan.current = null }}
          className={`${tall ? 'max-h-[78vh] min-h-[50vh]' : 'max-h-[70vh]'} cursor-grab overflow-auto bg-white p-2 active:cursor-grabbing`}>
          {isLoading && <p className="py-10 text-center text-xs text-muted-foreground">Loading the drawing…</p>}
          {error != null && <p className="py-10 text-center text-xs text-red-700">{errMsg(error)}</p>}
          {image && (
            <div ref={sheet} className={`relative mx-auto select-none ${placing || adding || relocating ? 'cursor-crosshair' : ''}`} style={{ width: `${zoom * 100}%`, containerType: 'inline-size' }}
              onClick={e => {
                // Putting a balloon down is not a click "elsewhere": the new one stays picked
                if (placing || adding || relocating) e.stopPropagation()
                if (relocating) { relocateTo(relocating, spotAt(e)); setRelocating(null) }
                else if (placing) { void move(placing, spotAt(e)); setPlacing(null) }
                else if (adding) { onAdd?.({ page, ...spotAt(e) }); setAdding(false) }
              }}>
              <img src={image.url} alt={`Drawing page ${page}`} className="block w-full" draggable={false} onLoad={e => { setShown(image.url); setAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight || 1.414) }} />
              <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
                {dims.map(d => {
                  const at = balloonAt(d)
                  const anchor = anchorAt(d)
                  const end = at && anchor ? leaderEnd(at, anchor, aspect, boxOf(shaped(d))) : null
                  if (d.balloonPage !== page || !at || !end) return null
                  return <line key={d.id} x1={at.x * 100} y1={at.y * 100} x2={end.x * 100} y2={end.y * 100} stroke={flagOf(d) ? FLAG_COLOR : colorOf(d)} strokeWidth={selected === d.id ? 3 : 1.5} vectorEffect="non-scaling-stroke" />
                })}
              </svg>
              {/* Where the picked dimension is written */}
              {target && targetPage === page && anchorAt(target) && (
                <span aria-hidden title={onMoveMark && editing ? 'Drag to move where this dimension is' : undefined}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 touch-none rounded-full border-[3px] border-amber-500 bg-amber-300/25 ${onMoveMark && editing && !placing && !adding && !relocating ? 'cursor-move' : 'pointer-events-none'}`}
                  style={{
                    left: `${anchorAt(target)!.x * 100}%`, top: `${anchorAt(target)!.y * 100}%`,
                    width: `${Number(shaped(target).markW ?? MARK_SIZE) * 100}cqw`, height: `${Number(shaped(target).markH ?? MARK_SIZE) * 100}cqw`,
                  }}
                  onClick={e => e.stopPropagation()}
                  onPointerDown={e => {
                    const from = spotOf(target, 'anchor')!
                    const at = spotAt(e)
                    grab.current = { x: at.x - from.x, y: at.y - from.y }
                    pressAt(e)
                    // Not the start of dragging the drawing itself
                    e.stopPropagation()
                    pan.current = null
                    e.currentTarget.setPointerCapture(e.pointerId)
                  }}
                  onPointerMove={e => {
                    if (!e.currentTarget.hasPointerCapture(e.pointerId) || !dragging(e)) return
                    const at = spotAt(e)
                    setDrag({ id: target.id, mark: true, spot: { x: at.x - grab.current.x, y: at.y - grab.current.y } })
                  }}
                  onPointerUp={e => {
                    const from = spotOf(target, 'anchor')
                    const circle = spotOf(target, 'balloon')
                    // Where the mouse was let go: the last move may not be on the screen yet
                    const at = spotAt(e)
                    const to = { x: Math.min(1, Math.max(0, at.x - grab.current.x)), y: Math.min(1, Math.max(0, at.y - grab.current.y)) }
                    if (drag?.mark && from && circle && dragging(e)) onMoveMark?.(target.id, { anchorX: to.x, anchorY: to.y, ...movedWith(circle, from, to) })
                    pressed.current = null
                    setDrag(null)
                  }}>
                  {onSizeMark && editing && !placing && !adding && !relocating && (
                    <span title="Drag to fit the mark round the value"
                      className="absolute -bottom-1.5 -right-1.5 z-20 h-3 w-3 cursor-nwse-resize rounded-sm border-2 border-amber-600 bg-white"
                      onPointerDown={e => { e.stopPropagation(); pan.current = null; e.currentTarget.setPointerCapture(e.pointerId) }}
                      onPointerMove={e => {
                        e.stopPropagation()
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) setSizing({ id: target.id, ...sizeAt(e, target) })
                      }}
                      onPointerUp={e => {
                        e.stopPropagation()
                        if (sizing) onSizeMark(target.id, sizeAt(e, target))
                        setSizing(null)
                      }} />
                  )}
                </span>
              )}
              {dims.map(d => {
                const at = balloonAt(d)
                if (d.balloonPage !== page || !at) return null
                const on = selected === d.id
                const flag = flagOf(d)
                const color = flag ? FLAG_COLOR : colorOf(d)
                return (
                  <Fragment key={d.id}>
                  <button type="button" title={`${d.balloonNo ?? ''}. ${d.dimensionName}`}
                    // Sized as a share of the drawing, so the screen shows what the download will look like
                    style={{
                      left: `${at.x * 100}%`, top: `${at.y * 100}%`, borderColor: color, borderStyle: flag ? 'dashed' : 'solid',
                      color: on ? '#fff' : color, backgroundColor: on ? color : '#fff',
                      height: `max(4px, ${2.4 * scaleOf(d)}cqw)`, minWidth: `max(4px, ${2.4 * scaleOf(d)}cqw)`, fontSize: `max(2px, ${1.25 * scaleOf(d)}cqw)`,
                      borderWidth: scaleOf(d) < 0.75 ? 1 : 2,
                    }}
                    className={`absolute flex -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full border-solid font-bold leading-none ${on ? 'z-10 scale-125 ring-2 ring-amber-400' : ''} ${placing || adding || relocating ? 'pointer-events-none' : editing ? 'cursor-move' : 'cursor-pointer'}`}
                    onClick={e => { e.stopPropagation(); onSelect(d.id) }}
                    onPointerDown={e => { if (editing && !placing && !adding) { pressAt(e); e.currentTarget.setPointerCapture(e.pointerId) } }}
                    onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId) && dragging(e)) setDrag({ id: d.id, spot: spotAt(e) }) }}
                    // Only a real drag moves it; a click (even with a shaky hand) just picks it
                    onPointerUp={e => { const was = dragging(e); pressed.current = null; if (was && drag?.id === d.id && e.currentTarget.hasPointerCapture(e.pointerId)) void move(d.id, spotAt(e)); else setDrag(null) }}>
                    {d.balloonNo}
                  </button>
                  {flag && on && (
                    <>
                      {flag.x != null && flag.y != null && flag.page === page && (
                        <span aria-hidden className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-dashed bg-orange-300/20"
                          style={{ left: `${flag.x * 100}%`, top: `${flag.y * 100}%`, width: `${MARK_SIZE * 100}cqw`, height: `${MARK_SIZE * 100}cqw`, borderColor: FLAG_COLOR }} />
                      )}
                      <div role="dialog" aria-label="This balloon looks wrong" data-keeps-pick onClick={e => e.stopPropagation()} onPointerDown={e => { e.stopPropagation(); pan.current = null }}
                        className="absolute z-30 w-56 cursor-default rounded-md border bg-background p-2 text-xs shadow-lg"
                        style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%`, transform: 'translate(14px, 14px)', borderColor: FLAG_COLOR }}>
                        <p className="font-medium" style={{ color: FLAG_COLOR }}>Looks wrong</p>
                        <p className="mt-0.5 text-muted-foreground">
                          {flag.x != null ? 'The dimension is printed somewhere else. The dashed ring is where.' : 'The check could not find where this dimension is printed. Move it by hand.'}
                        </p>
                        {editing && (
                          <div className="mt-1.5 flex gap-1">
                            {flag.x != null && <Button size="sm" className="h-6 text-xs" onClick={() => onAcceptFlag?.(d.id)}>Move there</Button>}
                            {onMoveMark && <Button size="sm" variant={flag.x != null ? 'outline' : 'default'} className="h-6 text-xs" onClick={() => { setRelocating(d.id); onDismissFlag?.(d.id) }}>Place by hand</Button>}
                            <Button size="sm" variant="outline" className="h-6 text-xs" onClick={() => onDismissFlag?.(d.id)}>Keep here</Button>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                  </Fragment>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

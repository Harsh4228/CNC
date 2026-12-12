/**
 * The drawing with its balloons: one circle per dimension, numbered as in the table below (1 = top left, then
 * clockwise). Click a balloon to find its row, drag it (in Edit) to move it, "Renumber" to number 1..N again,
 * "Download" for the ballooned drawing to send to the customer or print for inspection.
 */
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronUp, CircleDot, Download, ListOrdered, ZoomIn, ZoomOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { errMsg, type Dim } from './dimensionParts'

interface Spot { x: number; y: number }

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

export function BalloonedDrawing({ revId, dims, editing, canEdit, selected, onSelect, onChanged, fileName }: {
  revId: string; dims: Dim[]; editing: boolean; canEdit: boolean; selected: string | null
  onSelect: (id: string) => void; onChanged: () => void; fileName: string
}) {
  const [open, setOpen] = useState(true)
  const [page, setPage] = useState(1)
  const [zoom, setZoom] = useState(1)
  const [url, setUrl] = useState<string | null>(null)
  const [drag, setDrag] = useState<{ id: string; spot: Spot } | null>(null)
  /** A dimension without a balloon, waiting for a click on the drawing */
  const [placing, setPlacing] = useState<string | null>(null)
  const sheet = useRef<HTMLDivElement>(null)

  const { data: picture, error, isLoading } = useQuery({
    queryKey: ['drawing-page', revId, page],
    queryFn: () => engineeringApi.getDrawingPage(revId, page),
    enabled: open,
    staleTime: 600_000,
    retry: false,
  })
  useEffect(() => {
    if (!picture) { setUrl(null); return }
    const next = URL.createObjectURL(picture.blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [picture])

  const auto = useMutation({
    mutationFn: (renumber: boolean) => engineeringApi.autoBalloon(revId, renumber),
    onSuccess: r => {
      onChanged()
      toast({
        title: `${r.placed} of ${r.total} balloons on the drawing`,
        description: r.placed < r.total ? 'The others could not be found: click one in the list above the drawing, then click its place.' : 'Drag any balloon that sits in the wrong place.',
      })
    },
    onError: e => toast({ title: 'Not ballooned', description: errMsg(e), variant: 'destructive' }),
  })
  const move = useMutation({
    mutationFn: ({ id, spot }: { id: string; spot: Spot }) => engineeringApi.moveBalloon(id, { page, ...spot }),
    onSuccess: () => { onChanged(); setDrag(null) },
    onError: e => { setDrag(null); toast({ title: 'Balloon not moved', description: errMsg(e), variant: 'destructive' }) },
  })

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
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {open && pageCount > 1 && Array.from({ length: pageCount }, (_, i) => i + 1).map(n => (
            <Button key={n} size="sm" variant={n === page ? 'secondary' : 'ghost'} className="h-6 px-2 text-xs" onClick={() => setPage(n)}>Page {n}</Button>
          ))}
          {canEdit && unplaced.length > 0 && (
            <Button size="sm" variant="outline" className="h-6 text-xs" disabled={auto.isPending} onClick={() => auto.mutate(false)}>
              <CircleDot className="mr-1 h-3 w-3" />{auto.isPending ? 'Placing…' : 'Auto balloon'}
            </Button>
          )}
          {editing && (
            <Button size="sm" variant="outline" className="h-6 text-xs" disabled={auto.isPending}
              title="Number 1, 2, 3… again: clockwise from the top left"
              onClick={() => window.confirm('Number all balloons again, 1 at the top left and then clockwise? Numbers already used in reports or printed on the drawing will change.') && auto.mutate(true)}>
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

      {open && canEdit && unplaced.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 border-b px-3 py-1.5 text-xs">
          <span className="text-muted-foreground">{placing ? 'Now click its place on the drawing:' : 'Not on the drawing:'}</span>
          {unplaced.map(d => (
            <button key={d.id} type="button" onClick={() => setPlacing(p => p === d.id ? null : d.id)}
              className={`rounded border px-1.5 py-0.5 font-mono ${placing === d.id ? 'border-red-600 bg-red-600 text-white' : 'hover:bg-accent'}`}>
              {d.balloonNo ? `${d.balloonNo} · ` : ''}{d.dimensionName}
            </button>
          ))}
        </div>
      )}

      {open && (
        <div className="max-h-[70vh] overflow-auto bg-white p-2">
          {isLoading && <p className="py-10 text-center text-xs text-muted-foreground">Loading the drawing…</p>}
          {error != null && <p className="py-10 text-center text-xs text-red-700">{errMsg(error)}</p>}
          {url && (
            <div ref={sheet} className={`relative mx-auto select-none ${placing ? 'cursor-crosshair' : ''}`} style={{ width: `${zoom * 100}%` }}
              onClick={e => { if (placing) { move.mutate({ id: placing, spot: spotAt(e) }); setPlacing(null) } }}>
              <img src={url} alt={`Drawing page ${page}`} className="block w-full" draggable={false} />
              <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
                {dims.map(d => {
                  const at = drag?.id === d.id ? drag.spot : spotOf(d, 'balloon')
                  const anchor = spotOf(d, 'anchor')
                  if (d.balloonPage !== page || !at || !anchor) return null
                  return <line key={d.id} x1={at.x * 100} y1={at.y * 100} x2={anchor.x * 100} y2={anchor.y * 100} stroke="#dc2626" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
                })}
              </svg>
              {dims.map(d => {
                const at = drag?.id === d.id ? drag.spot : spotOf(d, 'balloon')
                if (d.balloonPage !== page || !at) return null
                const on = selected === d.id
                return (
                  <button key={d.id} type="button" title={`${d.balloonNo ?? ''}. ${d.dimensionName}`}
                    style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }}
                    className={`absolute flex h-6 min-w-6 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full border-2 border-red-600 px-1 text-[11px] font-bold leading-none ${on ? 'z-10 scale-125 bg-red-600 text-white ring-2 ring-red-300' : 'bg-white text-red-700'} ${editing ? 'cursor-move' : ''}`}
                    onClick={e => { e.stopPropagation(); onSelect(d.id) }}
                    onPointerDown={e => { if (editing && !placing) { e.currentTarget.setPointerCapture(e.pointerId) } }}
                    onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setDrag({ id: d.id, spot: spotAt(e) }) }}
                    onPointerUp={e => { if (drag?.id === d.id && e.currentTarget.hasPointerCapture(e.pointerId)) move.mutate({ id: d.id, spot: drag.spot }) }}>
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

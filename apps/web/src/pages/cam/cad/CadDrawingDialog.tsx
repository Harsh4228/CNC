// A 2D drawing sheet made from the model: pick the sheet, projection and scale, fill the title block, look at it, and
// download it as SVG (print or save as PDF from any browser) or DXF (open in any CAD or CAM program).
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Download, Paperclip } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { FormField } from '@/components/shared/FormField'
import { Modal } from '@/components/shared/Modal'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { type DrawingOptions, type RawView, SCALES, SHEETS, type SheetName, buildDrawing, scaleText } from '@/lib/cad/cadDrawing'

const sel = 'h-9 w-full rounded-md border bg-background px-2 text-sm'
const AUTO = 'auto'

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Today in the shop's own time zone, as 2026-12-23 (not the UTC date, which is yesterday for part of an Indian day) */
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/** The last drawn-by name used in this browser (a convenience only) */
const REMEMBER = 'cad.drawnBy'
const remembered = () => { try { return localStorage.getItem(REMEMBER) ?? '' } catch { return '' } }

export function CadDrawingDialog({ open, onOpenChange, partName, material, weightKg, getViews, itemId }: {
  open: boolean; onOpenChange: (o: boolean) => void; partName: string; material: string; weightKg: number | null
  getViews: (angle: 'FIRST' | 'THIRD') => Promise<RawView[]>
  /** The item this part belongs to, when the person may add documents to it (items.edit): the DXF can then be attached to it */
  itemId?: string | null
}) {
  const qc = useQueryClient()
  const [angle, setAngle] = useState<'FIRST' | 'THIRD'>('FIRST')
  const [sheet, setSheet] = useState<SheetName>('A3')
  const [scale, setScale] = useState<string>(AUTO)
  const [hidden, setHidden] = useState(true)
  const [dims, setDims] = useState(true)
  const [partNo, setPartNo] = useState('')
  const [drawnBy, setDrawnBy] = useState(remembered)
  const [date, setDate] = useState(today)
  const [tolerance, setTolerance] = useState('ISO 2768-m')
  const [title, setTitle] = useState(partName)
  const [raw, setRaw] = useState<RawView[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  // The views come from the kernel when the dialog opens and when the projection changes
  useEffect(() => {
    if (!open) return
    let live = true
    setRaw(null); setProblem(null)
    getViews(angle).then(v => { if (live) setRaw(v) }).catch(e => { if (live) setProblem(e instanceof Error ? e.message : 'The views could not be made.') })
    return () => { live = false }
  }, [open, angle, getViews])
  useEffect(() => { if (open) setTitle(partName) }, [open, partName])

  const options: Partial<DrawingOptions> = { sheet, angle, scale: scale === AUTO ? null : Number(scale), hidden, dims, title, partNo, material, drawnBy, date, tolerance, weightKg }
  const drawing = useMemo(() => (raw ? buildDrawing(raw, options) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [raw, sheet, angle, scale, hidden, dims, title, partNo, material, drawnBy, date, tolerance, weightKg])
  const ok = drawing && !('error' in drawing) ? drawing : null
  const svgUrl = useMemo(() => (ok ? URL.createObjectURL(new Blob([ok.svg], { type: 'image/svg+xml' })) : null), [ok])
  useEffect(() => () => { if (svgUrl) URL.revokeObjectURL(svgUrl) }, [svgUrl])

  const fileBase = (partNo || partName).replace(/[^\w.-]+/g, '_') || 'drawing'
  const download = (kind: 'svg' | 'dxf') => {
    if (!ok) return
    try { localStorage.setItem(REMEMBER, drawnBy) } catch { /* not remembered */ }
    save(new Blob([kind === 'svg' ? ok.svg : ok.dxf], { type: kind === 'svg' ? 'image/svg+xml' : 'application/dxf' }), `${fileBase}.${kind}`)
  }

  // The DXF goes to the item's documents (SVG is not accepted by the server: a browser could run it)
  const attach = useMutation({
    mutationFn: async () => {
      if (!ok || !itemId) throw new Error('There is nothing to attach')
      const fd = new FormData()
      fd.append('name', `${title.trim() || partName} — drawing (DXF)`.slice(0, 255))
      if (partNo.trim()) fd.append('refNo', partNo.trim().slice(0, 100))
      fd.append('notes', `Made from the CAD part "${partName}" · ${sheet} · ${angle === 'FIRST' ? 'first' : 'third'} angle · ${scaleText(ok.scale)}`)
      fd.append('file', new File([ok.dxf], `${fileBase}.dxf`, { type: 'application/dxf' }))
      return masterApi.addItemDocument(itemId, fd)
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['item-documents', itemId] }); toast({ title: 'Drawing attached to the item', description: 'It is under the item\'s other documents, as a DXF file.' }) },
    onError: (e) => toast({ title: 'Could not attach the drawing', description: apiMessage(e), variant: 'destructive' }),
  })

  return (
    <Modal open={open} onOpenChange={onOpenChange} size="2xl" title="2D drawing" description="Front, top and side views of the part on a drawing sheet. Made again from the model each time, so it always matches."
      footer={<>
        <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
        {itemId && <Button variant="outline" disabled={!ok || attach.isPending} onClick={() => attach.mutate()}><Paperclip className="mr-2 h-4 w-4" />{attach.isPending ? 'Attaching…' : 'Attach DXF to the item'}</Button>}
        <Button variant="outline" disabled={!ok} onClick={() => download('dxf')}><Download className="mr-2 h-4 w-4" />Download DXF</Button>
        <Button disabled={!ok} onClick={() => download('svg')}><Download className="mr-2 h-4 w-4" />Download SVG</Button>
      </>}>
      <div className="grid gap-3 md:grid-cols-[260px_minmax(0,1fr)]">
        <div className="space-y-2">
          <FormField label="Sheet"><select className={sel} value={sheet} onChange={e => setSheet(e.target.value as SheetName)}>{Object.keys(SHEETS).map(s => <option key={s} value={s}>{s}</option>)}</select></FormField>
          <FormField label="Projection">
            <select className={sel} value={angle} onChange={e => setAngle(e.target.value as 'FIRST' | 'THIRD')}>
              <option value="FIRST">First angle (ISO, India)</option><option value="THIRD">Third angle (ASME)</option>
            </select>
          </FormField>
          <FormField label="Scale">
            <select className={sel} value={scale} onChange={e => setScale(e.target.value)}>
              <option value={AUTO}>Automatic{ok ? ` (${scaleText(ok.scale)})` : ''}</option>
              {SCALES.map(s => <option key={s} value={s}>{scaleText(s)}</option>)}
            </select>
          </FormField>
          <label className="flex items-center justify-between text-sm">Hidden lines <Switch checked={hidden} onCheckedChange={setHidden} /></label>
          <label className="flex items-center justify-between text-sm">Dimensions <Switch checked={dims} onCheckedChange={setDims} /></label>
          <FormField label="Title"><Input value={title} maxLength={55} onChange={e => setTitle(e.target.value)} /></FormField>
          <FormField label="Part number"><Input value={partNo} maxLength={40} onChange={e => setPartNo(e.target.value)} /></FormField>
          <FormField label="Drawn by"><Input value={drawnBy} maxLength={14} onChange={e => setDrawnBy(e.target.value)} /></FormField>
          <FormField label="Date"><Input value={date} maxLength={14} onChange={e => setDate(e.target.value)} /></FormField>
          <FormField label="General tolerance"><Input value={tolerance} maxLength={30} onChange={e => setTolerance(e.target.value)} /></FormField>
          <p className="text-xs text-muted-foreground">Material and weight in the title block come from the Weight and balance panel.</p>
        </div>
        <div className="min-w-0 space-y-2">
          {problem && <Alert variant="destructive"><AlertDescription>{problem}</AlertDescription></Alert>}
          {drawing && 'error' in drawing && <Alert variant="destructive"><AlertDescription>{drawing.error}</AlertDescription></Alert>}
          {ok?.notes.map(n => <Alert key={n}><AlertDescription>{n}</AlertDescription></Alert>)}
          {!raw && !problem && <div className="flex h-64 items-center justify-center rounded-md border text-sm text-muted-foreground">Making the views…</div>}
          {svgUrl && <img src={svgUrl} alt={`Drawing sheet of ${partName}`} className="mx-auto max-h-[62vh] w-full rounded-md border bg-white object-contain" />}
        </div>
      </div>
    </Modal>
  )
}

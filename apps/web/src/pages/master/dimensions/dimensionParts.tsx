// Dimension table helpers: tolerance text, review flags, run info, default tolerances, drawing viewer.
import { useEffect, useState } from 'react'
import { ChevronDown, ChevronUp, FileText, Flag, PanelRightOpen, ZoomIn, ZoomOut } from 'lucide-react'
import { FloatingWindow } from '@/components/shared/FloatingWindow'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { EDITABLE } from '@/components/shared/EditMode'
import { errorText } from '@/lib/errors'
import { confirmAction } from '@/lib/confirmAction'

export const DIMENSION_TYPES = ['DIAMETER', 'RADIUS', 'LENGTH', 'ANGLE', 'THREAD', 'GDT', 'DEPTH', 'CHAMFER', 'OTHER']
export const SOURCE_LABEL: Record<string, string> = { AI: 'AI', TEXT: 'Text', EXCEL: 'Excel', MANUAL: 'Manual', COPY: 'Copied' }
export const errMsg = (e: unknown) => errorText(e)

export type Dim = Record<string, any> & { id: string }
export type Draft = Record<string, any>
export type NewRow = Draft & { tempId: string }

let tempSeq = 0
export const blankRow = (): NewRow => ({ tempId: `new-${++tempSeq}`, dimensionType: 'LENGTH', quantity: 1, isCritical: false })

/** '+0.1' / '-0.05' typed separately → the tolerance text the resolver understands (new rows). */
export const toleranceText = (plus?: string, minus?: string) => {
  const sign = (v: string | undefined, neg: boolean) => {
    const t = (v ?? '').trim().replace(',', '.')
    if (!t) return neg ? '-0' : '+0'
    return /^[+-]/.test(t) ? t : `${neg ? '-' : '+'}${t}`
  }
  return plus || minus ? `${sign(plus, false)}/${sign(minus, true)}` : null
}

/** Table drawing without a chosen size: the column's value range across all sizes (a hint, not a value). */
export function tableRange(variants: any, column: string | null): string | null {
  if (!column || !variants?.rows?.length) return null
  const key = (v: string) => v.toUpperCase().replace(/[\s.()]|MIN|MAX/g, '')
  const nums: number[] = variants.rows
    .map((r: any) => (r.values ?? []).find((v: any) => key(v.column) === key(column))?.value)
    .map((v: string | undefined) => (v ? parseFloat(v.replace(/^\d+\s*[x×]\s*/i, '')) : NaN))
    .filter((n: number) => !isNaN(n))
  if (!nums.length) return null
  const lo = Math.min(...nums), hi = Math.max(...nums)
  return lo === hi ? String(lo) : `${lo}–${hi}`
}

/** v2 pipeline: why the AI reading of this row needs a closer look (hover for the reasons). */
export function ReviewFlags({ flags, verified }: { flags?: Array<{ code: string; message: string }> | null; verified: boolean }) {
  if (!flags?.length) return null
  return (
    <span title={flags.map(f => `• ${f.message}`).join('\n') + (verified ? '\n(checked and verified since)' : '')}
      className={`inline-flex shrink-0 cursor-help items-center gap-0.5 rounded px-1 text-2xs font-sans font-medium ${verified ? 'text-muted-foreground' : 'bg-amber-100 text-amber-800'}`}>
      <Flag className="h-3 w-3" />{flags.length}
    </span>
  )
}

/** v2 pipeline: who read the drawing (provider / model / prompt version) and the reading-wide flags. */
export function RunInfo({ run }: { run: { status: string; extractProvider: string; extractModel: string; extractPromptVersion: string; verifyProvider?: string | null; verifyModel?: string | null; verifyPromptVersion?: string | null; flaggedCount: number; runFlags?: Array<{ code: string; message: string }> | null } }) {
  return (
    <div className="rounded-md border bg-muted/30 px-3 py-1.5 text-2xs text-muted-foreground">
      <span>Read by <b className="text-foreground">{run.extractProvider}/{run.extractModel}</b></span>
      {run.verifyProvider ? <span> · checked by <b className="text-foreground">{run.verifyProvider}/{run.verifyModel}</b></span> : <span> · not checked by a second call</span>}
      <span title={[run.extractPromptVersion, run.verifyPromptVersion].filter(Boolean).join(' + ')}> · prompt {run.extractPromptVersion.split('@')[0]}</span>
      {run.flaggedCount > 0 && <span className="text-amber-800"> · <Flag className="inline h-3 w-3" /> {run.flaggedCount} balloon{run.flaggedCount > 1 ? 's' : ''} flagged — hover the flag for the reason</span>}
      {run.status !== 'OK' && <span className="text-amber-800"> · {run.status.replace('_', ' ').toLowerCase()}</span>}
    </div>
  )
}

/** Stored default tolerance ('±0.5', '+0.5/-0', '+0.2/-0.1') → the two boxes (magnitudes, sign kept only if unusual) */
function splitTolerance(text: string | null | undefined): { up: string; low: string } {
  const s = (text ?? '').replace(/[−–]/g, '-').replace(/°/g, '').replace(/,/g, '.').trim()
  const pm = s.match(/^±\s*(\d+(?:\.\d+)?)$/)
  if (pm) return { up: pm[1], low: pm[1] }
  const m = s.match(/^([+-]?\s*\d+(?:\.\d+)?)\s*\/\s*([+-]?\s*\d+(?:\.\d+)?)$/)
  if (!m) return { up: '', low: '' }
  const clean = (v: string) => v.replace(/\s/g, '')
  const up = clean(m[1]).replace(/^\+/, '')
  const low = clean(m[2]).replace(/^-/, '')
  return { up: up === '0' ? '' : up, low: low === '0' ? '' : low }
}

/** The two boxes → tolerance text the resolver understands. Empty box = 0 on that side; both empty = no default. */
function joinTolerance(up: string, low: string): string {
  const u = up.trim().replace(',', '.')
  const l = low.trim().replace(',', '.')
  if (!u && !l) return ''
  const bare = (v: string) => v.replace(/^[+-]/, '')
  const upper = !u ? '+0' : u.startsWith('-') ? u : `+${bare(u)}`
  const lower = !l ? '-0' : l.startsWith('+') ? l : `-${bare(l)}`
  return `${upper}/${lower}`
}

const TOL_NUMBER = /^[+-]?\d+(?:[.,]\d+)?$/

/**
 * Tolerance for dimensions the drawing gives none for: pick Length or Angle, enter the upper and / or lower
 * deviation, Apply. Only the chosen type changes; an empty side stays 0 (e.g. upper 0.5 only → +0.5 / −0).
 */
export function DefaultToleranceForm({ linear, angular, generalTolerance, disabled, onApply, drawingUnit = 'mm' }: {
  linear: string | null
  angular: string | null
  generalTolerance: string | null
  /** The drawing's unit (mm / in): the default is entered in it */
  drawingUnit?: string | null
  disabled: boolean
  onApply: (kind: 'linear' | 'angular', text: string) => void
}) {
  const [kind, setKind] = useState<'linear' | 'angular'>('linear')
  const [up, setUp] = useState(() => splitTolerance(linear).up)
  const [low, setLow] = useState(() => splitTolerance(linear).low)
  // Switching type (or a new saved value) shows that type's current tolerance
  useEffect(() => {
    const cur = splitTolerance(kind === 'linear' ? linear : angular)
    setUp(cur.up)
    setLow(cur.low)
  }, [kind, linear, angular])

  const bad = [up, low].some(v => v.trim() !== '' && !TOL_NUMBER.test(v.trim()))
  const text = joinTolerance(up, low)
  const current = kind === 'linear' ? linear : angular
  const unit = kind === 'angular' ? '°' : ` ${drawingUnit || 'mm'}`
  const show = (t: string | null) => t || 'none'
  // "+0.5/-0" → "nominal − 0 … nominal + 0.5"
  const [upPart = '', lowPart = ''] = text.split('/')
  const mag = (p: string) => p.replace(/^[+-]/, '')
  const limitsText = text
    ? `nominal ${lowPart.startsWith('+') ? '+' : '−'} ${mag(lowPart)} … nominal ${upPart.startsWith('-') ? '−' : '+'} ${mag(upPart)}`
    : ''

  return (
    <form onSubmit={async e => {
      e.preventDefault()
      if (bad) return
      if (!text && current && !await confirmAction(`Remove the default ${kind === 'linear' ? 'length' : 'angle'} tolerance?`)) return
      onApply(kind, text)
    }} className="flex flex-wrap items-end gap-2 rounded-md border border-dashed p-3 text-xs">
      <div className="mr-2">
        <p className="font-medium">Tolerance for dimensions without one on the drawing</p>
        {generalTolerance && <p className="text-muted-foreground">Drawing says: “{generalTolerance}”</p>}
        <p className="text-muted-foreground">Now: length <b className="font-mono text-foreground">{show(linear)}</b> · angle <b className="font-mono text-foreground">{show(angular)}</b></p>
      </div>
      <label className="space-y-0.5">
        <span className="block text-muted-foreground">For</span>
        <select value={kind} onChange={e => setKind(e.target.value as 'linear' | 'angular')} className={`h-8 rounded-md border px-2 text-xs ${EDITABLE}`}>
          <option value="linear">Length ({drawingUnit || 'mm'})</option>
          <option value="angular">Angle (°)</option>
        </select>
      </label>
      <label className="space-y-0.5">
        <span className="block font-medium text-green-700">Upper (+)</span>
        <Input value={up} onChange={e => setUp(e.target.value)} placeholder="0.5" inputMode="decimal" className={`h-8 w-24 text-right text-xs ${EDITABLE}`} />
      </label>
      <label className="space-y-0.5">
        <span className="block font-medium text-red-700">Lower (−)</span>
        <Input value={low} onChange={e => setLow(e.target.value)} placeholder="0.5" inputMode="decimal" className={`h-8 w-24 text-right text-xs ${EDITABLE}`} />
      </label>
      <Button type="submit" size="sm" className="h-8" disabled={disabled || bad || text === (current ?? '')}>Apply</Button>
      <p className={`w-full ${bad ? 'text-red-600' : 'text-muted-foreground'}`}>
        {bad
          ? 'Enter numbers only, e.g. 0.5'
          : text
            ? <>Applies <b className="font-mono">{text}</b>{unit} to every {kind === 'linear' ? 'length / diameter' : 'angle'} without a printed tolerance — limits: {limitsText}</>
            : 'Empty side = 0. Leave both empty to remove the default.'}
      </p>
    </form>
  )
}

/** The drawing file itself: a PDF in a frame, an image scaled by zoom. fill = as tall as its box (floating window). */
export function DrawingPicture({ url, fill, zoom = 1 }: { url: string; fill: boolean; zoom?: number }) {
  return /\.pdf(\?|$)/i.test(url)
    ? <iframe src={url} title="Drawing" className={`${fill ? 'h-full' : 'h-[520px]'} w-full bg-white`} />
    : (
      <div className={`${fill ? 'h-full' : 'max-h-[520px]'} overflow-auto bg-white p-2`}>
        <img src={url} alt="Drawing" className="mx-auto max-w-none" style={{ width: `${zoom * 100}%` }} />
      </div>
    )
}

/** "Open beside": the drawing in a window you move and size yourself */
export function FloatingDrawing({ url, onClose }: { url: string; onClose: () => void }) {
  const [zoom, setZoom] = useState(1)
  const isPdf = /\.pdf(\?|$)/i.test(url)
  return (
    <FloatingWindow id="item-drawing" title="Drawing — drag here to move, corner to resize" onClose={onClose}
      actions={!isPdf && (
        <>
          <button type="button" title="Zoom out" aria-label="Zoom out" className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => setZoom(z => Math.max(0.25, z / 1.25))}><ZoomOut className="h-3.5 w-3.5" /></button>
          <button type="button" title="Zoom in" aria-label="Zoom in" className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => setZoom(z => Math.min(8, z * 1.25))}><ZoomIn className="h-3.5 w-3.5" /></button>
        </>
      )}>
      <DrawingPicture url={url} fill zoom={zoom} />
    </FloatingWindow>
  )
}

/** The drawing alone (no balloons yet): hidden until "Show"; "Open beside" floats it next to the table */
export function DrawingViewer({ url }: { url: string | null }) {
  // Hidden until "Show" — the drawing is large and the table is what you work in. "Open beside" puts it in a
  // window you move and size yourself, so the dimensions are edited next to the drawing.
  const [open, setOpen] = useState(false)
  const [floating, setFloating] = useState(false)
  if (!url) return null
  return (
    <div className="rounded-md border">
      <div className="flex items-center justify-between border-b bg-muted/40 px-3 py-1.5">
        <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><FileText className="h-3.5 w-3.5" />Drawing</span>
        <div className="flex gap-1">
          <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => { setFloating(true); setOpen(false) }}>
            <PanelRightOpen className="mr-1 h-3 w-3" />Open beside
          </Button>
          <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => { setOpen(v => !v); setFloating(false) }}>
            {open ? <><ChevronUp className="mr-1 h-3 w-3" />Hide</> : <><ChevronDown className="mr-1 h-3 w-3" />Show</>}
          </Button>
        </div>
      </div>
      {open && <DrawingPicture url={url} fill={false} />}
      {floating && <FloatingDrawing url={url} onClose={() => setFloating(false)} />}
    </div>
  )
}

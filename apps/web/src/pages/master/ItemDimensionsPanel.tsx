/**
 * Dimensions tab: the item's dimensions with the drawing on top (primary drawing by default).
 * Three ways to fill it — read with AI, add manually, Excel. Edits are drafts (highlighted) until Save;
 * Discard throws them away — verify ticks (✓) too. AI / text / Excel rows are suggestions until verified. No uploads, operations
 * or NC programs here: drawings are in the Drawings tab, operation links in the Routing tab.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, CheckCircle, Circle, ChevronDown, ChevronUp, FileSpreadsheet, Plus, RefreshCw, Save,
  ShieldCheck, Star, Trash2, Undo2, FileText, Flag,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { AiProgress } from '@/components/shared/AiProgress'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { EDITABLE, CHANGED, EDIT_ACTION, useEditMode, useEditSection } from '@/components/shared/EditMode'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, runAiJob } from '@/lib/api'
import { getFileUrl } from '@/lib/utils'
import { DimensionImportDialog } from './DimensionImportDialog'
import type { DrawingRow } from './DrawingExtractionPanel'
import { errorText } from '@/lib/errors'

const DIMENSION_TYPES = ['DIAMETER', 'RADIUS', 'LENGTH', 'ANGLE', 'THREAD', 'GDT', 'DEPTH', 'CHAMFER', 'OTHER']
const SOURCE_LABEL: Record<string, string> = { AI: 'AI', TEXT: 'Text', EXCEL: 'Excel', MANUAL: 'Manual' }
const errMsg = (e: unknown) => errorText(e)

type Dim = Record<string, any> & { id: string }
type Draft = Record<string, any>
type NewRow = Draft & { tempId: string }

let tempSeq = 0
const blankRow = (): NewRow => ({ tempId: `new-${++tempSeq}`, dimensionType: 'LENGTH', quantity: 1, isCritical: false })

/** '+0.1' / '-0.05' typed separately → the tolerance text the resolver understands (new rows). */
const toleranceText = (plus?: string, minus?: string) => {
  const sign = (v: string | undefined, neg: boolean) => {
    const t = (v ?? '').trim().replace(',', '.')
    if (!t) return neg ? '-0' : '+0'
    return /^[+-]/.test(t) ? t : `${neg ? '-' : '+'}${t}`
  }
  return plus || minus ? `${sign(plus, false)}/${sign(minus, true)}` : null
}

/** Table drawing without a chosen size: the column's value range across all sizes (a hint, not a value). */
function tableRange(variants: any, column: string | null): string | null {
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
function ReviewFlags({ flags, verified }: { flags?: Array<{ code: string; message: string }> | null; verified: boolean }) {
  if (!flags?.length) return null
  return (
    <span title={flags.map(f => `• ${f.message}`).join('\n') + (verified ? '\n(checked and verified since)' : '')}
      className={`inline-flex shrink-0 cursor-help items-center gap-0.5 rounded px-1 text-2xs font-sans font-medium ${verified ? 'text-muted-foreground' : 'bg-amber-100 text-amber-800'}`}>
      <Flag className="h-3 w-3" />{flags.length}
    </span>
  )
}

/** v2 pipeline: who read the drawing (provider / model / prompt version) and the reading-wide flags. */
function RunInfo({ run }: { run: { status: string; extractProvider: string; extractModel: string; extractPromptVersion: string; verifyProvider?: string | null; verifyModel?: string | null; verifyPromptVersion?: string | null; flaggedCount: number; runFlags?: Array<{ code: string; message: string }> | null } }) {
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
function DefaultToleranceForm({ linear, angular, generalTolerance, disabled, onApply }: {
  linear: string | null
  angular: string | null
  generalTolerance: string | null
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
  const unit = kind === 'angular' ? '°' : ' mm'
  const show = (t: string | null) => t || 'none'
  // "+0.5/-0" → "nominal − 0 … nominal + 0.5"
  const [upPart = '', lowPart = ''] = text.split('/')
  const mag = (p: string) => p.replace(/^[+-]/, '')
  const limitsText = text
    ? `nominal ${lowPart.startsWith('+') ? '+' : '−'} ${mag(lowPart)} … nominal ${upPart.startsWith('-') ? '−' : '+'} ${mag(upPart)}`
    : ''

  return (
    <form onSubmit={e => {
      e.preventDefault()
      if (bad) return
      if (!text && current && !window.confirm(`Remove the default ${kind === 'linear' ? 'length' : 'angle'} tolerance?`)) return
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
          <option value="linear">Length (mm)</option>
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

function DrawingViewer({ url }: { url: string | null }) {
  // Hidden until "Show" — the drawing is large and the table is what you work in
  const [open, setOpen] = useState(false)
  if (!url) return null
  const isPdf = /\.pdf(\?|$)/i.test(url)
  return (
    <div className="rounded-md border">
      <div className="flex items-center justify-between border-b bg-muted/40 px-3 py-1.5">
        <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><FileText className="h-3.5 w-3.5" />Drawing</span>
        <div className="flex gap-1">
          <a href={url} target="_blank" rel="noreferrer"><Button size="sm" variant="ghost" className="h-6 text-xs">Open full size</Button></a>
          <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => setOpen(v => !v)}>
            {open ? <><ChevronUp className="mr-1 h-3 w-3" />Hide</> : <><ChevronDown className="mr-1 h-3 w-3" />Show</>}
          </Button>
        </div>
      </div>
      {open && (isPdf
        ? <iframe src={url} title="Drawing" className="h-[520px] w-full bg-white" />
        : <div className="max-h-[520px] overflow-auto bg-white p-2"><img src={url} alt="Drawing" className="mx-auto max-w-full" /></div>)}
    </div>
  )
}

export function ItemDimensionsPanel({ itemId, onGoToDrawings }: { itemId: string; onGoToDrawings: () => void }) {
  const qc = useQueryClient()
  const { editing, requestEdit, scoped } = useEditMode()
  const [drawingId, setDrawingId] = useState<string | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [elapsed, setElapsed] = useState(0)

  // ── Drawing (primary by default) ──
  const { data: drawings = [], isLoading: drawingsLoading } = useQuery({
    queryKey: ['item-drawings', itemId],
    queryFn: () => engineeringApi.getDrawings({ itemId }),
    select: (d: any) => ((Array.isArray(d) ? d : d?.items ?? []) as DrawingRow[])
      .slice().sort((a, b) => Number(!!b.isPrimary) - Number(!!a.isPrimary)),
  })
  const drawing = drawings.find(d => d.id === drawingId) ?? drawings[0] ?? null
  const revId = drawing?.currentRevisionData?.id ?? null
  const fileUrl = getFileUrl(drawing?.currentRevisionData?.filePath)

  const { data: ext, isLoading } = useQuery({
    queryKey: ['item-dimensions', revId],
    queryFn: () => engineeringApi.getDrawingExtraction(revId!),
    enabled: !!revId,
    retry: false,
  })
  const dims: Dim[] = useMemo(() => ext?.dimensions ?? [], [ext])
  const titleBlock = ext?.extraction
  const checks: { total: number; verified: number; unverified: number; messages: string[]; readyForApproval: boolean } | undefined = ext?.checks

  // ── Drafts: edited rows, new rows, deleted rows — saved together ──
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [newRows, setNewRows] = useState<NewRow[]>([])
  const [deleted, setDeleted] = useState<Set<string>>(new Set())
  /** Pending ✓ changes: id → verified (saved with the rest) */
  const [ticks, setTicks] = useState<Record<string, boolean>>({})
  const changeCount = Object.keys(drafts).length + newRows.length + deleted.size + Object.keys(ticks).length
  const discard = () => { setDrafts({}); setNewRows([]); setDeleted(new Set()); setTicks({}) }
  // Leaving edit mode (Done) or switching drawing drops unsaved drafts
  useEffect(() => { if (!editing) discard() }, [editing])
  useEffect(() => { discard() }, [revId])

  // Size-table drawings: the size picker (edit mode). "Choose size" in view mode switches to Edit and focuses it.
  const [changingSize, setChangingSize] = useState(false)
  const sizeSelect = useRef<HTMLSelectElement>(null)
  const wantSize = useRef(false)
  useEffect(() => {
    if (!editing) { setChangingSize(false); return }
    if (!wantSize.current) return
    wantSize.current = false
    setTimeout(() => {
      sizeSelect.current?.focus()
      try { sizeSelect.current?.showPicker?.() } catch { /* not supported / no user gesture */ }
    }, 50)
  }, [editing])
  const sizeRows: any[] = titleBlock?.isParametric ? titleBlock?.variants?.rows ?? [] : []
  const sizeHint = (d: Dim) => (!d.nominalValue && d.tableColumn && !titleBlock?.selectedVariant ? tableRange(titleBlock?.variants, d.tableColumn) : null)

  const valueOf = (d: Dim, f: string) => (drafts[d.id] && f in drafts[d.id] ? drafts[d.id][f] : d[f])
  const setField = (d: Dim, f: string, v: any) => setDrafts(prev => {
    const next = { ...(prev[d.id] ?? {}), [f]: v }
    const original = d[f] ?? (f === 'quantity' ? 1 : null)
    if ((v ?? '') === (original ?? '') || (f === 'quantity' && Number(v) === Number(original))) delete next[f]
    const all = { ...prev }
    if (Object.keys(next).length) all[d.id] = next
    else delete all[d.id]
    return all
  })
  const setNewField = (tempId: string, f: string, v: any) => setNewRows(rows => rows.map(r => (r.tempId === tempId ? { ...r, [f]: v } : r)))

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['item-dimensions', revId] })
    qc.invalidateQueries({ queryKey: ['drawing-extraction', revId] })
    qc.invalidateQueries({ queryKey: ['item', itemId] })
    qc.invalidateQueries({ queryKey: ['drawing-conflicts', itemId] })
    qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
  }

  const save = useMutation({
    mutationFn: () => {
      const invalid = newRows.find(r => !(r.dimensionName ?? '').trim())
      if (invalid) throw new Error('Every new row needs a dimension name')
      const clean = (o: Draft) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === '' ? null : v]))
      return engineeringApi.saveDimensionBatch(revId!, {
        updates: Object.entries(drafts).filter(([id]) => !deleted.has(id)).map(([id, data]) => ({ id, data: clean(data) })),
        creates: newRows.map(({ tempId: _t, tolerancePlus, toleranceMinus, ...r }) => ({
          ...clean(r), quantity: Number(r.quantity) || 1, toleranceText: toleranceText(tolerancePlus, toleranceMinus),
        })),
        deletes: [...deleted],
        verify: Object.entries(ticks).filter(([, v]) => v).map(([id]) => id),
        unverify: Object.entries(ticks).filter(([, v]) => !v).map(([id]) => id),
      })
    },
    onSuccess: (r: any) => {
      discard()
      invalidate()
      // On the item page the top Save reports the result
      if (!scoped) toast({ title: 'Dimensions saved', description: `${r?.updated ?? 0} updated, ${r?.created ?? 0} added, ${r?.deleted ?? 0} deleted, ${r?.verified ?? 0} verified, ${r?.unverified ?? 0} un-verified.` })
    },
    onError: (e) => { if (!scoped) toast({ title: 'Could not save', description: errMsg(e), variant: 'destructive' }) },
  })
  // Saved / discarded with the page's Save / unsaved-changes dialog
  useEditSection('dimensions', changeCount > 0, { save: () => save.mutateAsync(), discard })

  /** ✓ as shown: a pending tick wins; an edited row is verified when saved; otherwise the stored state */
  const shownVerified = (d: Dim) => (d.id in ticks ? ticks[d.id] : !!drafts[d.id] || !!d.verifiedAt)
  const toggleTick = (d: Dim) => setTicks(prev => {
    const target = !shownVerified(d)
    const next = { ...prev }
    // Back to what is stored (and no edit implies it) → no pending change
    if (target === (!!drafts[d.id] || !!d.verifiedAt)) delete next[d.id]
    else next[d.id] = target
    return next
  })
  const tickAll = () => setTicks(prev => {
    const next = { ...prev }
    for (const d of dims) if (!deleted.has(d.id) && !shownVerified(d)) next[d.id] = true
    return next
  })
  const pendingTicks = Object.keys(ticks).length

  const readAi = useMutation({
    mutationFn: () => { setElapsed(0); return runAiJob(() => engineeringApi.extractDrawingDimensions(revId!), setElapsed) },
    onSuccess: () => { invalidate(); toast({ title: 'Drawing read', description: 'Manual and Excel rows were kept. Check the new rows and verify them.' }) },
    onError: (e) => toast({ title: 'Reading failed', description: errMsg(e), variant: 'destructive' }),
  })
  const variant = useMutation({
    mutationFn: (size: string) => engineeringApi.setDrawingVariant(revId!, size),
    onSuccess: () => { invalidate(); toast({ title: 'Size applied' }) },
    onError: (e) => toast({ title: 'Could not change size', description: errMsg(e), variant: 'destructive' }),
  })
  const defaultTol = useMutation({
    mutationFn: (d: { linear: string; angular: string }) => engineeringApi.setDrawingDefaultTolerance(revId!, d),
    onSuccess: () => { invalidate(); toast({ title: 'Default tolerance applied' }) },
    onError: (e) => toast({ title: 'Could not apply', description: errMsg(e), variant: 'destructive' }),
  })

  const sorted = useMemo(() => [...dims].sort((a, b) =>
    String(a.balloonNo ?? '~').localeCompare(String(b.balloonNo ?? '~'), undefined, { numeric: true })), [dims])

  // ── Empty states ──
  if (drawingsLoading) return <MachineLoader label="Loading dimensions..." size="sm" />
  if (!drawing || !revId) {
    return (
      <div className="flex flex-col items-center justify-center rounded-md border border-dashed py-12 text-center text-muted-foreground">
        <FileText className="mb-2 h-8 w-8 opacity-40" />
        <p className="text-sm font-medium text-foreground">Upload the drawing first</p>
        <p className="mt-1 text-xs">Dimensions are read from (or entered for) the item's drawing.</p>
        <Button size="sm" variant="outline" className="mt-3" onClick={onGoToDrawings}>Go to Drawings</Button>
      </div>
    )
  }

  const cellInput = (value: any, onChange: (v: string) => void, opts: { width?: string; align?: 'right'; placeholder?: string; changed?: boolean } = {}) => (
    <Input value={value ?? ''} onChange={e => onChange(e.target.value)} placeholder={opts.placeholder}
      className={`h-7 px-1.5 text-xs ${opts.width ?? ''} ${opts.align === 'right' ? 'text-right' : ''} ${EDITABLE} ${opts.changed ? CHANGED : ''}`} />
  )
  const text = (v: any, align?: 'right') => <span className={`block px-1 ${align === 'right' ? 'text-right' : ''}`}>{v ?? <span className="text-muted-foreground">—</span>}</span>

  return (
    <div className="space-y-4">
      {/* ── Which drawing ── */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {drawings.length > 1 ? (
            <select value={drawing.id} onChange={e => setDrawingId(e.target.value)}
              className="h-8 rounded-md border bg-background px-2 font-mono text-sm" disabled={changeCount > 0}
              title={changeCount ? 'Save or discard your changes first' : 'Choose the drawing'}>
              {drawings.map(d => <option key={d.id} value={d.id}>{d.isPrimary ? '★ ' : ''}{d.drawingNo ?? 'Drawing'}{d.currentRevision ? ` · Rev ${d.currentRevision}` : ''}</option>)}
            </select>
          ) : (
            <span className="font-mono font-semibold">{drawing.isPrimary ? '★ ' : ''}{drawing.drawingNo} · Rev {drawing.currentRevision}</span>
          )}
          {drawing.currentRevisionData?.approvedAt
            ? <Badge variant="success">Drawing approved</Badge>
            : <Badge variant="warning">Drawing not approved yet</Badge>}
        </div>
        {editing && (
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" disabled={readAi.isPending || !fileUrl}
              onClick={() => (!dims.length || window.confirm('Read the drawing again with AI? AI / text rows are replaced; manual and Excel rows are kept.')) && readAi.mutate()}>
              <RefreshCw className={`mr-1 h-3.5 w-3.5 ${readAi.isPending ? 'animate-spin' : ''}`} />{dims.length ? 'Re-read with AI' : 'Read with AI'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setNewRows(rows => [...rows, blankRow()])}>
              <Plus className="mr-1 h-3.5 w-3.5" />Add dimension
            </Button>
            <Button size="sm" variant="outline" disabled={changeCount > 0} title={changeCount ? 'Save or discard your changes first' : undefined}
              onClick={() => setImportOpen(true)}>
              <FileSpreadsheet className="mr-1 h-3.5 w-3.5 text-green-700" />Excel
            </Button>
          </div>
        )}
      </div>

      {titleBlock?.run && <RunInfo run={titleBlock.run} />}
      <DrawingViewer url={fileUrl} />
      {readAi.isPending && <AiProgress label="Reading the drawing — title block, dimensions, tolerances, notes…" elapsedSec={elapsed} />}

      {/* ── Checks ── */}
      {checks && checks.total > 0 && (
        <div className={`flex flex-wrap items-start justify-between gap-2 rounded-md border px-3 py-2 text-xs ${checks.readyForApproval && checks.messages.length === 0 ? 'border-green-200 bg-green-50 text-green-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          <div className="space-y-0.5">
            <p className="flex items-center gap-1 font-medium">
              <ShieldCheck className="h-3.5 w-3.5" />{checks.verified}/{checks.total} verified
              {checks.unverified ? ' — tick each row (✓) after checking it against the drawing, then Save changes' : ' — ready to approve the drawing'}
              {pendingTicks > 0 && <span className="ml-1 font-normal text-sky-700">({pendingTicks} tick change{pendingTicks > 1 ? 's' : ''} not saved yet)</span>}
            </p>
            {checks.messages.filter(m => !m.includes('not verified')).map((m, i) => (
              <p key={i} className="flex items-start gap-1"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{m}</p>
            ))}
          </div>
          {editing && dims.some(d => !deleted.has(d.id) && !shownVerified(d)) && (
            <Button size="sm" variant="outline" className="h-6 text-xs"
              onClick={() => window.confirm('Tick every remaining dimension as verified? Only after checking them against the drawing. It is saved with "Save changes".') && tickAll()}>
              <CheckCircle className="mr-1 h-3 w-3 text-green-600" />Verify all
            </Button>
          )}
        </div>
      )}

      {/* ── Size table: which size this item is — picking it fills every nominal and limit from the table ── */}
      {sizeRows.length > 0 && (titleBlock.selectedVariant ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="outline" className="font-mono">Size {titleBlock.selectedVariant}</Badge>
          {titleBlock.itemCode && <span className="text-muted-foreground">Item / SAP code <span className="font-mono text-foreground">{titleBlock.itemCode}</span></span>}
          {editing && (changingSize ? (
            <select defaultValue={titleBlock.selectedVariant} disabled={variant.isPending} autoFocus
              onChange={e => {
                if (e.target.value !== titleBlock.selectedVariant && window.confirm(`Change the size to ${e.target.value}? Nominals and limits are filled again from the table; manual / Excel rows and operation links are kept.`)) variant.mutate(e.target.value)
                setChangingSize(false)
              }}
              onBlur={() => setChangingSize(false)}
              className={`h-7 rounded border px-1 text-xs ${EDITABLE}`}>
              {sizeRows.map((r: any) => <option key={r.size} value={r.size}>{r.size}{r.itemCode ? `  (${r.itemCode})` : ''}</option>)}
            </select>
          ) : (
            <button type="button" className="text-indigo-700 hover:underline disabled:opacity-50" disabled={changeCount > 0}
              title={changeCount ? 'Save or discard your changes first' : undefined} onClick={() => setChangingSize(true)}>
              change size
            </button>
          ))}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm">
          <span className="font-medium">Which size is this item?</span>
          {editing ? (
            <select ref={sizeSelect} defaultValue="" disabled={variant.isPending || changeCount > 0}
              onChange={e => e.target.value && variant.mutate(e.target.value)}
              className={`h-8 rounded-md border px-2 text-sm font-semibold ${EDITABLE}`}>
              <option value="">— choose size —</option>
              {sizeRows.map((r: any) => <option key={r.size} value={r.size}>{r.size}{r.itemCode ? `  (${r.itemCode})` : ''}</option>)}
            </select>
          ) : (
            <Button size="sm" variant="outline" className={`h-8 ${EDIT_ACTION}`} onClick={() => { wantSize.current = true; requestEdit() }}>
              Choose size
            </Button>
          )}
          <span className="text-xs text-amber-800">
            The drawing covers {sizeRows.length} sizes ({sizeRows.map((r: any) => r.size).join(', ')}) — nominals and limits are filled in for the size you choose.
            {editing && changeCount > 0 ? ' Save or discard your changes first.' : ''}
          </span>
        </div>
      ))}

      {/* ── Default tolerance (drawing-wide setting) ── */}
      {editing && (dims.some(d => d.toleranceSource === 'STANDARD' || d.toleranceSource === 'DEFAULT') || titleBlock?.defaultTolerance || titleBlock?.defaultAngleTolerance) && (
        <DefaultToleranceForm
          key={revId}
          linear={titleBlock?.defaultTolerance ?? null}
          angular={titleBlock?.defaultAngleTolerance ?? null}
          generalTolerance={titleBlock?.generalTolerance ?? null}
          disabled={defaultTol.isPending || changeCount > 0}
          // Only the chosen type changes; the other keeps its current value
          onApply={(kind, text) => defaultTol.mutate({
            linear: kind === 'linear' ? text : titleBlock?.defaultTolerance ?? '',
            angular: kind === 'angular' ? text : titleBlock?.defaultAngleTolerance ?? '',
          })}
        />
      )}

      {/* ── Table ── */}
      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <MachineLoader label="Loading dimensions..." size="sm" />
          ) : sorted.length === 0 && newRows.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              <p>No dimensions yet.</p>
              <p className="mt-1 text-xs">{editing ? 'Use "Read with AI", "Add dimension" or "Excel" above.' : 'Click "Edit" at the top to add them.'}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-muted-foreground">
                    <th className="w-7 px-2 py-1.5 text-center font-medium" title="Verified by a person">✓</th>
                    <th className="w-7 px-1 py-1.5 text-center font-medium">★</th>
                    <th className="w-14 px-2 py-1.5 font-medium">Bal</th>
                    <th className="px-2 py-1.5 font-medium">Dimension / feature</th>
                    <th className="px-2 py-1.5 font-medium">Type</th>
                    <th className="w-14 px-2 py-1.5 text-right font-medium">Qty</th>
                    <th className="w-20 px-2 py-1.5 text-right font-medium">Nominal</th>
                    <th className="w-20 px-2 py-1.5 text-right font-medium text-green-700">Upper tol</th>
                    <th className="w-20 px-2 py-1.5 text-right font-medium text-red-700">Lower tol</th>
                    <th className="px-2 py-1.5 font-medium">Limits</th>
                    <th className="px-2 py-1.5 font-medium">Instrument</th>
                    <th className="w-16 px-2 py-1.5 font-medium">Ra</th>
                    <th className="px-2 py-1.5 font-medium">Source</th>
                    {editing && <th className="w-8 px-2 py-1.5"></th>}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {sorted.map(d => {
                    const isDeleted = deleted.has(d.id)
                    const changed = (f: string) => !!drafts[d.id] && f in drafts[d.id]
                    const rowDirty = !!drafts[d.id]
                    const editable = editing && !isDeleted
                    return (
                      <tr key={d.id} className={`${isDeleted ? 'bg-red-50/60 line-through opacity-60' : rowDirty || d.id in ticks ? 'bg-sky-50/70' : valueOf(d, 'isCritical') ? 'bg-amber-50/40' : ''}`}>
                        <td className="px-2 py-1 text-center">
                          <button type="button" disabled={!editing || isDeleted}
                            title={d.id in ticks ? 'Changed — saved with "Save changes"' : rowDirty ? 'Verified when the edit is saved (click to keep it unverified)' : d.verifiedAt ? 'Verified' : 'Not verified yet'}
                            onClick={() => toggleTick(d)}
                            className={`rounded-full ${d.id in ticks ? 'ring-2 ring-sky-400 ring-offset-1' : ''} ${shownVerified(d) ? 'text-green-600' : 'text-muted-foreground/40 enabled:hover:text-green-500'}`}>
                            {shownVerified(d) ? <CheckCircle className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}
                          </button>
                        </td>
                        <td className="px-1 py-1 text-center">
                          <button type="button" disabled={!editable} onClick={() => setField(d, 'isCritical', !valueOf(d, 'isCritical'))}
                            className={valueOf(d, 'isCritical') ? 'text-amber-500' : 'text-muted-foreground/30 enabled:hover:text-amber-400'}>
                            <Star className="h-3.5 w-3.5" fill={valueOf(d, 'isCritical') ? 'currentColor' : 'none'} />
                          </button>
                        </td>
                        <td className="px-2 py-1 font-mono font-semibold">
                          <div className="flex items-center gap-1">
                            {editable ? cellInput(valueOf(d, 'balloonNo'), v => setField(d, 'balloonNo', v), { width: 'w-12', changed: changed('balloonNo') }) : text(d.balloonNo)}
                            <ReviewFlags flags={d.reviewFlags} verified={!!d.verifiedAt} />
                          </div>
                        </td>
                        <td className="min-w-[180px] px-2 py-1">
                          {editable ? (
                            <div className="space-y-0.5">
                              {cellInput(valueOf(d, 'dimensionName'), v => setField(d, 'dimensionName', v), { changed: changed('dimensionName') })}
                              {cellInput(valueOf(d, 'featureDescription'), v => setField(d, 'featureDescription', v), { placeholder: 'feature', changed: changed('featureDescription') })}
                            </div>
                          ) : (
                            <>{text(d.dimensionName)}{d.featureDescription && <span className="block px-1 text-2xs text-muted-foreground">{d.featureDescription}</span>}</>
                          )}
                        </td>
                        <td className="px-2 py-1">
                          {editable ? (
                            <select value={valueOf(d, 'dimensionType')} onChange={e => setField(d, 'dimensionType', e.target.value)}
                              className={`h-7 rounded-md border px-1 text-2xs ${EDITABLE} ${changed('dimensionType') ? CHANGED : ''}`}>
                              {DIMENSION_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                            </select>
                          ) : <Badge variant="outline" className="text-2xs">{d.dimensionType}</Badge>}
                        </td>
                        <td className="px-2 py-1">{editable ? cellInput(valueOf(d, 'quantity'), v => setField(d, 'quantity', Math.max(1, Math.round(Number(v)) || 1)), { width: 'w-12', align: 'right', changed: changed('quantity') }) : text(d.quantity > 1 ? `${d.quantity}X` : '1', 'right')}</td>
                        <td className="px-2 py-1 font-mono">
                          {editable
                            ? cellInput(valueOf(d, 'nominalValue'), v => setField(d, 'nominalValue', v), { align: 'right', changed: changed('nominalValue'), placeholder: sizeHint(d) ?? undefined })
                            : d.nominalValue == null && sizeHint(d)
                              ? <span className="block px-1 text-right text-2xs italic text-indigo-700" title={`From the size table, column ${d.tableColumn} — choose the size`}>{sizeHint(d)}</span>
                              : text(d.nominalValue, 'right')}
                        </td>
                        <td className="px-2 py-1 font-mono">{editable ? cellInput(valueOf(d, 'tolerancePlus'), v => setField(d, 'tolerancePlus', v), { align: 'right', placeholder: d.toleranceText ?? '+0', changed: changed('tolerancePlus') }) : text(d.tolerancePlus ?? (d.toleranceText && !d.toleranceMinus ? d.toleranceText : null), 'right')}</td>
                        <td className="px-2 py-1 font-mono">{editable ? cellInput(valueOf(d, 'toleranceMinus'), v => setField(d, 'toleranceMinus', v), { align: 'right', placeholder: '-0', changed: changed('toleranceMinus') }) : text(d.toleranceMinus, 'right')}</td>
                        <td className="whitespace-nowrap px-2 py-1 font-mono text-2xs">
                          {rowDirty ? <span className="italic text-sky-700">on save</span> : d.limitType === 'REF' ? 'REF' : (
                            <>{d.upperLimit && <span className="block text-green-700">{d.upperLimit}</span>}{d.lowerLimit && <span className="block text-red-700">{d.lowerLimit}</span>}</>
                          )}
                        </td>
                        <td className="min-w-[130px] px-2 py-1">{editable ? cellInput(valueOf(d, 'measuringInstrument'), v => setField(d, 'measuringInstrument', v), { changed: changed('measuringInstrument') }) : text(d.measuringInstrument)}</td>
                        <td className="px-2 py-1">{editable ? cellInput(valueOf(d, 'surfaceFinishRa'), v => setField(d, 'surfaceFinishRa', v), { width: 'w-14', changed: changed('surfaceFinishRa') }) : text(d.surfaceFinishRa)}</td>
                        <td className="px-2 py-1 text-2xs text-muted-foreground">{SOURCE_LABEL[d.source] ?? d.source}</td>
                        {editing && (
                          <td className="px-2 py-1">
                            {isDeleted ? (
                              <button type="button" title="Keep this dimension" className="text-muted-foreground hover:text-foreground"
                                onClick={() => setDeleted(s => { const n = new Set(s); n.delete(d.id); return n })}><Undo2 className="h-3.5 w-3.5" /></button>
                            ) : (
                              <button type="button" title="Delete (on save)" className="text-muted-foreground hover:text-destructive"
                                onClick={() => setDeleted(s => new Set(s).add(d.id))}><Trash2 className="h-3.5 w-3.5" /></button>
                            )}
                          </td>
                        )}
                      </tr>
                    )
                  })}
                  {newRows.map(r => (
                    <tr key={r.tempId} className="bg-green-50/60">
                      <td className="px-2 py-1 text-center text-2xs font-medium text-green-700">new</td>
                      <td className="px-1 py-1 text-center">
                        <button type="button" onClick={() => setNewField(r.tempId, 'isCritical', !r.isCritical)}
                          className={r.isCritical ? 'text-amber-500' : 'text-muted-foreground/30 hover:text-amber-400'}>
                          <Star className="h-3.5 w-3.5" fill={r.isCritical ? 'currentColor' : 'none'} />
                        </button>
                      </td>
                      <td className="px-2 py-1">{cellInput(r.balloonNo, v => setNewField(r.tempId, 'balloonNo', v), { width: 'w-12' })}</td>
                      <td className="px-2 py-1">
                        <div className="space-y-0.5">
                          {cellInput(r.dimensionName, v => setNewField(r.tempId, 'dimensionName', v), { placeholder: 'e.g. Ø25 OD (required)' })}
                          {cellInput(r.featureDescription, v => setNewField(r.tempId, 'featureDescription', v), { placeholder: 'feature' })}
                        </div>
                      </td>
                      <td className="px-2 py-1">
                        <select value={r.dimensionType} onChange={e => setNewField(r.tempId, 'dimensionType', e.target.value)}
                          className={`h-7 rounded-md border px-1 text-2xs ${EDITABLE}`}>
                          {DIMENSION_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                        </select>
                      </td>
                      <td className="px-2 py-1">{cellInput(r.quantity, v => setNewField(r.tempId, 'quantity', v), { width: 'w-12', align: 'right' })}</td>
                      <td className="px-2 py-1">{cellInput(r.nominalValue, v => setNewField(r.tempId, 'nominalValue', v), { align: 'right' })}</td>
                      <td className="px-2 py-1">{cellInput(r.tolerancePlus, v => setNewField(r.tempId, 'tolerancePlus', v), { align: 'right', placeholder: '+0.1' })}</td>
                      <td className="px-2 py-1">{cellInput(r.toleranceMinus, v => setNewField(r.tempId, 'toleranceMinus', v), { align: 'right', placeholder: '-0.1' })}</td>
                      <td className="px-2 py-1 text-2xs italic text-muted-foreground">on save</td>
                      <td className="px-2 py-1">{cellInput(r.measuringInstrument, v => setNewField(r.tempId, 'measuringInstrument', v))}</td>
                      <td className="px-2 py-1">{cellInput(r.surfaceFinishRa, v => setNewField(r.tempId, 'surfaceFinishRa', v), { width: 'w-14' })}</td>
                      <td className="px-2 py-1 text-2xs text-muted-foreground">Manual</td>
                      <td className="px-2 py-1">
                        <button type="button" title="Remove this new row" className="text-muted-foreground hover:text-destructive"
                          onClick={() => setNewRows(rows => rows.filter(x => x.tempId !== r.tempId))}><Trash2 className="h-3.5 w-3.5" /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Save bar (only with pending changes) ── */}
      {editing && changeCount > 0 && !scoped && (
        <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-2 rounded-md border border-sky-300 bg-sky-50 px-4 py-2 text-sm shadow-md">
          <span className="text-sky-900">
            <b>{changeCount}</b> unsaved change{changeCount > 1 ? 's' : ''}
            {' '}({Object.keys(drafts).length} edited, {newRows.length} new, {deleted.size} to delete, {pendingTicks} tick{pendingTicks === 1 ? '' : 's'})
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => window.confirm('Discard all unsaved changes?') && discard()}>Discard</Button>
            <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
              <Save className="mr-1 h-3.5 w-3.5" />{save.isPending ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
        </div>
      )}

      <DimensionImportDialog open={importOpen} onOpenChange={setImportOpen} revId={revId}
        label={`${drawing.drawingNo ?? 'drawing'}-rev${drawing.currentRevision ?? ''}`} onImported={invalidate} />
    </div>
  )
}

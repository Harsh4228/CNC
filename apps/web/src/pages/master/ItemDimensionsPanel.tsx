import { usePermissions } from '@/hooks/usePermissions'
/**
 * Dimensions tab: the item's dimensions with the drawing on top (primary drawing by default).
 * Three ways to fill it — read with AI, add manually, Excel. Edits are drafts (highlighted) until Save;
 * Discard throws them away — verify ticks (✓) too. AI / text / Excel rows are suggestions until verified. No uploads, operations
 * or NC programs here: drawings are in the Drawings tab, operation links in the Routing tab.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle, Circle, FileSpreadsheet, Plus, RefreshCw, Save, ShieldCheck, Star, Trash2, Undo2, FileText, Ruler, CircleDot, PanelRightOpen, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { AiProgress } from '@/components/shared/AiProgress'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { EDITABLE, CHANGED, EDIT_ACTION, useEditMode, useEditSection } from '@/components/shared/EditMode'
import { useEditAction } from '@/components/shared/editModeContext'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, masterApi, runAiJob } from '@/lib/api'
import { getFileUrl } from '@/lib/utils'
import { DimensionImportDialog } from './DimensionImportDialog'
import { BalloonedDrawing } from './dimensions/BalloonedDrawing'
import { fromControl } from '@/lib/ballooning'
import { useDropPick } from '@/hooks/useDropPick'
import { ReadChatPanel } from '@/components/engineering/ReadChatPanel'
import type { DrawingRow } from './DrawingExtractionPanel'
import { ConvertUnitsDialog } from './dimensions/ConvertUnitsDialog'
import { UnitSelect } from './dimensions/UnitSelect'
import { DIMENSION_TYPES, DefaultToleranceForm, type Dim, type Draft, DrawingViewer, type NewRow, ReviewFlags, RunInfo, SOURCE_LABEL, blankRow, errMsg, tableRange, toleranceText } from './dimensions/dimensionParts'
import { SuggestInput } from '@/components/shared/SuggestInput'
import { confirmAction } from '@/lib/confirmAction'
import { FloatingWindow } from '@/components/shared/FloatingWindow'

export function ItemDimensionsPanel({ itemId, onGoToDrawings }: { itemId: string; onGoToDrawings: () => void }) {
  const { data: gaugeList } = useQuery({ queryKey: ['gauges', 'form-source'], queryFn: () => masterApi.getGauges({ page: 1, limit: 500 }), staleTime: 300_000, retry: false })
  /** Instruments & Gauges by what they are (Vernier Caliper, Micrometer 0-25…), one entry each */
  const instrumentChoices = [...new Set(((gaugeList?.items ?? []) as { gaugeType?: string | null; name?: string | null; rangeText?: string | null }[])
    .flatMap((g) => { const d = (g.gaugeType || g.name || '').trim(); return d ? [d, ...(g.rangeText ? [`${d} ${g.rangeText}`] : [])] : [] }))].sort()
  const qc = useQueryClient()
  const { editing, requestEdit, scoped } = useEditMode()
  const { can } = usePermissions()
  const canEditDims = can('engineering.edit')
  // Toolbar buttons show to everyone who may change dimensions; in View mode a click switches to Edit mode first
  const withEdit = useEditAction()
  const navigate = useNavigate()
  const [drawingId, setDrawingId] = useState<string | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [convertOpen, setConvertOpen] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  /** The dimension picked on the ballooned drawing or in the table */
  const [picked, setPicked] = useState<string | null>(null)
  const [locate, setLocate] = useState(0)
  useDropPick(picked, () => setPicked(null))
  /** A row clicked: show it on the drawing. From one of its boxes, without moving the page. */
  const show = (id: string, from: EventTarget) => {
    setPicked(id)
    if (!fromControl(from)) setLocate(n => n + 1)
  }

  // ── Drawing (primary by default) ──
  const { data: drawings = [], isLoading: drawingsLoading } = useQuery({
    queryKey: ['item-drawings', itemId],
    queryFn: () => engineeringApi.getDrawings({ itemId }),
    // A 3D model has no dimensions to read: only drawings (part, casting…) are offered here
    select: (d: any) => ((Array.isArray(d) ? d : d?.items ?? []) as (DrawingRow & { drawingType?: string | null })[])
      .filter(x => x.drawingType !== 'MODEL_3D')
      .sort((a, b) => Number(!!b.isPrimary) - Number(!!a.isPrimary)),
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
  // A new row starts in the unit most of the drawing's lengths use (an inch drawing → inch)
  const mainUnit = useMemo(() => {
    const n = new Map<string, number>()
    for (const d of dims) if (d.unit && d.unit !== 'deg') n.set(d.unit, (n.get(d.unit) ?? 0) + 1)
    return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'mm'
  }, [dims])
  const titleBlock = ext?.extraction
  const checks: { total: number; verified: number; unverified: number; messages: string[]; readyForApproval: boolean; missingBalloons?: string[] } | undefined = ext?.checks

  // ── Drafts: edited rows, new rows, deleted rows — saved together ──
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [newRows, setNewRows] = useState<NewRow[]>([])
  // The one drawing window beside the table: 'all' (from the drawing bar) or the dimension it was opened for
  const [beside, setBeside] = useState<boolean>(false)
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
        updates: Object.entries(drafts).filter(([id]) => !deleted.has(id)).map(([id, data]) => ({
          id, data: 'quantity' in data ? { ...clean(data), quantity: Math.max(1, Math.round(Number(data.quantity)) || 1) } : clean(data),
        })),
        creates: newRows.map(({ tempId: _t, tolerancePlus, toleranceMinus, ...r }) => ({
          ...clean(r), unit: r.unit ?? (r.dimensionType === 'ANGLE' ? 'deg' : mainUnit), quantity: Number(r.quantity) || 1, toleranceText: toleranceText(tolerancePlus, toleranceMinus),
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

  const balloon = useMutation({
    mutationFn: (renumber: boolean) => engineeringApi.autoBalloon(revId!, renumber),
    onSuccess: (r) => {
      invalidate()
      toast({ title: `${r.placed} of ${r.total} balloons on the drawing`, description: r.placed < r.total ? 'The others could not be found: click one in the list above the drawing (in Edit), then click its place.' : 'In Edit, drag any balloon that sits in the wrong place.' })
    },
    onError: (e) => toast({ title: 'Not ballooned', description: errMsg(e), variant: 'destructive' }),
  })

  // A new revision starts empty: offer the dimensions of an older revision of the same drawing
  const { data: copySources = [] } = useQuery({
    queryKey: ['dimension-copy-sources', revId],
    queryFn: () => engineeringApi.getDimensionCopySources(revId!),
    enabled: !!revId && canEditDims && !isLoading && dims.length === 0,
  })
  const copyDims = useMutation({
    mutationFn: (fromId: string) => engineeringApi.copyDimensions(revId!, fromId),
    onSuccess: (r) => {
      invalidate()
      toast({ title: `${r.copied} dimension${r.copied === 1 ? '' : 's'} copied from Rev ${r.from}`, description: `${r.linked ? `${r.linked} put on the same setups of Rev ${r.to}. ` : ''}Check each one against the new drawing and tick it.` })
    },
    onError: (e) => toast({ title: 'Not copied', description: errMsg(e), variant: 'destructive' }),
  })

  const sorted = useMemo(() => [...dims].sort((a, b) =>
    // Balloon 1 first; a row without a number goes to the end
    Number(!a.balloonNo) - Number(!b.balloonNo) || String(a.balloonNo ?? '').localeCompare(String(b.balloonNo ?? ''), undefined, { numeric: true })), [dims])

  // ── Empty states ──
  if (drawingsLoading) return <MachineLoader label="Loading dimensions..." size="sm" />
  if (!drawing || !revId) {
    return (
      <div className="flex flex-col items-center justify-center rounded-md border border-dashed py-12 text-center text-muted-foreground">
        <FileText className="mb-2 h-8 w-8 opacity-40" />
        <p className="text-sm font-medium text-foreground">Upload the drawing first</p>
        <p className="mt-1 text-xs">Dimensions are read from (or entered for) the item's drawing — a PDF or image, not the 3D model.</p>
        <Button size="sm" variant="outline" className="mt-3" onClick={onGoToDrawings}>Go to Drawings</Button>
      </div>
    )
  }

  const cellInput = (value: any, onChange: (v: string) => void, opts: { width?: string; align?: 'right'; placeholder?: string; changed?: boolean } = {}) => (
    <Input value={value ?? ''} onChange={e => onChange(e.target.value)} placeholder={opts.placeholder}
      className={`h-7 px-1.5 text-xs tabular-nums ${opts.width ?? 'w-full min-w-[5.5rem]'} ${opts.align === 'right' ? 'text-right' : ''} ${EDITABLE} ${opts.changed ? CHANGED : ''}`} />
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
        <div className="flex flex-wrap gap-1.5">
        {/* Ballooning is optional: the dimensions are here either way. Go there to place or draw balloons by hand */}
        {can('ballooning.view') && fileUrl && (
          <Button size="sm" variant="outline" disabled={changeCount > 0} title={changeCount ? 'Save or discard your changes first' : 'Put balloons on this drawing'}
            onClick={() => navigate(`/ballooning/${revId}`)}>
            <CircleDot className="mr-1 h-3.5 w-3.5" />Open in Ballooning
          </Button>
        )}
        {canEditDims && (
          <>
            <Button size="sm" variant="outline" disabled={readAi.isPending || !fileUrl}
              onClick={() => void (!dims.length ? Promise.resolve(true) : confirmAction('Read the drawing again with AI? AI / text rows are replaced; manual and Excel rows are kept.')).then((ok) => ok && withEdit(() => readAi.mutate())())}>
              <RefreshCw className={`mr-1 h-3.5 w-3.5 ${readAi.isPending ? 'animate-spin' : ''}`} />{dims.length ? 'Re-read with AI' : 'Read with AI'}
            </Button>
            <Button size="sm" variant="outline" disabled={!dims.length} title="Inch → mm or mm → inch" onClick={withEdit(() => setConvertOpen(true))}>
              <Ruler className="mr-1 h-3.5 w-3.5" />Convert units
            </Button>
            <Button size="sm" variant="outline" disabled={changeCount > 0} title={changeCount ? 'Save or discard your changes first' : undefined}
              onClick={withEdit(() => setImportOpen(true))}>
              <FileSpreadsheet className="mr-1 h-3.5 w-3.5 text-green-700" />Excel
            </Button>
          </>
        )}
        </div>
      </div>

      {titleBlock?.run && <RunInfo run={titleBlock.run} />}
      {/* One drawing panel: ballooned (or plain) once there are dimensions; before that just the drawing */}
      {sorted.length === 0 && <DrawingViewer url={fileUrl} />}
      {sorted.length > 0 && fileUrl && (
        <BalloonedDrawing startHidden fileUrl={fileUrl} onOpenBeside={() => setBeside(true)} besideOpen={beside} pageKey={revId} loadPage={page => engineeringApi.getDrawingPage(revId, page)} dims={sorted} editing={editing} selected={picked} locate={locate}
          fileName={drawing.drawingNo ?? 'drawing'} busy={balloon.isPending}
          onAuto={canEditDims ? () => balloon.mutate(false) : undefined} onRenumber={canEditDims ? withEdit(() => balloon.mutate(true)) : undefined} canRenumber={canEditDims}
          onMove={async (id, spot) => {
            try { await engineeringApi.moveBalloon(id, spot) } catch (e) { toast({ title: 'Balloon not moved', description: errMsg(e), variant: 'destructive' }) }
            invalidate()
          }}
          onSelect={id => { setPicked(id); document.getElementById(`dim-row-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }} />
      )}
      {/* One round button at the bottom right: the drawing beside the table, at the row picked (click a row first) */}
      {fileUrl && sorted.length > 0 && (
        <button type="button"
          onClick={() => setBeside(b => !b)}
          aria-pressed={beside}
          aria-label={beside ? 'Close the drawing window' : picked ? 'Open the drawing beside, at the picked dimension' : 'Open the drawing beside the table'}
          title={beside ? 'Close the drawing window' : picked ? `Open the drawing beside, at balloon ${sorted.find(x => x.id === picked)?.balloonNo ?? ''}` : 'Open the drawing beside the table (click a row first to go to its balloon)'}
          className={`fixed bottom-6 right-6 z-20 grid h-12 w-12 place-items-center rounded-full shadow-lg ring-1 ring-black/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none ${beside ? 'bg-foreground text-background hover:bg-foreground/90' : 'bg-primary text-primary-foreground hover:bg-primary/90'}`}>
          {beside ? <X className="h-5 w-5" aria-hidden /> : <PanelRightOpen className="h-5 w-5" aria-hidden />}
        </button>
      )}
      {/* The one drawing window beside the table (closing it allows the next one) */}
      {beside && fileUrl && (
        <FloatingWindow id="item-drawing-beside" onClose={() => setBeside(false)}
          title={picked ? `Drawing — balloon ${sorted.find(x => x.id === picked)?.balloonNo ?? ''} (click a row to move to its balloon)` : 'Drawing — click a row to go to its balloon'}>
          <BalloonedDrawing pageKey={revId} loadPage={page => engineeringApi.getDrawingPage(revId, page)} dims={sorted} editing={false}
            selected={picked} locate={locate} fileName={drawing.drawingNo ?? 'drawing'} tall
            onMove={() => undefined}
            onSelect={id => { setPicked(id); document.getElementById(`dim-row-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }} />
        </FloatingWindow>
      )}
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
          {canEditDims && dims.some(d => !deleted.has(d.id) && !shownVerified(d)) && (
            <Button size="sm" variant="outline" className="h-6 text-xs"
              onClick={() => void confirmAction('Tick every remaining dimension as verified? Only after checking them against the drawing. It is saved with "Save changes".').then((ok) => ok && withEdit(tickAll)())}>
              <CheckCircle className="mr-1 h-3 w-3 text-green-600" />Verify all
            </Button>
          )}
        </div>
      )}

      {/* The "chat": instructions to the AI and a new reading (all or some balloons), with what was asked before */}
      {(dims.length > 0 || (checks?.missingBalloons?.length ?? 0) > 0) && fileUrl && (
        <ReadChatPanel revId={revId} missingBalloons={checks?.missingBalloons ?? []} canAsk={canEditDims}
          onRead={() => { setTicks({}); invalidate() }} />
      )}

      {/* ── Size table: which size this item is — picking it fills every nominal and limit from the table ── */}
      {sizeRows.length > 0 && (titleBlock.selectedVariant ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="outline" className="font-mono">Size {titleBlock.selectedVariant}</Badge>
          {titleBlock.itemCode && <span className="text-muted-foreground">Item / SAP code <span className="font-mono text-foreground">{titleBlock.itemCode}</span></span>}
          {editing && (changingSize ? (
            <select defaultValue={titleBlock.selectedVariant} disabled={variant.isPending} autoFocus
              onChange={e => {
                if (e.target.value !== titleBlock.selectedVariant) void confirmAction(`Change the size to ${e.target.value}? Nominals and limits are filled again from the table; manual / Excel rows and operation links are kept.`).then((ok) => { if (ok) variant.mutate(e.target.value) })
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
          drawingUnit={titleBlock?.unit ?? null}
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

      {/* ── Table, with "Add dimension" just above it (Edit mode): a new row goes at the end of the table ── */}
      {canEditDims && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            {sorted.length + newRows.length} dimension{sorted.length + newRows.length === 1 ? '' : 's'}
            {newRows.length > 0 && <> · {newRows.length} new, saved with <b>Save</b></>}
          </p>
          <Button size="sm" variant="outline" onClick={withEdit(() => setNewRows(rows => [...rows, blankRow()]))}>
            <Plus className="mr-1 h-3.5 w-3.5" />Add dimension
          </Button>
        </div>
      )}
      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <MachineLoader label="Loading dimensions..." size="sm" />
          ) : sorted.length === 0 && newRows.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              <p>No dimensions yet.</p>
              {canEditDims && copySources.length > 0 && (
                <div className="mx-auto mt-3 max-w-md rounded-lg border bg-muted/30 px-4 py-3">
                  <p className="text-xs">Same part as an older revision? Start from its dimensions, then check each one against this drawing.</p>
                  <div className="mt-2 flex flex-wrap justify-center gap-2">
                    {copySources.map((src) => (
                      <Button key={src.id} size="sm" variant="outline" disabled={copyDims.isPending || changeCount > 0} onClick={() => copyDims.mutate(src.id)}>
                        Copy from Rev {src.revision} ({src.dimensions})
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              {editing ? (
                <p className="mt-1 text-xs">Use "Read with AI" or "Excel" at the top, or "Add dimension" just above.</p>
              ) : canEditDims ? (
                <>
                  <p className="mt-1 text-xs">Read the drawing's balloons and tolerances with AI, then check each row.</p>
                  {/* Not in Edit yet: this switches to Edit and reads at once (in Edit the button is in the toolbar above) */}
                  <Button size="sm" className="mt-3" disabled={readAi.isPending || !fileUrl} onClick={() => { requestEdit(); readAi.mutate() }}>
                    <RefreshCw className={`mr-1 h-3.5 w-3.5 ${readAi.isPending ? 'animate-spin' : ''}`} />Read with AI
                  </Button>
                </>
              ) : (
                <p className="mt-1 text-xs">Ask someone with engineering rights to read the drawing.</p>
              )}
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
                    <th className="min-w-[7rem] px-2 py-1.5 text-right font-medium">Nominal</th>
                    <th className="min-w-[6.5rem] px-2 py-1.5 text-right font-medium text-green-700" title="Tolerance, with the upper limit it gives below">Upper tol</th>
                    <th className="min-w-[6.5rem] px-2 py-1.5 text-right font-medium text-red-700" title="Tolerance, with the lower limit it gives below">Lower tol</th>
                    <th className="px-2 py-1.5 font-medium">Instrument</th>
                    <th className="min-w-[4.5rem] px-2 py-1.5 font-medium">Ra</th>
                    <th className="px-2 py-1.5 font-medium">Source</th>
                    {editing && <th className="w-8 px-2 py-1.5"></th>}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {sorted.map(d => {
                    const isDeleted = deleted.has(d.id)
                    const changed = (f: string) => !!drafts[d.id] && f in drafts[d.id]
                    const rowDirty = !!drafts[d.id]
                    const limitLine = (dim: Dim, side: 'upper' | 'lower') => {
                      if (dim.limitType === 'REF') return side === 'upper' ? <span className="absolute right-0 top-full px-1 text-2xs leading-4 text-muted-foreground">REF</span> : null
                      if (rowDirty) return <span className="absolute right-0 top-full whitespace-nowrap px-1 text-2xs italic leading-4 text-sky-700">on save</span>
                      const v = side === 'upper' ? dim.upperLimit : dim.lowerLimit
                      return v ? <span className={`absolute right-0 top-full px-1 text-2xs leading-4 ${side === 'upper' ? 'text-green-700' : 'text-red-700'}`}>{v}</span> : null
                    }
                    const editable = editing && !isDeleted
                    return (
                      <tr key={d.id} id={`dim-row-${d.id}`} data-keeps-pick tabIndex={0} onClick={e => show(d.id, e.target)} onFocus={() => setPicked(d.id)}
                        onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) show(d.id, e.target) }}
                        className={`cursor-pointer ${picked === d.id ? 'outline outline-2 -outline-offset-2 outline-red-500 ' : ''}${isDeleted ? 'bg-red-50/60 line-through opacity-60' : rowDirty || d.id in ticks ? 'bg-sky-50/70' : valueOf(d, 'isCritical') ? 'bg-amber-50/40' : ''}`}>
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
                        <td className="min-w-[240px] px-2 py-1">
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
                        <td className="px-2 py-1">{editable ? cellInput(valueOf(d, 'quantity'), v => setField(d, 'quantity', v.replace(/[^0-9]/g, '')), { width: 'w-14', align: 'right', changed: changed('quantity') }) : text(d.quantity > 1 ? `${d.quantity}X` : '1', 'right')}</td>
                        <td className="px-2 py-3.5 font-mono"><div className="relative">
                          {editable
                            ? cellInput(valueOf(d, 'nominalValue'), v => setField(d, 'nominalValue', v), { align: 'right', changed: changed('nominalValue'), placeholder: sizeHint(d) ?? undefined })
                            : d.nominalValue == null && sizeHint(d)
                              ? <span className="block px-1 text-right text-2xs italic text-indigo-700" title={`From the size table, column ${d.tableColumn} — choose the size`}>{sizeHint(d)}</span>
                              : text(d.nominalValue, 'right')}
                          {/* The unit of the size (an inch drawing stays in inch until converted) */}
                          {editable
                            ? <UnitSelect value={valueOf(d, 'unit')} changed={changed('unit')} onChange={v => setField(d, 'unit', v)} />
                            : valueOf(d, 'unit') && <span className="absolute right-0 top-full px-1 text-2xs leading-4 text-muted-foreground">{valueOf(d, 'unit')}</span>}
                        </div></td>
                        {/* Each tolerance with the limit it gives just below it (calculated when the row is saved) */}
                        <td className="px-2 py-3.5 font-mono"><div className="relative">
                          {editable ? cellInput(valueOf(d, 'tolerancePlus'), v => setField(d, 'tolerancePlus', v), { align: 'right', placeholder: d.toleranceText ?? '+0', changed: changed('tolerancePlus') }) : text(d.tolerancePlus ?? (d.toleranceText && !d.toleranceMinus ? d.toleranceText : null), 'right')}
                          {limitLine(d, 'upper')}
                        </div></td>
                        <td className="px-2 py-3.5 font-mono"><div className="relative">
                          {editable ? cellInput(valueOf(d, 'toleranceMinus'), v => setField(d, 'toleranceMinus', v), { align: 'right', placeholder: '-0', changed: changed('toleranceMinus') }) : text(d.toleranceMinus, 'right')}
                          {limitLine(d, 'lower')}
                        </div></td>
                        <td className="min-w-[190px] px-2 py-1">{editable ? <SuggestInput value={valueOf(d, 'measuringInstrument')} onChange={v => setField(d, 'measuringInstrument', v)} suggestions={instrumentChoices}
                          emptyText="No instruments yet — add them under Master → Instruments & Gauges" className={`${EDITABLE} ${changed('measuringInstrument') ? CHANGED : ''}`} /> : text(d.measuringInstrument)}</td>
                        <td className="px-2 py-1">{editable ? cellInput(valueOf(d, 'surfaceFinishRa'), v => setField(d, 'surfaceFinishRa', v), { width: 'w-16', changed: changed('surfaceFinishRa') }) : text(d.surfaceFinishRa)}</td>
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
                      <td className="px-2 py-1">{cellInput(r.quantity, v => setNewField(r.tempId, 'quantity', v), { width: 'w-14', align: 'right' })}</td>
                      <td className="px-2 py-3.5"><div className="relative">
                        {cellInput(r.nominalValue, v => setNewField(r.tempId, 'nominalValue', v), { align: 'right' })}
                        <UnitSelect value={r.unit ?? mainUnit} onChange={v => setNewField(r.tempId, 'unit', v)} />
                      </div></td>
                      <td className="px-2 py-1">{cellInput(r.tolerancePlus, v => setNewField(r.tempId, 'tolerancePlus', v), { align: 'right', placeholder: '+0.1' })}</td>
                      <td className="px-2 py-1">{cellInput(r.toleranceMinus, v => setNewField(r.tempId, 'toleranceMinus', v), { align: 'right', placeholder: '-0.1' })}</td>
                      <td className="px-2 py-1">{<SuggestInput value={r.measuringInstrument} onChange={v => setNewField(r.tempId, 'measuringInstrument', v)} suggestions={instrumentChoices} className={EDITABLE} />}</td>
                      <td className="px-2 py-1">{cellInput(r.surfaceFinishRa, v => setNewField(r.tempId, 'surfaceFinishRa', v), { width: 'w-16' })}</td>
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
            <Button size="sm" variant="outline" onClick={() => void confirmAction('Discard all unsaved changes?').then((ok) => ok && discard())}>Discard</Button>
            <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
              <Save className="mr-1 h-3.5 w-3.5" />{save.isPending ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
        </div>
      )}

      <ConvertUnitsDialog open={convertOpen} onClose={() => setConvertOpen(false)} dims={dims.filter(d => !deleted.has(d.id))} valueOf={valueOf}
        onApply={(rows) => {
          for (const { dim, conv } of rows) {
            setField(dim, 'nominalValue', conv.nominalValue)
            setField(dim, 'tolerancePlus', conv.tolerancePlus)
            setField(dim, 'toleranceMinus', conv.toleranceMinus)
            setField(dim, 'unit', conv.unit)
          }
          // Converted rows are checked again by a person
          setTicks(prev => ({ ...prev, ...Object.fromEntries(rows.map(r => [r.dim.id, false])) }))
          toast({ title: `${rows.length} dimension${rows.length === 1 ? '' : 's'} converted`, description: 'Check them against the drawing, then Save changes.' })
        }} />
      <DimensionImportDialog open={importOpen} onOpenChange={setImportOpen} revId={revId}
        label={`${drawing.drawingNo ?? 'drawing'}-rev${drawing.currentRevision ?? ''}`} onImported={invalidate} />
    </div>
  )
}

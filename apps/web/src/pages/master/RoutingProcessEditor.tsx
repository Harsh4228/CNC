/**
 * The routing's process sheet editor. Left: the part and its operations (pick, drag to reorder, add, copy from
 * another part). Right: the chosen operation — how it is done (Machine / In-house / Outside) and its tabs:
 * machine: Timing, Tools & inserts, Quality, Files, Process; in-house: Timing, Quality, Files, Instructions;
 * outside: Vendor, Quality, Files. Used by the Routings page and the item's Routing tab.
 * Changes are kept on screen until "Save changes"; saving an approved routing puts it back to Draft.
 * Files are the exception: they are stored as soon as they are uploaded (routing/StepFilesTab).
 */
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Copy, Cpu, FileCode, GripVertical, Hand, LayoutGrid, PanelLeftClose, PanelLeftOpen, Plus, Save, Trash2, Truck, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EDITABLE, useEditMode, useEditSection } from '@/components/shared/editModeContext'
import { toast } from '@/components/ui/use-toast'
import { StepNcPanel } from '@/components/engineering/StepNcPanel'
import { StepWorkInstructionPanel } from '@/components/engineering/StepWorkInstructionPanel'
import { CopyStepsDialog } from './routing/CopyStepsDialog'
import { StepFilesTab } from './routing/StepFilesTab'
import { StepTimingTab } from './routing/StepTimingTab'
import { RunsOnDialog } from './routing/RunsOnDialog'
import { StepVendorTab, StepQualityTab, StepProcessTab } from './routing/StepDetailTabs'
import { pocketsOf, StepToolsTab } from './routing/StepToolsTab'
import { masterApi } from '@/lib/api'
import type { CuttingInsert, RoutingOperation, Tool } from '@/types'
import { useMachineTypes } from '@/hooks/useMachineTypes'
import { formatStepTime } from '@/lib/stepTime'
import { usePermissions } from '@/hooks/usePermissions'
import { cn, getFileUrl } from '@/lib/utils'
import { useItemPhotos } from '@/components/master/ItemPhotos'
import { WORK_KINDS, WORK_TYPE_ORDER, defaultWorkTypeFor, workTypeOf, type WorkType } from '@/lib/workType'
import { SearchPicker as RoutingPicker } from './routing/SearchPicker'
import { type EditableOp, blankGauge, blankOp, fromRouting, num, tempId, toolProblem } from './routing/editableOps'
import { confirmAction } from '@/lib/confirmAction'

export function RoutingProcessEditor({ routing, readOnly, onSaved, onDirtyChange, itemCode, onOpenDimensions }: {
  /** Opens the drawing's dimensions in a window beside the setups (Quality tab → Add from drawing dimensions) */
  onOpenDimensions?: (stepId?: string) => void
  /** Full routing (GET /master/routings/:id or /master/items/:id/routing) */
  routing: any
  readOnly: boolean
  onSaved?: () => void
  onDirtyChange?: (dirty: boolean) => void
  /** For NC program numbers (default: the routing's item) */
  itemCode?: string
}) {
  // The company's machine types (Master → Machines → Machine types)
  const { types: machineTypes } = useMachineTypes()
  const qc = useQueryClient()
  const { scoped, requestEdit, saveNow } = useEditMode()
  const routingId: string = routing.id
  // The part's first photo in the "Part overview" box, so the setter sees what is being made
  const partPhoto = useItemPhotos(routing.itemId ?? undefined).photos[0]

  const { data: allOperations = [], isLoading: opsLoading } = useQuery({
    queryKey: ['operations-all'],
    queryFn: () => masterApi.getOperations({ limit: 200 }),
    select: (d: any) => d?.items ?? d ?? [],
  })
  // Tool and insert prices come with their lists only for roles that see costs
  const showToolCost = usePermissions().can('costing.view')
  const { data: allTools = [], isLoading: toolsLoading } = useQuery<any, Error, Tool[]>({
    queryKey: ['tools-all'],
    queryFn: () => masterApi.getTools({ limit: 500 }),
    select: (d: any) => d?.items ?? d ?? [],
  })
  const { data: allInserts = [], isLoading: insertsLoading } = useQuery<any, Error, CuttingInsert[]>({
    queryKey: ['cutting-inserts', 'picker'],
    queryFn: () => masterApi.getCuttingInserts({ limit: 500 }),
    select: (d: any) => d?.items ?? d ?? [],
  })
  const { data: allGauges = [], isLoading: gaugesLoading } = useQuery({
    queryKey: ['gauges-all'],
    queryFn: () => masterApi.getGauges({ limit: 500 }),
    select: (d: any) => d?.items ?? d ?? [],
  })
  const optionsLoading = opsLoading || toolsLoading || insertsLoading || gaugesLoading

  const [ops, setOps] = useState<EditableOp[]>(() => fromRouting(routing))
  const [dirty, setDirty] = useState(false)
  // Edits typed while a save is on its way must stay unsaved: remember which edits that save carried
  const opsRef = useRef(ops)
  opsRef.current = ops
  const savedOps = useRef<EditableOp[] | null>(null)
  // An approved routing is never saved by itself (saving makes it a Draft): its unsaved edits wait in this
  // device's storage, so a reload or a closed tab does not lose them. Cleared on save / discard.
  const draftKey = `routing-draft:${routingId}`
  const baseOf = String(routing.updatedAt ?? routing.version ?? '')
  const readDraft = (): EditableOp[] | null => {
    try {
      const d = JSON.parse(localStorage.getItem(draftKey) ?? 'null')
      return d && d.base === baseOf && Array.isArray(d.ops) ? d.ops : null
    } catch { return null }
  }
  const [hasDraft, setHasDraft] = useState(() => !!readDraft())
  const clearDraft = () => { try { localStorage.removeItem(draftKey) } catch { /* not kept */ } setHasDraft(false) }
  const [selected, setSelected] = useState(0)
  const [tab, setTab] = useState('timing')
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [copyOpen, setCopyOpen] = useState(false)
  // The operations list can be folded to a thin strip (like the main menu) to give the operation more room; kept on this device
  const [railOpen, setRailOpen] = useState(() => { try { return localStorage.getItem('routing-ops-rail') !== '0' } catch { return true } })
  const toggleRail = () => setRailOpen((o) => { try { localStorage.setItem('routing-ops-rail', o ? '0' : '1') } catch { /* not kept */ } return !o })
  const [runsOnOpen, setRunsOnOpen] = useState(false)

  // Fresh copy when the saved routing changes. With unsaved edits, only the checks added / taken off elsewhere
  // (Dimensions → operations, while editing) are carried into the edits — so saving does not undo them
  const lastSaved = useRef(routing)
  useEffect(() => {
    const before = lastSaved.current
    lastSaved.current = routing
    if (!dirty) { setOps(fromRouting(routing)); return }
    const prevOps: any[] = before?.operations ?? []
    const nextOps: any[] = routing?.operations ?? []
    const fresh = nextOps.filter(n => !prevOps.some(p => p.id === n.id))
    setOps(local => local.map(o0 => {
      let o = o0
      if (!o.id) { const m = fresh.find(n => n.operationId === o.operationId && !local.some(l => l.id === n.id)); if (m) o = { ...o, id: m.id } }
      const p = o.id ? prevOps.find(x => x.id === o.id) : null
      const n = o.id ? nextOps.find(x => x.id === o.id) : null
      if (!p || !n) return o
      const had = new Set<string>((p.gauges ?? []).map((g: any) => g.parameter))
      const has = new Set<string>((n.gauges ?? []).map((g: any) => g.parameter))
      const added = (n.gauges ?? []).filter((g: any) => !had.has(g.parameter) && !o.gauges.some(l => l.parameter === g.parameter))
      const removed = [...had].filter(x => !has.has(x))
      if (!added.length && !removed.length) return o
      return { ...o, gauges: [...o.gauges.filter(g => !removed.includes(g.parameter)), ...added] }
    }))
  }, [routing]) // eslint-disable-line react-hooks/exhaustive-deps
  // Read-only again (e.g. "Done editing") → drop unsaved edits
  useEffect(() => { if (readOnly) { setOps(fromRouting(routing)); setDirty(false) } }, [readOnly]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onDirtyChange?.(dirty) }, [dirty]) // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['routing', routingId] })
    qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
    qc.invalidateQueries({ queryKey: ['item-routing-ops'] })
    qc.invalidateQueries({ queryKey: ['routings'] })
    qc.invalidateQueries({ queryKey: ['item', routing.itemId] })
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      savedOps.current = ops
      const missing = ops.findIndex(op => !op.operationId)
      if (missing >= 0) throw new Error(`Operation ${missing + 1}: choose the operation`)
      const problem = toolProblem(ops)
      if (problem) throw new Error(problem)
      return masterApi.updateRoutingOperations(routingId, ops.map((op, i) => {
        // Only a machine step keeps machine data (machine type, cutting data, tools, NC, setting approval);
        // only an outside step keeps vendor data; an outside step has no shop times
        const kind = kindOf(op)
        // Sent outside on the Outside tab: kept as it is (the step keeps its kind and times here)
        const ext = kind === 'OUTSIDE' || !!op.isExternal
        const mc = <T,>(v: T) => (kind === 'MACHINE' ? v : null)
        const shop = <T,>(v: T) => (kind === 'OUTSIDE' ? null : v)
        return {
        // Existing steps keep their id so drawing dimensions, NC programs and job cards stay linked
        id: op.id || undefined,
        operationId: op.operationId,
        workType: kind,
        machineType: mc(op.machineType || null),
        machineId: mc(op.machineId || null),
        setupTimeMin: shop(num(op.setupTimeMin)),
        cycleTimeMin: shop(num(op.cycleTimeMin)),
        loadUnloadTimeMin: shop(num(op.loadUnloadTimeMin)),
        unloadTimeMin: shop(num(op.unloadTimeMin)),
        measureTimeMin: shop(num(op.measureTimeMin)),
        otherCostPerPiece: num(op.otherCostPerPiece),
        otherCostNote: op.otherCostNote?.trim() || null,
        qtyCheckEvery: num(op.qtyCheckEvery),
        usualBatch: num(op.usualBatch),
        inputWeightKg: num(op.inputWeightKg),
        outputWeightKg: num(op.outputWeightKg),
        pocketCount: mc(num(op.pocketCount)),
        isExternal: ext,
        vendorId: ext ? op.vendorId || null : null,
        // How long the vendor takes is decided when the lot is made (it depends on the lot size)
        vendorDays: null,
        externalRate: ext ? num(op.externalRate) ?? null : null,
        externalRateUnit: ext && num(op.externalRate) !== undefined ? op.externalRateUnit || 'PIECE' : null,
        notes: op.notes,
        cuttingSpeedMmin: mc(num(op.cuttingSpeedMmin)),
        feedMmRev: mc(num(op.feedMmRev)),
        depthOfCutMm: mc(num(op.depthOfCutMm)),
        spindleRpm: mc(num(op.spindleRpm)),
        coolantType: mc(op.coolantType),
        fixtureCode: shop(op.fixtureCode),
        surfaceFinishRa: mc(num(op.surfaceFinishRa)),
        workInstructions: op.workInstructions,
        qualityCheckType: op.qualityCheckType,
        inspectionFrequency: num(op.inspectionFrequency),
        // Setting approval is a switch on machine steps only. The size is always the default (5)
        settingApprovalRequired: kind === 'MACHINE' && op.settingApprovalRequired !== false,
        firstOffQty: null,
        ncProgramRef: mc(op.ncProgramRef),
        dncProgramNo: mc(op.dncProgramNo || null),
        sequence: i + 1,
        tools: kind !== 'MACHINE' ? [] : op.tools.filter(t => t.toolId).map(t => ({
          toolId: t.toolId,
          insertId: t.insertId || null,
          toolPosition: t.toolPosition,
          quantity: Number(t.quantity) || 1,
          expectedLifePieces: num(t.expectedLifePieces),
          insertGrade: t.insertId ? null : t.insertGrade,
          cuttingSpeedMmin: num(t.cuttingSpeedMmin),
          feedMmRev: num(t.feedMmRev),
          costPerPiece: num(t.costPerPiece) ?? null,
          toolPrice: num(t.toolPrice) ?? null,
          insertPrice: t.insertId ? num(t.insertPrice) ?? null : null,
        })),
        gauges: op.gauges.filter(g => g.parameter).map(g => ({
          gaugeId: g.gaugeId || null,
          parameter: g.parameter,
          nominalMm: num(g.nominalMm),
          tolerancePlusMm: num(g.tolerancePlusMm),
          toleranceMinusMm: num(g.toleranceMinusMm),
          unit: g.unit ?? 'mm',
          checkFrequency: g.checkFrequency,
          notes: g.notes,
        })),
      }
      }))
    },
    onSuccess: () => {
      // Edits made while this save was on its way stay unsaved (the next save sends them)
      if (opsRef.current === savedOps.current) { setDirty(false); clearDraft() }
      refresh()
      // On the item page the top Save reports it
      if (!scoped) toast({ title: 'Routing saved', description: routing.approvedAt ? 'It is a Draft again. Approve it when ready.' : undefined })
      onSaved?.()
    },
    onError: (err: any) => { if (!scoped) toast({ title: 'Could not save', description: err?.response?.data?.message ?? err?.message, variant: 'destructive' }) },
  })

  const change = (updater: (prev: EditableOp[]) => EditableOp[]) => { setOps(updater); setDirty(true) }
  const updateOp = (index: number, field: string, value: any) => change(prev => prev.map((op, i) => (i === index ? { ...op, [field]: value } : op)))
  /** Moves the step at `index` to position `target` (0-based) and keeps it selected. */
  /** Moves the step at `index` to position `target` (0-based); the moved step blinks, the ones it pushed aside blink lightly */
  const moveOp = (index: number, target: number) => {
    if (target < 0 || target >= ops.length || target === index) return
    const keyOf = (o: EditableOp, i: number) => o.id || o._tempId || String(i)
    const before = ops.map(keyOf)
    const next = [...ops]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    const shifted = next.map(keyOf).filter((k, i) => k !== keyOf(moved, index) && before.indexOf(k) !== i)
    change(() => next)
    setSelected(target)
    setFlash(null)
    requestAnimationFrame(() => setFlash({ moved: keyOf(moved, index), shifted }))
    toast({ title: `${nameOf(moved) ?? 'Operation'} moved from ${index + 1} to ${target + 1}`, description: shifted.length ? `${shifted.length} other step${shifted.length === 1 ? '' : 's'} moved ${target > index ? 'up' : 'down'} one place` : undefined })
  }
  // Blink after a move (cleared when the animation is over)
  const [flash, setFlash] = useState<{ moved: string; shifted: string[] } | null>(null)
  useEffect(() => { if (!flash) return; const t = setTimeout(() => setFlash(null), 1700); return () => clearTimeout(t) }, [flash])
  const flashClass = (o: EditableOp, i: number) => {
    const k = o.id || o._tempId || String(i)
    return flash?.moved === k ? 'route-step-moved' : flash?.shifted.includes(k) ? 'route-step-shifted' : ''
  }
  // Typing a step's position number (left list): which step is being edited
  const [posEdit, setPosEditState] = useState<number | null>(null)
  // The box being edited (a ref: Enter and the blur that follows must not move the step twice)
  const posEditRef = useRef<number | null>(null)
  const setPosEdit = (i: number | null) => { posEditRef.current = i; setPosEditState(i) }
  const commitPos = (index: number, raw: string) => {
    if (posEditRef.current !== index) return
    setPosEdit(null)
    const n = Math.round(Number(raw))
    if (!Number.isFinite(n) || n < 1) return
    moveOp(index, Math.min(ops.length, n) - 1)
  }
  const addOp = () => {
    change(prev => [...prev, { ...blankOp(routingId), sequence: prev.length + 1 }])
    setSelected(ops.length)
    setTab('timing')
  }
  const removeOp = (index: number) => {
    change(prev => prev.filter((_, i) => i !== index))
    setSelected(s => Math.max(0, s > index || s === ops.length - 1 ? s - 1 : s))
  }
  /** Copies arrive as new steps: nothing of the other part's routing is shared, and files stay with their part. */
  const copySteps = (steps: RoutingOperation[]) => {
    const first = ops.length
    change(prev => [...prev, ...steps.map((s): EditableOp => ({
      ...s,
      id: '',
      _tempId: tempId(),
      routingId,
      drawingFile: null,
      setupSheetFile: null,
      fixturePhotoFile: null,
      tools: (s.tools ?? []).map(({ id: _id, routingOperationId: _op, ...t }) => t),
      gauges: (s.gauges ?? []).map(({ id: _id, routingOperationId: _op, ...g }) => g),
    }))])
    setSelected(first)
  }
  const addGauge = (o: number) => change(prev => prev.map((op, i) => (i === o ? { ...op, gauges: [...op.gauges, blankGauge()] } : op)))
  const updateGauge = (o: number, g: number, field: string, value: any) =>
    change(prev => prev.map((op, i) => (i !== o ? op : { ...op, gauges: op.gauges.map((x, j) => (j === g ? { ...x, [field]: value } : x)) })))
  const removeGauge = (o: number, g: number) => change(prev => prev.map((op, i) => (i !== o ? op : { ...op, gauges: op.gauges.filter((_, j) => j !== g) })))
  const discard = () => { setOps(fromRouting(routing)); setDirty(false); clearDraft() }
  // Item page: saved / discarded with the page's Save (outside it, the bar below does it)
  useEditSection('routing', dirty && !readOnly, { save: () => saveMutation.mutateAsync(), discard, autoSave: !routing.approvedAt })
  // Moving to another step or another tab of the step means the previous one is finished: save it now
  const firstView = useRef(true)
  useEffect(() => {
    if (firstView.current) { firstView.current = false; return }
    if (dirty && !readOnly) saveNow()
  }, [selected, tab]) // eslint-disable-line react-hooks/exhaustive-deps
  // Approved routing: keep the unsaved edits on this device while they exist
  useEffect(() => {
    if (!routing.approvedAt || readOnly || !dirty) return
    try { localStorage.setItem(draftKey, JSON.stringify({ base: baseOf, ops })); setHasDraft(true) } catch { /* not kept */ }
  }, [ops, dirty, readOnly]) // eslint-disable-line react-hooks/exhaustive-deps
  // Edit mode opened again after a reload: bring the kept edits back
  useEffect(() => {
    if (readOnly || dirty || !routing.approvedAt) return
    const d = readDraft()
    if (d) { setOps(d); setDirty(true); toast({ title: 'Your unsaved routing changes were restored', description: 'Press Save to keep them, or Discard to drop them.' }) }
  }, [readOnly]) // eslint-disable-line react-hooks/exhaustive-deps

  const ed = readOnly ? '' : EDITABLE
  const nameOf = (op: EditableOp) => (allOperations as any[]).find((o: any) => o.id === op.operationId)?.name ?? op.operation?.name
  const typeOf = (op: EditableOp): string | undefined => (allOperations as any[]).find((o: any) => o.id === op.operationId)?.operationType ?? op.operation?.operationType
  /** Machine / In-house / Outside: as chosen, else from the outsourced flag and the operation type */
  function kindOf(op: EditableOp): WorkType {
    const k = workTypeOf(op, typeOf(op))
    // "Outside" is chosen on the item's Outside tab; here a step shows its own kind (machine / in-house) — only an
    // outside-only operation (plating, heat treatment…) stays Outside
    return k === 'OUTSIDE' && typeOf(op) !== 'EXTERNAL' ? (defaultWorkTypeFor(typeOf(op)) === 'MANUAL' ? 'MANUAL' : 'MACHINE') : k
  }
  const setKind = (index: number, kind: WorkType) => change(prev => prev.map((o, i) => (i !== index ? o : {
    ...o, workType: kind, isExternal: kind === 'OUTSIDE' ? true : o.isExternal,
    // A machine setup is approved before the rest; in-house and outside work have nothing to set up
    settingApprovalRequired: kind === 'MACHINE',
  })))

  const opIndex = Math.min(selected, Math.max(ops.length - 1, 0))
  const op = ops[opIndex] as EditableOp | undefined
  const opKey = op ? op.id || op._tempId || String(opIndex) : ''
  const kind: WorkType = op ? kindOf(op) : 'MACHINE'
  // Tabs by kind: outside opens on Vendor; in-house has no Tools; machine has no Vendor
  const tabsOf: Record<WorkType, string[]> = {
    MACHINE: ['timing', 'tools', 'quality', 'files', 'process', 'nc'],
    MANUAL: ['timing', 'quality', 'files', 'process'],
    OUTSIDE: ['vendor', 'quality', 'files'],
  }
  const activeTab = tabsOf[kind].includes(tab) ? tab : tabsOf[kind][0]
  // Setup numbers count machine steps only
  const setupNo = op ? ops.slice(0, opIndex + 1).filter(o => kindOf(o) === 'MACHINE').length : 0
  const fileCount = op ? [op.drawingFile, op.setupSheetFile, op.fixturePhotoFile].filter(Boolean).length : 0
  const opTitle = op ? nameOf(op) : undefined
  /** "VMC-01", "Any VMC" or "Any machine" */
  function runsOnLabel(o: EditableOp) {
    if (o.machineId) return o.machine?.code ?? 'Machine'
    if (!o.machineType) return 'Any machine'
    return `Any ${machineTypes.find(t => t.code === o.machineType)?.name ?? o.machineType}`
  }

  return (
    <Card>
      <CardContent className="space-y-3 p-3 sm:p-4">
        {readOnly && hasDraft && routing.approvedAt && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <span>You have unsaved routing changes from before the page was closed or reloaded.</span>
            <Button type="button" size="sm" variant="outline" onClick={requestEdit}>Edit and restore them</Button>
          </div>
        )}
        {routing.approvedAt && !readOnly && (
          <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">This routing is approved. Saving changes or changing a file puts it back to Draft, so it needs approving again.</p>
        )}
        <div className={cn('grid min-w-0 grid-cols-1 items-start gap-4', railOpen ? 'lg:grid-cols-[16rem_minmax(0,1fr)]' : 'lg:grid-cols-[3.5rem_minmax(0,1fr)]')}>
          {/* ── The part and its operations ── */}
          <aside className="min-w-0 space-y-2 rounded-lg border p-2">
            {!railOpen ? (
              <div className="flex flex-row flex-wrap items-center gap-2 lg:flex-col">
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Show the operations list" title="Show the operations list" onClick={toggleRail}><PanelLeftOpen className="h-4 w-4" /></Button>
                {routing.itemId && (
                  <Link to={`/master/items/${routing.itemId}`} title="Part overview" aria-label="Part overview" className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-muted/60"><LayoutGrid className="h-4 w-4" /></Link>
                )}
                {ops.map((o, i) => (
                  <button key={o.id || o._tempId || i} type="button" title={nameOf(o) || 'Choose the operation'} aria-label={`Operation ${i + 1}: ${nameOf(o) || 'not chosen'}`}
                    aria-current={i === opIndex ? 'step' : undefined} onClick={() => setSelected(i)}
                    className={cn('flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold', i === opIndex ? 'bg-primary text-primary-foreground' : 'border bg-background hover:bg-muted/60')}>{i + 1}</button>
                ))}
                {!readOnly && <Button type="button" variant="outline" size="icon" className="h-8 w-8 border-dashed" aria-label="Add operation" title="Add operation" onClick={addOp}><Plus className="h-4 w-4" /></Button>}
              </div>
            ) : (<>
            {routing.itemId && (
              <Link to={`/master/items/${routing.itemId}`} className="flex items-center gap-3 rounded-md p-2 transition-colors hover:bg-muted/60">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
                  {partPhoto
                    ? <img src={getFileUrl(partPhoto.filePath) ?? undefined} alt="Part photo" className="h-full w-full object-cover" />
                    : <LayoutGrid className="h-4 w-4" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium">Part overview</span>
                  <span className="block truncate text-xs text-muted-foreground">Drawing, picture, details, revisions</span>
                </span>
              </Link>
            )}
            <div className="flex items-start justify-between gap-2 border-t px-2 pt-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-semibold">
                  Operations
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">{ops.length}</span>
                </p>
                {!readOnly && ops.length > 1 && <p className="mt-0.5 text-xs text-muted-foreground">Drag a step to change the order</p>}
              </div>
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label="Fold the operations list" title="Fold the list for more room" onClick={toggleRail}><PanelLeftClose className="h-4 w-4" /></Button>
            </div>
            <ol className="space-y-1">
              {ops.map((o, i) => {
                const k = kindOf(o)
                const KindIcon = WORK_KINDS[k].icon
                const sub = k === 'OUTSIDE'
                  ? ['Outside']
                  : k === 'MANUAL'
                    ? ['In-house', formatStepTime(o.cycleTimeMin)].filter(Boolean)
                    : [runsOnLabel(o), formatStepTime(o.cycleTimeMin), o.tools.length ? `${o.tools.length} tool${o.tools.length === 1 ? '' : 's'}` : ''].filter(Boolean)
                if (k !== 'OUTSIDE' && o.isExternal) sub.push('outside now')
                return (
                  <li
                    key={o.id || o._tempId || i}
                    draggable={!readOnly && ops.length > 1}
                    onDragStart={() => setDragFrom(i)}
                    onDragEnd={() => setDragFrom(null)}
                    onDragOver={(e) => { if (dragFrom !== null) e.preventDefault() }}
                    onDrop={(e) => { e.preventDefault(); if (dragFrom !== null) moveOp(dragFrom, i); setDragFrom(null) }}
                    className={cn(dragFrom === i && 'opacity-50')}
                  >
                    <button
                      type="button"
                      aria-current={i === opIndex ? 'step' : undefined}
                      onClick={() => setSelected(i)}
                      className={cn('flex w-full cursor-pointer items-center gap-2 rounded-md border border-transparent p-2 text-left transition-colors hover:bg-muted/60', i === opIndex && 'border-primary bg-primary/5', flashClass(o, i))}
                    >
                      {posEdit === i ? (
                        <input
                          autoFocus type="number" min={1} max={ops.length} defaultValue={i + 1} aria-label="Move to position"
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') commitPos(i, e.currentTarget.value); if (e.key === 'Escape') setPosEdit(null) }}
                          onBlur={(e) => commitPos(i, e.currentTarget.value)}
                          className="h-7 w-10 shrink-0 rounded-md border-2 border-primary bg-background text-center text-xs font-bold tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                        />
                      ) : (
                        <span
                          role={readOnly || ops.length < 2 ? undefined : 'button'}
                          tabIndex={readOnly || ops.length < 2 ? undefined : 0}
                          title={readOnly || ops.length < 2 ? undefined : 'Tap to type a new position'}
                          onClick={(e) => { if (readOnly || ops.length < 2) return; e.stopPropagation(); setPosEdit(i) }}
                          onKeyDown={(e) => { if (!readOnly && ops.length > 1 && e.key === 'Enter') { e.stopPropagation(); setPosEdit(i) } }}
                          className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground',
                            !readOnly && ops.length > 1 && 'cursor-text ring-offset-1 hover:ring-2 hover:ring-primary/50')}>{i + 1}</span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{nameOf(o) || 'Choose the operation'}</span>
                        <span className="flex items-center gap-1 truncate text-xs text-muted-foreground"><KindIcon className={cn('h-3 w-3 shrink-0', WORK_KINDS[k].tone)} />{sub.join(' · ')}</span>
                      </span>
                      {!readOnly && ops.length > 1 && <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-muted-foreground" />}
                    </button>
                  </li>
                )
              })}
            </ol>
            {!readOnly && (
              <div className="space-y-1">
                <Button type="button" variant="outline" size="sm" className="w-full border-dashed" onClick={addOp}><Plus className="mr-2 h-4 w-4" />Add operation</Button>
                <Button type="button" variant="ghost" size="sm" className="w-full justify-start text-muted-foreground" onClick={() => setCopyOpen(true)}>
                  <Copy className="mr-2 h-4 w-4" />Copy operations from another part
                </Button>
              </div>
            )}
            </>)}
          </aside>

          {/* ── The chosen operation ── */}
          {!op ? (
            <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
              {readOnly ? 'No operations.' : <>No operations yet. Press <b>Add operation</b>, or copy them from another part.</>}
            </div>
          ) : (
            <div className="min-w-0 space-y-3 rounded-lg border p-3 sm:p-4">
              <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-lg font-bold tabular-nums text-primary-foreground" aria-hidden>{opIndex + 1}</span>
                <div className="min-w-0 flex-1 basis-60">
                  {readOnly ? (
                    <h3 className="truncate text-lg font-semibold leading-tight">{opTitle || 'Unknown operation'}</h3>
                  ) : (
                    <div className="max-w-md">
                      <RoutingPicker
                        ariaLabel="Operation"
                        value={op.operationId}
                        disabled={optionsLoading}
                        createEntity="operation"
                        placeholder={optionsLoading ? 'Loading…' : 'Select operation...'}
                        emptyText="No operation matches"
                        className={`font-semibold ${ed}`}
                        options={(allOperations as { id: string; name: string; code?: string }[]).map(o => ({ value: o.id, label: o.name, sub: o.code }))}
                        onChange={v => {
                          updateOp(opIndex, 'operationId', v)
                          // A new step takes the operation's usual kind (deburring → in-house, plating → outside…)
                          if (!op.id) setKind(opIndex, defaultWorkTypeFor((allOperations as { id: string; operationType?: string }[]).find(o => o.id === v)?.operationType))
                        }}
                      />
                    </div>
                  )}
                  <p className={cn('mt-1 flex items-center gap-1.5 text-xs font-medium', WORK_KINDS[kind].tone)}>
                    {kind === 'OUTSIDE'
                      ? <><Truck className="h-3.5 w-3.5" />Outside work — a vendor does it</>
                      : kind === 'MANUAL'
                        ? <><Hand className="h-3.5 w-3.5" />In-house work — no machine, any operator</>
                        : <><Cpu className="h-3.5 w-3.5" />Machine operation · setup {setupNo}</>}
                  </p>
                  {kind !== 'OUTSIDE' && op.isExternal && (
                    <p className="mt-0.5 flex items-center gap-1 text-xs text-amber-700">
                      <Truck className="h-3 w-3" />Done by a vendor for now{op.externalRate ? ` · ₹${Number(op.externalRate)} / pc` : ''} — see Master → Outside work
                    </p>
                  )}
                </div>

                {/* Where this step sits: Step [n] of N, with previous / next and remove */}
                <div className="flex shrink-0 items-center gap-2">
                  <div className="flex items-center gap-1.5 rounded-md border bg-muted/30 px-2 py-1 text-xs text-muted-foreground">
                    <span>Step</span>
                    {!readOnly && ops.length > 1 ? (
                      <input
                        key={`${opKey}-${opIndex}`} type="number" min={1} max={ops.length} defaultValue={opIndex + 1}
                        aria-label="Position of this operation" title="Type a number to move this step"
                        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                        onBlur={(e) => { const n = Math.round(Number(e.currentTarget.value)); if (n >= 1 && n !== opIndex + 1) moveOp(opIndex, Math.min(ops.length, n) - 1) }}
                        className="h-7 w-11 rounded border bg-background text-center text-sm font-semibold tabular-nums text-foreground outline-none [appearance:textfield] focus:border-primary focus:ring-1 focus:ring-primary [&::-webkit-inner-spin-button]:appearance-none"
                      />
                    ) : (
                      <span className="font-semibold tabular-nums text-foreground">{opIndex + 1}</span>
                    )}
                    <span>of {ops.length}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Previous operation" disabled={opIndex === 0} onClick={() => setSelected(opIndex - 1)}><ChevronLeft className="h-4 w-4" /></Button>
                    <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Next operation" disabled={opIndex >= ops.length - 1} onClick={() => setSelected(opIndex + 1)}><ChevronRight className="h-4 w-4" /></Button>
                    {!readOnly && (
                      <Button type="button" variant="outline" size="icon" className="h-8 w-8 text-destructive hover:bg-destructive/10" aria-label="Remove operation" title="Remove operation"
                        onClick={() => void confirmAction(`Remove operation ${opIndex + 1}${opTitle ? ` (${opTitle})` : ''}?`).then((ok) => ok && removeOp(opIndex))}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              {/* How the step is done, and on what: two labelled fields side by side */}
              <div className="grid gap-x-6 gap-y-3 rounded-md border bg-muted/20 p-3 sm:grid-cols-[auto_minmax(0,1fr)]">
                <div className="space-y-1.5">
                  <p id={`${opKey}-kind`} className="text-xs font-medium text-muted-foreground">Done by</p>
                  <div role="radiogroup" aria-labelledby={`${opKey}-kind`} className="inline-flex rounded-lg border bg-background p-1">
                  {WORK_TYPE_ORDER.filter(k => k !== 'OUTSIDE').map(k => {
                    const K = WORK_KINDS[k]
                    const on = kind === k
                    return (
                      <button key={k} type="button" role="radio" aria-checked={on} disabled={readOnly} title={K.hint}
                        onClick={() => !on && setKind(opIndex, k)}
                        className={cn('inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-default',
                          on ? cn('bg-muted shadow-sm', K.tone) : 'text-muted-foreground hover:text-foreground')}>
                        <K.icon className="h-4 w-4" />{K.label}
                      </button>
                    )
                  })}
                  </div>
                </div>
                {kind === 'MACHINE' && (
                  <div className="min-w-0 space-y-1.5">
                    <p className="text-xs font-medium text-muted-foreground">Runs on</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button type="button" variant="outline" disabled={readOnly} onClick={() => setRunsOnOpen(true)} aria-label="Runs on"
                        className={`h-10 min-w-52 max-w-full justify-start gap-2 bg-background font-normal text-foreground disabled:opacity-100 ${ed}`}>
                        <Cpu className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <span className="truncate font-medium">{runsOnLabel(op)}</span>
                        {op.machine?.name && <span className="truncate text-xs text-muted-foreground">{op.machine.name}</span>}
                      </Button>
                      {op.machine && op.machine.isActive === false && <span className="text-xs font-medium text-destructive">Not active</span>}
                    </div>
                    {!op.machineType && showToolCost && (
                      <p className="text-xs text-muted-foreground">Quotes use the shop labour rate until a machine type is picked.</p>
                    )}
                  </div>
                )}
              </div>

              <Tabs key={opKey} value={activeTab} onValueChange={setTab}>
                <TabsList className="h-auto w-full flex-wrap justify-start">
                  {kind !== 'OUTSIDE' && <TabsTrigger value="timing">Timing</TabsTrigger>}
                  {kind === 'MACHINE' && <TabsTrigger value="tools">Tools &amp; inserts{op.tools.length ? ` (${op.tools.length})` : ''}</TabsTrigger>}
                  <TabsTrigger value="quality">Dimensions{op.gauges.length ? ` (${op.gauges.length})` : ''}</TabsTrigger>
                  <TabsTrigger value="files">Files{fileCount ? ` (${fileCount})` : ''}</TabsTrigger>
                  {kind !== 'OUTSIDE' && <TabsTrigger value="process">{kind === 'MANUAL' ? 'Instructions' : 'Process'}</TabsTrigger>}
                  {kind === 'MACHINE' && <TabsTrigger value="nc"><FileCode className="mr-1 h-3.5 w-3.5" />Setup &amp; NC program</TabsTrigger>}
                  {kind !== 'OUTSIDE' && <TabsTrigger value="wi">Work instruction</TabsTrigger>}
                  {kind === 'OUTSIDE' && <TabsTrigger value="vendor"><Truck className="mr-1 h-3.5 w-3.5" />Vendor</TabsTrigger>}
                </TabsList>

                {/* SETUP & NC PROGRAM: the step's whole NC workflow, here in the routing */}
                {kind === 'MACHINE' && (
                  <TabsContent value="nc" className="mt-3">
                    {op.id
                      ? <StepNcPanel op={{ id: op.id, sequence: op.sequence, ncProgramRef: op.ncProgramRef }} itemCode={itemCode ?? routing.item?.code ?? 'ITEM'} />
                      : <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Save the routing first — then this step gets its setup plan and NC program here.</p>}
                  </TabsContent>
                )}

                {/* WORK INSTRUCTION: the controlling document of a machine without an NC program */}
                {kind !== 'OUTSIDE' && (
                  <TabsContent value="wi" className="mt-3">
                    {op.id
                      ? <StepWorkInstructionPanel opId={op.id} />
                      : <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Save the routing first — then this step gets its work instruction here.</p>}
                  </TabsContent>
                )}

                {/* OUTSIDE: any setup can be sent to a vendor (its cost per piece prices the quote; how long it takes
                    is set when the lot is made, it depends on the lot size) */}
                <TabsContent value="vendor" className="mt-3 space-y-3">
                  {kind === 'OUTSIDE' ? (
                    <>
                      <StepVendorTab op={op} readOnly={readOnly} editClass={ed} update={(f, v) => updateOp(opIndex, f, v)} />
                      <p className="text-xs text-muted-foreground">All setups and their vendors: Master → Outside work.</p>
                      {!readOnly && (
                        <Button type="button" variant="outline" size="sm" onClick={() => setKind(opIndex, defaultWorkTypeFor(typeOf(op)) === 'MANUAL' ? 'MANUAL' : 'MACHINE')}>
                          Do this setup in the shop again
                        </Button>
                      )}
                    </>
                  ) : null}
                </TabsContent>

                {/* TIMING */}
                {kind !== 'OUTSIDE' && (
                  <TabsContent value="timing" className="mt-3">
                    <StepTimingTab op={op as RoutingOperation} readOnly={readOnly} editClass={ed} update={(f, v) => updateOp(opIndex, f, v)} />
                  </TabsContent>
                )}

                {/* TOOLS & INSERTS */}
                {kind === 'MACHINE' && (
                  <TabsContent value="tools" className="mt-3">
                    <StepToolsTab
                      op={{ ...op, pocketCount: pocketsOf(op, op.tools) } as RoutingOperation}
                      tools={op.tools}
                      allTools={allTools}
                      allInserts={allInserts}
                      showCost={showToolCost}
                      readOnly={readOnly}
                      editClass={ed}
                      updateOp={(f, v) => updateOp(opIndex, f, v)}
                      setTools={next => updateOp(opIndex, 'tools', next)}
                    />
                  </TabsContent>
                )}

                {/* QUALITY */}
                <TabsContent value="quality" className="mt-3">
                  <StepQualityTab op={op} readOnly={readOnly} editClass={ed} update={(f, v) => updateOp(opIndex, f, v)}
                    gauges={allGauges as { id: string; code: string; name: string }[]} addGauge={() => addGauge(opIndex)}
                    updateGauge={(g, f, v) => updateGauge(opIndex, g, f, v)} removeGauge={(g) => removeGauge(opIndex, g)}
                    onOpenDimensions={readOnly ? undefined : onOpenDimensions} />
                </TabsContent>

                {/* FILES */}
                <TabsContent value="files" className="mt-3">
                  <StepFilesTab
                    op={op as RoutingOperation}
                    partDrawingNo={routing.latestDrawing?.drawingNo ?? routing.item?.drawingNo}
                    readOnly={readOnly}
                    onChanged={(f, path) => {
                      // Already stored: on screen right away, without counting as an unsaved change
                      setOps(prev => prev.map((o, i) => (i === opIndex ? { ...o, [f]: path } : o)))
                      refresh()
                      toast({ title: path ? 'File saved' : 'File removed', description: routing.approvedAt ? 'The routing is a Draft again. Approve it when ready.' : undefined })
                    }}
                  />
                </TabsContent>

                {/* PROCESS: cutting data, program, instructions (in-house: instructions only) */}
                {kind !== 'OUTSIDE' && (
                  <TabsContent value="process" className="mt-3 space-y-3">
                    <StepProcessTab op={op} readOnly={readOnly} editClass={ed} update={(f, v) => updateOp(opIndex, f, v)} machine={kind === 'MACHINE'} />
                  </TabsContent>
                )}
              </Tabs>
            </div>
          )}
        </div>

        {op && (
          <RunsOnDialog open={runsOnOpen} onOpenChange={setRunsOnOpen} types={machineTypes}
            value={{ machineType: op.machineType ?? null, machineId: op.machineId ?? null }}
            onPick={v => change(prev => prev.map((o, i) => (i === opIndex ? { ...o, ...v, machineType: v.machineType ?? undefined } : o)))} />
        )}
        <CopyStepsDialog open={copyOpen} currentItemId={routing.itemId} onOpenChange={setCopyOpen} onCopy={copySteps} />

        {dirty && !readOnly && !scoped && (
          <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-2 rounded-md border border-sky-300 bg-sky-50 px-4 py-2 text-sm shadow-md">
            <span className="text-sky-900">Unsaved routing changes{routing.approvedAt ? ': saving puts the approved routing back to Draft' : ''}.</span>
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => void confirmAction('Discard the unsaved routing changes?').then((ok) => ok && discard())}>
                <Undo2 className="mr-1 h-3.5 w-3.5" />Discard
              </Button>
              <Button type="button" size="sm" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
                <Save className="mr-1 h-3.5 w-3.5" />{saveMutation.isPending ? 'Saving…' : 'Save changes'}
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

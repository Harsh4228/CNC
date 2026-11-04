/**
 * The routing's process sheet editor. Left: the part and its operations (pick, drag to reorder, add, copy from
 * another part). Right: the chosen operation with its tabs: Timing, Tools & inserts, Quality, Files, Process
 * (or Vendor when it is outsourced). Used by the Routings page and the item's Routing tab.
 * Changes are kept on screen until "Save changes"; saving an approved routing puts it back to Draft.
 * Files are the exception: they are stored as soon as they are uploaded (routing/StepFilesTab).
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Copy, Cpu, FileCode, GripVertical, LayoutGrid, MoreHorizontal, Plus, Save, Trash2, Truck, Undo2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { Switch } from '@/components/ui/switch'
import { Card, CardContent } from '@/components/ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { WithAdd } from '@/components/shared/AddNewButton'
import { EDITABLE, useEditMode, useEditSection } from '@/components/shared/editModeContext'
import { toast } from '@/components/ui/use-toast'
import { NcProgramDialog } from './NcProgramDialog'
import { CopyStepsDialog } from './routing/CopyStepsDialog'
import { StepFilesTab } from './routing/StepFilesTab'
import { StepTimingTab } from './routing/StepTimingTab'
import { pocketsOf, StepToolsTab } from './routing/StepToolsTab'
import { masterApi } from '@/lib/api'
import type { CuttingInsert, RoutingOperation, OperationTool, OperationGauge, Tool } from '@/types'
import { MACHINE_TYPES } from '@/lib/machineCost'
import { formatStepTime, pocketNumber } from '@/lib/stepTime'
import { usePermissions } from '@/hooks/usePermissions'
import { cn } from '@/lib/utils'

const COOLANT_TYPES = ['DRY', 'FLOOD', 'MIST', 'THROUGH_SPINDLE']
const QUALITY_CHECK_TYPES = ['NONE', 'FIRST_PIECE', 'PATROL', 'FINAL']
/** Operations without a machine setup: no setting approval */
const NO_SETUP_TYPES = ['INSPECTION', 'QUALITY_CHECK', 'DEBURRING', 'ASSEMBLY', 'EXTERNAL']
/** Radix Select can't use '' as an item value: this stands for "none" */
const NONE = '__none__'

interface EditableOp extends Omit<RoutingOperation, 'tools' | 'gauges'> {
  _tempId?: string
  tools: OperationTool[]
  gauges: OperationGauge[]
}

const tempId = () => Math.random().toString(36).slice(2)
const blankOp = (routingId: string): EditableOp => ({
  id: '', _tempId: tempId(), routingId, sequence: 0, operationId: '', isExternal: false, settingApprovalRequired: true, tools: [], gauges: [],
})
const blankGauge = (): OperationGauge => ({ parameter: '', unit: 'mm', checkFrequency: 'FIRST_PIECE' })

const num = (v: unknown) => (v === '' || v === null || v === undefined ? undefined : Number(v))
const blank = (v: unknown) => v === null || v === undefined || v === ''
const fromRouting = (routing: any): EditableOp[] => (routing?.operations ?? []).map((op: any) => ({ ...op, tools: op.tools ?? [], gauges: op.gauges ?? [] }))

/** What the server would refuse, said in the words of the screen. */
const toolProblem = (ops: EditableOp[]): string | null => {
  for (const [i, op] of ops.entries()) {
    if (op.isExternal) continue
    const seen = new Set<number>()
    for (const t of op.tools) {
      const pocket = pocketNumber(t.toolPosition)
      const where = `Operation ${i + 1}${pocket !== null ? `, pocket ${pocket}` : ''}`
      if (!t.toolId && t.insertId) return `${where}: pick the tool that holds the insert`
      if (!t.toolId) continue
      if (pocket !== null && seen.has(pocket)) return `${where}: this pocket is used twice`
      if (pocket !== null) seen.add(pocket)
      if (t.insertId && !t.expectedLifePieces && blank(t.costPerPiece)) return `${where}: enter the pieces per edge of the insert`
    }
  }
  return null
}

export function RoutingProcessEditor({ routing, readOnly, onSaved, onDirtyChange, itemCode }: {
  /** Full routing (GET /master/routings/:id or /master/items/:id/routing) */
  routing: any
  readOnly: boolean
  onSaved?: () => void
  onDirtyChange?: (dirty: boolean) => void
  /** For NC program numbers (default: the routing's item) */
  itemCode?: string
}) {
  const qc = useQueryClient()
  const { scoped } = useEditMode()
  const routingId: string = routing.id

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
  const [selected, setSelected] = useState(0)
  const [tab, setTab] = useState('timing')
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [copyOpen, setCopyOpen] = useState(false)
  /** Saved step whose NC program dialog is open */
  const [ncOp, setNcOp] = useState<any>(null)

  // Fresh copy when the saved routing changes (not while there are unsaved edits)
  useEffect(() => { if (!dirty) setOps(fromRouting(routing)) }, [routing]) // eslint-disable-line react-hooks/exhaustive-deps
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
      const missing = ops.findIndex(op => !op.operationId)
      if (missing >= 0) throw new Error(`Operation ${missing + 1}: choose the operation`)
      const problem = toolProblem(ops)
      if (problem) throw new Error(problem)
      return masterApi.updateRoutingOperations(routingId, ops.map((op, i) => {
        // Outsourced: the vendor does the work, so no machine, times, cutting data, tools or NC program
        const ext = op.isExternal
        const mc = <T,>(v: T) => (ext ? null : v)
        return {
        // Existing steps keep their id so drawing dimensions, NC programs and job cards stay linked
        id: op.id || undefined,
        operationId: op.operationId,
        machineType: mc(op.machineType || null),
        setupTimeMin: mc(num(op.setupTimeMin)),
        cycleTimeMin: mc(num(op.cycleTimeMin)),
        loadUnloadTimeMin: mc(num(op.loadUnloadTimeMin)),
        qtyCheckEvery: num(op.qtyCheckEvery),
        usualBatch: num(op.usualBatch),
        inputWeightKg: num(op.inputWeightKg),
        outputWeightKg: num(op.outputWeightKg),
        pocketCount: mc(num(op.pocketCount)),
        isExternal: op.isExternal,
        vendorId: op.isExternal ? op.vendorId || null : null,
        externalRate: op.isExternal ? num(op.externalRate) ?? null : null,
        externalRateUnit: op.isExternal && num(op.externalRate) !== undefined ? op.externalRateUnit || 'PIECE' : null,
        notes: op.notes,
        cuttingSpeedMmin: mc(num(op.cuttingSpeedMmin)),
        feedMmRev: mc(num(op.feedMmRev)),
        depthOfCutMm: mc(num(op.depthOfCutMm)),
        spindleRpm: mc(num(op.spindleRpm)),
        coolantType: mc(op.coolantType),
        fixtureCode: mc(op.fixtureCode),
        surfaceFinishRa: mc(num(op.surfaceFinishRa)),
        workInstructions: op.workInstructions,
        qualityCheckType: op.qualityCheckType,
        inspectionFrequency: num(op.inspectionFrequency),
        // Setting approval is a switch; outsourced steps never have one. The size is always the default (5)
        settingApprovalRequired: op.isExternal ? false : op.settingApprovalRequired !== false,
        firstOffQty: null,
        ncProgramRef: mc(op.ncProgramRef),
        sequence: i + 1,
        tools: ext ? [] : op.tools.filter(t => t.toolId).map(t => ({
          toolId: t.toolId,
          insertId: t.insertId || null,
          toolPosition: t.toolPosition,
          quantity: Number(t.quantity) || 1,
          expectedLifePieces: num(t.expectedLifePieces),
          insertGrade: t.insertId ? null : t.insertGrade,
          cuttingSpeedMmin: num(t.cuttingSpeedMmin),
          feedMmRev: num(t.feedMmRev),
          costPerPiece: num(t.costPerPiece) ?? null,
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
      setDirty(false)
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
  const moveOp = (index: number, target: number) => {
    if (target < 0 || target >= ops.length || target === index) return
    change(prev => {
      const next = [...prev]
      const [moved] = next.splice(index, 1)
      next.splice(target, 0, moved)
      return next
    })
    setSelected(target)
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
  const discard = () => { setOps(fromRouting(routing)); setDirty(false) }
  // Item page: saved / discarded with the page's Save (outside it, the bar below does it)
  useEditSection('routing', dirty && !readOnly, { save: () => saveMutation.mutateAsync(), discard })

  const ed = readOnly ? '' : EDITABLE
  const field = (label: string, input: React.ReactNode) => (
    <div><p className="mb-1 text-xs text-muted-foreground">{label}</p>{input}</div>
  )
  const nameOf = (op: EditableOp) => (allOperations as any[]).find((o: any) => o.id === op.operationId)?.name ?? op.operation?.name
  const typeOf = (op: EditableOp): string | undefined => (allOperations as any[]).find((o: any) => o.id === op.operationId)?.operationType ?? op.operation?.operationType

  const opIndex = Math.min(selected, Math.max(ops.length - 1, 0))
  const op = ops[opIndex] as EditableOp | undefined
  const opKey = op ? op.id || op._tempId || String(opIndex) : ''
  // An outsourced step has no Timing or Tools; it opens on Vendor, and the other way round
  const activeTab = op?.isExternal ? (tab === 'timing' || tab === 'tools' || tab === 'process' ? 'vendor' : tab) : tab === 'vendor' ? 'timing' : tab
  const setupNo = op ? ops.slice(0, opIndex + 1).filter(o => !o.isExternal && !NO_SETUP_TYPES.includes(typeOf(o) ?? '')).length : 0
  const fileCount = op ? [op.drawingFile, op.setupSheetFile, op.fixturePhotoFile].filter(Boolean).length : 0
  const opTitle = op ? nameOf(op) : undefined

  return (
    <Card>
      <CardContent className="space-y-3 p-3 sm:p-4">
        {routing.approvedAt && !readOnly && (
          <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">This routing is approved. Saving changes or changing a file puts it back to Draft, so it needs approving again.</p>
        )}
        <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
          {/* ── The part and its operations ── */}
          <aside className="min-w-0 space-y-2 rounded-lg border p-2">
            {routing.itemId && (
              <Link to={`/master/items/${routing.itemId}`} className="flex items-center gap-3 rounded-md p-2 transition-colors hover:bg-muted/60">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-muted"><LayoutGrid className="h-4 w-4" /></span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium">Part overview</span>
                  <span className="block truncate text-xs text-muted-foreground">Drawing, picture, details, revisions</span>
                </span>
              </Link>
            )}
            <div className="flex items-center justify-between gap-2 px-2 pt-1 text-xs text-muted-foreground">
              <span className="font-semibold uppercase tracking-wide">Operations · {ops.length}</span>
              {!readOnly && ops.length > 1 && <span>drag to reorder</span>}
            </div>
            <ol className="space-y-1">
              {ops.map((o, i) => {
                const sub = o.isExternal
                  ? ['Outsourced']
                  : [o.machineType ?? 'Any machine', formatStepTime(o.cycleTimeMin), o.tools.length ? `${o.tools.length} tool${o.tools.length === 1 ? '' : 's'}` : ''].filter(Boolean)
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
                      className={cn('flex w-full cursor-pointer items-center gap-2 rounded-md border border-transparent p-2 text-left transition-colors hover:bg-muted/60', i === opIndex && 'border-primary bg-primary/5')}
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{i + 1}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{nameOf(o) || 'Choose the operation'}</span>
                        <span className="block truncate text-xs text-muted-foreground">{sub.join(' · ')}</span>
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
          </aside>

          {/* ── The chosen operation ── */}
          {!op ? (
            <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
              {readOnly ? 'No operations.' : <>No operations yet. Press <b>Add operation</b>, or copy them from another part.</>}
            </div>
          ) : (
            <div className="min-w-0 space-y-3 rounded-lg border p-3 sm:p-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary font-bold text-primary-foreground">{opIndex + 1}</span>
                <div className="min-w-0 flex-1 basis-56">
                  {readOnly ? (
                    <h3 className="truncate text-lg font-semibold">{opTitle || 'Unknown operation'}</h3>
                  ) : (
                    <WithAdd entity="operation" compact>
                      <Select value={op.operationId || undefined} disabled={optionsLoading} onValueChange={v => {
                        updateOp(opIndex, 'operationId', v)
                        // inspection, deburring, assembly… have no machine setup to approve
                        const type = (allOperations as { id: string; operationType?: string }[]).find(o => o.id === v)?.operationType
                        if (type && NO_SETUP_TYPES.includes(type)) updateOp(opIndex, 'settingApprovalRequired', false)
                      }}>
                        <SelectTrigger className={`h-9 max-w-sm font-semibold ${ed}`} aria-label="Operation"><SelectValue placeholder={optionsLoading ? 'Loading…' : 'Select operation...'} /></SelectTrigger>
                        <SelectContent>
                          {(allOperations as any[]).map((o: any) => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </WithAdd>
                  )}
                  <p className="mt-0.5 flex items-center gap-1 text-xs text-primary">
                    {op.isExternal
                      ? <><Truck className="h-3 w-3" />Outsourced operation</>
                      : NO_SETUP_TYPES.includes(typeOf(op) ?? '')
                        ? <><Cpu className="h-3 w-3" />Operation without a machine setup</>
                        : <><Cpu className="h-3 w-3" />Machine operation · setup {setupNo}</>}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Previous operation" disabled={opIndex === 0} onClick={() => setSelected(opIndex - 1)}><ChevronLeft className="h-4 w-4" /></Button>
                  <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Next operation" disabled={opIndex >= ops.length - 1} onClick={() => setSelected(opIndex + 1)}><ChevronRight className="h-4 w-4" /></Button>
                  {!readOnly && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="More actions"><MoreHorizontal className="h-4 w-4" /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem disabled={opIndex === 0} onClick={() => moveOp(opIndex, opIndex - 1)}><ArrowUp className="mr-2 h-4 w-4" />Move up</DropdownMenuItem>
                        <DropdownMenuItem disabled={opIndex >= ops.length - 1} onClick={() => moveOp(opIndex, opIndex + 1)}><ArrowDown className="mr-2 h-4 w-4" />Move down</DropdownMenuItem>
                        {!op.isExternal && (
                          <DropdownMenuItem disabled={!op.id} onClick={() => setNcOp((routing.operations ?? []).find((o: any) => o.id === op.id) ?? op)}>
                            <FileCode className="mr-2 h-4 w-4" />{op.id ? 'NC program' : 'NC program (save first)'}
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem className="text-destructive" onClick={() => window.confirm(`Remove operation ${opIndex + 1}${opTitle ? ` (${opTitle})` : ''}?`) && removeOp(opIndex)}>
                          <Trash2 className="mr-2 h-4 w-4" />Remove operation
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {!op.isExternal && (
                  <label className="flex items-center gap-2 text-sm text-muted-foreground">Runs on
                    <Select value={op.machineType || NONE} disabled={readOnly} onValueChange={v => updateOp(opIndex, 'machineType', v === NONE ? null : v)}>
                      <SelectTrigger className={`h-9 w-44 text-foreground ${ed}`} aria-label="Runs on"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>Any machine</SelectItem>
                        {MACHINE_TYPES.map(t => <SelectItem key={t} value={t}>{t.replace(/_/g, ' ')}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </label>
                )}
                {!readOnly && (
                  <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
                    <Checkbox checked={op.isExternal} onCheckedChange={v => updateOp(opIndex, 'isExternal', !!v)} />
                    Outsourced (done by a vendor)
                  </label>
                )}
                {!op.isExternal && !op.machineType && showToolCost && (
                  <p className="basis-full text-xs text-muted-foreground">Quotes use the shop labour rate until a machine type is picked.</p>
                )}
              </div>

              <Tabs key={opKey} value={activeTab} onValueChange={setTab}>
                <TabsList className="h-auto flex-wrap justify-start">
                  {op.isExternal
                    ? <TabsTrigger value="vendor">Vendor</TabsTrigger>
                    : <>
                        <TabsTrigger value="timing">Timing</TabsTrigger>
                        <TabsTrigger value="tools">Tools &amp; inserts{op.tools.length ? ` (${op.tools.length})` : ''}</TabsTrigger>
                      </>}
                  <TabsTrigger value="quality">Quality{op.gauges.length ? ` (${op.gauges.length})` : ''}</TabsTrigger>
                  <TabsTrigger value="files">Files{fileCount ? ` (${fileCount})` : ''}</TabsTrigger>
                  {!op.isExternal && <TabsTrigger value="process">Process</TabsTrigger>}
                </TabsList>

                {/* VENDOR */}
                {op.isExternal && (
                  <TabsContent value="vendor" className="mt-3">
                    <div className="grid grid-cols-1 gap-3 rounded-md border border-dashed p-3 sm:grid-cols-2 xl:grid-cols-4">
                      {field('Vendor', <VendorCombobox addNew value={op.vendorId ?? ''} onChange={(v: string) => updateOp(opIndex, 'vendorId', v)} disabled={readOnly} className={ed} />)}
                      {field('Vendor rate (₹)', <Input className={`h-9 text-sm ${ed}`} type="number" step="0.01" min="0" value={op.externalRate ?? ''} onChange={e => updateOp(opIndex, 'externalRate', e.target.value)} placeholder="Prices the quote" disabled={readOnly} />)}
                      {field('Rate per', (
                        <Select value={op.externalRateUnit || 'PIECE'} onValueChange={v => updateOp(opIndex, 'externalRateUnit', v)} disabled={readOnly}>
                          <SelectTrigger className={`h-9 text-sm ${ed}`}><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="PIECE">Piece</SelectItem>
                            <SelectItem value="KG">Kg (item weight)</SelectItem>
                          </SelectContent>
                        </Select>
                      ))}
                      {field('Vendor instructions', <Input className={`h-9 text-sm ${ed}`} value={op.notes ?? ''} onChange={e => updateOp(opIndex, 'notes', e.target.value)} placeholder="e.g. Zinc plating 8–12 µm" disabled={readOnly} />)}
                    </div>
                  </TabsContent>
                )}

                {/* TIMING */}
                {!op.isExternal && (
                  <TabsContent value="timing" className="mt-3">
                    <StepTimingTab op={op as RoutingOperation} readOnly={readOnly} editClass={ed} update={(f, v) => updateOp(opIndex, f, v)} />
                  </TabsContent>
                )}

                {/* TOOLS & INSERTS */}
                {!op.isExternal && (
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
                  <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {field('Quality check type', (
                      <Select value={op.qualityCheckType || NONE} onValueChange={v => updateOp(opIndex, 'qualityCheckType', v === NONE ? null : v)} disabled={readOnly}>
                        <SelectTrigger className={`h-9 text-sm ${ed}`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE}>— Not set —</SelectItem>
                          {QUALITY_CHECK_TYPES.map(t => <SelectItem key={t} value={t}>{t.replace('_', ' ')}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    ))}
                    {field('Inspection frequency (every N pcs)', <Input className={`h-9 text-sm ${ed}`} type="number" value={op.inspectionFrequency ?? ''} onChange={e => updateOp(opIndex, 'inspectionFrequency', e.target.value)} placeholder="e.g. 10" disabled={readOnly} />)}
                    {!op.isExternal && (
                      <div className="col-span-full rounded-md border bg-muted/20 p-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-medium">Setting approval</p>
                            <p className="text-xs text-muted-foreground">
                              {op.settingApprovalRequired === false
                                ? 'Off: all pieces can be made straight away on this operation.'
                                : 'On: the first 5 pieces are made and approved before the rest.'}
                            </p>
                          </div>
                          <Switch checked={op.settingApprovalRequired !== false} onCheckedChange={v => updateOp(opIndex, 'settingApprovalRequired', v)} disabled={readOnly} aria-label="Setting approval" />
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="overflow-x-auto rounded-md border">
                    <table className="w-full min-w-[44rem] text-xs">
                      <thead className="bg-muted/50">
                        <tr>
                          <th className="px-2 py-2 text-left font-medium">Parameter / dimension</th>
                          <th className="px-2 py-2 text-left font-medium">Nominal</th>
                          <th className="px-2 py-2 text-left font-medium">+Tol</th>
                          <th className="px-2 py-2 text-left font-medium">-Tol</th>
                          <th className="px-2 py-2 text-left font-medium">Unit</th>
                          <th className="px-2 py-2 text-left font-medium">Gauge</th>
                          <th className="px-2 py-2 text-left font-medium">Frequency</th>
                          {!readOnly && <th className="px-2 py-2"></th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {op.gauges.map((g, gi) => (
                          <tr key={gi}>
                            <td className="px-2 py-1"><Input className={`h-7 text-xs ${ed}`} value={g.parameter} onChange={e => updateGauge(opIndex, gi, 'parameter', e.target.value)} placeholder="OD / ID / Length..." disabled={readOnly} /></td>
                            <td className="px-2 py-1"><Input className={`h-7 w-16 text-xs ${ed}`} type="number" step="0.001" value={g.nominalMm ?? ''} onChange={e => updateGauge(opIndex, gi, 'nominalMm', e.target.value)} disabled={readOnly} /></td>
                            <td className="px-2 py-1"><Input className={`h-7 w-14 text-xs ${ed}`} type="number" step="0.001" value={g.tolerancePlusMm ?? ''} onChange={e => updateGauge(opIndex, gi, 'tolerancePlusMm', e.target.value)} placeholder="0.02" disabled={readOnly} /></td>
                            <td className="px-2 py-1"><Input className={`h-7 w-14 text-xs ${ed}`} type="number" step="0.001" value={g.toleranceMinusMm ?? ''} onChange={e => updateGauge(opIndex, gi, 'toleranceMinusMm', e.target.value)} placeholder="0.02" disabled={readOnly} /></td>
                            <td className="px-2 py-1"><Input className={`h-7 w-14 text-xs ${ed}`} value={g.unit ?? 'mm'} onChange={e => updateGauge(opIndex, gi, 'unit', e.target.value)} disabled={readOnly} /></td>
                            <td className="px-2 py-1">
                              <Select value={g.gaugeId || NONE} onValueChange={v => updateGauge(opIndex, gi, 'gaugeId', v === NONE ? null : v)} disabled={readOnly}>
                                <SelectTrigger className={`h-7 w-40 text-xs ${ed}`}><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value={NONE}>— None —</SelectItem>
                                  {(allGauges as any[]).map((gauge: any) => <SelectItem key={gauge.id} value={gauge.id}>{gauge.code} — {gauge.name}</SelectItem>)}
                                </SelectContent>
                              </Select>
                            </td>
                            <td className="px-2 py-1"><Input className={`h-7 w-24 text-xs ${ed}`} value={g.checkFrequency ?? ''} onChange={e => updateGauge(opIndex, gi, 'checkFrequency', e.target.value)} placeholder="1st + every 10" disabled={readOnly} /></td>
                            {!readOnly && (
                              <td className="px-2 py-1"><Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-destructive" aria-label="Remove check" onClick={() => removeGauge(opIndex, gi)}><Trash2 className="h-3 w-3" /></Button></td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {op.gauges.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">No inspection checks defined</p>}
                  </div>
                  {!readOnly && (
                    <Button type="button" size="sm" variant="outline" className="mt-2 h-7 text-xs" onClick={() => addGauge(opIndex)}><Plus className="mr-1 h-3 w-3" />Add check</Button>
                  )}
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

                {/* PROCESS: cutting data, program, instructions */}
                {!op.isExternal && (
                  <TabsContent value="process" className="mt-3 space-y-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                      {field('NC program ref', <Input className={`h-9 font-mono text-sm ${ed}`} value={op.ncProgramRef ?? ''} onChange={e => updateOp(opIndex, 'ncProgramRef', e.target.value)} placeholder="O1234" disabled={readOnly} />)}
                      {field('Fixture / jig code', <Input className={`h-9 text-sm ${ed}`} value={op.fixtureCode ?? ''} onChange={e => updateOp(opIndex, 'fixtureCode', e.target.value)} placeholder="JIG-001" disabled={readOnly} />)}
                      {field('Cutting speed (m/min)', <Input className={`h-9 text-sm ${ed}`} type="number" value={op.cuttingSpeedMmin ?? ''} onChange={e => updateOp(opIndex, 'cuttingSpeedMmin', e.target.value)} disabled={readOnly} />)}
                      {field('Spindle RPM', <Input className={`h-9 text-sm ${ed}`} type="number" value={op.spindleRpm ?? ''} onChange={e => updateOp(opIndex, 'spindleRpm', e.target.value)} disabled={readOnly} />)}
                      {field('Feed (mm/rev)', <Input className={`h-9 text-sm ${ed}`} type="number" step="0.001" value={op.feedMmRev ?? ''} onChange={e => updateOp(opIndex, 'feedMmRev', e.target.value)} disabled={readOnly} />)}
                      {field('Depth of cut (mm)', <Input className={`h-9 text-sm ${ed}`} type="number" step="0.1" value={op.depthOfCutMm ?? ''} onChange={e => updateOp(opIndex, 'depthOfCutMm', e.target.value)} disabled={readOnly} />)}
                      {field('Coolant', (
                        <Select value={op.coolantType || NONE} onValueChange={v => updateOp(opIndex, 'coolantType', v === NONE ? null : v)} disabled={readOnly}>
                          <SelectTrigger className={`h-9 text-sm ${ed}`}><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value={NONE}>— Not set —</SelectItem>
                            {COOLANT_TYPES.map(t => <SelectItem key={t} value={t}>{t.replace('_', ' ')}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      ))}
                      {field('Surface finish Ra (µm)', <Input className={`h-9 text-sm ${ed}`} type="number" step="0.1" value={op.surfaceFinishRa ?? ''} onChange={e => updateOp(opIndex, 'surfaceFinishRa', e.target.value)} disabled={readOnly} />)}
                    </div>
                    {field('Work instructions', (
                      <Textarea
                        rows={6}
                        value={op.workInstructions ?? ''}
                        onChange={e => updateOp(opIndex, 'workInstructions', e.target.value)}
                        placeholder={'Step 1: Clamp part in fixture JIG-001 with reference face down\nStep 2: Load program O1234\nStep 3: Run dry cycle first\nStep 4: Check first piece...'}
                        disabled={readOnly}
                        className={`text-sm ${ed}`}
                      />
                    ))}
                  </TabsContent>
                )}
              </Tabs>
            </div>
          )}
        </div>

        {ncOp && (
          <NcProgramDialog op={ncOp} itemCode={itemCode ?? routing.item?.code ?? ''} open={!!ncOp} onOpenChange={v => { if (!v) setNcOp(null) }} />
        )}
        <CopyStepsDialog open={copyOpen} currentItemId={routing.itemId} onOpenChange={setCopyOpen} onCopy={copySteps} />

        {dirty && !readOnly && !scoped && (
          <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-2 rounded-md border border-sky-300 bg-sky-50 px-4 py-2 text-sm shadow-md">
            <span className="text-sky-900">Unsaved routing changes{routing.approvedAt ? ': saving puts the approved routing back to Draft' : ''}.</span>
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => window.confirm('Discard the unsaved routing changes?') && discard()}>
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

/**
 * The routing's process sheet editor — operations with parameters, tooling, quality checks and work
 * instructions (and the vendor rate of outsourced steps). Used by the Routings page and the item's Routing tab.
 * Changes are kept on screen until "Save changes"; saving an approved routing puts it back to Draft.
 */
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2, Save, Wrench, Gauge, FileText, Settings2, Eye, EyeOff, Undo2, FileCode } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { Switch } from '@/components/ui/switch'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { EDITABLE, useEditMode, useEditSection } from '@/components/shared/editModeContext'
import { toast } from '@/components/ui/use-toast'
import { NcProgramDialog } from './NcProgramDialog'
import { masterApi } from '@/lib/api'
import type { RoutingOperation, OperationTool, OperationGauge } from '@/types'
import { MACHINE_TYPES } from '@/lib/machineCost'
import { toolCostPerPiece } from '@/lib/toolCost'
import { usePermissions } from '@/hooks/usePermissions'
import { formatCurrency } from '@/lib/utils'

const COOLANT_TYPES = ['DRY', 'FLOOD', 'MIST', 'THROUGH_SPINDLE']
const QUALITY_CHECK_TYPES = ['NONE', 'FIRST_PIECE', 'PATROL', 'FINAL']
/** Operations without a machine setup: no setting approval */
const NO_SETUP_TYPES = ['INSPECTION', 'QUALITY_CHECK', 'DEBURRING', 'ASSEMBLY', 'EXTERNAL']
/** Radix Select can't use '' as an item value — this stands for "none" */
const NONE = '__none__'

interface EditableOp extends Omit<RoutingOperation, 'tools' | 'gauges'> {
  _tempId?: string
  tools: OperationTool[]
  gauges: OperationGauge[]
}

const blankOp = (routingId: string): EditableOp => ({
  id: '', _tempId: Math.random().toString(36).slice(2), routingId, sequence: 0, operationId: '', isExternal: false, settingApprovalRequired: true, tools: [], gauges: [],
})
const blankTool = (): OperationTool => ({ toolPosition: '', toolId: '', quantity: 1 })
const blankGauge = (): OperationGauge => ({ parameter: '', unit: 'mm', checkFrequency: 'FIRST_PIECE' })

const num = (v: unknown) => (v === '' || v === null || v === undefined ? undefined : Number(v))
const fromRouting = (routing: any): EditableOp[] => (routing?.operations ?? []).map((op: any) => ({ ...op, tools: op.tools ?? [], gauges: op.gauges ?? [] }))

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

  const { data: allOperations = [] } = useQuery({
    queryKey: ['operations-all'],
    queryFn: () => masterApi.getOperations({ limit: 200 }),
    select: (d: any) => d?.items ?? d ?? [],
  })
  // Tool prices come with the tool list only for roles that see costs
  const showToolCost = usePermissions().can('costing.view')
  const { data: allTools = [] } = useQuery({
    queryKey: ['tools-all'],
    queryFn: () => masterApi.getTools({ limit: 500 }),
    select: (d: any) => d?.items ?? d ?? [],
  })
  const { data: allGauges = [] } = useQuery({
    queryKey: ['gauges-all'],
    queryFn: () => masterApi.getGauges({ limit: 500 }),
    select: (d: any) => d?.items ?? d ?? [],
  })

  const [ops, setOps] = useState<EditableOp[]>(() => fromRouting(routing))
  const [dirty, setDirty] = useState(false)
  const [expandedOps, setExpandedOps] = useState<Set<string>>(new Set())
  /** Saved step whose NC program dialog is open */
  const [ncOp, setNcOp] = useState<any>(null)

  // Fresh copy when the saved routing changes (not while there are unsaved edits)
  useEffect(() => { if (!dirty) setOps(fromRouting(routing)) }, [routing]) // eslint-disable-line react-hooks/exhaustive-deps
  // Read-only again (e.g. "Done editing") → drop unsaved edits
  useEffect(() => { if (readOnly) { setOps(fromRouting(routing)); setDirty(false) } }, [readOnly]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onDirtyChange?.(dirty) }, [dirty]) // eslint-disable-line react-hooks/exhaustive-deps

  const saveMutation = useMutation({
    mutationFn: () => {
      const missing = ops.findIndex(op => !op.operationId)
      if (missing >= 0) throw new Error(`Step ${missing + 1}: choose the operation`)
      return masterApi.updateRoutingOperations(routingId, ops.map((op, i) => {
        // Outsourced: the vendor does the work — no machine, times, cutting data, tools or NC program
        const ext = op.isExternal
        const mc = <T,>(v: T) => (ext ? null : v)
        return {
        // Existing steps keep their id so drawing dimensions, NC programs and job cards stay linked
        id: op.id || undefined,
        operationId: op.operationId,
        machineType: mc(op.machineType || null),
        setupTimeMin: mc(num(op.setupTimeMin)),
        cycleTimeMin: mc(num(op.cycleTimeMin)),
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
        // Setting approval toggle; outsourced steps never have one. Blank size → null (the shop default)
        settingApprovalRequired: op.isExternal ? false : op.settingApprovalRequired !== false,
        firstOffQty: op.isExternal || op.settingApprovalRequired === false ? null : num(op.firstOffQty) ?? null,
        ncProgramRef: mc(op.ncProgramRef),
        sequence: i + 1,
        tools: ext ? [] : op.tools.filter(t => t.toolId).map(t => ({
          toolId: t.toolId,
          toolPosition: t.toolPosition,
          quantity: Number(t.quantity) || 1,
          expectedLifePieces: num(t.expectedLifePieces),
          insertGrade: t.insertGrade,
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
      qc.invalidateQueries({ queryKey: ['routing', routingId] })
      qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
      qc.invalidateQueries({ queryKey: ['item-routing-ops'] })
      qc.invalidateQueries({ queryKey: ['routings'] })
      qc.invalidateQueries({ queryKey: ['item', routing.itemId] })
      // On the item page the top Save reports it
      if (!scoped) toast({ title: 'Routing saved', description: routing.approvedAt ? 'It is a Draft again — approve it when ready.' : undefined })
      onSaved?.()
    },
    onError: (err: any) => { if (!scoped) toast({ title: 'Could not save', description: err?.response?.data?.message ?? err?.message, variant: 'destructive' }) },
  })

  const change = (updater: (prev: EditableOp[]) => EditableOp[]) => { setOps(updater); setDirty(true) }
  const updateOp = (index: number, field: string, value: any) => change(prev => prev.map((op, i) => (i === index ? { ...op, [field]: value } : op)))
  /** Moves the step at `index` to step number `to` (1-based); the others shift and are renumbered. */
  const moveOpTo = (index: number, to: number) => change(prev => {
    const target = Math.min(Math.max(Math.round(to), 1), prev.length) - 1
    if (target === index) return prev
    const next = [...prev]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    return next
  })
  const addOp = () => {
    const op = blankOp(routingId)
    change(prev => [...prev, { ...op, sequence: prev.length + 1 }])
    setExpandedOps(prev => new Set([...prev, op._tempId!]))
  }
  const removeOp = (index: number) => change(prev => prev.filter((_, i) => i !== index))
  const addTool = (o: number) => change(prev => prev.map((op, i) => (i === o ? { ...op, tools: [...op.tools, blankTool()] } : op)))
  const updateTool = (o: number, t: number, field: string, value: any) =>
    change(prev => prev.map((op, i) => (i !== o ? op : { ...op, tools: op.tools.map((x, j) => (j === t ? { ...x, [field]: value } : x)) })))
  const removeTool = (o: number, t: number) => change(prev => prev.map((op, i) => (i !== o ? op : { ...op, tools: op.tools.filter((_, j) => j !== t) })))
  const addGauge = (o: number) => change(prev => prev.map((op, i) => (i === o ? { ...op, gauges: [...op.gauges, blankGauge()] } : op)))
  const updateGauge = (o: number, g: number, field: string, value: any) =>
    change(prev => prev.map((op, i) => (i !== o ? op : { ...op, gauges: op.gauges.map((x, j) => (j === g ? { ...x, [field]: value } : x)) })))
  const removeGauge = (o: number, g: number) => change(prev => prev.map((op, i) => (i !== o ? op : { ...op, gauges: op.gauges.filter((_, j) => j !== g) })))
  const toggleExpand = (key: string) => setExpandedOps(prev => {
    const next = new Set(prev)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })
  const discard = () => { setOps(fromRouting(routing)); setDirty(false) }
  // Item page: saved / discarded with the page's Save (outside it, the bar below does it)
  useEditSection('routing', dirty && !readOnly, { save: () => saveMutation.mutateAsync(), discard })

  const ed = readOnly ? '' : EDITABLE
  const field = (label: string, input: React.ReactNode) => (
    <div><p className="mb-1 text-xs text-muted-foreground">{label}</p>{input}</div>
  )

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <CardTitle className="text-base">Process sheet</CardTitle>
        {!readOnly && (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setExpandedOps(expandedOps.size ? new Set() : new Set(ops.map((op, i) => op.id || op._tempId || String(i))))}>
              {expandedOps.size ? 'Collapse all' : 'Expand all'}
            </Button>
            <Button size="sm" onClick={addOp}><Plus className="mr-1 h-4 w-4" />Add operation</Button>
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {routing.approvedAt && !readOnly && (
          <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">This routing is approved — saving changes puts it back to Draft, so it needs approving again.</p>
        )}
        {ops.length === 0 && (
          <p className="py-8 text-center text-muted-foreground">No operations.{readOnly ? '' : ' Click "Add operation" to begin.'}</p>
        )}
        {ops.map((op, opIndex) => {
          const key = op.id || op._tempId || String(opIndex)
          const isOpen = expandedOps.has(key)
          const opName = (allOperations as any[]).find((o: any) => o.id === op.operationId)?.name ?? op.operation?.name
          return (
            <div key={key} className="rounded-lg border bg-card">
              {/* Operation header row */}
              <div className="flex items-center gap-3 p-3">
                {readOnly || ops.length < 2 ? (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                    {opIndex + 1}
                  </div>
                ) : (
                  <StepNumber key={`${key}-${opIndex}`} value={opIndex + 1} max={ops.length} onMove={to => moveOpTo(opIndex, to)} />
                )}
                <div className="flex flex-1 flex-wrap items-center gap-3">
                  {readOnly ? (
                    <span className="font-medium">{opName || 'Unknown operation'}</span>
                  ) : (
                    <Select value={op.operationId || undefined} onValueChange={v => {
                      updateOp(opIndex, 'operationId', v)
                      // inspection, deburring, assembly… have no machine setup to approve
                      const type = (allOperations as { id: string; operationType?: string }[]).find(o => o.id === v)?.operationType
                      if (type && NO_SETUP_TYPES.includes(type)) updateOp(opIndex, 'settingApprovalRequired', false)
                    }}>
                      <SelectTrigger className={`h-8 w-56 text-xs ${ed}`}><SelectValue placeholder="Select operation..." /></SelectTrigger>
                      <SelectContent>
                        {(allOperations as any[]).map((o: any) => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                  {op.isExternal ? (
                    <>
                      <Badge variant="outline" className="text-xs">Outsourced</Badge>
                      {op.externalRate != null && op.externalRate !== '' && (
                        <span className="text-xs text-muted-foreground">₹{op.externalRate} / {op.externalRateUnit === 'KG' ? 'kg' : 'pc'}</span>
                      )}
                    </>
                  ) : (
                    <>
                      {op.machineType && <Badge variant="secondary" className="text-xs">{op.machineType}</Badge>}
                      {op.setupTimeMin != null && op.setupTimeMin !== '' && <span className="text-xs text-muted-foreground">Setup {op.setupTimeMin} min</span>}
                      {op.cycleTimeMin != null && op.cycleTimeMin !== '' && <span className="text-xs text-muted-foreground">Cycle {op.cycleTimeMin} min</span>}
                      {op.ncProgramRef && <span className="rounded bg-blue-50 px-1 font-mono text-xs text-blue-700">NC: {op.ncProgramRef}</span>}
                      {op.tools.length > 0 && <span className="text-xs text-muted-foreground"><Wrench className="mr-0.5 inline h-3 w-3" />{op.tools.length} tools</span>}
                    </>
                  )}
                  {op.gauges.length > 0 && <span className="text-xs text-muted-foreground"><Gauge className="mr-0.5 inline h-3 w-3" />{op.gauges.length} checks</span>}
                </div>
                <div className="flex gap-1">
                  <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => toggleExpand(key)}>
                    {isOpen ? <EyeOff className="mr-1 h-3 w-3" /> : <Eye className="mr-1 h-3 w-3" />}
                    {isOpen ? 'Collapse' : readOnly ? 'Details' : 'Edit details'}
                  </Button>
                  {!readOnly && !op.isExternal && (
                    <Button variant="ghost" size="sm" className="h-7 text-xs text-violet-700"
                      disabled={!op.id}
                      title={op.id ? 'Create / manage the NC program of this step (AI, write or upload)' : 'Save the new step first'}
                      onClick={() => setNcOp((routing.operations ?? []).find((o: any) => o.id === op.id) ?? op)}>
                      <FileCode className="mr-1 h-3 w-3" />NC Program
                    </Button>
                  )}
                  {!readOnly && (
                    <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" title="Remove step"
                      onClick={() => window.confirm(`Remove step ${opIndex + 1}${opName ? ` (${opName})` : ''}?`) && removeOp(opIndex)}>
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  )}
                </div>
              </div>

              {isOpen && (
                <div className="border-t px-4 pb-4">
                  <Tabs defaultValue="params" className="mt-3">
                    <TabsList className="h-8">
                      <TabsTrigger value="params" className="h-7 text-xs"><Settings2 className="mr-1 h-3 w-3" />{op.isExternal ? 'Vendor' : 'Parameters'}</TabsTrigger>
                      {!op.isExternal && <TabsTrigger value="tooling" className="h-7 text-xs"><Wrench className="mr-1 h-3 w-3" />Tooling ({op.tools.length})</TabsTrigger>}
                      <TabsTrigger value="quality" className="h-7 text-xs"><Gauge className="mr-1 h-3 w-3" />Quality ({op.gauges.length})</TabsTrigger>
                      <TabsTrigger value="instructions" className="h-7 text-xs"><FileText className="mr-1 h-3 w-3" />Instructions</TabsTrigger>
                    </TabsList>

                    {/* PARAMETERS */}
                    <TabsContent value="params" className="mt-3 space-y-3">
                      <label className="flex w-fit items-center gap-2">
                        <Checkbox checked={op.isExternal} onCheckedChange={v => updateOp(opIndex, 'isExternal', !!v)} disabled={readOnly} />
                        <span className="text-xs font-medium">Outsourced (done by a vendor)</span>
                        {op.isExternal && <span className="text-xs text-muted-foreground">— machine, cutting data, tools and NC program don't apply</span>}
                      </label>
                      {!op.isExternal && (
                      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                        {field('Machine type', (
                          <Select value={op.machineType || NONE} onValueChange={v => updateOp(opIndex, 'machineType', v === NONE ? null : v)} disabled={readOnly}>
                            <SelectTrigger className={`h-8 text-xs ${ed}`}><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NONE}>— Not set —</SelectItem>
                              {MACHINE_TYPES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        ))}
                        {field('Setup time (min)', <Input className={`h-8 text-xs ${ed}`} type="number" value={op.setupTimeMin ?? ''} onChange={e => updateOp(opIndex, 'setupTimeMin', e.target.value)} disabled={readOnly} />)}
                        {field('Cycle time (min)', <Input className={`h-8 text-xs ${ed}`} type="number" value={op.cycleTimeMin ?? ''} onChange={e => updateOp(opIndex, 'cycleTimeMin', e.target.value)} disabled={readOnly} />)}
                        {field('NC program ref', <Input className={`h-8 font-mono text-xs ${ed}`} value={op.ncProgramRef ?? ''} onChange={e => updateOp(opIndex, 'ncProgramRef', e.target.value)} placeholder="O1234" disabled={readOnly} />)}
                        {field('Cutting speed (m/min)', <Input className={`h-8 text-xs ${ed}`} type="number" value={op.cuttingSpeedMmin ?? ''} onChange={e => updateOp(opIndex, 'cuttingSpeedMmin', e.target.value)} disabled={readOnly} />)}
                        {field('Spindle RPM', <Input className={`h-8 text-xs ${ed}`} type="number" value={op.spindleRpm ?? ''} onChange={e => updateOp(opIndex, 'spindleRpm', e.target.value)} disabled={readOnly} />)}
                        {field('Feed (mm/rev)', <Input className={`h-8 text-xs ${ed}`} type="number" step="0.001" value={op.feedMmRev ?? ''} onChange={e => updateOp(opIndex, 'feedMmRev', e.target.value)} disabled={readOnly} />)}
                        {field('Depth of cut (mm)', <Input className={`h-8 text-xs ${ed}`} type="number" step="0.1" value={op.depthOfCutMm ?? ''} onChange={e => updateOp(opIndex, 'depthOfCutMm', e.target.value)} disabled={readOnly} />)}
                        {field('Coolant', (
                          <Select value={op.coolantType || NONE} onValueChange={v => updateOp(opIndex, 'coolantType', v === NONE ? null : v)} disabled={readOnly}>
                            <SelectTrigger className={`h-8 text-xs ${ed}`}><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NONE}>— Not set —</SelectItem>
                              {COOLANT_TYPES.map(t => <SelectItem key={t} value={t}>{t.replace('_', ' ')}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        ))}
                        {field('Surface finish Ra (µm)', <Input className={`h-8 text-xs ${ed}`} type="number" step="0.1" value={op.surfaceFinishRa ?? ''} onChange={e => updateOp(opIndex, 'surfaceFinishRa', e.target.value)} disabled={readOnly} />)}
                        {field('Fixture / jig code', <Input className={`h-8 text-xs ${ed}`} value={op.fixtureCode ?? ''} onChange={e => updateOp(opIndex, 'fixtureCode', e.target.value)} placeholder="JIG-001" disabled={readOnly} />)}
                      </div>
                      )}
                      {op.isExternal && (
                        <div className="grid grid-cols-2 gap-3 rounded-md border border-dashed p-3 md:grid-cols-4">
                          {field('Vendor', <VendorCombobox value={op.vendorId ?? ''} onChange={(v: string) => updateOp(opIndex, 'vendorId', v)} disabled={readOnly} className={ed} />)}
                          {field('Vendor rate (₹)', <Input className={`h-8 text-xs ${ed}`} type="number" step="0.01" min="0" value={op.externalRate ?? ''} onChange={e => updateOp(opIndex, 'externalRate', e.target.value)} placeholder="Prices the quote" disabled={readOnly} />)}
                          {field('Rate per', (
                            <Select value={op.externalRateUnit || 'PIECE'} onValueChange={v => updateOp(opIndex, 'externalRateUnit', v)} disabled={readOnly}>
                              <SelectTrigger className={`h-8 text-xs ${ed}`}><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="PIECE">Piece</SelectItem>
                                <SelectItem value="KG">Kg (item weight)</SelectItem>
                              </SelectContent>
                            </Select>
                          ))}
                          {field('Vendor instructions', <Input className={`h-8 text-xs ${ed}`} value={op.notes ?? ''} onChange={e => updateOp(opIndex, 'notes', e.target.value)} placeholder="e.g. Zinc plating 8–12 µm" disabled={readOnly} />)}
                        </div>
                      )}
                    </TabsContent>

                    {/* TOOLING */}
                    {!op.isExternal && <TabsContent value="tooling" className="mt-3">
                      <div className="overflow-x-auto rounded-md border">
                        <table className="w-full text-xs">
                          <thead className="bg-muted/50">
                            <tr>
                              <th className="px-2 py-2 text-left font-medium">Pos.</th>
                              <th className="px-2 py-2 text-left font-medium">Tool</th>
                              <th className="px-2 py-2 text-left font-medium">Insert grade / spec</th>
                              <th className="px-2 py-2 text-left font-medium">Qty</th>
                              <th className="px-2 py-2 text-left font-medium" title="Pieces one cutting edge makes on this part (blank = tool master)">Pcs / edge</th>
                              {showToolCost && <th className="px-2 py-2 text-left font-medium" title="Blank = price ÷ edges ÷ pcs per edge; type to set it yourself">₹ / pc</th>}
                              <th className="px-2 py-2 text-left font-medium">Speed (m/min)</th>
                              <th className="px-2 py-2 text-left font-medium">Feed (mm/rev)</th>
                              {!readOnly && <th className="px-2 py-2"></th>}
                            </tr>
                          </thead>
                          <tbody className="divide-y">
                            {op.tools.map((tool, ti) => (
                              <tr key={ti}>
                                <td className="px-2 py-1"><Input className={`h-7 w-14 font-mono text-xs ${ed}`} value={tool.toolPosition ?? ''} onChange={e => updateTool(opIndex, ti, 'toolPosition', e.target.value)} placeholder="T01" disabled={readOnly} /></td>
                                <td className="px-2 py-1">
                                  <Select value={tool.toolId || undefined} onValueChange={v => updateTool(opIndex, ti, 'toolId', v)} disabled={readOnly}>
                                    <SelectTrigger className={`h-7 w-48 text-xs ${ed}`}><SelectValue placeholder="Select tool..." /></SelectTrigger>
                                    <SelectContent>
                                      {(allTools as any[]).map((t: any) => <SelectItem key={t.id} value={t.id}>{t.code} — {t.name}</SelectItem>)}
                                    </SelectContent>
                                  </Select>
                                </td>
                                <td className="px-2 py-1"><Input className={`h-7 text-xs ${ed}`} value={tool.insertGrade ?? ''} onChange={e => updateTool(opIndex, ti, 'insertGrade', e.target.value)} placeholder="TNMG 160408 P30" disabled={readOnly} /></td>
                                <td className="px-2 py-1"><Input className={`h-7 w-12 text-xs ${ed}`} type="number" value={tool.quantity ?? 1} onChange={e => updateTool(opIndex, ti, 'quantity', e.target.value)} disabled={readOnly} /></td>
                                <td className="px-2 py-1"><Input className={`h-7 w-16 text-xs ${ed}`} type="number" value={tool.expectedLifePieces ?? ''} onChange={e => updateTool(opIndex, ti, 'expectedLifePieces', e.target.value)}
                                  placeholder={(() => { const m = (allTools as any[]).find((x: any) => x.id === tool.toolId); return m?.totalLife ? String(Number(m.totalLife)) : '—' })()} disabled={readOnly} /></td>
                                {showToolCost && (() => {
                                  const m = (allTools as any[]).find((x: any) => x.id === tool.toolId)
                                  const auto = m && m.isConsumable !== false
                                    ? toolCostPerPiece(m.costPerUnit, m.cuttingEdges, tool.expectedLifePieces || m.totalLife, tool.quantity) : null
                                  return (
                                    <td className="px-2 py-1">
                                      <Input className={`h-7 w-20 text-xs ${ed}`} type="number" step="0.01" min="0" value={tool.costPerPiece ?? ''}
                                        onChange={e => updateTool(opIndex, ti, 'costPerPiece', e.target.value)} disabled={readOnly}
                                        placeholder={m?.isConsumable === false ? 'holder' : auto !== null ? auto.toFixed(2) : 'no price'}
                                        title={m && m.isConsumable !== false && m.costPerUnit != null
                                          ? `₹${Number(m.costPerUnit)} ÷ ${m.cuttingEdges ?? 1} edges ÷ ${tool.expectedLifePieces || m.totalLife || '?'} pcs${Number(tool.quantity) > 1 ? ` × ${tool.quantity}` : ''}` : undefined} />
                                    </td>
                                  )
                                })()}
                                <td className="px-2 py-1"><Input className={`h-7 w-16 text-xs ${ed}`} type="number" value={tool.cuttingSpeedMmin ?? ''} onChange={e => updateTool(opIndex, ti, 'cuttingSpeedMmin', e.target.value)} disabled={readOnly} /></td>
                                <td className="px-2 py-1"><Input className={`h-7 w-16 text-xs ${ed}`} type="number" step="0.001" value={tool.feedMmRev ?? ''} onChange={e => updateTool(opIndex, ti, 'feedMmRev', e.target.value)} disabled={readOnly} /></td>
                                {!readOnly && (
                                  <td className="px-2 py-1"><Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => removeTool(opIndex, ti)}><Trash2 className="h-3 w-3" /></Button></td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {op.tools.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">No tools added</p>}
                        {showToolCost && op.tools.length > 0 && (
                          <p className="border-t bg-muted/30 px-2 py-1.5 text-right text-xs">
                            Tooling for this step: <b>{formatCurrency(op.tools.reduce((sum, t) => {
                              const m = (allTools as any[]).find((x: any) => x.id === t.toolId)
                              if (t.costPerPiece !== undefined && t.costPerPiece !== null && t.costPerPiece !== '') return sum + Number(t.costPerPiece)
                              if (!m || m.isConsumable === false) return sum
                              return sum + (toolCostPerPiece(m.costPerUnit, m.cuttingEdges, t.expectedLifePieces || m.totalLife, t.quantity) ?? 0)
                            }, 0))}</b> / pc
                          </p>
                        )}
                      </div>
                      {!readOnly && (
                        <Button size="sm" variant="outline" className="mt-2 h-7 text-xs" onClick={() => addTool(opIndex)}><Plus className="mr-1 h-3 w-3" />Add tool</Button>
                      )}
                    </TabsContent>}

                    {/* QUALITY */}
                    <TabsContent value="quality" className="mt-3">
                      <div className="mb-3 grid grid-cols-2 gap-3">
                        {field('Quality check type', (
                          <Select value={op.qualityCheckType || NONE} onValueChange={v => updateOp(opIndex, 'qualityCheckType', v === NONE ? null : v)} disabled={readOnly}>
                            <SelectTrigger className={`h-8 text-xs ${ed}`}><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NONE}>— Not set —</SelectItem>
                              {QUALITY_CHECK_TYPES.map(t => <SelectItem key={t} value={t}>{t.replace('_', ' ')}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        ))}
                        {!op.isExternal && (
                          <div className="col-span-full rounded-md border bg-muted/20 p-3">
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-sm font-medium">Setting approval</p>
                                <p className="text-xs text-muted-foreground">
                                  {op.settingApprovalRequired === false
                                    ? 'Off — all pieces can be made straight away on this step.'
                                    : `On — the first ${num(op.firstOffQty) ?? 5} pieces are made and approved before the rest.`}
                                </p>
                              </div>
                              <Switch checked={op.settingApprovalRequired !== false} onCheckedChange={v => updateOp(opIndex, 'settingApprovalRequired', v)} disabled={readOnly} aria-label="Setting approval" />
                            </div>
                            {op.settingApprovalRequired !== false && (
                              <div className="mt-3 max-w-[16rem]">
                                {field('Pieces to approve first (blank = 5)', <Input className={`h-8 text-xs ${ed}`} type="number" min={1} max={50} value={op.firstOffQty ?? ''} onChange={e => updateOp(opIndex, 'firstOffQty', e.target.value)} placeholder="5" disabled={readOnly} />)}
                              </div>
                            )}
                          </div>
                        )}
                        {field('Inspection frequency (every N pcs)', <Input className={`h-8 text-xs ${ed}`} type="number" value={op.inspectionFrequency ?? ''} onChange={e => updateOp(opIndex, 'inspectionFrequency', e.target.value)} placeholder="e.g. 10" disabled={readOnly} />)}
                      </div>
                      <div className="overflow-x-auto rounded-md border">
                        <table className="w-full text-xs">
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
                                  <td className="px-2 py-1"><Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => removeGauge(opIndex, gi)}><Trash2 className="h-3 w-3" /></Button></td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {op.gauges.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">No inspection checks defined</p>}
                      </div>
                      {!readOnly && (
                        <Button size="sm" variant="outline" className="mt-2 h-7 text-xs" onClick={() => addGauge(opIndex)}><Plus className="mr-1 h-3 w-3" />Add check</Button>
                      )}
                    </TabsContent>

                    {/* INSTRUCTIONS */}
                    <TabsContent value="instructions" className="mt-3">
                      <Textarea
                        rows={6}
                        value={op.workInstructions ?? ''}
                        onChange={e => updateOp(opIndex, 'workInstructions', e.target.value)}
                        placeholder={'Step 1: Clamp part in fixture JIG-001 with reference face down\nStep 2: Load program O1234\nStep 3: Run dry cycle first\nStep 4: Check first piece...'}
                        disabled={readOnly}
                        className={`text-sm ${ed}`}
                      />
                    </TabsContent>
                  </Tabs>
                </div>
              )}
            </div>
          )
        })}

        {ncOp && (
          <NcProgramDialog op={ncOp} itemCode={itemCode ?? routing.item?.code ?? ''} open={!!ncOp} onOpenChange={v => { if (!v) setNcOp(null) }} />
        )}

        {dirty && !readOnly && !scoped && (
          <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-2 rounded-md border border-sky-300 bg-sky-50 px-4 py-2 text-sm shadow-md">
            <span className="text-sky-900">Unsaved routing changes{routing.approvedAt ? ' — saving puts the approved routing back to Draft' : ''}.</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => window.confirm('Discard the unsaved routing changes?') && discard()}>
                <Undo2 className="mr-1 h-3.5 w-3.5" />Discard
              </Button>
              <Button size="sm" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
                <Save className="mr-1 h-3.5 w-3.5" />{saveMutation.isPending ? 'Saving…' : 'Save changes'}
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** The step's number; type another number (Enter or click away) to move the step there. */
function StepNumber({ value, max, onMove }: { value: number; max: number; onMove: (to: number) => void }) {
  const [draft, setDraft] = useState(String(value))
  const commit = () => {
    const to = Number(draft)
    if (Number.isInteger(to) && to >= 1 && to !== value) onMove(Math.min(to, max))
    else setDraft(String(value))
  }
  return (
    <input
      value={draft}
      inputMode="numeric"
      title={`Step ${value} of ${max} — type a number to move it`}
      aria-label={`Step number, 1 to ${max}`}
      className="h-8 w-10 shrink-0 rounded-full border-2 border-primary bg-primary text-center text-xs font-bold text-primary-foreground outline-none focus:bg-background focus:text-foreground"
      onChange={e => setDraft(e.target.value.replace(/\D/g, ''))}
      onFocus={e => e.target.select()}
      onBlur={commit}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur() }
        if (e.key === 'Escape') setDraft(String(value))
      }}
    />
  )
}

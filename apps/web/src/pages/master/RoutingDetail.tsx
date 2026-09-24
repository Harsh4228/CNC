import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, useEffect } from 'react'
import {
  ArrowLeft, ChevronUp, ChevronDown, Plus, Trash2, CheckCircle, Save,
  Wrench, Gauge, FileText, Settings2, Eye, EyeOff, AlertTriangle
} from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { NewRoutingDialog } from './NewRoutingDialog'
import type { RoutingOperation, OperationTool, OperationGauge } from '@/types'
import { MACHINE_TYPES } from '@/lib/machineCost'

const COOLANT_TYPES = ['DRY', 'FLOOD', 'MIST', 'THROUGH_SPINDLE']
const QUALITY_CHECK_TYPES = ['NONE', 'FIRST_PIECE', 'PATROL', 'FINAL']

interface EditableOp extends Omit<RoutingOperation, 'tools' | 'gauges'> {
  _tempId?: string
  tools: OperationTool[]
  gauges: OperationGauge[]
}

function blankOp(routingId: string): EditableOp {
  return {
    id: '',
    _tempId: Math.random().toString(36).slice(2),
    routingId,
    sequence: 0,
    operationId: '',
    isExternal: false,
    tools: [],
    gauges: [],
  }
}

function blankTool(): OperationTool {
  return { toolPosition: '', toolId: '', quantity: 1 }
}

function blankGauge(): OperationGauge {
  return { parameter: '', unit: 'mm', checkFrequency: 'FIRST_PIECE' }
}

export default function RoutingDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { data: routing, isLoading } = useQuery({
    queryKey: ['routing', id],
    queryFn: () => masterApi.getRouting(id!),
    enabled: !!id,
  })

  const { data: allOperations = [] } = useQuery({
    queryKey: ['operations-all'],
    queryFn: () => masterApi.getOperations({ limit: 200 }),
    select: (d: any) => d?.items ?? d ?? [],
  })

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

  const [ops, setOps] = useState<EditableOp[]>([])
  const [dirty, setDirty] = useState(false)
  const [expandedOps, setExpandedOps] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (routing?.operations) {
      setOps(routing.operations.map((op: any) => ({
        ...op,
        tools: op.tools ?? [],
        gauges: op.gauges ?? [],
      })))
      setDirty(false)
    }
  }, [routing])

  const saveMutation = useMutation({
    mutationFn: () => masterApi.updateRoutingOperations(id!, ops.map((op, i) => ({
      operationId: op.operationId,
      machineType: op.machineType,
      setupTimeMin: op.setupTimeMin !== '' ? Number(op.setupTimeMin) : undefined,
      cycleTimeMin: op.cycleTimeMin !== '' ? Number(op.cycleTimeMin) : undefined,
      isExternal: op.isExternal,
      vendorId: op.vendorId,
      notes: op.notes,
      cuttingSpeedMmin: op.cuttingSpeedMmin !== '' ? Number(op.cuttingSpeedMmin) : undefined,
      feedMmRev: op.feedMmRev !== '' ? Number(op.feedMmRev) : undefined,
      depthOfCutMm: op.depthOfCutMm !== '' ? Number(op.depthOfCutMm) : undefined,
      spindleRpm: op.spindleRpm ? Number(op.spindleRpm) : undefined,
      coolantType: op.coolantType,
      fixtureCode: op.fixtureCode,
      surfaceFinishRa: op.surfaceFinishRa !== '' ? Number(op.surfaceFinishRa) : undefined,
      workInstructions: op.workInstructions,
      qualityCheckType: op.qualityCheckType,
      inspectionFrequency: op.inspectionFrequency ? Number(op.inspectionFrequency) : undefined,
      ncProgramRef: op.ncProgramRef,
      sequence: (i + 1) * 10,
      tools: op.tools.filter(t => t.toolId).map(t => ({
        toolId: t.toolId,
        toolPosition: t.toolPosition,
        quantity: Number(t.quantity) || 1,
        expectedLifePieces: t.expectedLifePieces ? Number(t.expectedLifePieces) : undefined,
        insertGrade: t.insertGrade,
        cuttingSpeedMmin: t.cuttingSpeedMmin !== '' ? Number(t.cuttingSpeedMmin) : undefined,
        feedMmRev: t.feedMmRev !== '' ? Number(t.feedMmRev) : undefined,
      })),
      gauges: op.gauges.filter(g => g.parameter).map(g => ({
        gaugeId: g.gaugeId,
        parameter: g.parameter,
        nominalMm: g.nominalMm !== '' ? Number(g.nominalMm) : undefined,
        tolerancePlusMm: g.tolerancePlusMm !== '' ? Number(g.tolerancePlusMm) : undefined,
        toleranceMinusMm: g.toleranceMinusMm !== '' ? Number(g.toleranceMinusMm) : undefined,
        unit: g.unit ?? 'mm',
        checkFrequency: g.checkFrequency,
        notes: g.notes,
      })),
    }))),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['routing', id] })
      toast({ title: 'Routing saved' })
      setDirty(false)
    },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const approveMutation = useMutation({
    mutationFn: () => masterApi.approveRouting(id!),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['routing', id] })
      toast({ title: 'Routing approved' })
    },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const [newRevisionOpen, setNewRevisionOpen] = useState(false)
  const reviewMutation = useMutation({
    mutationFn: () => masterApi.markRoutingReviewed(id!),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['routing', id] })
      qc.invalidateQueries({ queryKey: ['routings'] })
      toast({ title: 'Routing marked as reviewed', description: 'It now points at the latest drawing revision. Approve it again when ready.' })
    },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  function updateOp(index: number, field: string, value: any) {
    setOps(prev => prev.map((op, i) => i === index ? { ...op, [field]: value } : op))
    setDirty(true)
  }

  function moveOp(index: number, dir: 'up' | 'down') {
    const newOps = [...ops]
    const target = dir === 'up' ? index - 1 : index + 1
    if (target < 0 || target >= newOps.length) return
    ;[newOps[index], newOps[target]] = [newOps[target], newOps[index]]
    setOps(newOps)
    setDirty(true)
  }

  function addOp() {
    const op = blankOp(id!)
    setOps(prev => [...prev, { ...op, sequence: (prev.length + 1) * 10 }])
    setExpandedOps(prev => new Set([...prev, op._tempId!]))
    setDirty(true)
  }

  function removeOp(index: number) {
    setOps(prev => prev.filter((_, i) => i !== index))
    setDirty(true)
  }

  function addTool(opIndex: number) {
    setOps(prev => prev.map((op, i) => i === opIndex ? { ...op, tools: [...op.tools, blankTool()] } : op))
    setDirty(true)
  }

  function updateTool(opIndex: number, toolIndex: number, field: string, value: any) {
    setOps(prev => prev.map((op, i) => i !== opIndex ? op : {
      ...op,
      tools: op.tools.map((t, j) => j === toolIndex ? { ...t, [field]: value } : t),
    }))
    setDirty(true)
  }

  function removeTool(opIndex: number, toolIndex: number) {
    setOps(prev => prev.map((op, i) => i !== opIndex ? op : { ...op, tools: op.tools.filter((_, j) => j !== toolIndex) }))
    setDirty(true)
  }

  function addGauge(opIndex: number) {
    setOps(prev => prev.map((op, i) => i === opIndex ? { ...op, gauges: [...op.gauges, blankGauge()] } : op))
    setDirty(true)
  }

  function updateGauge(opIndex: number, gaugeIndex: number, field: string, value: any) {
    setOps(prev => prev.map((op, i) => i !== opIndex ? op : {
      ...op,
      gauges: op.gauges.map((g, j) => j === gaugeIndex ? { ...g, [field]: value } : g),
    }))
    setDirty(true)
  }

  function removeGauge(opIndex: number, gaugeIndex: number) {
    setOps(prev => prev.map((op, i) => i !== opIndex ? op : { ...op, gauges: op.gauges.filter((_, j) => j !== gaugeIndex) }))
    setDirty(true)
  }

  function toggleExpand(key: string) {
    setExpandedOps(prev => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
  }

  if (isLoading) return <div className="p-8 text-center text-muted-foreground">Loading...</div>

  const isApproved = routing?.status === 'APPROVED'

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Routing: ${routing?.item?.name || ''}`}
        description={`Rev ${routing?.revision ?? ''} — ${routing?.item?.code ?? ''} ${routing?.item?.drawingNo ? '| Dwg: ' + routing.item.drawingNo : ''}`}
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Routings', href: '/master/routings' }, { label: 'Detail' }]}
        actions={
          <div className="flex gap-2">
            {dirty && (
              <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
                <Save className="mr-2 h-4 w-4" />
                {saveMutation.isPending ? 'Saving...' : 'Save Changes'}
              </Button>
            )}
            {routing?.status === 'DRAFT' && !dirty && !routing?.needsReview && (
              <Button variant="outline" onClick={() => approveMutation.mutate()} disabled={approveMutation.isPending}>
                <CheckCircle className="mr-2 h-4 w-4" />
                {approveMutation.isPending ? 'Approving...' : 'Approve Routing'}
              </Button>
            )}
            <Button variant="outline" onClick={() => navigate('/master/routings')}>
              <ArrowLeft className="mr-2 h-4 w-4" />Back
            </Button>
          </div>
        }
      />

      {/* Drawing changed since this routing was built */}
      {routing?.needsReview && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:border-amber-900 dark:bg-amber-950/30">
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>
              Drawing <b className="font-mono">{routing.latestDrawing?.drawingNo}</b> is now <b>Rev {routing.latestDrawing?.revision}</b>
              {routing.builtFor ? <> but this routing was built for <b>Rev {routing.builtFor.revision}</b></> : null}. Review the process:
              create a new routing revision if it changes, or mark this one reviewed if it doesn't.
            </span>
          </p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => setNewRevisionOpen(true)}>New Routing Revision</Button>
            <Button size="sm" variant="outline" onClick={() => reviewMutation.mutate()} disabled={reviewMutation.isPending}>
              {reviewMutation.isPending ? 'Saving...' : 'No process change — Mark Reviewed'}
            </Button>
          </div>
        </div>
      )}

      {/* Status bar */}
      <div className="flex flex-wrap items-center gap-6 rounded-lg border bg-muted/30 px-4 py-3 text-sm">
        <div className="flex items-center gap-2"><span className="text-muted-foreground">Status:</span><StatusBadge status={routing?.status || 'DRAFT'} /></div>
        {routing?.isActive && <Badge variant="outline">Active</Badge>}
        {routing?.approvedAt && <span className="text-muted-foreground">Approved: {formatDate(routing.approvedAt)}</span>}
        <span className="text-muted-foreground">{ops.length} operation{ops.length !== 1 ? 's' : ''}</span>
        <span className="text-muted-foreground">
          Built for: {routing?.builtFor
            ? <span className="font-mono text-foreground">{routing.builtFor.drawingNo} Rev {routing.builtFor.revision}{routing.builtFor.approvedAt ? '' : ' (drawing not approved)'}</span>
            : routing?.latestDrawing
              ? <span className="text-foreground">{routing.latestDrawing.drawingNo} Rev {routing.latestDrawing.revision} (set on approval)</span>
              : <span className="text-destructive">no drawing on the item</span>}
        </span>
      </div>

      {/* Operations */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle>Process Sheet</CardTitle>
          <Button size="sm" onClick={addOp} disabled={isApproved}>
            <Plus className="mr-2 h-4 w-4" />Add Operation
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {ops.length === 0 && (
            <p className="py-8 text-center text-muted-foreground">No operations. Click "Add Operation" to begin.</p>
          )}
          {ops.map((op, opIndex) => {
            const key = op.id || op._tempId || String(opIndex)
            const isOpen = expandedOps.has(key)
            const opName = (allOperations as any[]).find((o: any) => o.id === op.operationId)?.name
            return (
              <div key={key} className="rounded-lg border bg-card">
                {/* Operation header row */}
                <div className="flex items-center gap-3 p-3">
                  {/* Reorder */}
                  {!isApproved && (
                    <div className="flex flex-col gap-0.5">
                      <Button variant="ghost" size="icon" className="h-5 w-5" onClick={() => moveOp(opIndex, 'up')} disabled={opIndex === 0}><ChevronUp className="h-3 w-3" /></Button>
                      <Button variant="ghost" size="icon" className="h-5 w-5" onClick={() => moveOp(opIndex, 'down')} disabled={opIndex === ops.length - 1}><ChevronDown className="h-3 w-3" /></Button>
                    </div>
                  )}
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                    {(opIndex + 1) * 10}
                  </div>

                  {/* Op name / selector */}
                  <div className="flex-1 flex items-center gap-3 flex-wrap">
                    {isApproved ? (
                      <span className="font-medium">{opName || op.operationId || 'Unknown'}</span>
                    ) : (
                      <Select value={op.operationId || ''} onValueChange={v => updateOp(opIndex, 'operationId', v)}>
                        <SelectTrigger className="h-8 w-48 text-xs">
                          <SelectValue placeholder="Select operation..." />
                        </SelectTrigger>
                        <SelectContent>
                          {(allOperations as any[]).map((o: any) => (
                            <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    {op.machineType && <Badge variant="secondary" className="text-xs">{op.machineType}</Badge>}
                    {op.setupTimeMin && <span className="text-xs text-muted-foreground">Setup: {op.setupTimeMin}min</span>}
                    {op.cycleTimeMin && <span className="text-xs text-muted-foreground">Cycle: {op.cycleTimeMin}min</span>}
                    {op.ncProgramRef && <span className="text-xs font-mono bg-blue-50 text-blue-700 px-1 rounded">NC: {op.ncProgramRef}</span>}
                    {op.isExternal && <Badge variant="outline" className="text-xs">External</Badge>}
                    {(op.tools?.length ?? 0) > 0 && <span className="text-xs text-muted-foreground"><Wrench className="inline h-3 w-3 mr-0.5" />{op.tools.length} tools</span>}
                    {(op.gauges?.length ?? 0) > 0 && <span className="text-xs text-muted-foreground"><Gauge className="inline h-3 w-3 mr-0.5" />{op.gauges.length} checks</span>}
                  </div>

                  <div className="flex gap-1">
                    <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => toggleExpand(key)}>
                      {isOpen ? <EyeOff className="h-3 w-3 mr-1" /> : <Eye className="h-3 w-3 mr-1" />}
                      {isOpen ? 'Collapse' : 'Details'}
                    </Button>
                    {!isApproved && (
                      <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => removeOp(opIndex)}>
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    )}
                  </div>
                </div>

                {/* Expanded detail */}
                {isOpen && (
                  <div className="border-t px-4 pb-4">
                    <Tabs defaultValue="params" className="mt-3">
                      <TabsList className="h-8">
                        <TabsTrigger value="params" className="text-xs h-7"><Settings2 className="h-3 w-3 mr-1" />Parameters</TabsTrigger>
                        <TabsTrigger value="tooling" className="text-xs h-7"><Wrench className="h-3 w-3 mr-1" />Tooling ({op.tools.length})</TabsTrigger>
                        <TabsTrigger value="quality" className="text-xs h-7"><Gauge className="h-3 w-3 mr-1" />Quality ({op.gauges.length})</TabsTrigger>
                        <TabsTrigger value="instructions" className="text-xs h-7"><FileText className="h-3 w-3 mr-1" />Instructions</TabsTrigger>
                      </TabsList>

                      {/* PARAMETERS */}
                      <TabsContent value="params" className="mt-3">
                        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                          <div>
                            <p className="text-xs text-muted-foreground mb-1">Machine Type</p>
                            <Select value={op.machineType || ''} onValueChange={v => updateOp(opIndex, 'machineType', v)} disabled={isApproved}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Any" /></SelectTrigger>
                              <SelectContent>{MACHINE_TYPES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                            </Select>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground mb-1">Setup Time (min)</p>
                            <Input className="h-8 text-xs" type="number" value={op.setupTimeMin ?? ''} onChange={e => updateOp(opIndex, 'setupTimeMin', e.target.value)} disabled={isApproved} />
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground mb-1">Cycle Time (min)</p>
                            <Input className="h-8 text-xs" type="number" value={op.cycleTimeMin ?? ''} onChange={e => updateOp(opIndex, 'cycleTimeMin', e.target.value)} disabled={isApproved} />
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground mb-1">NC Program Ref</p>
                            <Input className="h-8 text-xs font-mono" value={op.ncProgramRef ?? ''} onChange={e => updateOp(opIndex, 'ncProgramRef', e.target.value)} placeholder="O1234" disabled={isApproved} />
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground mb-1">Cutting Speed (m/min)</p>
                            <Input className="h-8 text-xs" type="number" value={op.cuttingSpeedMmin ?? ''} onChange={e => updateOp(opIndex, 'cuttingSpeedMmin', e.target.value)} disabled={isApproved} />
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground mb-1">Spindle RPM</p>
                            <Input className="h-8 text-xs" type="number" value={op.spindleRpm ?? ''} onChange={e => updateOp(opIndex, 'spindleRpm', e.target.value)} disabled={isApproved} />
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground mb-1">Feed (mm/rev)</p>
                            <Input className="h-8 text-xs" type="number" step="0.001" value={op.feedMmRev ?? ''} onChange={e => updateOp(opIndex, 'feedMmRev', e.target.value)} disabled={isApproved} />
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground mb-1">Depth of Cut (mm)</p>
                            <Input className="h-8 text-xs" type="number" step="0.1" value={op.depthOfCutMm ?? ''} onChange={e => updateOp(opIndex, 'depthOfCutMm', e.target.value)} disabled={isApproved} />
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground mb-1">Coolant</p>
                            <Select value={op.coolantType || ''} onValueChange={v => updateOp(opIndex, 'coolantType', v)} disabled={isApproved}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select..." /></SelectTrigger>
                              <SelectContent>{COOLANT_TYPES.map(t => <SelectItem key={t} value={t}>{t.replace('_', ' ')}</SelectItem>)}</SelectContent>
                            </Select>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground mb-1">Surface Finish Ra (µm)</p>
                            <Input className="h-8 text-xs" type="number" step="0.1" value={op.surfaceFinishRa ?? ''} onChange={e => updateOp(opIndex, 'surfaceFinishRa', e.target.value)} disabled={isApproved} />
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground mb-1">Fixture / Jig Code</p>
                            <Input className="h-8 text-xs" value={op.fixtureCode ?? ''} onChange={e => updateOp(opIndex, 'fixtureCode', e.target.value)} placeholder="JIG-001" disabled={isApproved} />
                          </div>
                          <div className="flex items-center gap-2 pt-4">
                            <Checkbox checked={op.isExternal} onCheckedChange={v => updateOp(opIndex, 'isExternal', !!v)} disabled={isApproved} />
                            <span className="text-xs">External Operation</span>
                          </div>
                        </div>
                        {op.isExternal && (
                          <div className="mt-2">
                            <p className="text-xs text-muted-foreground mb-1">Notes / External Vendor Instructions</p>
                            <Input className="h-8 text-xs" value={op.notes ?? ''} onChange={e => updateOp(opIndex, 'notes', e.target.value)} placeholder="Vendor instructions..." disabled={isApproved} />
                          </div>
                        )}
                      </TabsContent>

                      {/* TOOLING */}
                      <TabsContent value="tooling" className="mt-3">
                        <div className="rounded-md border">
                          <table className="w-full text-xs">
                            <thead className="bg-muted/50">
                              <tr>
                                <th className="px-2 py-2 text-left font-medium">Pos.</th>
                                <th className="px-2 py-2 text-left font-medium">Tool</th>
                                <th className="px-2 py-2 text-left font-medium">Insert Grade / Spec</th>
                                <th className="px-2 py-2 text-left font-medium">Qty</th>
                                <th className="px-2 py-2 text-left font-medium">Life (pcs)</th>
                                <th className="px-2 py-2 text-left font-medium">Speed (m/min)</th>
                                <th className="px-2 py-2 text-left font-medium">Feed (mm/rev)</th>
                                {!isApproved && <th className="px-2 py-2"></th>}
                              </tr>
                            </thead>
                            <tbody className="divide-y">
                              {op.tools.map((tool, ti) => (
                                <tr key={ti}>
                                  <td className="px-2 py-1">
                                    <Input className="h-7 w-14 text-xs font-mono" value={tool.toolPosition ?? ''} onChange={e => updateTool(opIndex, ti, 'toolPosition', e.target.value)} placeholder="T01" disabled={isApproved} />
                                  </td>
                                  <td className="px-2 py-1">
                                    <Select value={tool.toolId ?? ''} onValueChange={v => updateTool(opIndex, ti, 'toolId', v)} disabled={isApproved}>
                                      <SelectTrigger className="h-7 w-40 text-xs"><SelectValue placeholder="Select tool..." /></SelectTrigger>
                                      <SelectContent>
                                        {(allTools as any[]).map((t: any) => (
                                          <SelectItem key={t.id} value={t.id}>{t.code} — {t.name}</SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  </td>
                                  <td className="px-2 py-1">
                                    <Input className="h-7 text-xs" value={tool.insertGrade ?? ''} onChange={e => updateTool(opIndex, ti, 'insertGrade', e.target.value)} placeholder="TNMG 160408 P30" disabled={isApproved} />
                                  </td>
                                  <td className="px-2 py-1">
                                    <Input className="h-7 w-12 text-xs" type="number" value={tool.quantity ?? 1} onChange={e => updateTool(opIndex, ti, 'quantity', e.target.value)} disabled={isApproved} />
                                  </td>
                                  <td className="px-2 py-1">
                                    <Input className="h-7 w-16 text-xs" type="number" value={tool.expectedLifePieces ?? ''} onChange={e => updateTool(opIndex, ti, 'expectedLifePieces', e.target.value)} placeholder="500" disabled={isApproved} />
                                  </td>
                                  <td className="px-2 py-1">
                                    <Input className="h-7 w-16 text-xs" type="number" value={tool.cuttingSpeedMmin ?? ''} onChange={e => updateTool(opIndex, ti, 'cuttingSpeedMmin', e.target.value)} disabled={isApproved} />
                                  </td>
                                  <td className="px-2 py-1">
                                    <Input className="h-7 w-16 text-xs" type="number" step="0.001" value={tool.feedMmRev ?? ''} onChange={e => updateTool(opIndex, ti, 'feedMmRev', e.target.value)} disabled={isApproved} />
                                  </td>
                                  {!isApproved && (
                                    <td className="px-2 py-1">
                                      <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => removeTool(opIndex, ti)}><Trash2 className="h-3 w-3" /></Button>
                                    </td>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {op.tools.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">No tools added</p>}
                        </div>
                        {!isApproved && (
                          <Button size="sm" variant="outline" className="mt-2 h-7 text-xs" onClick={() => addTool(opIndex)}>
                            <Plus className="h-3 w-3 mr-1" />Add Tool
                          </Button>
                        )}
                      </TabsContent>

                      {/* QUALITY */}
                      <TabsContent value="quality" className="mt-3">
                        <div className="mb-3 grid grid-cols-2 gap-3">
                          <div>
                            <p className="text-xs text-muted-foreground mb-1">Quality Check Type</p>
                            <Select value={op.qualityCheckType || ''} onValueChange={v => updateOp(opIndex, 'qualityCheckType', v)} disabled={isApproved}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select..." /></SelectTrigger>
                              <SelectContent>{QUALITY_CHECK_TYPES.map(t => <SelectItem key={t} value={t}>{t.replace('_', ' ')}</SelectItem>)}</SelectContent>
                            </Select>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground mb-1">Inspection Frequency (every N pcs)</p>
                            <Input className="h-8 text-xs" type="number" value={op.inspectionFrequency ?? ''} onChange={e => updateOp(opIndex, 'inspectionFrequency', e.target.value)} placeholder="e.g. 10" disabled={isApproved} />
                          </div>
                        </div>
                        <div className="rounded-md border">
                          <table className="w-full text-xs">
                            <thead className="bg-muted/50">
                              <tr>
                                <th className="px-2 py-2 text-left font-medium">Parameter / Dimension</th>
                                <th className="px-2 py-2 text-left font-medium">Nominal</th>
                                <th className="px-2 py-2 text-left font-medium">+Tol</th>
                                <th className="px-2 py-2 text-left font-medium">-Tol</th>
                                <th className="px-2 py-2 text-left font-medium">Unit</th>
                                <th className="px-2 py-2 text-left font-medium">Gauge</th>
                                <th className="px-2 py-2 text-left font-medium">Frequency</th>
                                {!isApproved && <th className="px-2 py-2"></th>}
                              </tr>
                            </thead>
                            <tbody className="divide-y">
                              {op.gauges.map((g, gi) => (
                                <tr key={gi}>
                                  <td className="px-2 py-1">
                                    <Input className="h-7 text-xs" value={g.parameter} onChange={e => updateGauge(opIndex, gi, 'parameter', e.target.value)} placeholder="OD / ID / Length..." disabled={isApproved} />
                                  </td>
                                  <td className="px-2 py-1">
                                    <Input className="h-7 w-16 text-xs" type="number" step="0.001" value={g.nominalMm ?? ''} onChange={e => updateGauge(opIndex, gi, 'nominalMm', e.target.value)} disabled={isApproved} />
                                  </td>
                                  <td className="px-2 py-1">
                                    <Input className="h-7 w-14 text-xs" type="number" step="0.001" value={g.tolerancePlusMm ?? ''} onChange={e => updateGauge(opIndex, gi, 'tolerancePlusMm', e.target.value)} placeholder="0.02" disabled={isApproved} />
                                  </td>
                                  <td className="px-2 py-1">
                                    <Input className="h-7 w-14 text-xs" type="number" step="0.001" value={g.toleranceMinusMm ?? ''} onChange={e => updateGauge(opIndex, gi, 'toleranceMinusMm', e.target.value)} placeholder="0.02" disabled={isApproved} />
                                  </td>
                                  <td className="px-2 py-1">
                                    <Input className="h-7 w-14 text-xs" value={g.unit ?? 'mm'} onChange={e => updateGauge(opIndex, gi, 'unit', e.target.value)} disabled={isApproved} />
                                  </td>
                                  <td className="px-2 py-1">
                                    <Select value={g.gaugeId ?? ''} onValueChange={v => updateGauge(opIndex, gi, 'gaugeId', v)} disabled={isApproved}>
                                      <SelectTrigger className="h-7 w-36 text-xs"><SelectValue placeholder="Select gauge..." /></SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="">— None —</SelectItem>
                                        {(allGauges as any[]).map((gauge: any) => (
                                          <SelectItem key={gauge.id} value={gauge.id}>{gauge.code} — {gauge.name}</SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  </td>
                                  <td className="px-2 py-1">
                                    <Input className="h-7 w-24 text-xs" value={g.checkFrequency ?? ''} onChange={e => updateGauge(opIndex, gi, 'checkFrequency', e.target.value)} placeholder="1st+every 10" disabled={isApproved} />
                                  </td>
                                  {!isApproved && (
                                    <td className="px-2 py-1">
                                      <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => removeGauge(opIndex, gi)}><Trash2 className="h-3 w-3" /></Button>
                                    </td>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {op.gauges.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">No inspection checks defined</p>}
                        </div>
                        {!isApproved && (
                          <Button size="sm" variant="outline" className="mt-2 h-7 text-xs" onClick={() => addGauge(opIndex)}>
                            <Plus className="h-3 w-3 mr-1" />Add Check
                          </Button>
                        )}
                      </TabsContent>

                      {/* INSTRUCTIONS */}
                      <TabsContent value="instructions" className="mt-3">
                        <Textarea
                          rows={6}
                          value={op.workInstructions ?? ''}
                          onChange={e => updateOp(opIndex, 'workInstructions', e.target.value)}
                          placeholder={'Step 1: Clamp part in fixture JIG-001 with reference face down\nStep 2: Load program O1234\nStep 3: Run dry cycle first\nStep 4: Check first piece...'}
                          disabled={isApproved}
                          className="text-sm"
                        />
                      </TabsContent>
                    </Tabs>
                  </div>
                )}
              </div>
            )
          })}
          {dirty && ops.length > 0 && (
            <div className="flex justify-end pt-2">
              <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
                <Save className="mr-2 h-4 w-4" />
                {saveMutation.isPending ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
      <NewRoutingDialog open={newRevisionOpen} onOpenChange={setNewRevisionOpen} itemId={routing?.itemId} />
    </div>
  )
}

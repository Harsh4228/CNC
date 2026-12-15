import { Link } from 'react-router-dom'
import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Download, RefreshCw, CheckCircle, AlertTriangle, Plus, Upload, History, Sparkles, FileSpreadsheet, ShieldCheck } from 'lucide-react'
import { DimensionImportDialog } from '../DimensionImportDialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import { AiProgress } from '@/components/shared/AiProgress'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, masterApi, runAiJob } from '@/lib/api'
import { Modal } from '@/components/shared/Modal'
import { formatDate, formatDateTime, getFileUrl } from '@/lib/utils'
import { PART_TYPE_LABEL, errMsg, missingFields } from './helpers'
import { type DrawingRow, UploadForm } from './UploadForm'
import { AddDimensionRow, OperationGroup } from './OperationGroup'
import { type Plan, type PlanOp, PlanReview } from './PlanReview'

// ── Main panel ────────────────────────────────────────────────────────────────

export function DrawingExtractionPanel({ drawing, onRoutingCreated }: { drawing: DrawingRow; onRoutingCreated?: () => void }) {
  const qc = useQueryClient()
  const currentRevId = drawing.currentRevisionData?.id
  const [viewRevId, setViewRevId] = useState<string | null>(null)
  const revId = viewRevId ?? currentRevId

  const [showUpload, setShowUpload] = useState(false)
  const [showAddDim, setShowAddDim] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [elapsed, setElapsed] = useState(0)

  // ── Queries ────────────────────────────────────────────────────────
  const { data: extractionRaw, isLoading: extractionLoading } = useQuery({
    queryKey: ['drawing-extraction', revId],
    queryFn: () => engineeringApi.getDrawingExtraction(revId!),
    enabled: !!revId,
    retry: false,
  })

  const { data: drawingDetail } = useQuery({
    queryKey: ['drawing-detail', drawing.id],
    queryFn: () => engineeringApi.getDrawing(drawing.id),
  })

  // The item's routing when it is built for the revision being viewed
  const { data: revRoutings = [] } = useQuery({
    queryKey: ['revision-routings', revId],
    queryFn: () => engineeringApi.getRevisionRoutings(revId!),
    enabled: !!revId,
    select: (d: any) => (Array.isArray(d) ? d : []) as any[],
  })

  const { data: routingOps = [] } = useQuery({
    queryKey: ['item-routing-ops', drawing.itemId],
    queryFn: () => masterApi.getItemRouting(drawing.itemId!),
    select: (d: any) => ((d?.operations ?? []) as any[]).slice().sort((a, b) => a.sequence - b.sequence),
    enabled: !!drawing.itemId,
  })

  const { data: aiStatus } = useQuery({ queryKey: ['ai-status'], queryFn: engineeringApi.getAiStatus, staleTime: 60_000 })
  const aiAvailable = (aiStatus as any)?.configured === true

  const invalidateFlow = () => {
    qc.invalidateQueries({ queryKey: ['drawing-extraction', revId] })
    qc.invalidateQueries({ queryKey: ['item-flow-status', drawing.itemId] })
    // Release blockers (drawing approval) and the Drawing vs Item review depend on this revision
    qc.invalidateQueries({ queryKey: ['item', drawing.itemId] })
    qc.invalidateQueries({ queryKey: ['drawing-conflicts', drawing.itemId] })
  }

  const setCurrentMutation = useMutation({
    mutationFn: (rId: string) => engineeringApi.setCurrentDrawingRevision(rId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['item-drawings', drawing.itemId] })
      qc.invalidateQueries({ queryKey: ['drawing-detail', drawing.id] })
      qc.invalidateQueries({ queryKey: ['item-flow-status', drawing.itemId] })
      setViewRevId(null)
      toast({ title: 'Revision is now current' })
    },
    onError: (e: any) => toast({ title: 'Error', description: errMsg(e), variant: 'destructive' }),
  })

  // ── Mutations ──────────────────────────────────────────────────────
  const approveMutation = useMutation({
    mutationFn: (rId: string) => engineeringApi.approveDrawingRevision(rId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['item-drawings'] })
      qc.invalidateQueries({ queryKey: ['drawing-detail', drawing.id] })
      qc.invalidateQueries({ queryKey: ['item-flow-status', drawing.itemId] })
      qc.invalidateQueries({ queryKey: ['item', drawing.itemId] })
      toast({ title: 'Revision approved' })
    },
    onError: (e: any) => toast({ title: 'Error', description: errMsg(e), variant: 'destructive' }),
  })

  const extractMutation = useMutation({
    mutationFn: () => {
      setElapsed(0)
      return runAiJob(() => engineeringApi.extractDrawingDimensions(revId!), setElapsed)
    },
    onSuccess: () => {
      invalidateFlow()
      qc.invalidateQueries({ queryKey: ['item', drawing.itemId] })
      toast({ title: 'Drawing read', description: 'Manually added dimensions were kept.' })
    },
    onError: (e: any) => toast({ title: 'Extraction failed', description: errMsg(e), variant: 'destructive' }),
  })

  const [changingSize, setChangingSize] = useState(false)

  const defaultTolMutation = useMutation({
    mutationFn: (d: { linear: string; angular: string }) => engineeringApi.setDrawingDefaultTolerance(revId!, d),
    onSuccess: () => { invalidateFlow(); toast({ title: 'Default tolerance applied', description: 'Limits filled for every dimension without a printed tolerance.' }) },
    onError: (e: any) => toast({ title: 'Could not apply', description: errMsg(e), variant: 'destructive' }),
  })

  const variantMutation = useMutation({
    mutationFn: (size: string) => engineeringApi.setDrawingVariant(revId!, size),
    onSuccess: () => { invalidateFlow(); toast({ title: 'Size applied', description: 'Values and limits updated from the size table.' }) },
    onError: (e: any) => toast({ title: 'Could not change size', description: errMsg(e), variant: 'destructive' }),
  })

  const updateMutation = useMutation({
    mutationFn: ({ dimId, data }: { dimId: string; data: Record<string, unknown> }) => engineeringApi.updateDimension(dimId, data),
    onSuccess: () => { invalidateFlow(); qc.invalidateQueries({ queryKey: ['routing-full-bulk'] }) },
    onError: (e: any) => toast({ title: 'Save failed', description: errMsg(e), variant: 'destructive' }),
  })

  // A person checked the row against the drawing (AI / text / Excel rows are suggestions until then)
  const verifyMutation = useMutation({
    mutationFn: ({ dimId, verified }: { dimId: string; verified: boolean }) =>
      verified ? engineeringApi.verifyDimensions(revId!, [dimId]) : engineeringApi.unverifyDimensions(revId!, [dimId]),
    onSuccess: () => invalidateFlow(),
    onError: (e: any) => toast({ title: 'Error', description: errMsg(e), variant: 'destructive' }),
  })

  const verifyAllMutation = useMutation({
    mutationFn: () => engineeringApi.verifyDimensions(revId!),
    onSuccess: (r: any) => { invalidateFlow(); toast({ title: `${r?.verified ?? 0} dimension(s) verified` }) },
    onError: (e: any) => toast({ title: 'Error', description: errMsg(e), variant: 'destructive' }),
  })

  const deleteMutation = useMutation({
    mutationFn: (dimId: string) => engineeringApi.deleteDimension(dimId),
    onSuccess: () => { invalidateFlow(); toast({ title: 'Dimension deleted' }) },
    onError: (e: any) => toast({ title: 'Error', description: errMsg(e), variant: 'destructive' }),
  })

  // ── AI process plan ──────────────────────────────────────────────────
  const [plan, setPlan] = useState<Plan | null>(null)
  const [needsModel, setNeedsModel] = useState(false)
  const [withoutModel, setWithoutModel] = useState(false)

  const planMutation = useMutation({
    mutationFn: () => {
      setElapsed(0)
      setNeedsModel(false)
      return runAiJob<Plan>(() => engineeringApi.planProcess(revId!, withoutModel ? { withoutModel: true } : undefined), setElapsed)
    },
    onSuccess: (data) => setPlan(data),
    onError: (e: any) => {
      // No 3D model: the setups and code are made from it, so it is asked for first
      if (/no 3D model/i.test(errMsg(e) ?? '')) setNeedsModel(true)
      else toast({ title: 'AI planning failed', description: errMsg(e), variant: 'destructive' })
    },
  })

  const confirmPlanMutation = useMutation({
    mutationFn: (ops: PlanOp[]) => engineeringApi.confirmPlan(revId!, { operations: ops }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['item-routing-ops', drawing.itemId] })
      qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
      qc.invalidateQueries({ queryKey: ['operations-master'] })
      qc.invalidateQueries({ queryKey: ['revision-routings'] })
      invalidateFlow()
      toast({ title: 'Routing updated from the plan', description: 'It is a Draft until approved. Every dimension is linked to the operation that produces it. Next: NC programs per operation.' })
      setPlan(null)
      onRoutingCreated?.()
    },
    onError: (e: any) => toast({ title: 'Could not create routing', description: errMsg(e), variant: 'destructive' }),
  })

  // ── Derived ─────────────────────────────────────────────────────────
  const ext = extractionRaw as any
  const titleBlock = ext?.extraction
  const dimensions: any[] = ext?.dimensions ?? []
  const revisions: any[] = (drawingDetail as any)?.revisions ?? []
  const viewRev: any = revisions.find(r => r.id === revId)
    ?? (drawing.currentRevisionData ? { ...drawing.currentRevisionData, revision: drawing.currentRevision, isCurrent: true } : null)
  const isOldRev = !!viewRev && !viewRev.isCurrent
  const fileUrl = getFileUrl(viewRev?.filePath)
  const completeCount = dimensions.filter(d => !missingFields(d).length).length
  const aiBusy = extractMutation.isPending || planMutation.isPending

  type Group = { routingOp: { id: string; sequence: number; operationName: string; machineType: string } | null; dims: any[] }
  const groupMap = new Map<string | null, Group>()
  groupMap.set(null, { routingOp: null, dims: [] })
  dimensions.forEach(d => {
    const key = d.routingOperationId ?? null
    if (key && !groupMap.has(key)) {
      const ro = d.routingOperation
      groupMap.set(key, {
        routingOp: { id: key, sequence: ro?.sequence ?? 0, operationName: ro?.operation?.name ?? '?', machineType: ro?.machineType ?? '' },
        dims: [],
      })
    }
    groupMap.get(key)!.dims.push(d)
  })
  const assignedGroups = [...groupMap.entries()].filter(([k]) => k !== null).map(([, g]) => g)
    .sort((a, b) => (a.routingOp?.sequence ?? 0) - (b.routingOp?.sequence ?? 0))
  const unassigned = groupMap.get(null)!.dims
  const commonProps = { titleBlock, drawing, routingOps, updateMutation, deleteMutation, verifyMutation }
  // Balloon / tolerance / verification checks from the API (dimensionChecks.ts)
  const checks: { total: number; verified: number; unverified: number; messages: string[]; readyForApproval: boolean } | undefined = ext?.checks
  const unverified = checks?.unverified ?? 0
  const totalAssigned = dimensions.length - unassigned.length
  const criticalTotal = dimensions.filter(d => d.isCritical).length

  return (
    <div className="space-y-4">

      {/* ── Revision header ─────────────────────────────────────── */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          {revisions.length > 0 ? (
            <select
              value={revId ?? ''}
              onChange={e => setViewRevId(e.target.value === currentRevId ? null : e.target.value)}
              className="h-7 rounded-md border bg-background px-2 font-mono text-xs font-semibold"
              title="Open any revision of this drawing"
            >
              {revisions.map((r: any) => (
                <option key={r.id} value={r.id}>Rev {r.revision}{r.isCurrent ? ' (current)' : ''} · {formatDate(r.createdAt)}</option>
              ))}
            </select>
          ) : drawing.currentRevision
            ? <Badge variant="outline" className="font-mono">Rev {drawing.currentRevision}</Badge>
            : <span className="text-xs text-muted-foreground">No revision yet</span>}
          {viewRev?.approvedAt ? (
            <Badge className="text-xs bg-green-100 text-green-700 border-green-200">
              <CheckCircle className="h-3 w-3 mr-1" />Approved {formatDate(viewRev.approvedAt)}
            </Badge>
          ) : viewRev ? (
            <>
              <Badge variant="outline" className="text-xs text-orange-600 border-orange-300">Pending Approval</Badge>
              <Button variant="outline" size="sm" className="h-7 text-xs"
                onClick={() => approveMutation.mutate(viewRev.id)}
                disabled={approveMutation.isPending || unverified > 0}
                title={unverified ? `Verify all dimensions first (${unverified} not verified)` : undefined}
              >
                <CheckCircle className="h-3.5 w-3.5 mr-1 text-green-600" />Approve
              </Button>
            </>
          ) : null}
          {fileUrl && (
            <a href={fileUrl} target="_blank" rel="noreferrer">
              <Button variant="ghost" size="sm" className="h-7 text-xs"><Download className="h-3.5 w-3.5 mr-1" />Drawing</Button>
            </a>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {revId && (
            <Button variant="outline" size="sm" className="h-7 text-xs"
              onClick={() => {
                if (titleBlock && !window.confirm('Read the drawing again? Extracted dimensions are replaced (manually added ones are kept) and their operation links are lost.')) return
                extractMutation.mutate()
              }}
              disabled={aiBusy || !fileUrl}
            >
              <RefreshCw className={`h-3.5 w-3.5 mr-1 ${extractMutation.isPending ? 'animate-spin' : ''}`} />
              {titleBlock ? 'Re-read Drawing' : 'Read Drawing'}
            </Button>
          )}
          {/* The routing is planned only from the primary drawing (never a casting / assembly / inspection drawing) */}
          {revId && dimensions.length > 0 && aiAvailable && !isOldRev && drawing.isPrimary && (
            <Button
              variant="outline" size="sm"
              className="h-7 text-xs bg-purple-50 border-purple-200 text-purple-700 hover:bg-purple-100"
              onClick={() => planMutation.mutate()}
              disabled={aiBusy || unverified > 0}
              title={unverified ? `Verify all dimensions first (${unverified} not verified)` : undefined}
            >
              <Sparkles className="h-3.5 w-3.5 mr-1" />
              {routingOps.length ? 'Re-plan Process with AI' : 'Plan Process with AI'}
            </Button>
          )}
          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setShowUpload(v => !v)}>
            <Upload className="h-3.5 w-3.5 mr-1" />New Revision
          </Button>
        </div>
      </div>

      {extractMutation.isPending && <AiProgress label="Reading the drawing — title block, dimensions, tolerances, notes…" elapsedSec={elapsed} />}
      {needsModel && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">This item has no 3D model yet.</p>
          <p className="mt-1">The setups, program code and times are made from the 3D model, not guessed. Upload the model (STEP or Parasolid .x_t) in <Link className="underline" to="/cam">CAM</Link> or with New Revision below, then plan again.</p>
          <Button variant="outline" size="sm" className="mt-2 h-7 text-xs" onClick={() => { setWithoutModel(true); setNeedsModel(false); setTimeout(() => planMutation.mutate(), 0) }}>
            Plan without a model (AI estimate, no code)
          </Button>
        </div>
      )}
      {planMutation.isPending && <AiProgress label="Planning the process — operations, machines, cutting data, work instructions…" elapsedSec={elapsed} />}

      {showUpload && (
        <UploadForm
          itemId={drawing.itemId}
          drawingId={drawing.id}
          title={`New revision of ${drawing.drawingNo ?? 'this drawing'}`}
          defaultRevision=""
          onCancel={() => setShowUpload(false)}
          onDone={() => { setShowUpload(false); setViewRevId(null); qc.invalidateQueries({ queryKey: ['drawing-detail', drawing.id] }) }}
        />
      )}

      {isOldRev && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
          <History className="h-4 w-4" />
          <span>You are viewing <b>Rev {viewRev.revision}</b> — not the current revision{viewRev.changeNotes ? ` (${viewRev.changeNotes})` : ''}.</span>
          <div className="ml-auto flex gap-2">
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setViewRevId(null)}>Back to current</Button>
            <Button size="sm" className="h-7 text-xs" disabled={setCurrentMutation.isPending}
              onClick={() => window.confirm(`Make Rev ${viewRev.revision} the current revision of this drawing?`) && setCurrentMutation.mutate(viewRev.id)}>
              Make current
            </Button>
          </div>
        </div>
      )}

      {/* ── The item's routing, when it is built for this revision ─────────────── */}
      {revRoutings.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-xs">
          <span className="font-medium">Routing for this revision:</span>
          {revRoutings.some((r: any) => !r.isActive) && (
            <span className="text-muted-foreground">kept — make this revision current (Drawings tab) to use it again</span>
          )}
          {revRoutings.map((r: any) => (
            <span key={r.id} className="inline-flex items-center gap-1.5 rounded-md border bg-muted/30 px-2 py-1">
              <span className="text-muted-foreground">{r.operationCount} ops · NC {r.withProgram}/{r.machiningOps}</span>
              {r.needsReview
                ? <Badge className="h-5 bg-yellow-100 text-2xs text-yellow-800 border-yellow-200">needs review</Badge>
                : r.approvedAt
                  ? <Badge className="h-5 bg-green-100 text-2xs text-green-700 border-green-200">approved</Badge>
                  : <Badge variant="secondary" className="h-5 text-2xs">draft</Badge>}
            </span>
          ))}
          {onRoutingCreated && revRoutings.some((r: any) => r.isActive) && <button type="button" className="ml-auto text-primary hover:underline" onClick={onRoutingCreated}>Open routing & NC →</button>}
        </div>
      )}

      {/* ── Title block + part summary ───────────────────────────── */}
      {titleBlock && (
        <div className="rounded-md border bg-muted/30 p-3 text-sm space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-semibold">{titleBlock.drawingTitle || drawing.item?.name}</p>
              {titleBlock.partDescription && <p className="text-xs text-muted-foreground mt-0.5">{titleBlock.partDescription}</p>}
            </div>
            <div className="flex gap-1">
              {titleBlock.partType && <Badge variant="outline" className="text-xs">{PART_TYPE_LABEL[titleBlock.partType] ?? titleBlock.partType}</Badge>}
              <Badge variant="outline" className={`text-xs ${titleBlock.method === 'AI' ? 'text-purple-700 border-purple-200' : ''}`}>
                {titleBlock.method === 'AI' ? 'Read by AI' : 'Text parser'} · {formatDateTime(titleBlock.extractedAt)}
              </Badge>
            </div>
          </div>
          {titleBlock.isParametric && titleBlock.selectedVariant && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge variant="outline" className="font-mono">Size {titleBlock.selectedVariant}</Badge>
              {titleBlock.itemCode && <span className="text-muted-foreground">Item / SAP code <span className="font-mono text-foreground">{titleBlock.itemCode}</span></span>}
              {!changingSize ? (
                <button type="button" className="text-primary hover:underline" onClick={() => setChangingSize(true)}>change size</button>
              ) : (
                <select defaultValue={titleBlock.selectedVariant} disabled={variantMutation.isPending} autoFocus
                  onChange={e => {
                    if (e.target.value !== titleBlock.selectedVariant && window.confirm(`Change size to ${e.target.value}? Values and limits are replaced; operation links and manual rows are kept.`)) variantMutation.mutate(e.target.value)
                    setChangingSize(false)
                  }}
                  onBlur={() => setChangingSize(false)}
                  className="h-7 rounded border bg-background px-1 text-xs">
                  {(titleBlock.variants?.rows ?? []).map((r: any) => <option key={r.size} value={r.size}>{r.size}{r.itemCode ? `  (${r.itemCode})` : ''}</option>)}
                </select>
              )}
            </div>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2">
            {[
              ['Drawing No.', titleBlock.drawingNo],
              ['Material', titleBlock.material],
              ['Suggested Stock', titleBlock.stockSuggestion],
              ['General Tolerance', titleBlock.generalTolerance],
              ['Surface Finish', titleBlock.generalSurfaceFinish],
              ['Heat Treatment', titleBlock.heatTreatment],
              ['Surface Treatment', titleBlock.surfaceTreatment],
              ['Issue', [titleBlock.issueNo, titleBlock.issueDate].filter(Boolean).join(' · ')],
              ['Scale', titleBlock.scale],
              ['Drawn / Checked', [titleBlock.drawnBy, titleBlock.checkedBy].filter(Boolean).join(' / ')],
              ['Approved By', titleBlock.approvedByName],
              ['Part / Item Code', titleBlock.isParametric ? null : titleBlock.itemCode],
              ['Customer / Company', titleBlock.company],
            ].filter(([, v]) => v).map(([label, value]) => (
              <div key={label as string}>
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="font-medium">{value}</p>
              </div>
            ))}
          </div>
          {(titleBlock.notesList?.length ?? 0) > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">Drawing notes ({titleBlock.notesList.length})</summary>
              <ol className="mt-1 list-decimal pl-5 space-y-0.5">{titleBlock.notesList.map((n: string, i: number) => <li key={i}>{n}</li>)}</ol>
            </details>
          )}
          {(titleBlock.warningsList?.length ?? 0) > 0 && (
            <div className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800 space-y-0.5">
              <p className="font-medium">Check against the drawing:</p>
              {titleBlock.warningsList.map((w: string, i: number) => (
                <p key={i} className="flex gap-1"><AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />{w}</p>
              ))}
            </div>
          )}
        </div>
      )}

      {!extractionLoading && !titleBlock && !dimensions.length && revId && !aiBusy && (
        <p className="text-sm text-muted-foreground text-center py-4">
          {fileUrl ? 'Not read yet — click "Read Drawing" to extract the title block and every dimension.' : 'This revision has no file. Upload a new revision with the drawing.'}
        </p>
      )}

      {/* ── Dimensions grouped by routing operation ──────────────── */}
      {(dimensions.length > 0 || titleBlock) && (
        <div className="space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
              Dimension Sheet
              {dimensions.length > 0 && (
                <span className={`ml-2 normal-case tracking-normal font-medium ${completeCount === dimensions.length ? 'text-green-700' : 'text-red-600'}`}
                  title="Complete = nominal, tolerance / limits, instrument and inside / outside where it applies">
                  {completeCount}/{dimensions.length} complete
                </span>
              )}
            </p>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              {criticalTotal > 0 && <span className="text-amber-600">★ {criticalTotal} critical</span>}
              <div className="h-1.5 w-20 bg-muted rounded-full overflow-hidden">
                <div className="h-full bg-primary rounded-full"
                  style={{ width: `${dimensions.length > 0 ? Math.round(totalAssigned / dimensions.length * 100) : 0}%` }} />
              </div>
              {totalAssigned}/{dimensions.length} linked to operations
              {revId && !showAddDim && (
                <Button variant="outline" size="sm" className="h-6 text-xs" onClick={() => setShowAddDim(true)}>
                  <Plus className="h-3 w-3 mr-1" />Add Dimension
                </Button>
              )}
              {revId && (
                <Button variant="outline" size="sm" className="h-6 text-xs" onClick={() => setImportOpen(true)}>
                  <FileSpreadsheet className="h-3 w-3 mr-1 text-green-700" />Excel
                </Button>
              )}
            </div>
          </div>

          {/* Checks: balloons, tolerances, critical instruments, verification */}
          {checks && checks.total > 0 && (
            <div className={`flex flex-wrap items-start justify-between gap-2 rounded-md border px-3 py-2 text-xs ${checks.readyForApproval && checks.messages.length === 0 ? 'border-green-200 bg-green-50 text-green-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
              <div className="space-y-0.5">
                <p className="flex items-center gap-1 font-medium">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {checks.verified}/{checks.total} verified
                  {unverified ? ' — check each row against the drawing (✓ column) before approving or planning' : ' — ready to approve'}
                </p>
                {checks.messages.filter(m => !m.includes('not verified')).map((m, i) => (
                  <p key={i} className="flex items-start gap-1"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{m}</p>
                ))}
              </div>
              {unverified > 0 && (
                <Button size="sm" variant="outline" className="h-6 text-xs" disabled={verifyAllMutation.isPending}
                  onClick={() => window.confirm(`Mark all ${unverified} remaining dimensions as verified? Only do this after checking them against the drawing.`) && verifyAllMutation.mutate()}>
                  <CheckCircle className="h-3 w-3 mr-1 text-green-600" />Verify all
                </Button>
              )}
            </div>
          )}

          {showAddDim && revId && <AddDimensionRow revId={revId} onDone={() => setShowAddDim(false)} />}

          {titleBlock?.isParametric && !titleBlock.selectedVariant && (titleBlock.variants?.rows?.length ?? 0) > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm">
              <span className="font-medium">Which size is this item?</span>
              <select defaultValue="" disabled={variantMutation.isPending} onChange={e => e.target.value && variantMutation.mutate(e.target.value)}
                className="h-8 rounded-md border bg-background px-2 text-sm font-semibold">
                <option value="">— choose size —</option>
                {titleBlock.variants.rows.map((r: any) => <option key={r.size} value={r.size}>{r.size}{r.itemCode ? `  (${r.itemCode})` : ''}</option>)}
              </select>
              <span className="text-xs text-amber-800">The drawing covers several sizes; values and limits are filled for the chosen one.</span>
            </div>
          )}

          {revId && (dimensions.some(d => d.toleranceSource === 'STANDARD' || d.toleranceSource === 'DEFAULT') || titleBlock?.defaultTolerance) && (
            <form
              onSubmit={e => {
                e.preventDefault()
                const f = new FormData(e.currentTarget)
                defaultTolMutation.mutate({ linear: String(f.get('linear') ?? ''), angular: String(f.get('angular') ?? '') })
              }}
              className="flex flex-wrap items-end gap-2 rounded-md border border-dashed p-3"
            >
              <div className="text-xs">
                <p className="font-medium">Tolerance for dimensions without one on the drawing</p>
                <p className="text-muted-foreground">
                  {titleBlock?.generalTolerance ? <>Drawing says: “{titleBlock.generalTolerance}”. </> : null}
                  {dimensions.filter(d => d.toleranceSource === 'STANDARD').length} still open · {dimensions.filter(d => d.toleranceSource === 'DEFAULT').length} using the default
                </p>
              </div>
              <FormField label="Linear (mm)"><Input name="linear" defaultValue={titleBlock?.defaultTolerance ?? ''} placeholder="±0.5" className="h-8 w-24 text-xs" /></FormField>
              <FormField label="Angles (°)"><Input name="angular" defaultValue={titleBlock?.defaultAngleTolerance ?? ''} placeholder="±0.5" className="h-8 w-24 text-xs" /></FormField>
              <Button type="submit" size="sm" className="h-8" disabled={defaultTolMutation.isPending}>
                {defaultTolMutation.isPending ? 'Applying…' : 'Apply'}
              </Button>
            </form>
          )}

          {assignedGroups.map(g => (
            <OperationGroup key={g.routingOp!.id} routingOp={g.routingOp} dimensions={g.dims} {...commonProps} />
          ))}
          {unassigned.length > 0 && <OperationGroup routingOp={null} dimensions={unassigned} {...commonProps} />}
        </div>
      )}

      {revId && (
        <DimensionImportDialog open={importOpen} onOpenChange={setImportOpen} revId={revId}
          label={`${drawing.drawingNo ?? 'drawing'}-rev${viewRev?.revision ?? ''}`} onImported={invalidateFlow} />
      )}

      {/* ── AI Plan review ───────────────────────────────────────── */}
      <Modal
        open={!!plan}
        onOpenChange={(v) => { if (!v) setPlan(null) }}
        title="AI Process Plan — review before creating the routing"
        size="xl"
        footer={plan ? (
          <>
            <span className="mr-auto text-xs text-muted-foreground">
              {routingOps.length ? 'Replaces the steps of the item routing (it goes back to Draft).' : 'Creates the item routing.'}
            </span>
            <Button variant="outline" size="sm" onClick={() => setPlan(null)}>Cancel</Button>
            <Button
              size="sm"
              className="bg-purple-600 hover:bg-purple-700 text-white"
              onClick={() => confirmPlanMutation.mutate(plan.operations)}
              disabled={confirmPlanMutation.isPending || plan.operations.length === 0}
            >
              <CheckCircle className="h-3.5 w-3.5 mr-1" />
              {confirmPlanMutation.isPending ? 'Creating Routing…' : `Confirm ${plan.operations.length} Operations`}
            </Button>
          </>
        ) : undefined}
      >
        {plan && <PlanReview plan={plan} onChange={ops => setPlan({ ...plan, operations: ops })} />}
      </Modal>
    </div>
  )
}

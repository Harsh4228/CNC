import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Download, RefreshCw, Trash2, CheckCircle,
  Upload, ChevronDown, ChevronUp, History, Printer, Star, Sparkles, Code2, Copy, Check,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from '@/components/shared/FormField'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, masterApi } from '@/lib/api'
import { Modal } from '@/components/shared/Modal'
import { formatDate, formatDateTime, getFileUrl } from '@/lib/utils'

// ── Helpers ───────────────────────────────────────────────────────────────────

const TYPE_COLORS: Record<string, string> = {
  DIAMETER: 'bg-blue-100 text-blue-800',
  RADIUS:   'bg-violet-100 text-violet-800',
  LENGTH:   'bg-green-100 text-green-800',
  ANGLE:    'bg-orange-100 text-orange-800',
  THREAD:   'bg-red-100 text-red-800',
  GDT:      'bg-pink-100 text-pink-800',
  DEPTH:    'bg-teal-100 text-teal-800',
  CHAMFER:  'bg-yellow-100 text-yellow-800',
  OTHER:    'bg-gray-100 text-gray-800',
}

function calcLimits(nominal: string | null, tolPlus: string | null, tolMinus: string | null) {
  const n = parseFloat(nominal ?? '')
  if (isNaN(n)) return { ul: null, ll: null }
  const p = parseFloat(tolPlus ?? '0')
  const m = parseFloat(tolMinus ?? '0')
  return {
    ul: isNaN(p) ? null : (n + p).toFixed(3),
    ll: isNaN(m) ? null : (n - m).toFixed(3),
  }
}

// ── Process sheet (opens in new tab + triggers print) ─────────────────────────
function printProcessSheet(opts: {
  opSequence: number
  operationName: string
  machineType: string
  itemName: string
  drawingNo: string
  revision: string
  material: string
  issueDate: string
  company: string
  dimensions: any[]
}) {
  const { opSequence, operationName, machineType, itemName, drawingNo, revision, material, issueDate, company, dimensions } = opts

  const rows = dimensions.map(d => {
    const { ul, ll } = calcLimits(d.nominalValue, d.tolerancePlus, d.toleranceMinus)
    const criticalStyle = d.isCritical ? 'background:#fff3cd' : ''
    return `<tr style="${criticalStyle}">
      <td style="text-align:center;font-weight:700">${d.balloonNo ?? '—'}${d.isCritical ? ' ★' : ''}</td>
      <td>${d.dimensionName ?? ''}${d.isCritical ? ' <span style="color:#b45309;font-size:10px">[CRITICAL]</span>' : ''}</td>
      <td style="text-align:center;font-size:10px">${d.dimensionType ?? ''}</td>
      <td style="text-align:right;font-family:monospace">${d.nominalValue ?? '—'}</td>
      <td style="text-align:right;font-family:monospace;color:#166534;font-weight:600">${ul ?? '—'}</td>
      <td style="text-align:right;font-family:monospace;color:#991b1b;font-weight:600">${ll ?? '—'}</td>
      <td>${d.gdtSymbol ? `<b>${d.gdtSymbol}</b> ref ${d.datumReference ?? ''}` : ''}</td>
      <td></td>
      <td></td>
    </tr>`
  }).join('')

  const critCount = dimensions.filter(d => d.isCritical).length

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<title>Process Sheet — Op ${opSequence} ${operationName}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:Arial,sans-serif;font-size:11px;padding:20px;color:#111}
  h1{font-size:17px;text-align:center;text-transform:uppercase;letter-spacing:.05em;margin-bottom:2px}
  h2{font-size:13px;text-align:center;color:#444;margin-bottom:14px}
  .meta{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;border:1px solid #bbb;padding:10px;margin-bottom:16px;border-radius:4px}
  .meta-item .lbl{font-size:8.5px;color:#888;text-transform:uppercase;letter-spacing:.04em}
  .meta-item .val{font-size:12px;font-weight:700;margin-top:1px}
  .legend{font-size:9.5px;color:#666;margin-bottom:8px}
  table{width:100%;border-collapse:collapse;margin-bottom:24px}
  th{background:#eee;border:1px solid #bbb;padding:5px 8px;font-size:10px;text-align:left}
  td{border:1px solid #ddd;padding:5px 8px;vertical-align:middle}
  .footer{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;margin-top:8px}
  .sig{border-bottom:1px solid #888;padding-bottom:28px}
  .sig .lbl{font-size:9px;color:#888;margin-bottom:2px}
  @media print{body{padding:10px}}
</style></head><body>
<h1>Process Sheet</h1>
<h2>Op ${opSequence} — ${operationName}${machineType ? ` &nbsp;·&nbsp; ${machineType}` : ''}</h2>
<div class="meta">
  <div class="meta-item"><div class="lbl">Part / Item</div><div class="val">${itemName}</div></div>
  <div class="meta-item"><div class="lbl">Drawing No.</div><div class="val">${drawingNo || '—'}</div></div>
  <div class="meta-item"><div class="lbl">Revision</div><div class="val">${revision || '—'}</div></div>
  <div class="meta-item"><div class="lbl">Material</div><div class="val">${material || '—'}</div></div>
  <div class="meta-item"><div class="lbl">Issue Date</div><div class="val">${issueDate || '—'}</div></div>
  <div class="meta-item"><div class="lbl">Company</div><div class="val">${company || '—'}</div></div>
</div>
${critCount > 0 ? `<p class="legend">★ = Critical characteristic — must be 100% inspected &nbsp;|&nbsp; ${critCount} critical dimension${critCount !== 1 ? 's' : ''} in this operation</p>` : ''}
<table>
  <thead><tr>
    <th style="width:48px;text-align:center">Bal #</th>
    <th>Feature / Characteristic</th>
    <th style="width:80px;text-align:center">Type</th>
    <th style="width:90px;text-align:right">Nominal</th>
    <th style="width:90px;text-align:right;color:#166534">Upper Limit</th>
    <th style="width:90px;text-align:right;color:#991b1b">Lower Limit</th>
    <th style="width:90px">GD&amp;T</th>
    <th style="width:110px">Notes</th>
    <th style="width:110px">Actual (Inspector)</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>
<div class="footer">
  <div class="sig"><div class="lbl">Operator Signature</div></div>
  <div class="sig"><div class="lbl">Inspector Signature</div></div>
  <div class="sig"><div class="lbl">Date</div></div>
</div>
<script>window.onload=()=>window.print()</script>
</body></html>`

  const w = window.open('', '_blank')
  if (w) { w.document.write(html); w.document.close() }
}

// ── Types ─────────────────────────────────────────────────────────────────────

type UploadForm = { revision: string; changeNotes: string; file: FileList | null }

type DrawingRow = {
  id: string
  itemId: string | null
  /** Drawing no (library drawings); falls back to the item drawing no */
  drawingNo?: string
  currentRevision?: string | null
  item?: { name: string | null; code: string | null; drawingNo?: string | null } | null
  currentRevisionData?: {
    id: string
    filePath: string | null
    changeNotes: string | null
    approvedAt: string | null
    createdAt: string
  } | null
}

// ── Operation group card ──────────────────────────────────────────────────────
function OperationGroup({
  routingOp,
  dimensions,
  titleBlock,
  drawing,
  routingOps,
  updateMutation,
  deleteMutation,
}: {
  routingOp: { id: string; sequence: number; operationName: string; machineType: string } | null
  dimensions: any[]
  titleBlock: any
  drawing: DrawingRow
  routingOps: any[]
  updateMutation: any
  deleteMutation: any
}) {
  const [activeCell, setActiveCell] = useState<{ dimId: string; field: string } | null>(null)
  const [cellValue, setCellValue] = useState('')
  const isUnassigned = routingOp === null

  const commitEdit = (dimId: string, field: string) => {
    setActiveCell(null)
    updateMutation.mutate({ dimId, data: { [field]: cellValue.trim() || null } })
  }

  const InlineInput = ({ dimId, field }: { dimId: string; field: string }) => (
    <input
      autoFocus
      className="w-full bg-white border border-primary rounded px-1 py-0 text-xs focus:outline-none"
      value={cellValue}
      onChange={(e) => setCellValue(e.target.value)}
      onBlur={() => commitEdit(dimId, field)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commitEdit(dimId, field)
        if (e.key === 'Escape') setActiveCell(null)
      }}
    />
  )

  const EditSpan = ({ dimId, field, value, align }: { dimId: string; field: string; value: string | null; align?: string }) => (
    <span
      className={`block min-h-[18px] cursor-pointer hover:bg-primary/10 rounded px-1 ${align === 'right' ? 'text-right' : ''}`}
      onClick={() => { setActiveCell({ dimId, field }); setCellValue(value ?? '') }}
    >
      {value ?? <span className="text-muted-foreground italic text-[10px]">set</span>}
    </span>
  )

  return (
    <div className={`rounded-md border overflow-hidden ${isUnassigned ? 'border-dashed border-muted-foreground/30' : ''}`}>
      {/* Group header */}
      <div className={`flex items-center justify-between px-3 py-2 ${isUnassigned ? 'bg-muted/20' : 'bg-muted/50'}`}>
        <div className="flex items-center gap-2">
          {isUnassigned ? (
            <span className="text-xs text-muted-foreground italic">Unassigned — assign an operation below</span>
          ) : (
            <>
              <Badge variant="outline" className="font-mono text-xs">Op {routingOp!.sequence}</Badge>
              <span className="text-sm font-semibold">{routingOp!.operationName}</span>
              {routingOp!.machineType && (
                <span className="text-xs text-muted-foreground">· {routingOp!.machineType}</span>
              )}
            </>
          )}
          <span className="text-xs text-muted-foreground">
            {dimensions.length} dim{dimensions.length !== 1 ? 's' : ''}
            {dimensions.filter(d => d.isCritical).length > 0 && (
              <span className="ml-1 text-amber-600">· {dimensions.filter(d => d.isCritical).length} critical</span>
            )}
          </span>
        </div>
        {!isUnassigned && (
          <Button
            variant="outline" size="sm" className="h-6 text-xs gap-1"
            onClick={() => printProcessSheet({
              opSequence: routingOp!.sequence,
              operationName: routingOp!.operationName,
              machineType: routingOp!.machineType,
              itemName: drawing.item?.name ?? '',
              drawingNo: titleBlock?.drawingNo ?? drawing.drawingNo ?? drawing.item?.drawingNo ?? '',
              revision: drawing.currentRevision ?? '',
              material: titleBlock?.material ?? '',
              issueDate: titleBlock?.issueDate ?? '',
              company: titleBlock?.company ?? '',
              dimensions,
            })}
          >
            <Printer className="h-3 w-3" />Process Sheet
          </Button>
        )}
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="border-b bg-muted/20 text-left">
              <th className="px-2 py-1 font-medium text-muted-foreground w-6 text-center">★</th>
              <th className="px-2 py-1 font-medium text-muted-foreground w-8 text-center">Bal</th>
              <th className="px-2 py-1 font-medium text-muted-foreground">Feature / Characteristic</th>
              <th className="px-2 py-1 font-medium text-muted-foreground">Type</th>
              <th className="px-2 py-1 font-medium text-muted-foreground text-right">Nominal</th>
              <th className="px-2 py-1 font-medium text-muted-foreground text-right">+Tol</th>
              <th className="px-2 py-1 font-medium text-muted-foreground text-right">−Tol</th>
              <th className="px-2 py-1 font-medium text-green-700 text-right">Upper Limit</th>
              <th className="px-2 py-1 font-medium text-red-700 text-right">Lower Limit</th>
              <th className="px-2 py-1 font-medium text-muted-foreground">Assign Operation</th>
              <th className="px-2 py-1 w-6"></th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {dimensions.map((dim: any) => {
              const { ul, ll } = calcLimits(dim.nominalValue, dim.tolerancePlus, dim.toleranceMinus)
              const editing = (field: string) => activeCell?.dimId === dim.id && activeCell?.field === field
              return (
                <tr key={dim.id} className={`hover:bg-muted/10 ${dim.isCritical ? 'bg-amber-50/60' : ''}`}>
                  {/* Critical star toggle */}
                  <td className="px-1 py-1.5 text-center">
                    <button
                      title={dim.isCritical ? 'Mark non-critical' : 'Mark critical'}
                      onClick={() => updateMutation.mutate({ dimId: dim.id, data: { isCritical: !dim.isCritical } })}
                      className={`transition-colors ${dim.isCritical ? 'text-amber-500' : 'text-muted-foreground/30 hover:text-amber-400'}`}
                    >
                      <Star className="h-3.5 w-3.5" fill={dim.isCritical ? 'currentColor' : 'none'} />
                    </button>
                  </td>
                  <td className="px-2 py-1.5 text-center font-mono font-bold">{dim.balloonNo ?? '—'}</td>
                  <td className="px-2 py-1.5 font-medium min-w-[120px]">
                    {editing('dimensionName')
                      ? <InlineInput dimId={dim.id} field="dimensionName" />
                      : <EditSpan dimId={dim.id} field="dimensionName" value={dim.dimensionName} />}
                  </td>
                  <td className="px-2 py-1.5">
                    <span className={`inline-block rounded-full px-1.5 py-0.5 font-medium text-[10px] ${TYPE_COLORS[dim.dimensionType] ?? TYPE_COLORS.OTHER}`}>
                      {dim.dimensionType}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 w-20">
                    {editing('nominalValue')
                      ? <InlineInput dimId={dim.id} field="nominalValue" />
                      : <EditSpan dimId={dim.id} field="nominalValue" value={dim.nominalValue} align="right" />}
                  </td>
                  <td className="px-2 py-1.5 w-16">
                    {editing('tolerancePlus')
                      ? <InlineInput dimId={dim.id} field="tolerancePlus" />
                      : <EditSpan dimId={dim.id} field="tolerancePlus" value={dim.tolerancePlus} align="right" />}
                  </td>
                  <td className="px-2 py-1.5 w-16">
                    {editing('toleranceMinus')
                      ? <InlineInput dimId={dim.id} field="toleranceMinus" />
                      : <EditSpan dimId={dim.id} field="toleranceMinus" value={dim.toleranceMinus} align="right" />}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono font-semibold text-green-700 w-20">
                    {ul ?? <span className="text-muted-foreground font-normal">—</span>}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono font-semibold text-red-700 w-20">
                    {ll ?? <span className="text-muted-foreground font-normal">—</span>}
                  </td>
                  <td className="px-2 py-1.5">
                    <select
                      className="w-full text-xs bg-transparent border-0 focus:outline-none focus:ring-1 focus:ring-primary rounded px-0.5 cursor-pointer max-w-[180px]"
                      value={dim.routingOperationId ?? ''}
                      onChange={(e) => updateMutation.mutate({ dimId: dim.id, data: { routingOperationId: e.target.value || null } })}
                    >
                      <option value="">— Unassigned —</option>
                      {routingOps.map((op: any) => (
                        <option key={op.id} value={op.id}>
                          Op {op.sequence} — {op.operation?.name ?? '?'}
                          {op.machineType ? ` (${op.machineType})` : ''}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-1.5">
                    <button
                      className="text-muted-foreground hover:text-destructive transition-colors"
                      onClick={() => { if (window.confirm(`Delete "${dim.dimensionName}"?`)) deleteMutation.mutate(dim.id) }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── Main panel ────────────────────────────────────────────────────────────────
export function DrawingExtractionPanel({ drawing }: { drawing: DrawingRow }) {
  const qc = useQueryClient()
  const revId = drawing.currentRevisionData?.id

  const [showUpload, setShowUpload] = useState(false)
  const [showHistory, setShowHistory] = useState(false)

  const { register, handleSubmit, reset, formState: { errors } } = useForm<UploadForm>({
    defaultValues: { revision: '', changeNotes: '', file: null },
  })

  // ── Queries ────────────────────────────────────────────────────────
  const { data: extractionRaw, isLoading: extractionLoading } = useQuery({
    queryKey: ['drawing-extraction', revId],
    queryFn: () => engineeringApi.getDrawingExtraction(revId!),
    enabled: !!revId,
    retry: false,
  })

  const { data: drawingDetail, isLoading: historyLoading } = useQuery({
    queryKey: ['drawing-detail', drawing.id],
    queryFn: () => engineeringApi.getDrawing(drawing.id),
    enabled: showHistory,
  })

  // Fetch item's active routing to get operations with sequence + machine type
  const { data: routingOps = [] } = useQuery({
    queryKey: ['item-routing-ops', drawing.itemId],
    queryFn: () => masterApi.getItemRoutings(drawing.itemId!),
    select: (d: any) => {
      const routings = Array.isArray(d) ? d : d?.items ?? (d ? [d] : [])
      const active = routings.find((r: any) => r.isActive) ?? routings[0]
      return (active?.operations ?? []).sort((a: any, b: any) => a.sequence - b.sequence)
    },
    enabled: !!drawing.itemId,
    staleTime: 5 * 60_000,
  })

  // ── Mutations ──────────────────────────────────────────────────────
  const uploadMutation = useMutation({
    mutationFn: (form: UploadForm) => {
      const fd = new FormData()
      // Single upload endpoint: a new revision of this drawing (file required)
      fd.append('isRevision', 'true')
      fd.append('drawingId', drawing.id)
      if (drawing.itemId) fd.append('itemId', drawing.itemId)
      fd.append('revision', form.revision)
      if (form.changeNotes) fd.append('changeNotes', form.changeNotes)
      if (form.file?.[0]) fd.append('file', form.file[0])
      return engineeringApi.uploadDrawing(fd)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['item-drawings'] })
      qc.invalidateQueries({ queryKey: ['drawings'] })
      qc.invalidateQueries({ queryKey: ['drawing-detail', drawing.id] })
      toast({ title: 'Revision uploaded' })
      setShowUpload(false)
      reset()
    },
    onError: (e: any) =>
      toast({ title: 'Upload failed', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const approveMutation = useMutation({
    mutationFn: (rId: string) => engineeringApi.approveDrawingRevision(rId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['item-drawings'] })
      qc.invalidateQueries({ queryKey: ['drawing-detail', drawing.id] })
      toast({ title: 'Revision approved' })
    },
    onError: (e: any) =>
      toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const extractMutation = useMutation({
    mutationFn: () => engineeringApi.extractDrawingDimensions(revId!),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['drawing-extraction', revId] })
      toast({ title: 'Extraction complete' })
    },
    onError: (e: any) =>
      toast({ title: 'Extraction failed', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const updateMutation = useMutation({
    mutationFn: ({ dimId, data }: { dimId: string; data: Record<string, unknown> }) =>
      engineeringApi.updateDimension(dimId, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['drawing-extraction', revId] }),
    onError: (e: any) =>
      toast({ title: 'Save failed', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const deleteMutation = useMutation({
    mutationFn: (dimId: string) => engineeringApi.deleteDimension(dimId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['drawing-extraction', revId] })
      toast({ title: 'Dimension deleted' })
    },
    onError: (e: any) =>
      toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  // ── AI Plan Process ──────────────────────────────────────────────────
  const [planModalOpen, setPlanModalOpen] = useState(false)
  const [planData, setPlanData] = useState<any>(null)
  const [ncModalOpen, setNcModalOpen] = useState(false)
  const [ncData, setNcData] = useState<any>(null)
  const [ncCopied, setNcCopied] = useState(false)

  const { data: aiStatus } = useQuery({
    queryKey: ['ai-status'],
    queryFn: () => engineeringApi.getAiStatus(),
    staleTime: 60_000,
  })
  const aiAvailable = (aiStatus as any)?.configured === true

  const planMutation = useMutation({
    mutationFn: () => engineeringApi.planProcess(revId!),
    onSuccess: (data) => {
      setPlanData(data)
      setPlanModalOpen(true)
    },
    onError: (e: any) =>
      toast({ title: 'AI planning failed', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const confirmPlanMutation = useMutation({
    mutationFn: (ops: any[]) => engineeringApi.confirmPlan(revId!, {
      itemId: drawing.itemId,
      revision: `AI-${new Date().getFullYear()}`,
      operations: ops,
      operationMasterMap: {},
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['item-routings', drawing.itemId] })
      qc.invalidateQueries({ queryKey: ['drawing-extraction', revId] })
      qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
      toast({ title: 'Process plan confirmed! Routing created with dimensions assigned.' })
      setPlanModalOpen(false)
      setPlanData(null)
    },
    onError: (e: any) =>
      toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  // ── Derived ─────────────────────────────────────────────────────────
  const ext = extractionRaw as any
  const titleBlock = ext?.extraction
  const dimensions: any[] = ext?.dimensions ?? []
  const revisions: any[] = (drawingDetail as any)?.revisions ?? []
  const fileUrl = getFileUrl(drawing.currentRevisionData?.filePath)

  // Group dimensions by routingOperationId
  type Group = { routingOp: { id: string; sequence: number; operationName: string; machineType: string } | null; dims: any[] }
  const groupMap = new Map<string | null, Group>()
  groupMap.set(null, { routingOp: null, dims: [] })

  dimensions.forEach(d => {
    const key = d.routingOperationId ?? null
    if (key && !groupMap.has(key)) {
      const ro = d.routingOperation
      groupMap.set(key, {
        routingOp: {
          id: key,
          sequence: ro?.sequence ?? 0,
          operationName: ro?.operation?.name ?? '?',
          machineType: ro?.machineType ?? '',
        },
        dims: [],
      })
    }
    groupMap.get(key)!.dims.push(d)
  })

  const assignedGroups = [...groupMap.entries()]
    .filter(([k]) => k !== null)
    .map(([, g]) => g)
    .sort((a, b) => (a.routingOp?.sequence ?? 0) - (b.routingOp?.sequence ?? 0))

  const unassigned = groupMap.get(null)!.dims
  const commonProps = { titleBlock, drawing, routingOps, updateMutation, deleteMutation }
  const totalAssigned = dimensions.length - unassigned.length
  const criticalTotal = dimensions.filter(d => d.isCritical).length

  return (
    <div className="space-y-4">

      {/* ── Revision header ─────────────────────────────────────── */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          {drawing.currentRevision
            ? <Badge variant="outline" className="font-mono">Rev {drawing.currentRevision}</Badge>
            : <span className="text-xs text-muted-foreground">No revision yet</span>}
          {drawing.currentRevisionData?.approvedAt ? (
            <Badge className="text-xs bg-green-100 text-green-700 border-green-200">
              <CheckCircle className="h-3 w-3 mr-1" />Approved {formatDate(drawing.currentRevisionData.approvedAt)}
            </Badge>
          ) : drawing.currentRevisionData ? (
            <>
              <Badge variant="outline" className="text-xs text-orange-600 border-orange-300">Pending Approval</Badge>
              <Button variant="outline" size="sm" className="h-7 text-xs"
                onClick={() => approveMutation.mutate(drawing.currentRevisionData!.id)}
                disabled={approveMutation.isPending}
              >
                <CheckCircle className="h-3.5 w-3.5 mr-1 text-green-600" />Approve
              </Button>
            </>
          ) : null}
          {fileUrl && (
            <a href={fileUrl} target="_blank" rel="noreferrer">
              <Button variant="ghost" size="sm" className="h-7 text-xs">
                <Download className="h-3.5 w-3.5 mr-1" />Download
              </Button>
            </a>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {revId && (
            <Button variant="outline" size="sm" className="h-7 text-xs"
              onClick={() => extractMutation.mutate()}
              disabled={extractMutation.isPending || !fileUrl}
            >
              <RefreshCw className={`h-3.5 w-3.5 mr-1 ${extractMutation.isPending ? 'animate-spin' : ''}`} />
              {titleBlock ? 'Re-extract' : 'Extract PDF'}
            </Button>
          )}
          {revId && dimensions.length > 0 && aiAvailable && (
            <Button
              variant="outline" size="sm"
              className="h-7 text-xs bg-purple-50 border-purple-200 text-purple-700 hover:bg-purple-100"
              onClick={() => planMutation.mutate()}
              disabled={planMutation.isPending}
            >
              <Sparkles className={`h-3.5 w-3.5 mr-1 ${planMutation.isPending ? 'animate-spin' : ''}`} />
              {planMutation.isPending ? 'Planning…' : 'Plan Process with AI'}
            </Button>
          )}
          <Button variant="outline" size="sm" className="h-7 text-xs"
            onClick={() => { setShowUpload(v => !v); setShowHistory(false) }}
          >
            <Upload className="h-3.5 w-3.5 mr-1" />Upload Rev
          </Button>
          <Button variant="ghost" size="sm" className="h-7 text-xs"
            onClick={() => { setShowHistory(v => !v); setShowUpload(false) }}
          >
            <History className="h-3.5 w-3.5 mr-1" />History
            {showHistory ? <ChevronUp className="h-3 w-3 ml-1" /> : <ChevronDown className="h-3 w-3 ml-1" />}
          </Button>
        </div>
      </div>

      {/* ── Upload form ──────────────────────────────────────────── */}
      {showUpload && (
        <div className="rounded-md border bg-muted/20 p-4 space-y-3">
          <p className="text-sm font-medium">Upload New Revision</p>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Revision" required error={errors.revision?.message}>
              <Input {...register('revision', { required: 'Required' })} placeholder="e.g. B, Rev-02" className="h-8 text-sm" />
            </FormField>
            <FormField label="Drawing File (PDF / DXF / DWG)">
              <Input type="file" accept=".pdf,.dxf,.dwg,.png,.jpg" {...register('file')} className="h-8 text-sm" />
            </FormField>
          </div>
          <FormField label="Change Notes">
            <Textarea {...register('changeNotes')} rows={2} placeholder="What changed in this revision?" className="text-sm" />
          </FormField>
          <div className="flex gap-2 justify-end">
            <Button variant="outline" size="sm" onClick={() => { setShowUpload(false); reset() }}>Cancel</Button>
            <Button size="sm" onClick={handleSubmit(d => uploadMutation.mutate(d))} disabled={uploadMutation.isPending}>
              {uploadMutation.isPending ? 'Uploading…' : 'Upload'}
            </Button>
          </div>
        </div>
      )}

      {/* ── Revision history ─────────────────────────────────────── */}
      {showHistory && (
        <div className="rounded-md border bg-muted/10 p-3 space-y-2">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Revision History</p>
          {historyLoading ? (
            <p className="text-sm text-muted-foreground py-2 text-center">Loading…</p>
          ) : revisions.length === 0 ? (
            <p className="text-sm text-muted-foreground py-2 text-center">No revisions yet.</p>
          ) : (
            <div className="space-y-1.5">
              {revisions.map((rev: any) => {
                const rUrl = getFileUrl(rev.filePath)
                return (
                  <div key={rev.id}
                    className={`flex items-center justify-between gap-2 rounded-md px-3 py-2 border text-sm ${rev.isCurrent ? 'border-primary/40 bg-primary/5' : 'bg-background'}`}
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge variant={rev.isCurrent ? 'default' : 'outline'} className="font-mono text-xs">{rev.revision}</Badge>
                      {rev.isCurrent && <Badge variant="secondary" className="text-xs">Current</Badge>}
                      {rev.approvedAt && <Badge className="text-xs bg-green-100 text-green-800 border-0">Approved</Badge>}
                      <span className="text-xs text-muted-foreground">{formatDateTime(rev.createdAt)}</span>
                      {rev.changeNotes && <span className="text-xs text-muted-foreground italic">— {rev.changeNotes}</span>}
                    </div>
                    <div className="flex items-center gap-1">
                      {rUrl && (
                        <a href={rUrl} target="_blank" rel="noreferrer">
                          <Button variant="ghost" size="sm" className="h-6 w-6 p-0"><Download className="h-3.5 w-3.5" /></Button>
                        </a>
                      )}
                      {!rev.approvedAt && rev.isCurrent && (
                        <Button variant="outline" size="sm" className="h-6 text-xs"
                          onClick={() => approveMutation.mutate(rev.id)} disabled={approveMutation.isPending}
                        >
                          <CheckCircle className="h-3 w-3 mr-1 text-green-600" />Approve
                        </Button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* ── Title block ──────────────────────────────────────────── */}
      {titleBlock && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2 rounded-md border bg-muted/30 p-3 text-sm">
          {titleBlock.drawingTitle && (
            <div className="col-span-2 sm:col-span-4">
              <p className="text-xs text-muted-foreground">Drawing Title</p>
              <p className="font-semibold">{titleBlock.drawingTitle}</p>
            </div>
          )}
          {[
            ['Drawing No.', titleBlock.drawingNo],
            ['Material', titleBlock.material],
            ['Issue Date', titleBlock.issueDate],
            ['Scale', titleBlock.scale],
            ['Drawn By', titleBlock.drawnBy],
            ['Checked By', titleBlock.checkedBy],
            ['Approved By', titleBlock.approvedByName],
            ['Company', titleBlock.company],
          ].filter(([, v]) => v).map(([label, value]) => (
            <div key={label as string}>
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="font-medium">{value}</p>
            </div>
          ))}
        </div>
      )}

      {/* ── No extraction placeholder ────────────────────────────── */}
      {!extractionLoading && !titleBlock && !dimensions.length && revId && (
        <p className="text-sm text-muted-foreground text-center py-4">
          {fileUrl ? 'No extraction yet — click "Extract PDF" to read title block and dimensions.' : 'Upload a PDF file to enable extraction.'}
        </p>
      )}

      {/* ── Dimensions grouped by routing operation ──────────────── */}
      {dimensions.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
              Dimension Sheet
            </p>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              {criticalTotal > 0 && (
                <span className="text-amber-600">★ {criticalTotal} critical</span>
              )}
              <div className="h-1.5 w-20 bg-muted rounded-full overflow-hidden">
                <div className="h-full bg-primary rounded-full"
                  style={{ width: `${dimensions.length > 0 ? Math.round(totalAssigned / dimensions.length * 100) : 0}%` }} />
              </div>
              {totalAssigned}/{dimensions.length} assigned to ops
              {routingOps.length === 0 && (
                <span className="text-orange-600 ml-1">— add routing first</span>
              )}
            </div>
          </div>

          {/* Assigned operation groups */}
          {assignedGroups.map(g => (
            <OperationGroup key={g.routingOp!.id} routingOp={g.routingOp} dimensions={g.dims} {...commonProps} />
          ))}

          {/* Unassigned */}
          {unassigned.length > 0 && (
            <OperationGroup routingOp={null} dimensions={unassigned} {...commonProps} />
          )}
        </div>
      )}

      {/* ── AI Plan Modal ────────────────────────────────────────── */}
      <Modal open={planModalOpen} onOpenChange={setPlanModalOpen} title="AI Process Plan" size="lg">
        {planData && (
          <div className="space-y-4">
            {planData.summary && (
              <p className="text-sm text-muted-foreground bg-muted/30 rounded p-3">{planData.summary}</p>
            )}
            <div className="space-y-3">
              {(planData.operations ?? []).map((op: any, i: number) => (
                <div key={i} className="rounded-md border p-3 space-y-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs bg-primary/10 text-primary rounded px-1.5 py-0.5">Op {op.sequence}</span>
                    <span className="font-semibold text-sm">{op.operationName}</span>
                    {op.machineType && (
                      <span className="text-xs bg-blue-50 text-blue-700 border border-blue-200 rounded px-1.5 py-0.5">{op.machineType}</span>
                    )}
                    {op.setupTimeMin && (
                      <span className="text-xs text-muted-foreground">Setup: {op.setupTimeMin} min</span>
                    )}
                    {op.cycleTimeMin && (
                      <span className="text-xs text-muted-foreground">Cycle: {op.cycleTimeMin} min</span>
                    )}
                  </div>
                  {op.reasoning && (
                    <p className="text-xs text-muted-foreground italic">{op.reasoning}</p>
                  )}
                  {op.dimensionBalloonNos?.length > 0 && (
                    <div className="flex items-center gap-1 flex-wrap">
                      <span className="text-xs text-muted-foreground">Dimensions:</span>
                      {op.dimensionBalloonNos.map((b: string | number) => (
                        <span key={b} className="font-mono text-xs bg-muted rounded px-1 py-0.5">#{b}</span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t">
              <Button variant="outline" size="sm" onClick={() => setPlanModalOpen(false)}>Cancel</Button>
              <Button
                size="sm"
                className="bg-purple-600 hover:bg-purple-700 text-white"
                onClick={() => confirmPlanMutation.mutate(planData.operations ?? [])}
                disabled={confirmPlanMutation.isPending}
              >
                <CheckCircle className="h-3.5 w-3.5 mr-1" />
                {confirmPlanMutation.isPending ? 'Creating Routing…' : 'Confirm & Create Routing'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* ── NC Code Modal ────────────────────────────────────────── */}
      <Modal open={ncModalOpen} onOpenChange={(v) => { setNcModalOpen(v); if (!v) { setNcData(null); setNcCopied(false) } }} title="Generated NC Code" size="lg">
        {ncData && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm">
                {ncData.programNo && <span className="font-mono bg-muted rounded px-2 py-0.5">{ncData.programNo}</span>}
                {ncData.controller && <span className="text-muted-foreground">Controller: {ncData.controller}</span>}
              </div>
              <Button
                variant="outline" size="sm" className="h-7 text-xs gap-1"
                onClick={() => {
                  navigator.clipboard.writeText(ncData.code ?? '')
                  setNcCopied(true)
                  setTimeout(() => setNcCopied(false), 2000)
                }}
              >
                {ncCopied ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
                {ncCopied ? 'Copied!' : 'Copy'}
              </Button>
            </div>
            <pre className="bg-gray-950 text-green-300 rounded-md p-4 text-xs font-mono overflow-auto max-h-96 whitespace-pre leading-relaxed">
              {ncData.code}
            </pre>
            {ncData.toolList?.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">Tool List</p>
                <div className="space-y-1">
                  {ncData.toolList.map((t: any, i: number) => (
                    <div key={i} className="text-xs flex gap-2">
                      <span className="font-mono bg-muted px-1 rounded">{t.toolNo ?? t.tool_no ?? `T${i + 1}`}</span>
                      <span>{t.description ?? t.desc ?? t}</span>
                      {t.diameter && <span className="text-muted-foreground">Ø{t.diameter}</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {ncData.notes?.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">Programmer Notes</p>
                <ul className="space-y-0.5">
                  {ncData.notes.map((n: string, i: number) => (
                    <li key={i} className="text-xs text-muted-foreground">• {n}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}

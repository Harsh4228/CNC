import { useState } from 'react'
import { MODEL_3D_ACCEPT, nextRevision } from '@/components/shared/UploadDrawingDialog'
import { useForm } from 'react-hook-form'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Download, RefreshCw, Trash2, CheckCircle, AlertTriangle, Plus, FileUp,
  Upload, ChevronDown, ChevronUp, History, Printer, Star, Sparkles, X, Circle, FileSpreadsheet, ShieldCheck,
} from 'lucide-react'
import { DimensionImportDialog, downloadDimensionTemplate } from './DimensionImportDialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from '@/components/shared/FormField'
import { AiProgress } from '@/components/shared/AiProgress'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, masterApi, runAiJob } from '@/lib/api'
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
const DIMENSION_TYPES = Object.keys(TYPE_COLORS)

const MACHINE_TYPES = [
  'VMC', 'HMC', 'VTL', 'LATHE', 'TURNING_CENTER', 'TURN_MILL', 'MILLING', 'BORING',
  'DRILLING', 'TAPPING', 'GRINDING', 'EDM', 'WIRE_CUT', 'SAWING', 'WELDING', 'INSPECTION', 'OTHER',
]

const PART_TYPE_LABEL: Record<string, string> = {
  TURNED: 'Turned', PRISMATIC: 'Milled / prismatic', TURN_MILL: 'Turn-mill', CASTING: 'Casting', FORGING: 'Forging', SHEET_METAL: 'Sheet metal', OTHER: 'Other',
}

/** Limits are computed on the server (drawingNormalize.ts); MIN / MAX / REF have one or no limit. */
function limitsOf(d: any): { ul: string | null; ll: string | null } {
  switch (d.limitType) {
    case 'REF': return { ul: 'REF', ll: 'REF' }
    case 'NOTE': return { ul: null, ll: null }
    case 'MIN': return { ul: null, ll: d.lowerLimit ? `≥ ${d.lowerLimit}` : null }
    case 'MAX': return { ul: d.upperLimit ? `≤ ${d.upperLimit}` : null, ll: null }
    default: return { ul: d.upperLimit ?? null, ll: d.lowerLimit ?? null }
  }
}

const SOURCE_LABEL: Record<string, string> = { ISO286: 'ISO 286 fit', ISO2768: 'general tol. (ISO 2768 / IS 2102)', TITLE_BLOCK: 'title-block tol.', DEFAULT: 'drawing default', STANDARD: 'no tolerance — set default or enter' }

const GDT_SYMBOLS = ['POSITION', 'CONCENTRICITY', 'RUNOUT', 'TOTAL_RUNOUT', 'PARALLELISM', 'PERPENDICULARITY', 'FLATNESS', 'STRAIGHTNESS', 'CIRCULARITY', 'CYLINDRICITY', 'PROFILE', 'SYMMETRY', 'ANGULARITY']

/** Every dimension row must carry these; the sheet shows what is still missing. */
function missingFields(d: any): string[] {
  const m: string[] = []
  const noValue = ['GDT', 'THREAD'].includes(d.dimensionType) || ['NOTE', 'REF'].includes(d.limitType)
  if (!noValue && !d.nominalValue) m.push('nominal')
  if (!['REF', 'NOTE'].includes(d.limitType) && d.dimensionType !== 'THREAD' && !d.upperLimit && !d.lowerLimit) m.push('tolerance')
  if (!d.measuringInstrument) m.push('instrument')
  if (['DIAMETER', 'LENGTH', 'DEPTH'].includes(d.dimensionType) && !d.featureKind && d.limitType !== 'REF') m.push('inside / outside')
  return m
}

/** Table drawings without a chosen size: show the column's value range instead of an empty cell. */
function tableRange(variants: any, column: string | null): string | null {
  if (!column || !variants?.rows?.length) return null
  const key = (v: string) => v.toUpperCase().replace(/[\s.()]|MIN|MAX/g, '')
  const nums = variants.rows
    .map((r: any) => (r.values ?? []).find((v: any) => key(v.column) === key(column))?.value)
    .map((v: string | undefined) => (v ? parseFloat(v.replace(/^\d+\s*[x×]\s*/i, '')) : NaN))
    .filter((n: number) => !isNaN(n))
  if (!nums.length) return null
  const lo = Math.min(...nums), hi = Math.max(...nums)
  return lo === hi ? String(lo) : `${lo}–${hi}`
}

const errMsg = (e: any) => e?.response?.data?.message ?? e?.message

function escapeHtml(s: unknown) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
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
  const e = escapeHtml
  const { opSequence, operationName, machineType, itemName, drawingNo, revision, material, issueDate, company, dimensions } = opts

  const rows = dimensions.map(d => {
    const { ul, ll } = limitsOf(d)
    const criticalStyle = d.isCritical ? 'background:#fff3cd' : ''
    return `<tr style="${criticalStyle}">
      <td style="text-align:center;font-weight:700">${e(d.balloonNo ?? '—')}${d.isCritical ? ' ★' : ''}</td>
      <td>${e(d.dimensionName)}${d.quantity > 1 ? ` <b>(${d.quantity}X)</b>` : ''}${d.featureDescription ? `<br><span style="color:#666;font-size:10px">${e(d.featureDescription)}</span>` : ''}</td>
      <td style="text-align:center;font-size:10px">${e(d.dimensionType)}</td>
      <td style="text-align:right;font-family:monospace">${e(d.nominalValue ?? '—')}${d.fitClass ? ` ${e(d.fitClass)}` : ''}</td>
      <td style="text-align:right;font-family:monospace;color:#166534;font-weight:600">${ul ?? '—'}</td>
      <td style="text-align:right;font-family:monospace;color:#991b1b;font-weight:600">${ll ?? '—'}</td>
      <td>${d.gdtSymbol ? `<b>${e(d.gdtSymbol)}</b> ${e(d.datumReference ?? '')}` : ''}${d.surfaceFinishRa ? ` Ra ${e(d.surfaceFinishRa)}` : ''}</td>
      <td style="font-size:10px">${e(d.measuringInstrument ?? '')}${d.gauge?.code ? ` <b>[${e(d.gauge.code)}]</b>` : ''}</td>
      <td></td>
    </tr>`
  }).join('')

  const critCount = dimensions.filter(d => d.isCritical).length

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<title>Process Sheet — Op ${opSequence} ${e(operationName)}</title>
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
<h2>Op ${opSequence} — ${e(operationName)}${machineType ? ` &nbsp;·&nbsp; ${e(machineType)}` : ''}</h2>
<div class="meta">
  <div class="meta-item"><div class="lbl">Part / Item</div><div class="val">${e(itemName)}</div></div>
  <div class="meta-item"><div class="lbl">Drawing No.</div><div class="val">${e(drawingNo || '—')}</div></div>
  <div class="meta-item"><div class="lbl">Revision</div><div class="val">${e(revision || '—')}</div></div>
  <div class="meta-item"><div class="lbl">Material</div><div class="val">${e(material || '—')}</div></div>
  <div class="meta-item"><div class="lbl">Issue Date</div><div class="val">${e(issueDate || '—')}</div></div>
  <div class="meta-item"><div class="lbl">Company</div><div class="val">${e(company || '—')}</div></div>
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
    <th style="width:110px">GD&amp;T / Finish</th>
    <th style="width:150px">Instrument</th>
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

type UploadForm = {
  revision: string; changeNotes: string; file: FileList | null; drawingNo: string; title: string; model: FileList | null
  /** Optional with a finish drawing: the casting / forging drawing changed too (new revision, or a first one) */
  castingFile: FileList | null; castingNo: string; castingRevision: string
  /** Finish revision's casting: SAME as before, CHANGED (new casting revision), NONE (bar stock), ADD (first casting drawing) */
  castingMode: 'SAME' | 'CHANGED' | 'NONE' | 'ADD'
}

/** The item's casting / forging drawing, if it has one (a finish revision can bring its new revision too) */
export type CastingRef = { id: string; drawingNo?: string | null; currentRevision?: string | null; currentRevisionId?: string | null } | null

/**
 * What the uploaded file is in the item's drawing package: the FINISH drawing is read for dimensions, a CASTING
 * drawing for weight / material (by the caller), a SPEC is only stored.
 */
export type PackageKind = 'FINISH' | 'CASTING' | 'SPEC'

export type DrawingRow = {
  id: string
  itemId: string | null
  currentRevision?: string | null
  drawingNo?: string | null
  title?: string | null
  isPrimary?: boolean
  item?: { name: string | null; code: string | null; drawingNo?: string | null } | null
  currentRevisionData?: {
    id: string
    filePath: string | null
    /** 3D model of this revision */
    modelFilePath?: string | null
    changeNotes: string | null
    approvedAt: string | null
    createdAt: string
  } | null
}

// ── Upload + extract (shared by first upload and new revisions) ──────────────

/**
 * Upload through the single drawing endpoint, then read the new revision.
 * `drawingId` → a new revision of that drawing; otherwise a new drawing for this item (drawing no required).
 */
function useUploadAndExtract(itemId: string | null, target: { drawingId?: string; newDrawing?: boolean; drawingType?: string; kind: PackageKind; casting?: CastingRef }, onDone?: (res: any) => void) {
  const qc = useQueryClient()
  const [elapsed, setElapsed] = useState(0)
  const [phase, setPhase] = useState<'idle' | 'uploading' | 'extracting'>('idle')

  const mutation = useMutation({
    mutationFn: async (form: UploadForm) => {
      const file = form.file?.[0]
      if (!file) throw new Error('Choose the drawing file')
      setPhase('uploading')
      const fd = new FormData()
      if (itemId) fd.append('itemId', itemId)
      fd.append('revision', form.revision)
      if (form.changeNotes) fd.append('changeNotes', form.changeNotes)
      if (target.drawingId) {
        fd.append('isRevision', 'true')
        fd.append('drawingId', target.drawingId)
      } else {
        if (!form.drawingNo?.trim()) throw new Error('Enter the drawing no')
        fd.append('drawingNo', form.drawingNo.trim())
        if (form.title) fd.append('title', form.title)
        if (target.drawingType) fd.append('drawingType', target.drawingType)
      }
      fd.append('file', file)
      // Returns the drawing with its revisions (newest first); the uploaded one is current
      const uploaded = await engineeringApi.uploadDrawing(fd)
      const revisionId = (uploaded.revisions ?? []).find((r: any) => r.isCurrent)?.id
      qc.invalidateQueries({ queryKey: ['item-drawings', itemId] })
      // The 3D model of this same revision (same number and revision letter)
      const model = form.model?.[0]
      if (model && revisionId) {
        try { await engineeringApi.uploadRevisionModel(revisionId, model) } catch (e: any) {
          toast({ title: '3D model not attached', description: `${errMsg(e) ?? ''} — attach it on the revision row`, variant: 'destructive' })
        }
      }
      // The casting / forging drawing changed with it: its new revision (number fixed), or a first casting drawing
      let castingRevisionId: string | undefined
      let castingLabel: string | undefined
      const castingFile = form.castingFile?.[0]
      const mode = target.kind === 'FINISH' && target.casting !== undefined ? form.castingMode : undefined
      if (castingFile && (mode === 'CHANGED' || mode === 'ADD')) {
        const cfd = new FormData()
        if (itemId) cfd.append('itemId', itemId)
        cfd.append('file', castingFile)
        cfd.append('revision', form.castingRevision?.trim() || nextRevision(target.casting?.currentRevision) || 'A')
        if (form.changeNotes) cfd.append('changeNotes', form.changeNotes)
        if (target.casting) {
          cfd.append('isRevision', 'true')
          cfd.append('drawingId', target.casting.id)
        } else {
          cfd.append('drawingNo', form.castingNo.trim())
          cfd.append('title', 'Casting drawing')
          cfd.append('drawingType', 'CASTING')
          cfd.append('isPrimary', 'false')
        }
        try {
          const c = await engineeringApi.uploadDrawing(cfd)
          castingRevisionId = (c.revisions ?? []).find((r: any) => r.isCurrent)?.id
          castingLabel = `${c.drawingNo} Rev ${c.currentRevision ?? ''}`
        } catch (e: any) {
          toast({ title: 'Casting drawing not uploaded', description: `${errMsg(e) ?? ''} — add it on the revision row`, variant: 'destructive' })
        }
      }
      // Package link of the new finish revision: the casting it is made from (the server kept the previous one)
      if (revisionId && mode) {
        const link = mode === 'NONE' ? null
          : mode === 'SAME' ? target.casting?.currentRevisionId ?? undefined
          : castingRevisionId
        if (link !== undefined) {
          try { await engineeringApi.setRevisionCasting(revisionId, link) } catch (e: any) {
            toast({ title: 'Casting not linked to the revision', description: errMsg(e), variant: 'destructive' })
          }
        }
      }
      if (revisionId && target.kind === 'FINISH' && /\.(pdf|png|jpe?g|gif|webp)$/i.test(file.name)) {
        setPhase('extracting')
        setElapsed(0)
        await runAiJob(() => engineeringApi.extractDrawingDimensions(revisionId), setElapsed)
      }
      return { ...uploaded, drawing: { id: uploaded.id }, revision: { id: revisionId }, castingRevisionId, castingLabel }
    },
    onSuccess: (res) => {
      toast(target.kind === 'FINISH'
        ? { title: 'Drawing uploaded and read', description: 'Review the dimensions below, then plan the process.' }
        : { title: 'Drawing uploaded' })
      onDone?.(res)
    },
    onError: (e: any) => toast({ title: 'Drawing upload / extraction failed', description: errMsg(e), variant: 'destructive' }),
    onSettled: () => {
      setPhase('idle')
      qc.invalidateQueries({ queryKey: ['item-drawings', itemId] })
      qc.invalidateQueries({ queryKey: ['drawing-extraction'] })
      qc.invalidateQueries({ queryKey: ['item-flow-status', itemId] })
      qc.invalidateQueries({ queryKey: ['item', itemId] })
    },
  })
  return { mutation, phase, elapsed }
}

export function UploadForm({ itemId, drawingId, newDrawing, title, defaultRevision, onCancel, onDone, kind = 'FINISH', drawingType, revisionOf, defaultTitle, casting, inDialog }: {
  itemId: string | null; drawingId?: string; newDrawing?: boolean; title: string; defaultRevision: string; onCancel?: () => void; onDone?: (res: any) => void
  kind?: PackageKind
  /** Type of a new drawing (CASTING, PROCESS, INSPECTION…); default PART */
  drawingType?: string
  /** New revision: the drawing it revises — number fixed, current revision shown */
  revisionOf?: { drawingNo?: string | null; currentRevision?: string | null }
  defaultTitle?: string
  /** Finish drawing: the item's casting drawing (null = none yet) — its casting for this revision is asked (undefined = don't ask) */
  casting?: CastingRef
  /** Shown in a dialog: no own box / title */
  inDialog?: boolean
}) {
  const { register, handleSubmit, reset, watch, formState: { errors } } = useForm<UploadForm>({
    defaultValues: {
      revision: defaultRevision, changeNotes: '', file: null, drawingNo: '', title: defaultTitle ?? '', model: null,
      castingFile: null, castingNo: '', castingRevision: casting ? nextRevision(casting.currentRevision) : 'A',
      castingMode: casting ? 'SAME' : 'NONE',
    },
  })
  const castingMode = watch('castingMode')
  const needsCastingFile = castingMode === 'CHANGED' || castingMode === 'ADD'
  const { mutation, phase, elapsed } = useUploadAndExtract(itemId, { drawingId, newDrawing, drawingType, kind, casting }, (res) => { reset(); onDone?.(res) })
  const accept = kind === 'FINISH' ? '.pdf,.png,.jpg,.jpeg,.webp' : '.pdf,.png,.jpg,.jpeg,.webp,.dxf,.dwg'

  if (phase === 'extracting') return <AiProgress label="Reading the drawing — title block, dimensions, tolerances, notes…" elapsedSec={elapsed} />

  return (
    <div className={inDialog ? 'space-y-3' : 'rounded-md border bg-muted/20 p-4 space-y-3'}>
      {!inDialog && <p className="text-sm font-medium">{title}</p>}
      {drawingId && revisionOf?.drawingNo && (
        <p className="text-xs text-muted-foreground">
          Drawing no <span className="font-mono font-semibold text-foreground">{revisionOf.drawingNo}</span> stays the same
          {revisionOf.currentRevision ? <> — current Rev <span className="font-mono">{revisionOf.currentRevision}</span></> : null}. Only the revision changes.
        </p>
      )}
      {/* Every new drawing (first or additional) needs its drawing no; a revision keeps the drawing's */}
      {!drawingId && (
        <div className="grid grid-cols-2 gap-3">
          <FormField label="Drawing No." required hint="Unique; shown on quotes and job cards">
            <Input {...register('drawingNo')} placeholder="e.g. MC-198" className="h-8 text-sm" />
          </FormField>
          <FormField label="Drawing title" hint="e.g. Casting drawing, Machining drawing">
            <Input {...register('title')} className="h-8 text-sm" />
          </FormField>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Revision" required error={errors.revision?.message}>
          <Input {...register('revision', { required: 'Required' })} placeholder="e.g. A, B, 02" className="h-8 text-sm" />
        </FormField>
        <FormField label={kind === 'FINISH' ? 'Drawing File (PDF / PNG / JPG)' : 'Drawing File (PDF / image / DXF / DWG)'} required error={errors.file?.message as string | undefined}>
          <Input type="file" accept={accept} {...register('file', { required: 'Choose the drawing file' })} className="h-8 text-sm" />
        </FormField>
      </div>
      <FormField label="3D model of this revision (optional)" hint="STEP, IGES, STL, Parasolid, SolidWorks… — kept with this revision">
        <Input type="file" accept={MODEL_3D_ACCEPT} {...register('model')} className="h-8 text-sm" />
      </FormField>
      {kind === 'FINISH' && casting !== undefined && (
        <fieldset className="space-y-2 rounded-md border p-3">
          <legend className="px-1 text-sm font-medium">Casting / forging drawing of this revision</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
            {(casting
              ? [['SAME', `${drawingId ? 'Same as before' : 'Made from'} — ${casting.drawingNo} Rev ${casting.currentRevision ?? '—'}`], ['CHANGED', drawingId ? 'Casting changed — new revision' : `A new revision of ${casting.drawingNo}`], ['NONE', 'No casting (bar stock)']]
              : [['NONE', 'No casting (bar stock)'], ['ADD', 'Add the casting / forging drawing']]
            ).map(([value, label]) => (
              <label key={value} className="flex items-center gap-1.5">
                <input type="radio" value={value} {...register('castingMode')} />{label}
              </label>
            ))}
          </div>
          {needsCastingFile && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {castingMode === 'ADD' && (
                <FormField label="Casting drawing no" required error={errors.castingNo?.message}>
                  <Input {...register('castingNo', { validate: v => castingMode !== 'ADD' || !!v.trim() || 'Enter the casting drawing no' })} placeholder="As printed" className="h-8 text-sm" />
                </FormField>
              )}
              <FormField label={castingMode === 'CHANGED' ? `New revision of ${casting?.drawingNo ?? ''}` : 'Revision'}>
                <Input {...register('castingRevision')} className="h-8 text-sm" />
              </FormField>
              <FormField label="Casting drawing file" required className={castingMode === 'CHANGED' ? 'col-span-2' : ''} error={errors.castingFile?.message as string | undefined}>
                <Input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.dxf,.dwg" {...register('castingFile', { validate: v => !needsCastingFile || !!v?.[0] || 'Choose the casting drawing file' })} className="h-8 text-sm" />
              </FormField>
            </div>
          )}
          {needsCastingFile && <p className="text-xs text-muted-foreground">It is read too — weight and material are compared with the item.</p>}
        </fieldset>
      )}
      <FormField label="Change Notes">
        <Textarea {...register('changeNotes')} rows={2} placeholder="What changed in this revision?" className="text-sm" />
      </FormField>
      <div className="flex gap-2 justify-end">
        {onCancel && <Button variant="outline" size="sm" onClick={() => { onCancel(); reset() }}>Cancel</Button>}
        <Button size="sm" onClick={handleSubmit(d => mutation.mutate(d))} disabled={mutation.isPending}>
          <Upload className="h-3.5 w-3.5 mr-1" />
          {phase === 'uploading' ? 'Uploading…' : kind === 'FINISH' ? 'Upload & Read Drawing' : kind === 'CASTING' ? 'Upload & Read Casting' : 'Upload'}
        </Button>
      </div>
    </div>
  )
}

/** Shown on an item without any drawing yet. */
export function DrawingUploadCard({ itemId }: { itemId: string }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 rounded-md border border-dashed p-4 text-sm text-muted-foreground">
        <FileUp className="h-8 w-8 opacity-40 shrink-0" />
        <div>
          <p className="font-medium text-foreground">No drawing yet</p>
          <p>Upload the customer drawing. Every dimension is read from it and becomes the base for the routing, the operations and the NC programs.</p>
        </div>
      </div>
      <UploadForm itemId={itemId} title="Upload Drawing" defaultRevision="A" />
    </div>
  )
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
  verifyMutation,
}: {
  routingOp: { id: string; sequence: number; operationName: string; machineType: string } | null
  dimensions: any[]
  titleBlock: any
  drawing: DrawingRow
  routingOps: any[]
  updateMutation: any
  deleteMutation: any
  /** Toggle a row between Suggested and Verified ({ dimId, verified }) */
  verifyMutation: any
}) {
  const [activeCell, setActiveCell] = useState<{ dimId: string; field: string } | null>(null)
  const [cellValue, setCellValue] = useState('')
  const isUnassigned = routingOp === null

  const commitEdit = (dimId: string, field: string) => {
    setActiveCell(null)
    const v = cellValue.trim()
    // Quantity is a whole number ≥ 1; everything else is text (blank = cleared)
    const value = field === 'quantity' ? Math.max(1, Math.round(Number(v)) || 1) : v || null
    updateMutation.mutate({ dimId, data: { [field]: value } })
  }

  const cell = (dim: any, field: string, align?: 'right') => {
    if (activeCell?.dimId === dim.id && activeCell?.field === field) {
      return (
        <input
          autoFocus
          className="w-full bg-white border border-primary rounded px-1 py-0 text-xs focus:outline-none"
          value={cellValue}
          onChange={(e) => setCellValue(e.target.value)}
          onBlur={() => commitEdit(dim.id, field)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitEdit(dim.id, field)
            if (e.key === 'Escape') setActiveCell(null)
          }}
        />
      )
    }
    const value = dim[field]
    return (
      <span
        className={`block min-h-[18px] cursor-pointer hover:bg-primary/10 rounded px-1 ${align === 'right' ? 'text-right' : ''}`}
        onClick={() => { setActiveCell({ dimId: dim.id, field }); setCellValue(value ?? '') }}
      >
        {value ?? <span className="text-muted-foreground italic text-2xs">set</span>}
      </span>
    )
  }

  const critical = dimensions.filter(d => d.isCritical).length

  return (
    <div className={`rounded-md border overflow-hidden ${isUnassigned ? 'border-dashed border-muted-foreground/30' : ''}`}>
      <div className={`flex items-center justify-between px-3 py-2 ${isUnassigned ? 'bg-muted/20' : 'bg-muted/50'}`}>
        <div className="flex items-center gap-2">
          {isUnassigned ? (
            <span className="text-xs text-muted-foreground italic">Not assigned to an operation</span>
          ) : (
            <>
              <Badge variant="outline" className="font-mono text-xs">Op {routingOp!.sequence}</Badge>
              <span className="text-sm font-semibold">{routingOp!.operationName}</span>
              {routingOp!.machineType && <span className="text-xs text-muted-foreground">· {routingOp!.machineType}</span>}
            </>
          )}
          <span className="text-xs text-muted-foreground">
            {dimensions.length} dim{dimensions.length !== 1 ? 's' : ''}
            {critical > 0 && <span className="ml-1 text-amber-600">· {critical} critical</span>}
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

      <div className="overflow-x-auto">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="border-b bg-muted/20 text-left">
              <th className="px-2 py-1 font-medium text-muted-foreground w-6 text-center" title="Verified by a person — AI / text / Excel rows are suggestions until ticked">✓</th>
              <th className="px-2 py-1 font-medium text-muted-foreground w-6 text-center">★</th>
              <th className="px-2 py-1 font-medium text-muted-foreground w-8 text-center">Bal</th>
              <th className="px-2 py-1 font-medium text-muted-foreground">Feature / Characteristic</th>
              <th className="px-2 py-1 font-medium text-muted-foreground">Type</th>
              <th className="px-2 py-1 font-medium text-muted-foreground text-right">Qty</th>
              <th className="px-2 py-1 font-medium text-muted-foreground text-right">Nominal</th>
              <th className="px-2 py-1 font-medium text-green-700 text-right" title="Upper tolerance (limit below it)">Upper tol</th>
              <th className="px-2 py-1 font-medium text-red-700 text-right" title="Lower tolerance (limit below it)">Lower tol</th>
              <th className="px-2 py-1 font-medium text-muted-foreground">GD&T / Ra</th>
              <th className="px-2 py-1 font-medium text-muted-foreground">Instrument</th>
              <th className="px-2 py-1 font-medium text-muted-foreground">Operation</th>
              <th className="px-2 py-1 w-6"></th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {dimensions.map((dim: any) => {
              const { ul, ll } = limitsOf(dim)
              const missing = missingFields(dim)
              return (
                <tr key={dim.id} className={`hover:bg-muted/10 ${dim.isCritical ? 'bg-amber-50/60' : ''} ${missing.length ? 'shadow-[inset_3px_0_0_0_rgb(239,68,68)]' : ''}`}
                  title={missing.length ? `Missing: ${missing.join(', ')}` : undefined}>
                  <td className="px-1 py-1.5 text-center">
                    <button
                      title={dim.verifiedAt ? 'Verified — click to mark as not checked' : 'Not verified yet — click after checking it against the drawing'}
                      onClick={() => verifyMutation.mutate({ dimId: dim.id, verified: !dim.verifiedAt })}
                      className={`transition-colors ${dim.verifiedAt ? 'text-green-600' : 'text-muted-foreground/40 hover:text-green-500'}`}
                    >
                      {dim.verifiedAt ? <CheckCircle className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}
                    </button>
                  </td>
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
                  <td className="px-2 py-1.5 font-medium min-w-[160px]">
                    {cell(dim, 'dimensionName')}
                    {dim.featureDescription && <span className="block px-1 text-2xs font-normal text-muted-foreground">{dim.featureDescription}</span>}
                  </td>
                  <td className="px-2 py-1.5">
                    <select
                      value={dim.dimensionType}
                      onChange={e => updateMutation.mutate({ dimId: dim.id, data: { dimensionType: e.target.value } })}
                      className={`cursor-pointer rounded-full border-0 px-1.5 py-0.5 text-2xs font-medium focus:outline-none focus:ring-1 focus:ring-primary ${TYPE_COLORS[dim.dimensionType] ?? TYPE_COLORS.OTHER}`}
                      title="Correct the feature type — limits and instrument are recomputed"
                    >
                      {DIMENSION_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                    {['DIAMETER', 'LENGTH', 'DEPTH', 'THREAD', 'RADIUS'].includes(dim.dimensionType) && (
                      <select
                        value={dim.featureKind ?? ''}
                        onChange={e => updateMutation.mutate({ dimId: dim.id, data: { featureKind: e.target.value || null } })}
                        className="mt-0.5 block cursor-pointer bg-transparent text-2xs text-muted-foreground focus:outline-none"
                        title="Outside (shaft / OD) or inside (bore / hole) — changes the instrument"
                      >
                        <option value="">in / out?</option>
                        <option value="EXTERNAL">outside</option>
                        <option value="INTERNAL">inside</option>
                      </select>
                    )}
                    {dim.source !== 'AI' && dim.source !== 'TEXT' && <span className="ml-1 text-2xs text-muted-foreground">{dim.source === 'EXCEL' ? 'excel' : 'manual'}</span>}
                  </td>
                  <td className="px-2 py-1.5 w-14 text-right font-mono" title="Number of identical features (4X = 4)">
                    {activeCell?.dimId === dim.id && activeCell?.field === 'quantity'
                      ? cell(dim, 'quantity', 'right')
                      : (
                        <span className={`block cursor-pointer rounded px-1 hover:bg-primary/10 ${dim.quantity > 1 ? 'font-semibold' : ''}`}
                          onClick={() => { setActiveCell({ dimId: dim.id, field: 'quantity' }); setCellValue(String(dim.quantity ?? 1)) }}>
                          {dim.quantity > 1 ? `${dim.quantity}X` : '1'}
                        </span>
                      )}
                  </td>
                  <td className="px-2 py-1.5 w-20">
                    {!dim.nominalValue && dim.tableColumn && !titleBlock?.selectedVariant && tableRange(titleBlock?.variants, dim.tableColumn)
                      ? <span className="block px-1 text-right text-2xs italic text-primary" title={`From the size table, column ${dim.tableColumn} — choose the size`}>{tableRange(titleBlock?.variants, dim.tableColumn)}</span>
                      : cell(dim, 'nominalValue', 'right')}
                    {dim.tableColumn && <span className="block px-1 text-right text-2xs text-muted-foreground">table: {dim.tableColumn}</span>}
                    {dim.fitClass && <span className="block text-right text-2xs text-muted-foreground px-1">{dim.fitClass}</span>}
                  </td>
                  {(['tolerancePlus', 'toleranceMinus'] as const).map(field => {
                    const upper = field === 'tolerancePlus'
                    const limit = upper ? ul : ll
                    const fixed = ['REF', 'NOTE'].includes(dim.limitType) || dim.dimensionType === 'THREAD'
                      || (upper && dim.limitType === 'MIN') || (!upper && (dim.limitType === 'MAX'))
                    return (
                      <td key={field} className="px-2 py-1.5 w-24 text-right align-top">
                        {fixed ? (
                          <span className="block px-1 font-mono text-2xs text-muted-foreground">
                            {dim.limitType === 'REF' ? 'REF' : dim.dimensionType === 'THREAD' ? (dim.toleranceText ?? 'gauge') : dim.limitType === 'NOTE' ? '—' : upper ? 'open' : '0'}
                          </span>
                        ) : dim.dimensionType === 'GDT' && upper ? (
                          <span className="block px-1 font-mono text-2xs">{dim.toleranceText ?? '—'}</span>
                        ) : cell(dim, field, 'right')}
                        {limit && !['REF', 'NOTE'].includes(dim.limitType) && (
                          <span className={`block px-1 font-mono text-2xs font-semibold ${upper ? 'text-green-700' : 'text-red-700'}`}>{limit}</span>
                        )}
                        {!upper && SOURCE_LABEL[dim.toleranceSource] && (
                          <span className={`block px-1 text-2xs ${dim.toleranceSource === 'STANDARD' ? 'text-amber-600' : 'text-muted-foreground'}`}>{SOURCE_LABEL[dim.toleranceSource]}</span>
                        )}
                      </td>
                    )
                  })}
                  <td className="px-2 py-1.5 text-2xs whitespace-nowrap">
                    {dim.dimensionType === 'GDT' ? (
                      <span className="flex items-center gap-1">
                        <select
                          value={dim.gdtSymbol ?? ''}
                          onChange={e => updateMutation.mutate({ dimId: dim.id, data: { gdtSymbol: e.target.value || null } })}
                          className="cursor-pointer bg-transparent font-semibold focus:outline-none"
                          title="Correct the GD&T characteristic — the instrument is recomputed"
                        >
                          <option value="">symbol?</option>
                          {GDT_SYMBOLS.map(g => <option key={g} value={g}>{g}</option>)}
                        </select>
                        {dim.datumReference && <span>|{dim.datumReference}</span>}
                      </span>
                    ) : dim.gdtSymbol && <span className="font-semibold">{dim.gdtSymbol}{dim.datumReference ? ` |${dim.datumReference}` : ''}</span>}
                    {dim.surfaceFinishRa && <span className="ml-1 text-muted-foreground">Ra {dim.surfaceFinishRa}</span>}
                  </td>
                  <td className="px-2 py-1.5 min-w-[150px] text-2xs">
                    {cell(dim, 'measuringInstrument')}
                    {dim.gauge?.code && <span className="block px-1 text-2xs text-green-700">gauge {dim.gauge.code}</span>}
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
                          Op {op.sequence} — {op.operation?.name ?? '?'}{op.machineType ? ` (${op.machineType})` : ''}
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

// ── Add dimension (manual) ────────────────────────────────────────────────────

type NewDim = { balloonNo: string; dimensionName: string; dimensionType: string; nominalValue: string; tolerancePlus: string; toleranceMinus: string; quantity: string }

function AddDimensionRow({ revId, onDone }: { revId: string; onDone: () => void }) {
  const qc = useQueryClient()
  const { register, handleSubmit } = useForm<NewDim>({ defaultValues: { dimensionType: 'LENGTH', quantity: '1' } })
  const mutation = useMutation({
    mutationFn: ({ tolerancePlus, toleranceMinus, ...d }: NewDim) => {
      const sign = (v: string, neg: boolean) => (!v.trim() ? (neg ? '-0' : '+0') : /^[+-]/.test(v.trim()) ? v.trim() : `${neg ? '-' : '+'}${v.trim()}`)
      const toleranceText = tolerancePlus.trim() || toleranceMinus.trim() ? `${sign(tolerancePlus, false)}/${sign(toleranceMinus, true)}` : null
      return engineeringApi.createDimension(revId, { ...d, toleranceText, quantity: Number(d.quantity) || 1 })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['drawing-extraction', revId] })
      toast({ title: 'Dimension added' })
      onDone()
    },
    onError: (e: any) => toast({ title: 'Error', description: errMsg(e), variant: 'destructive' }),
  })
  return (
    <form onSubmit={handleSubmit(d => mutation.mutate(d))} className="flex flex-wrap items-end gap-2 rounded-md border bg-muted/20 p-3">
      <FormField label="Balloon"><Input {...register('balloonNo')} className="h-8 w-16 text-xs" /></FormField>
      <FormField label="Callout" required><Input {...register('dimensionName', { required: true })} placeholder="Ø25 h7" className="h-8 w-36 text-xs" /></FormField>
      <FormField label="Type">
        <select {...register('dimensionType')} className="h-8 rounded-md border bg-background px-2 text-xs">
          {DIMENSION_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
      </FormField>
      <FormField label="Nominal"><Input {...register('nominalValue')} className="h-8 w-20 text-xs" /></FormField>
      <FormField label="Upper tol"><Input {...register('tolerancePlus')} placeholder="+0.05" className="h-8 w-20 text-xs" /></FormField>
      <FormField label="Lower tol"><Input {...register('toleranceMinus')} placeholder="-0.05" className="h-8 w-20 text-xs" /></FormField>
      <FormField label="Qty"><Input {...register('quantity')} type="number" min={1} className="h-8 w-16 text-xs" /></FormField>
      <div className="flex gap-1 pb-0.5">
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>Cancel</Button>
        <Button type="submit" size="sm" disabled={mutation.isPending}>Add</Button>
      </div>
    </form>
  )
}

// ── AI process plan review ────────────────────────────────────────────────────

export type PlanOp = {
  sequence: number
  operationName: string
  existingOperationCode: string | null
  operationType: string
  machineType: string
  isExternal: boolean
  setupTimeMin: number | null
  cycleTimeMin: number | null
  dimensionIds: string[]
  fixtureNote: string | null
  cuttingSpeedMmin: number | null
  feedMmRev: number | null
  depthOfCutMm: number | null
  spindleRpm: number | null
  coolantType: string | null
  surfaceFinishRa: number | null
  qualityCheckType: string
  inspectionFrequency: number | null
  /** Cutting tools; matched to / added to the tool master when the routing is created (plain text in older plans) */
  tools: Array<string | {
    position: string | null; existingToolCode: string | null; name: string; toolType: string; specification: string | null
    insertGrade: string | null; quantity: number; expectedLifePieces: number | null; cuttingSpeedMmin: number | null; feedMmRev: number | null
  }>
  workInstructions: string
  reasoning: string
}
export type Plan = {
  summary: string
  rawMaterial: string
  assumptions: string[]
  operations: PlanOp[]
  dimensions: Array<{ id: string; ref: string; balloonNo: string | null; dimensionName: string; isCritical: boolean }>
}

export function PlanReview({ plan, onChange }: { plan: Plan; onChange: (ops: PlanOp[]) => void }) {
  const [open, setOpen] = useState<number | null>(null)
  const dimById = new Map(plan.dimensions.map(d => [d.id, d]))
  const update = (i: number, patch: Partial<PlanOp>) => onChange(plan.operations.map((op, j) => (j === i ? { ...op, ...patch } : op)))
  const num = (v: string) => (v.trim() === '' ? null : Number(v))
  const totalCycle = plan.operations.reduce((s, o) => s + (o.cycleTimeMin ?? 0), 0)

  return (
    <div className="space-y-4">
      <div className="rounded bg-muted/30 p-3 text-sm space-y-1">
        <p>{plan.summary}</p>
        <p className="text-xs"><span className="text-muted-foreground">Raw material:</span> {plan.rawMaterial}</p>
        <p className="text-xs"><span className="text-muted-foreground">Total cycle time:</span> {totalCycle.toFixed(1)} min / piece</p>
      </div>
      {plan.assumptions.length > 0 && (
        <ul className="space-y-0.5 text-xs text-amber-700">
          {plan.assumptions.map((a, i) => <li key={i} className="flex gap-1"><AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />{a}</li>)}
        </ul>
      )}
      <div className="space-y-2">
        {plan.operations.map((op, i) => (
          <div key={i} className="rounded-md border">
            <div className="flex flex-wrap items-center gap-2 p-2">
              <Input type="number" value={op.sequence} onChange={e => update(i, { sequence: Number(e.target.value) })} className="h-7 w-16 font-mono text-xs" />
              <Input value={op.operationName} onChange={e => update(i, { operationName: e.target.value, existingOperationCode: null })} className="h-7 w-48 text-xs font-semibold" />
              <select value={op.machineType} onChange={e => update(i, { machineType: e.target.value })} className="h-7 rounded-md border bg-background px-1 text-xs">
                {MACHINE_TYPES.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
              <label className="text-xs text-muted-foreground">Setup
                <Input type="number" value={op.setupTimeMin ?? ''} onChange={e => update(i, { setupTimeMin: num(e.target.value) })} className="ml-1 inline-flex h-7 w-16 text-xs" />
              </label>
              <label className="text-xs text-muted-foreground">Cycle
                <Input type="number" value={op.cycleTimeMin ?? ''} onChange={e => update(i, { cycleTimeMin: num(e.target.value) })} className="ml-1 inline-flex h-7 w-16 text-xs" />
              </label>
              {op.isExternal && <Badge variant="secondary" className="text-xs">External</Badge>}
              {op.existingOperationCode
                ? <Badge variant="outline" className="text-2xs">master: {op.existingOperationCode}</Badge>
                : <Badge variant="outline" className="text-2xs text-purple-700 border-purple-200">new master entry</Badge>}
              <div className="ml-auto flex gap-1">
                <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setOpen(open === i ? null : i)}>
                  {open === i ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />} Details
                </Button>
                <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-destructive" title="Remove operation"
                  onClick={() => onChange(plan.operations.filter((_, j) => j !== i))}>
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1 px-2 pb-2">
              <span className="text-xs text-muted-foreground">Achieves:</span>
              {op.dimensionIds.length === 0 && <span className="text-xs italic text-muted-foreground">no drawing dimensions</span>}
              {op.dimensionIds.map(id => {
                const d = dimById.get(id)
                return d ? (
                  <span key={id} className={`font-mono text-2xs rounded px-1 py-0.5 ${d.isCritical ? 'bg-amber-100 text-amber-800' : 'bg-muted'}`} title={d.dimensionName}>
                    {d.balloonNo ? `#${d.balloonNo}` : d.dimensionName}
                  </span>
                ) : null
              })}
            </div>
            {open === i && (
              <div className="border-t bg-muted/10 p-3 space-y-2 text-xs">
                <p className="italic text-muted-foreground">{op.reasoning}</p>
                <div className="flex flex-wrap gap-3">
                  {op.cuttingSpeedMmin != null && <span>Vc {op.cuttingSpeedMmin} m/min</span>}
                  {op.feedMmRev != null && <span>f {op.feedMmRev} mm/rev</span>}
                  {op.depthOfCutMm != null && <span>ap {op.depthOfCutMm} mm</span>}
                  {op.spindleRpm != null && <span>{op.spindleRpm} rpm</span>}
                  {op.coolantType && <span>Coolant: {op.coolantType}</span>}
                  <span>QC: {op.qualityCheckType}{op.inspectionFrequency ? ` every ${op.inspectionFrequency}` : ''}</span>
                </div>
                {op.fixtureNote && <p><span className="text-muted-foreground">Fixture:</span> {op.fixtureNote}</p>}
                {op.tools.length > 0 && (
                  <ul className="space-y-0.5">
                    {op.tools.map((t, k) => typeof t === 'string' ? <li key={k}>• {t}</li> : (
                      <li key={k} className="flex flex-wrap items-center gap-x-2">
                        <span className="font-mono">{t.position ?? '—'}</span>
                        <span className="font-medium">{t.name}</span>
                        {(t.specification || t.insertGrade) && <span className="text-muted-foreground">{[t.specification, t.insertGrade].filter(Boolean).join(' · ')}</span>}
                        {t.expectedLifePieces != null && <span className="text-muted-foreground">life {t.expectedLifePieces} pcs</span>}
                        {t.existingToolCode
                          ? <Badge variant="outline" className="text-2xs">{t.existingToolCode}</Badge>
                          : <Badge variant="info" className="text-2xs">new tool</Badge>}
                      </li>
                    ))}
                  </ul>
                )}
                <Textarea value={op.workInstructions} onChange={e => update(i, { workInstructions: e.target.value })} rows={5} className="text-xs" />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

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

  const planMutation = useMutation({
    mutationFn: () => {
      setElapsed(0)
      return runAiJob<Plan>(() => engineeringApi.planProcess(revId!), setElapsed)
    },
    onSuccess: (data) => setPlan(data),
    onError: (e: any) => toast({ title: 'AI planning failed', description: errMsg(e), variant: 'destructive' }),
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
          {onRoutingCreated && <button type="button" className="ml-auto text-primary hover:underline" onClick={onRoutingCreated}>Open routing & NC →</button>}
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

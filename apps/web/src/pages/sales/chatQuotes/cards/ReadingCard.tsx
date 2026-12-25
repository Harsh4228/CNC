// Step 3: the drawing read by the AI (or copied from an earlier request with the same file, or typed by hand), the
// stock and input weight from the 3D model, the engineer's corrections, Approve drawing (the routing is drafted next)
// and Re-open. Ask in chat is MessagesCard. API: apps/api modules/chatQuotes/reading.ts.
import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, CheckCircle2, FileText, Loader2, Pencil, Plus, RefreshCw, RotateCcw, Star, Trash2 } from 'lucide-react'
import { AiProgress } from '@/components/shared/AiProgress'
import { DataTable } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { FormField } from '@/components/shared/FormField'
import { StatTile } from '@/components/shared/StatTile'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import {
  chatQuotesReadingApi, type ChatQuoteDimension, type ChatQuoteGeometry, type ChatQuoteReading, type ChatQuoteReadingDimensionInput,
  type ChatQuoteReadingInput, type ChatQuoteReadingStock,
} from '@/lib/api'
import { confirmAction } from '@/lib/confirmAction'
import { errorText } from '@/lib/errors'
import { formatDateTime } from '@/lib/utils'
import type { ChatQuoteCardProps } from './cardProps'

const OPEN = ['RECEIVED', 'IN_PROGRESS', 'NEED_INFO', 'QUOTED']
const DIMENSION_TYPES: Record<string, string> = {
  DIAMETER: 'Diameter', RADIUS: 'Radius', LENGTH: 'Length', ANGLE: 'Angle', THREAD: 'Thread', GDT: 'GD&T', DEPTH: 'Depth', CHAMFER: 'Chamfer', OTHER: 'Other',
}
const PART_TYPES: Record<string, string> = {
  TURNED: 'Turned', PRISMATIC: 'Milled (prismatic)', TURN_MILL: 'Turn-mill', CASTING: 'Casting', FORGING: 'Forging', SHEET_METAL: 'Sheet metal', OTHER: 'Other',
}
const NO_PART_TYPE = 'NONE'
// The API's notes for values the engineer typed (reading.ts TYPED_STOCK / TYPED_DENSITY)
const TYPED_STOCK = 'Stock: typed by the engineer'
const TYPED_DENSITY = 'Density: typed by the engineer'

const n1 = (v: number) => String(Math.round(v * 10) / 10)
const kg = (v: number | null) => (v == null ? '–' : v.toLocaleString('en-IN', { maximumFractionDigits: 3 }))
const stockText = (s: ChatQuoteReadingStock) => (s.shape === 'ROUND' ? `Ø${n1(s.diaMm)} × ${n1(s.lengthMm)}` : `${n1(s.lengthMm)} × ${n1(s.widthMm)} × ${n1(s.heightMm)}`)
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)
const key = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')

// ── Editing ──────────────────────────────────────────────────────────────────────────────────────────────────────

interface DimRow {
  key: string
  ref: string | null
  balloonNo: string
  dimensionName: string
  dimensionType: string
  nominalValue: string
  toleranceText: string
  quantity: string
  isCritical: boolean
  /** The row as read (null = added now) */
  base: ChatQuoteDimension | null
}
interface Draft {
  partType: string; partDescription: string; drawingNo: string; drawingRevision: string
  material: string; stockSuggestion: string; generalTolerance: string
  warnings: string[]
  dims: DimRow[]
  stockMode: 'AUTO' | 'ROUND' | 'BLOCK'
  dia: string; len: string; width: string; height: string
  stockTouched: boolean
  /** '' = from the material */
  density: string
  densityTouched: boolean
}

let rowSeq = 0
const rowOf = (d: ChatQuoteDimension): DimRow => ({
  key: d.ref, ref: d.ref, balloonNo: d.balloonNo ?? '', dimensionName: d.dimensionName, dimensionType: d.dimensionType,
  nominalValue: d.nominalValue ?? '', toleranceText: d.toleranceText ?? '', quantity: String(d.quantity), isCritical: d.isCritical, base: d,
})
const blankRow = (): DimRow => ({
  key: `new-${++rowSeq}`, ref: null, balloonNo: '', dimensionName: '', dimensionType: 'LENGTH', nominalValue: '', toleranceText: '', quantity: '1', isCritical: false, base: null,
})

const draftOf = (reading: ChatQuoteReading | null, g: ChatQuoteGeometry | null): Draft => {
  const typed = g?.notes.includes(TYPED_STOCK) ? g.stock : null
  const s = typed ?? g?.stock ?? null
  return {
    partType: reading?.partType ?? '', partDescription: reading?.partDescription ?? '', drawingNo: reading?.drawingNo ?? '',
    drawingRevision: reading?.drawingRevision ?? '', material: reading?.material ?? '', stockSuggestion: reading?.stockSuggestion ?? '',
    generalTolerance: reading?.generalTolerance ?? '', warnings: reading?.warnings ?? [],
    dims: (reading?.dimensions ?? []).map(rowOf),
    stockMode: typed ? typed.shape : 'AUTO',
    dia: s?.shape === 'ROUND' ? n1(s.diaMm) : '', len: s ? n1(s.lengthMm) : '',
    width: s?.shape === 'BLOCK' ? n1(s.widthMm) : '', height: s?.shape === 'BLOCK' ? n1(s.heightMm) : '',
    stockTouched: false,
    density: g?.notes.includes(TYPED_DENSITY) && g.densityGcc ? String(g.densityGcc) : '',
    densityTouched: false,
  }
}

/** A row whose callout, type, nominal or tolerance changed: its limits are worked out again on save */
const valueChanged = (d: DimRow) => !d.base || d.dimensionName.trim() !== d.base.dimensionName || d.dimensionType !== d.base.dimensionType
  || d.nominalValue.trim() !== (d.base.nominalValue ?? '') || d.toleranceText.trim() !== (d.base.toleranceText ?? '')

/** The draft as the API takes it, or the first problem to fix */
const inputOf = (d: Draft): ChatQuoteReadingInput | string => {
  const unnamed = d.dims.findIndex((x) => !x.dimensionName.trim())
  if (unnamed >= 0) return `Row ${unnamed + 1}: name the dimension (e.g. Ø25 h6)`
  const pos = (v: string) => { const n = Number(v.replace(',', '.')); return Number.isFinite(n) && n > 0 && n <= 6000 ? n : null }
  let stock: ChatQuoteReadingStock | null | undefined
  if (d.stockTouched) {
    if (d.stockMode === 'AUTO') stock = null
    else if (d.stockMode === 'ROUND') {
      const dia = pos(d.dia), len = pos(d.len)
      if (!dia || !len) return 'Stock: type the bar diameter and length in mm (up to 6000)'
      stock = { shape: 'ROUND', diaMm: dia, lengthMm: len }
    } else {
      const l = pos(d.len), w = pos(d.width), h = pos(d.height)
      if (!l || !w || !h) return 'Stock: type the block length, width and height in mm (up to 6000)'
      stock = { shape: 'BLOCK', lengthMm: l, widthMm: w, heightMm: h }
    }
  }
  let densityGcc: number | null | undefined
  if (d.densityTouched) {
    const n = Number(d.density.replace(',', '.'))
    if (d.density.trim() && !(n >= 0.5 && n <= 25)) return 'Density: type g/cm³ between 0.5 and 25, or leave it empty to take it from the material'
    densityGcc = d.density.trim() ? n : null
  }
  const dimensions = d.dims.map((x): ChatQuoteReadingDimensionInput => {
    const b = x.base
    const keepLimits = !valueChanged(x)
    return {
      ref: x.ref, balloonNo: x.balloonNo.trim() || null, dimensionName: x.dimensionName.trim(), dimensionType: x.dimensionType,
      nominalValue: x.nominalValue.trim() || null, toleranceText: x.toleranceText.trim() || null,
      limitType: b?.limitType ?? null, upperLimit: keepLimits ? b?.upperLimit ?? null : null, lowerLimit: keepLimits ? b?.lowerLimit ?? null : null,
      unit: b?.unit ?? 'mm', quantity: Math.max(1, Math.min(10_000, parseInt(x.quantity, 10) || 1)), isCritical: x.isCritical,
      featureDescription: b?.featureDescription ?? null, gdtSymbol: b?.gdtSymbol ?? null, datumReference: b?.datumReference ?? null,
      surfaceFinishRa: str(b?.surfaceFinishRa), measuringInstrument: str(b?.measuringInstrument),
    }
  })
  const t = (v: string) => v.trim() || null
  return {
    partType: d.partType || null, partDescription: t(d.partDescription), drawingNo: t(d.drawingNo), drawingRevision: t(d.drawingRevision),
    material: t(d.material), stockSuggestion: t(d.stockSuggestion), generalTolerance: t(d.generalTolerance),
    warnings: d.warnings, dimensions, ...(stock !== undefined ? { stock } : {}), ...(densityGcc !== undefined ? { densityGcc } : {}),
  }
}

// ── Pieces ───────────────────────────────────────────────────────────────────────────────────────────────────────

function SourceBadge({ reading }: { reading: ChatQuoteReading }) {
  if (reading.source === 'REUSED') return <Badge variant="info">Copied from {reading.reusedFrom ?? 'an earlier request'} (same drawing, no AI cost)</Badge>
  if (reading.source === 'MANUAL') return <Badge variant="outline">Typed by hand</Badge>
  return <Badge variant="info">Read by AI</Badge>
}

function limitsText(d: ChatQuoteDimension) {
  if (d.limitType === 'REF') return 'Ref'
  if (d.lowerLimit && d.upperLimit) return `${d.lowerLimit} – ${d.upperLimit}`
  if (d.limitType === 'MIN' && d.lowerLimit) return `min ${d.lowerLimit}`
  if (d.limitType === 'MAX' && d.upperLimit) return `max ${d.upperLimit}`
  return '–'
}

const DIMENSION_COLUMNS: ColumnDef<ChatQuoteDimension>[] = [
  { accessorKey: 'ref', header: 'Ref', cell: ({ row: { original: d } }) => <span className="font-mono text-xs text-muted-foreground">{d.ref}</span> },
  { id: 'balloon', header: 'Balloon', accessorFn: (d) => d.balloonNo ?? '', cell: ({ row: { original: d } }) => <span className="font-mono">{d.balloonNo ?? '–'}</span> },
  {
    id: 'dimension', header: 'Dimension', accessorFn: (d) => d.dimensionName,
    cell: ({ row: { original: d } }) => (
      <div className="min-w-0">
        <p className="font-medium [overflow-wrap:anywhere]">{d.dimensionName}</p>
        {d.featureDescription && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{d.featureDescription}</p>}
      </div>
    ),
  },
  { id: 'type', header: 'Type', accessorFn: (d) => DIMENSION_TYPES[d.dimensionType] ?? d.dimensionType, meta: { filterType: 'select' } },
  { id: 'nominal', header: 'Nominal', accessorFn: (d) => d.nominalValue ?? '', cell: ({ row: { original: d } }) => <span className="block text-right tabular-nums">{d.nominalValue ?? '–'}</span> },
  { id: 'tolerance', header: 'Tolerance', accessorFn: (d) => d.toleranceText ?? '', cell: ({ row: { original: d } }) => d.toleranceText ?? '–' },
  {
    id: 'limits', header: 'Limits', accessorFn: (d) => limitsText(d),
    cell: ({ row: { original: d } }) => (
      <span className="block whitespace-nowrap text-right tabular-nums" title={str(d.measuringInstrument) ? `Checked with ${str(d.measuringInstrument)}` : undefined}>{limitsText(d)}</span>
    ),
  },
  { accessorKey: 'quantity', header: 'Qty', meta: { filterType: 'number' }, cell: ({ row: { original: d } }) => <span className="block text-right tabular-nums">{d.quantity}</span> },
  {
    id: 'critical', header: 'Critical', accessorFn: (d) => (d.isCritical ? 'Yes' : ''),
    cell: ({ row: { original: d } }) => (d.isCritical ? <Star className="h-3.5 w-3.5 text-primary" fill="currentColor" aria-label="Critical" /> : null),
  },
]

function DimensionTable({ dims }: { dims: ChatQuoteDimension[] }) {
  return <DataTable tableId="chat-quote-dimensions" columns={DIMENSION_COLUMNS} data={dims} getRowId={(d) => d.ref} emptyMessage="No dimensions yet" />
}

function DimensionEditor({ rows, onChange }: { rows: DimRow[]; onChange: (rows: DimRow[]) => void }) {
  const set = (k: string, patch: Partial<DimRow>) => onChange(rows.map((r) => (r.key === k ? { ...r, ...patch } : r)))
  const cell = 'h-8 px-2 text-sm'
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{rows.length} dimension{rows.length === 1 ? '' : 's'} · limits are worked out again on save for rows you change</p>
        <Button type="button" size="sm" variant="outline" onClick={() => onChange([...rows, blankRow()])}><Plus className="mr-1 h-3.5 w-3.5" />Add dimension</Button>
      </div>
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b bg-muted text-left text-xs text-foreground/70">
                <th className="px-2 py-2 font-semibold">Ref</th>
                <th className="px-2 py-2 font-semibold">Balloon</th>
                <th className="px-2 py-2 font-semibold">Dimension</th>
                <th className="px-2 py-2 font-semibold">Type</th>
                <th className="px-2 py-2 font-semibold">Nominal</th>
                <th className="px-2 py-2 font-semibold">Tolerance</th>
                <th className="px-2 py-2 text-right font-semibold">Limits</th>
                <th className="px-2 py-2 font-semibold">Qty</th>
                <th className="px-2 py-2 text-center font-semibold">Critical</th>
                <th className="px-2 py-2"><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r, i) => (
                <tr key={r.key}>
                  <td className="px-2 py-1 font-mono text-xs text-muted-foreground">{r.ref ?? 'new'}</td>
                  <td className="px-2 py-1"><Input aria-label={`Row ${i + 1} balloon`} className={`${cell} w-16`} value={r.balloonNo} maxLength={10} onChange={(e) => set(r.key, { balloonNo: e.target.value })} /></td>
                  <td className="px-2 py-1"><Input aria-label={`Row ${i + 1} dimension`} className={`${cell} min-w-[9rem]`} value={r.dimensionName} maxLength={100} placeholder="Ø25 h6" onChange={(e) => set(r.key, { dimensionName: e.target.value })} /></td>
                  <td className="px-2 py-1">
                    <Select value={r.dimensionType} onValueChange={(v) => set(r.key, { dimensionType: v })}>
                      <SelectTrigger aria-label={`Row ${i + 1} type`} className={`${cell} w-32`}><SelectValue /></SelectTrigger>
                      <SelectContent>{Object.entries(DIMENSION_TYPES).map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}</SelectContent>
                    </Select>
                  </td>
                  <td className="px-2 py-1"><Input aria-label={`Row ${i + 1} nominal`} className={`${cell} w-24 text-right tabular-nums`} value={r.nominalValue} maxLength={100} onChange={(e) => set(r.key, { nominalValue: e.target.value })} /></td>
                  <td className="px-2 py-1"><Input aria-label={`Row ${i + 1} tolerance`} className={`${cell} w-28`} value={r.toleranceText} maxLength={60} placeholder="±0.1, h6" onChange={(e) => set(r.key, { toleranceText: e.target.value })} /></td>
                  <td className="whitespace-nowrap px-2 py-1 text-right text-xs tabular-nums text-muted-foreground">{r.base && !valueChanged(r) ? limitsText(r.base) : 'on save'}</td>
                  <td className="px-2 py-1"><Input aria-label={`Row ${i + 1} quantity`} className={`${cell} w-16 text-right tabular-nums`} inputMode="numeric" value={r.quantity} onChange={(e) => set(r.key, { quantity: e.target.value.replace(/\D/g, '') })} /></td>
                  <td className="px-2 py-1 text-center">
                    <Button type="button" variant="ghost" size="icon" aria-pressed={r.isCritical} aria-label={`Row ${i + 1} critical`} onClick={() => set(r.key, { isCritical: !r.isCritical })}>
                      <Star className={`h-4 w-4 ${r.isCritical ? 'text-primary' : 'text-muted-foreground'}`} fill={r.isCritical ? 'currentColor' : 'none'} />
                    </Button>
                  </td>
                  <td className="px-2 py-1 text-right">
                    <Button type="button" variant="ghost" size="icon" aria-label={`Remove row ${i + 1}`} onClick={() => onChange(rows.filter((x) => x.key !== r.key))}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function Geometry({ g }: { g: ChatQuoteGeometry | null }) {
  if (!g) return <p className="text-sm text-muted-foreground">Stock and weight are worked out when the 3D model or the drawing is read.</p>
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={g.stock?.shape === 'BLOCK' ? 'Stock (block)' : 'Stock (round bar)'} value={g.stock ? stockText(g.stock) : '–'} unit={g.stock ? 'mm' : undefined} />
        <StatTile label="Input weight (quoted)" value={kg(g.inputWeightKg)} unit={g.inputWeightKg != null ? 'kg' : undefined} tone={g.inputWeightKg != null ? 'info' : 'warning'} hint={g.inputWeightKg == null ? 'Type the stock size or density' : undefined} />
        <StatTile label="Finished weight" value={kg(g.partWeightKg)} unit={g.partWeightKg != null ? 'kg' : undefined} hint={g.partWeightKg == null ? 'Needs an STL model' : undefined} />
        <StatTile label="Density" value={g.densityGcc ?? '–'} unit={g.densityGcc != null ? 'g/cm³' : undefined} />
      </div>
      {g.model && (
        <p className="text-xs text-muted-foreground">
          3D model ({g.model.format}{g.model.partName ? `, ${g.model.partName}` : ''}): {n1(g.model.sizeMm.x)} × {n1(g.model.sizeMm.y)} × {n1(g.model.sizeMm.z)} mm
          {g.model.volumeCm3 ? ` · ${g.model.volumeCm3} cm³` : ''}
        </p>
      )}
      {g.notes.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">How these numbers were found</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{g.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </details>
      )}
    </div>
  )
}

function StockEditor({ d, g, set }: { d: Draft; g: ChatQuoteGeometry | null; set: (patch: Partial<Draft>) => void }) {
  const stock = (patch: Partial<Draft>) => set({ ...patch, stockTouched: true })
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
      <FormField label="Stock" className="lg:col-span-2" hint={d.stockMode === 'AUTO' ? `Worked out: ${g?.stock ? `${stockText(g.stock)} mm` : 'not known yet'}` : undefined}>
        <Select value={d.stockMode} onValueChange={(v) => stock({ stockMode: v as Draft['stockMode'] })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="AUTO">From the 3D model / drawing</SelectItem>
            <SelectItem value="ROUND">Round bar (typed)</SelectItem>
            <SelectItem value="BLOCK">Block (typed)</SelectItem>
          </SelectContent>
        </Select>
      </FormField>
      {d.stockMode === 'ROUND' && (
        <FormField label="Bar Ø (mm)"><Input inputMode="decimal" value={d.dia} onChange={(e) => stock({ dia: e.target.value })} /></FormField>
      )}
      {d.stockMode !== 'AUTO' && (
        <FormField label="Length (mm)"><Input inputMode="decimal" value={d.len} onChange={(e) => stock({ len: e.target.value })} /></FormField>
      )}
      {d.stockMode === 'BLOCK' && (
        <>
          <FormField label="Width (mm)"><Input inputMode="decimal" value={d.width} onChange={(e) => stock({ width: e.target.value })} /></FormField>
          <FormField label="Height (mm)"><Input inputMode="decimal" value={d.height} onChange={(e) => stock({ height: e.target.value })} /></FormField>
        </>
      )}
      <FormField label="Density (g/cm³)" hint={d.density.trim() ? undefined : `From the material${g?.densityGcc ? `: ${g.densityGcc}` : ''}`}>
        <Input inputMode="decimal" value={d.density} placeholder="from the material" onChange={(e) => set({ density: e.target.value, densityTouched: true })} />
      </FormField>
    </div>
  )
}

// ── The card ─────────────────────────────────────────────────────────────────────────────────────────────────────

export function ReadingCard({ request: r, canEdit, onChanged }: ChatQuoteCardProps) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const closed = !OPEN.includes(r.status)
  const may = canEdit && !closed
  const status = r.readingStatus
  const reading = r.reading
  const g = r.geometry

  const infoQuery = useQuery({
    queryKey: ['chat-quote-reading', r.id, status, r.files.length],
    queryFn: () => chatQuotesReadingApi.info(r.id),
  })
  const info = infoQuery.data
  const stale = !!info?.stale

  const read = useMutation({
    mutationFn: (fresh: boolean) => { setElapsed(0); return chatQuotesReadingApi.read(r.id, fresh, setElapsed) },
    onSuccess: (res) => {
      toast({ title: res.reusedFrom ? `Reading copied from ${res.reusedFrom}` : 'Drawing read', description: res.reusedFrom ? 'Same drawing file, so no AI was used. Check the dimensions, then approve.' : 'Check every dimension, correct what is wrong, then approve the drawing.' })
      onChanged()
    },
    onError: (e) => { toast({ title: 'Drawing not read', description: errorText(e), variant: 'destructive' }); onChanged() },
  })
  const save = useMutation({
    mutationFn: (body: ChatQuoteReadingInput) => chatQuotesReadingApi.save(r.id, body),
    onSuccess: (v) => {
      setDraft(null)
      toast({ title: 'Drawing saved', description: v.warnings?.length ? v.warnings.slice(0, 3).join(' · ') : `${v.reading?.dimensions.length ?? 0} dimensions${v.geometry?.inputWeightKg != null ? ` · input weight ${kg(v.geometry.inputWeightKg)} kg` : ''}` })
      onChanged()
    },
    onError: (e) => toast({ title: 'Not saved', description: errorText(e), variant: 'destructive' }),
  })
  const approve = useMutation({
    mutationFn: () => chatQuotesReadingApi.approve(r.id),
    onSuccess: () => { toast({ title: 'Drawing approved', description: 'The routing is drafted next from these dimensions and this stock.' }); onChanged() },
    onError: (e) => toast({ title: 'Not approved', description: errorText(e), variant: 'destructive' }),
  })
  const reopen = useMutation({
    mutationFn: () => chatQuotesReadingApi.reopen(r.id),
    onSuccess: () => { toast({ title: 'Drawing re-opened', description: 'Correct it, then approve it again.' }); onChanged() },
    onError: (e) => toast({ title: 'Not re-opened', description: errorText(e), variant: 'destructive' }),
  })

  // A reading started by itself (file arrived) or by someone else: look again every 5 s until it ends
  const othersRunning = status === 'RUNNING' && !stale && !read.isPending
  useEffect(() => {
    if (!othersRunning) return
    const t = setInterval(onChanged, 5000)
    return () => clearInterval(t)
  }, [othersRunning, onChanged])

  const busy = read.isPending || save.isPending || approve.isPending || reopen.isPending
  const editable = status === 'NONE' || status === 'DONE' || status === 'FAILED' || stale
  const drawingReadable = !!info?.drawing && info.drawing.readable && info.aiReady
  const canReuse = !!info?.reusableFrom && status !== 'DONE'
  const showRead = may && !draft && !!info?.drawing && editable && (drawingReadable || canReuse)
  const readLabel = status === 'DONE' ? 'Read again' : status === 'FAILED' || stale ? 'Try again' : 'Read drawing'
  const askRead = async () => {
    const fresh = status === 'DONE'
    if (fresh && !(await confirmAction('Read the drawing again with AI? The dimensions and your corrections are replaced by the new reading (this AI use is billed to this request).'))) return
    read.mutate(fresh)
  }
  const askApprove = async () => {
    const noWeight = g?.inputWeightKg == null
    if (await confirmAction(`Approve the drawing of ${r.requestNo} with ${reading?.dimensions.length ?? 0} dimensions?${noWeight ? ' There is no input weight yet, so the material cannot be priced.' : ''} The routing is drafted next.`)) approve.mutate()
  }
  const startEdit = () => setDraft(draftOf(reading, g))
  const submit = () => {
    if (!draft) return
    const body = inputOf(draft)
    if (typeof body === 'string') { toast({ title: 'Check the drawing', description: body, variant: 'destructive' }); return }
    save.mutate(body)
  }
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d))

  const materialDiffers = !!reading?.material && !!r.material && key(reading.material) !== key(r.material)
  const nothingSent = !r.files.some((f) => f.kind === 'DRAWING' || f.kind === 'MODEL') && !r.waitingFiles.length

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="min-w-0">
          <CardTitle>Drawing and 3D model</CardTitle>
          <CardDescription>The AI reads the drawing; check each dimension and the stock, then approve. The routing is drafted from what you approve.</CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {status === 'APPROVED' && <Badge variant="success"><CheckCircle2 className="mr-1 h-3 w-3" />Approved</Badge>}
          {status === 'DONE' && <Badge variant="warning">Not approved yet</Badge>}
          {showRead && (
            <Button variant={status === 'DONE' ? 'outline' : 'default'} onClick={() => void askRead()} disabled={busy}>
              {read.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{readLabel}
            </Button>
          )}
          {may && !draft && editable && (
            <Button variant="outline" onClick={startEdit} disabled={busy}><Pencil className="mr-2 h-4 w-4" />{reading ? 'Edit' : 'Enter by hand'}</Button>
          )}
          {may && !draft && status === 'DONE' && (
            <Button onClick={() => void askApprove()} disabled={busy}>
              {approve.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}Approve drawing
            </Button>
          )}
          {may && status === 'APPROVED' && r.planStatus !== 'APPROVED' && (
            <Button variant="outline" onClick={() => reopen.mutate()} disabled={busy}>
              {reopen.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}Re-open
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* ── Where the reading stands ── */}
        {read.isPending && <AiProgress label="Reading the drawing…" elapsedSec={elapsed} />}
        {!read.isPending && status === 'RUNNING' && !stale && (
          <AiProgress label="The AI is reading the drawing…" elapsedSec={Math.max(0, Math.round((Date.now() - new Date(r.updatedAt).getTime()) / 1000))} hint="It started by itself when the drawing arrived (or someone pressed Read drawing). This page updates when it is done." />
        )}
        {stale && (
          <p className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />The reading stopped (the server restarted).{may ? ' Press Try again.' : ''}
          </p>
        )}
        {status === 'FAILED' && !read.isPending && (
          <p className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>The drawing could not be read: {r.readingError ?? 'unknown reason'}{may ? ' Press Try again, or enter the dimensions by hand.' : ''}</span>
          </p>
        )}
        {infoQuery.isError && (
          <p className="text-sm text-destructive">
            Could not check the drawing files. <Button variant="link" size="sm" className="h-auto p-0" onClick={() => void infoQuery.refetch()}>Try again</Button>
          </p>
        )}
        {status === 'NONE' && !read.isPending && !draft && (
          nothingSent ? (
            <EmptyState icon={FileText} title="No drawing or 3D model was sent"
              description={may ? 'Ask the requester for the drawing in chat, or press Enter by hand to type the dimensions.' : 'Nothing to read yet.'} />
          ) : info && !info.drawing ? (
            <p className="text-sm text-muted-foreground">No 2D drawing arrived{info.model ? ' — only the 3D model' : ''}.{may ? ' Ask for the drawing in chat, or press Enter by hand to type the dimensions.' : ''}</p>
          ) : info?.drawing && info.reusableFrom ? (
            <p className="text-sm text-muted-foreground">This drawing was read before for {info.reusableFrom}.{may ? ' Press Read drawing to copy that reading — no AI cost.' : ''}</p>
          ) : info?.drawing && !info.drawing.readable ? (
            <p className="text-sm text-muted-foreground">The AI reads PDF and image drawings (PNG, JPG); {info.drawing.fileName} is not one.{may ? ' Ask the requester for a PDF, or press Enter by hand to type the dimensions.' : ''}</p>
          ) : info?.drawing && !info.aiReady ? (
            <p className="text-sm text-muted-foreground">AI drawing reading is not set up for your company.{may ? ' Press Enter by hand to type the dimensions.' : ''}</p>
          ) : info?.drawing ? (
            <p className="text-sm text-muted-foreground">Not read yet.{may ? ' Press Read drawing — it usually takes 1–3 minutes.' : ''}</p>
          ) : null
        )}

        {/* ── The reading ── */}
        {draft ? (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <FormField label="Part type">
                <Select value={draft.partType || NO_PART_TYPE} onValueChange={(v) => set({ partType: v === NO_PART_TYPE ? '' : v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_PART_TYPE}>Not known</SelectItem>
                    {Object.entries(PART_TYPES).map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Drawing no."><Input value={draft.drawingNo} maxLength={100} onChange={(e) => set({ drawingNo: e.target.value })} /></FormField>
              <FormField label="Revision"><Input value={draft.drawingRevision} maxLength={20} onChange={(e) => set({ drawingRevision: e.target.value })} /></FormField>
              <FormField label="Material on the drawing" hint={r.material ? `Requested: ${r.material} (weights use this)` : undefined}>
                <Input value={draft.material} maxLength={255} onChange={(e) => set({ material: e.target.value })} />
              </FormField>
              <FormField label="Description" className="sm:col-span-2"><Input value={draft.partDescription} maxLength={500} onChange={(e) => set({ partDescription: e.target.value })} /></FormField>
              <FormField label="General tolerance" hint="Used for new or changed rows without a tolerance"><Input value={draft.generalTolerance} maxLength={200} placeholder="ISO 2768-m" onChange={(e) => set({ generalTolerance: e.target.value })} /></FormField>
              <FormField label="Stock suggested"><Input value={draft.stockSuggestion} maxLength={300} placeholder="Ø50 x 120" onChange={(e) => set({ stockSuggestion: e.target.value })} /></FormField>
            </div>
            <StockEditor d={draft} g={g} set={set} />
            {draft.warnings.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">To check (remove a line once it is dealt with)</p>
                <ul className="space-y-1">
                  {draft.warnings.map((w, i) => (
                    <li key={`${i}-${w}`} className="flex items-start gap-2 text-sm">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{w}</span>
                      <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label="Remove this note" onClick={() => set({ warnings: draft.warnings.filter((_, j) => j !== i) })}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <DimensionEditor rows={draft.dims} onChange={(dims) => set({ dims })} />
            <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
              <Button variant="outline" onClick={() => setDraft(null)} disabled={save.isPending}>Cancel</Button>
              <Button onClick={submit} disabled={save.isPending}>{save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save</Button>
            </div>
          </div>
        ) : reading ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <SourceBadge reading={reading} />
              <span>{formatDateTime(reading.readAt)}</span>
              {status === 'APPROVED' && r.drawingApprovedAt && <span>· approved {formatDateTime(r.drawingApprovedAt)}</span>}
              {status === 'APPROVED' && r.planStatus === 'APPROVED' && <span>· the routing is approved, so the drawing stays as it is</span>}
            </div>
            <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <div className="min-w-0"><dt className="text-muted-foreground">Part type</dt><dd className="font-medium">{reading.partType ? PART_TYPES[reading.partType] ?? reading.partType : '–'}</dd></div>
              <div className="min-w-0"><dt className="text-muted-foreground">Drawing</dt><dd className="font-medium [overflow-wrap:anywhere]">{reading.drawingNo ?? '–'}{reading.drawingRevision ? ` · Rev ${reading.drawingRevision}` : ''}</dd></div>
              <div className="min-w-0">
                <dt className="text-muted-foreground">Material</dt>
                <dd className="font-medium [overflow-wrap:anywhere]">
                  {r.material ? <>{r.material} <span className="font-normal text-muted-foreground">(requested)</span></> : reading.material ?? '–'}
                  {r.material && reading.material && (
                    <span className={`block text-xs ${materialDiffers ? 'text-destructive' : 'font-normal text-muted-foreground'}`}>
                      {materialDiffers ? <AlertTriangle className="mr-1 inline h-3 w-3" aria-hidden="true" /> : null}Drawing: {reading.material}
                    </span>
                  )}
                </dd>
              </div>
              <div className="min-w-0"><dt className="text-muted-foreground">General tolerance</dt><dd className="font-medium [overflow-wrap:anywhere]">{reading.generalTolerance ?? '–'}</dd></div>
              {reading.partDescription && <div className="min-w-0 sm:col-span-2"><dt className="text-muted-foreground">Description</dt><dd className="[overflow-wrap:anywhere]">{reading.partDescription}</dd></div>}
              {reading.stockSuggestion && <div className="min-w-0"><dt className="text-muted-foreground">Stock suggested</dt><dd className="[overflow-wrap:anywhere]">{reading.stockSuggestion}</dd></div>}
            </dl>
            {reading.warnings.length > 0 && (
              <div className="space-y-1 rounded-md border p-3">
                <p className="flex items-center gap-2 text-sm font-medium"><AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />To check before approving</p>
                <ul className="list-disc space-y-0.5 pl-6 text-sm text-muted-foreground">{reading.warnings.map((w, i) => <li key={`${i}-${w}`} className="[overflow-wrap:anywhere]">{w}</li>)}</ul>
              </div>
            )}
            {reading.dimensions.length ? <DimensionTable dims={reading.dimensions} /> : (
              <p className="text-sm text-muted-foreground">No dimensions yet.{may && editable ? ' Press Edit, then Add dimension.' : ''}</p>
            )}
            {reading.notes.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer select-none text-muted-foreground">Notes on the drawing ({reading.notes.length})</summary>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">{reading.notes.map((n, i) => <li key={`${i}-${n}`} className="[overflow-wrap:anywhere]">{n}</li>)}</ul>
              </details>
            )}
          </div>
        ) : null}

        {/* ── Stock and weight ── */}
        {!draft && (g || reading || info?.model) && (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Stock and weight</h3>
            <Geometry g={g} />
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// One operation group of extracted dimensions, and adding a dimension by hand.
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Trash2, CheckCircle, Printer, Star, Circle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { DIMENSION_TYPES, GDT_SYMBOLS, SOURCE_LABEL, TYPE_COLORS, errMsg, limitsOf, missingFields, printProcessSheet, tableRange } from './helpers'
import type { DrawingRow } from './UploadForm'
import { confirmAction } from '@/lib/confirmAction'

// ── Operation group card ──────────────────────────────────────────────────────

export function OperationGroup({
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
                    {dim.source !== 'AI' && dim.source !== 'TEXT' && <span className="ml-1 text-2xs text-muted-foreground">{dim.source === 'EXCEL' ? 'excel' : dim.source === 'COPY' ? 'copied' : 'manual'}</span>}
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
                      onClick={() => { void confirmAction(`Delete "${dim.dimensionName}"?`).then((ok) => { if (ok) deleteMutation.mutate(dim.id) }) }}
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

export function AddDimensionRow({ revId, onDone }: { revId: string; onDone: () => void }) {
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

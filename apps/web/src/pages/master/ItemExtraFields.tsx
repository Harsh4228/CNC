import { useEffect, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import type { UseFormRegister, UseFormWatch, UseFormSetValue } from 'react-hook-form'
import { AlertTriangle } from 'lucide-react'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { masterApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { toast } from '@/components/ui/use-toast'
import { MaterialCombobox } from '@/components/shared/MaterialCombobox'
import type { StockShape } from '@/types'

export const STOCK_SHAPE_LABEL: Record<StockShape, string> = {
  ROUND_BAR: 'Round bar', HEX_BAR: 'Hex bar', SQUARE_BAR: 'Square bar', FLAT_BAR: 'Flat bar', PLATE: 'Plate',
  TUBE: 'Tube', CASTING: 'Casting', FORGING: 'Forging', OTHER: 'Other',
}

/** Form values these fields use (strings, as typed). */
export interface ItemExtraValues {
  customerPartNo?: string
  rawMaterialId?: string
  stockShape?: string
  stockSizeMm?: string
  stockWidthMm?: string
  stockLengthMm?: string
  /** Input weight per piece: the casting / forging / cut bar before machining */
  stockWeightKg?: string
  /** Finish weight per piece after machining */
  weightKg?: string
  /** Job-work items: ₹ per piece charged instead of material */
  handlingCharge?: string
}

/** A weight read from one of the item's drawings, offered with one click. */
export interface DrawingWeight { label: string; weightKg: number }

/** The picked raw material (scrapRate is absent for roles without cost access). */
export interface RawMaterialInfo { id?: string | null; name?: string | null; code?: string | null; unit?: string | null; scrapRate?: string | number | null }

const STEEL_DENSITY = 7.85 // g/cm³ — a starting point; adjust the weight for aluminium (2.7), brass (8.5) …

/** Gross stock weight per piece in kg for steel, from shape and sizes (null when not computable). */
export function estimateStockKg(shape?: string, size?: string, width?: string, length?: string): number | null {
  const d = Number(size), w = Number(width), l = Number(length)
  if (!shape || !(d > 0) || !(l > 0)) return null
  const mm3 = shape === 'ROUND_BAR' ? Math.PI / 4 * d * d * l
    : shape === 'HEX_BAR' ? (Math.sqrt(3) / 2) * d * d * l           // d = across flats
    : shape === 'SQUARE_BAR' ? d * d * l
    : (shape === 'FLAT_BAR' || shape === 'PLATE') && w > 0 ? d * w * l  // d = thickness
    : null
  return mm3 === null ? null : Math.round(mm3 / 1000 * STEEL_DENSITY) / 1000
}

/** Forms cut from bar / plate stock (they have a size and a cut length); castings and forgings are weighed. */
const isBarStock = (shape?: string) => !!shape && !['CASTING', 'FORGING', 'OTHER'].includes(shape)

/** Scrap per piece from the two weights (null unless both are set and input ≥ finish). Same rule as the API. */
export function scrapOf(input?: string | number | null, finish?: string | number | null, scrapRate?: string | number | null) {
  const i = Number(input), f = Number(finish)
  if (!(i > 0) || !(f > 0) || i < f) return null
  const kg = Math.round((i - f) * 1000) / 1000
  const rate = scrapRate === null || scrapRate === undefined || scrapRate === '' ? null : Number(scrapRate)
  return { kg, pct: Math.round((kg / i) * 1000) / 10, value: rate === null ? null : Math.round(kg * rate * 100) / 100, rate }
}

const kgText = (v: number) => `${v.toLocaleString('en-IN', { maximumFractionDigits: 3 })} kg`
const rupees = (v: number) => `₹${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/**
 * The material has no scrap price yet: enter it here (saved on the material, so every item made from it gets
 * its scrap value). Roles that can't edit materials get a hint instead.
 */
export function ScrapPriceInline({ materialId, materialName, onSaved }: { materialId: string; materialName?: string | null; onSaved?: (rate: number) => void }) {
  const qc = useQueryClient()
  const canEdit = usePermissions().can('materials.edit')
  const [rate, setRate] = useState('')
  const save = useMutation({
    mutationFn: () => masterApi.updateMaterial(materialId, { scrapRate: rate }),
    onSuccess: () => {
      toast({ title: `Scrap price saved on ${materialName ?? 'the material'}` })
      onSaved?.(Number(rate))
      void qc.invalidateQueries({ queryKey: ['item'] })
      void qc.invalidateQueries({ queryKey: ['item-cost'] })
      void qc.invalidateQueries({ queryKey: ['materials'] })
    },
    onError: (e: any) => toast({ title: 'Could not save the scrap price', description: e?.response?.data?.message, variant: 'destructive' }),
  })
  if (!canEdit) {
    return <span className="text-xs text-muted-foreground">No scrap price on {materialName ?? 'the material'} yet (Master → Materials)</span>
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <span className="text-muted-foreground">Scrap price of {materialName ?? 'the material'}:</span>
      <Input className="h-7 w-24 text-xs" type="number" min="0" step="0.01" placeholder="₹ / kg" value={rate}
        onChange={(e) => setRate(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (Number(rate) > 0) save.mutate() } }} />
      <Button type="button" size="sm" className="h-7 px-2 text-xs" disabled={!(Number(rate) > 0) || save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? 'Saving…' : 'Save'}
      </Button>
    </span>
  )
}

/** "Scrap 0.6 kg/pc (14.3 % of input) · sells for ₹10.80/pc" — or what is still missing. */
export function ScrapSummary({ input, finish, material: given, showValue }: {
  input?: string | number | null; finish?: string | number | null; material?: RawMaterialInfo | null; showValue: boolean
}) {
  // A scrap price entered inline shows at once (the item reloads it too)
  const [savedRate, setSavedRate] = useState<number | null>(null)
  const material = given && savedRate !== null && !given.scrapRate ? { ...given, scrapRate: savedRate } : given
  const i = Number(input), f = Number(finish)
  if (i > 0 && f > 0 && i < f) {
    return <p className="text-xs text-destructive">Input weight is lower than the finish weight — check both weights.</p>
  }
  const s = scrapOf(input, finish, material?.scrapRate)
  if (!s) return null
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      <span>Scrap <b>{kgText(s.kg)}</b>/pc <span className="text-muted-foreground">({s.pct}% of input)</span></span>
      {showValue && (s.value !== null
        ? <span className="text-emerald-700">Sells for <b>{rupees(s.value)}</b>/pc <span className="text-muted-foreground">at {rupees(s.rate!)}/kg</span></span>
        : material?.id
          ? <ScrapPriceInline materialId={material.id} materialName={material.name} onSaved={setSavedRate} />
          : null)}
    </div>
  )
}

/** Customer part no + raw material, input weight (casting / bar), finish weight and the scrap between them. */
export function ItemExtraFields<T extends ItemExtraValues>({ register, watch, setValue, rawMaterial, drawingWeights = [], showCost, jobWork = false, requireMaterial = false }: {
  register: UseFormRegister<T>
  watch: UseFormWatch<T>
  setValue: UseFormSetValue<T>
  /** The item's saved raw material (name for the picker, scrap price for the summary) */
  rawMaterial?: RawMaterialInfo | null
  /** Weights read from the item's drawings */
  drawingWeights?: DrawingWeight[]
  /** Roles with costing.view see the scrap value */
  showCost: boolean
  /** Job-work item: customer-supplied material, priced on a handling charge instead of material */
  jobWork?: boolean
  /** New item: point out a missing raw material (it prices the material in quotes) */
  requireMaterial?: boolean
}) {
  // react-hook-form's generics don't narrow through the shared keys; the casts only name the fields
  const reg = register as unknown as UseFormRegister<ItemExtraValues>
  const w = watch as unknown as UseFormWatch<ItemExtraValues>
  const set = setValue as unknown as UseFormSetValue<ItemExtraValues>
  // The material picked in this session (undefined = still the saved one)
  const [picked, setPicked] = useState<RawMaterialInfo | null | undefined>(undefined)
  const material = picked === undefined ? rawMaterial : picked
  const shape = w('stockShape')
  const estimate = estimateStockKg(shape, w('stockSizeMm'), w('stockWidthMm'), w('stockLengthMm'))
  const needsWidth = shape === 'FLAT_BAR' || shape === 'PLATE'
  const sizeLabel = shape === 'HEX_BAR' ? 'Across flats (mm)' : needsWidth ? 'Thickness (mm)' : shape === 'SQUARE_BAR' ? 'Side (mm)' : 'Ø / size (mm)'
  const inputLabel = shape === 'CASTING' ? 'Casting weight' : shape === 'FORGING' ? 'Forging weight' : 'Input weight'

  const fillButtons = (field: 'stockWeightKg' | 'weightKg') => {
    const options = [
      ...(field === 'stockWeightKg' && estimate !== null ? [{ label: 'Steel estimate', weightKg: estimate }] : []),
      ...drawingWeights,
    ]
    if (!options.length) return null
    return (
      <div className="mt-1 flex flex-wrap gap-1">
        {options.map(o => (
          <Button key={`${o.label}-${o.weightKg}`} type="button" variant="outline" size="sm" className="h-6 px-2 text-[11px]"
            title={`Use ${o.weightKg} kg`} onClick={() => set(field, String(o.weightKg), { shouldDirty: true, shouldValidate: true })}>
            {o.label}: {o.weightKg} kg
          </Button>
        ))}
      </div>
    )
  }

  return (
    <>
      <FormField label="Customer Part No.">
        <Input {...reg('customerPartNo')} placeholder="Customer's own number" />
      </FormField>
      <div />
      <div className="col-span-2 space-y-3 rounded-md border bg-muted/20 p-3">
        <p className="text-sm font-medium">{jobWork ? "Customer's material, handling charge & weight per piece" : 'Material & weight per piece'}</p>
        {jobWork && showCost && (
          <FormField label="Handling charge (₹ / pc)">
            <Input {...reg('handlingCharge')} type="number" step="0.01" min="0" placeholder="0.00" />
          </FormField>
        )}
        <div className="grid grid-cols-2 gap-3">
          <FormField label={jobWork ? "Customer's raw material" : 'Raw material'}>
            <MaterialCombobox
              ownerType={jobWork ? 'CUSTOMER' : 'OWN'}
              value={w('rawMaterialId') || ''}
              selectedName={rawMaterial?.name ? `${rawMaterial.name}${rawMaterial.code ? ` (${rawMaterial.code})` : ''}` : undefined}
              onChange={(id, row) => {
                set('rawMaterialId', id, { shouldDirty: true })
                setPicked(id ? { id, name: row?.name, code: row?.code, unit: row?.unit, scrapRate: row?.scrapRate } : null)
              }}
              placeholder="Pick the casting / bar material…"
            />
            {requireMaterial && !w('rawMaterialId') && (
              <p className="mt-1 text-xs text-amber-700">Pick the raw material from the material master — quotes price the material from it.</p>
            )}
          </FormField>
          <FormField label="Form">
            <select {...reg('stockShape')} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
              <option value="">— not set —</option>
              {(Object.keys(STOCK_SHAPE_LABEL) as StockShape[]).map(s => <option key={s} value={s}>{STOCK_SHAPE_LABEL[s]}</option>)}
            </select>
          </FormField>
        </div>
        {isBarStock(shape) && (
          <div className="grid grid-cols-3 gap-3">
            <FormField label={sizeLabel}><Input {...reg('stockSizeMm')} type="number" step="0.01" min="0" /></FormField>
            {needsWidth
              ? <FormField label="Width (mm)"><Input {...reg('stockWidthMm')} type="number" step="0.01" min="0" /></FormField>
              : <div />}
            <FormField label="Cut length (mm)"><Input {...reg('stockLengthMm')} type="number" step="0.01" min="0" /></FormField>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <FormField label={`${inputLabel} (kg/pc)`}>
            <Input {...reg('stockWeightKg')} type="number" step="0.001" min="0" placeholder="0.000" />
            {fillButtons('stockWeightKg')}
          </FormField>
          <FormField label="Finish weight (kg/pc)">
            <Input {...reg('weightKg')} type="number" step="0.001" min="0" placeholder="0.000" />
            {fillButtons('weightKg')}
          </FormField>
        </div>
        <ScrapSummary input={w('stockWeightKg')} finish={w('weightKg')} material={material} showValue={showCost} />
      </div>
    </>
  )
}

/** Warning when another item already uses this code / customer part no (checked as you type). */
export function DuplicateItemWarning({ code, customerPartNo, excludeId }: { code?: string; customerPartNo?: string; excludeId?: string }) {
  const [query, setQuery] = useState({ code: '', customerPartNo: '' })
  useEffect(() => {
    const t = setTimeout(() => setQuery({ code: (code ?? '').trim(), customerPartNo: (customerPartNo ?? '').trim() }), 400)
    return () => clearTimeout(t)
  }, [code, customerPartNo])

  const { data: duplicates = [] } = useQuery<{ id: string; code: string; name: string; field: string }[]>({
    queryKey: ['item-duplicates', query, excludeId],
    queryFn: () => masterApi.findItemDuplicates({
      code: query.code || undefined, customerPartNo: query.customerPartNo || undefined, excludeId,
    }),
    enabled: !!(query.code || query.customerPartNo),
    staleTime: 30_000,
  })
  if (!duplicates.length) return null
  return (
    <div className="col-span-2 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <div>
        {duplicates.map(d => (
          <p key={`${d.id}-${d.field}`}>
            {d.field === 'code' ? 'Code' : d.field === 'customerPartNo' ? 'Customer part no.' : 'Drawing no.'} already used by{' '}
            <a href={`/master/items/${d.id}`} target="_blank" rel="noreferrer" className="font-medium underline">{d.code} — {d.name}</a>
          </p>
        ))}
      </div>
    </div>
  )
}

/** Blank strings → null so the API clears / skips them. */
export const extraPayload = (v: ItemExtraValues) => {
  const bar = isBarStock(v.stockShape)
  return {
    customerPartNo: v.customerPartNo?.trim() || null,
    rawMaterialId: v.rawMaterialId || null,
    stockShape: v.stockShape || null,
    stockSizeMm: bar ? v.stockSizeMm || null : null,
    stockWidthMm: bar ? v.stockWidthMm || null : null,
    stockLengthMm: bar ? v.stockLengthMm || null : null,
    stockWeightKg: v.stockWeightKg || null,
    weightKg: v.weightKg || null,
    // Only a job-work item has one; the server drops it for in-house items
    ...(v.handlingCharge !== undefined ? { handlingCharge: v.handlingCharge || null } : {}),
  }
}

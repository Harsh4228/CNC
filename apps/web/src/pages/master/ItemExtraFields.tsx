import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { UseFormRegister, UseFormWatch, UseFormSetValue } from 'react-hook-form'
import { AlertTriangle } from 'lucide-react'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { masterApi } from '@/lib/api'
import { MaterialCombobox } from '@/components/shared/MaterialCombobox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { StockShape } from '@/types'

export const STOCK_SHAPE_LABEL: Record<StockShape, string> = {
  ROUND_BAR: 'Round bar', HEX_BAR: 'Hex bar', SQUARE_BAR: 'Square bar', FLAT_BAR: 'Flat bar', PLATE: 'Plate',
  TUBE: 'Tube', CASTING: 'Item (cast)', FORGING: 'Item (forged)', OTHER: 'Other',
}

/** Radix Select can't use '' as an item value */
const NOT_SET = '__not_set__'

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
  /** Printed on the tax invoice */
  hsnCode?: string
  /** In-house items: how the part starts */
  startFrom?: string
  /** A bought part: what one costs */
  boughtPricePerPiece?: string
}

/** A weight read from one of the item's drawings, offered with one click. */
export interface DrawingWeight { label: string; weightKg: number }

/** The picked raw material (scrapRate is absent for roles without cost access). */
export interface RawMaterialInfo { id?: string | null; name?: string | null; code?: string | null; unit?: string | null; scrapRate?: string | number | null; scrapTypeName?: string | null }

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
 * The material's scrap has no price: it either has no scrap type yet, or its type has no price. Both are set elsewhere —
 * the scrap type on the material, the price on the scrap type — so this only says which.
 */
export function ScrapPriceInline({ materialName, scrapTypeName }: { materialName?: string | null; scrapTypeName?: string | null }) {
  return (
    <span className="text-xs text-muted-foreground">
      {scrapTypeName
        ? scrapTypeName + ' has no price yet (Scrap → Scrap types)'
        : (materialName ?? 'The material') + ' has no scrap type (Master → Materials)'}
    </span>
  )
}

/** "Scrap 0.6 kg/pc (14.3 % of input) · sells for ₹10.80/pc" — or what is still missing. */
export function ScrapSummary({ input, finish, material: given, showValue }: {
  input?: string | number | null; finish?: string | number | null; material?: RawMaterialInfo | null; showValue: boolean
}) {
  const material = given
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
        ? <span className="text-emerald-700">Sells for <b>{rupees(s.value)}</b>/pc <span className="text-muted-foreground">at {rupees(s.rate!)}/kg{material?.scrapTypeName ? ' · ' + material.scrapTypeName : ''}</span></span>
        : material?.id
          ? <ScrapPriceInline materialName={material.name} scrapTypeName={material.scrapTypeName} />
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
  const startFrom = w('startFrom') as string | undefined
  // Bar fields (form, size, cut length, raw material to issue) only when the part is cut from bar
  const fromBar = startFrom === 'BAR' || (!startFrom && !jobWork)
  const inputLabel = fromBar ? 'Input weight' : 'Item weight before machining'

  const fillButtons = (field: 'stockWeightKg' | 'weightKg') => {
    const options = [
      ...(field === 'stockWeightKg' && estimate !== null ? [{ label: 'Steel estimate', weightKg: estimate }] : []),
      ...drawingWeights,
    ]
    if (!options.length) return null
    return (
      <div className="mt-1 flex flex-wrap gap-1">
        {options.map(o => (
          <Button key={`${o.label}-${o.weightKg}`} type="button" variant="outline" size="sm" className="h-6 px-2 text-2xs"
            title={`Use ${o.weightKg} kg`} onClick={() => set(field, String(o.weightKg), { shouldDirty: true, shouldValidate: true })}>
            {o.label}: {o.weightKg} kg
          </Button>
        ))}
      </div>
    )
  }

  return (
    <>
      {/* Where the item comes from: the customer sends it (job work) · we buy it from a vendor on a PO · we cut it from bar */}
      <div className="col-span-2 grid grid-cols-1 gap-3 rounded-md border bg-muted/20 p-3 sm:grid-cols-2">
          <FormField
            label="Starts from"
            hint={startFrom === 'BAR'
              ? 'Cut from your bar: material is issued to the batch, and quotes charge input weight × material price.'
              : startFrom === 'BOUGHT'
                ? (jobWork ? 'We buy the item from a vendor on a PO (it is ours); the customer pays the item cost + job work.' : 'We buy the item from a vendor on a PO, machine it and sell it; quotes charge the purchase price.')
                : startFrom === 'CUSTOMER' ? 'The customer sends the item; we only machine it and bill job work. It stays theirs.'
                : 'Not set: item stock is issued to the batch.'}
          >
            <Select value={startFrom || NOT_SET} onValueChange={(v) => set('startFrom', v === NOT_SET ? '' : v, { shouldDirty: true })}>
              <SelectTrigger aria-label="Starts from"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NOT_SET}>Not set</SelectItem>
                {jobWork && <SelectItem value="CUSTOMER">Customer sends the item</SelectItem>}
                <SelectItem value="BOUGHT">We buy the item (from a vendor)</SelectItem>
                {!jobWork && <SelectItem value="BAR">Bar (cut in-house)</SelectItem>}
              </SelectContent>
            </Select>
          </FormField>
          {startFrom === 'BOUGHT' && showCost && (
            <FormField label="Purchase price (₹ / pc)" hint="What one item costs from the vendor. Without it, quotes warn that the item is not costed.">
              <Input {...reg('boughtPricePerPiece')} type="number" step="0.01" min="0" placeholder="0.00" />
            </FormField>
          )}
      </div>
      <div className="col-span-2 space-y-3 rounded-md border bg-muted/20 p-3">
        <p className="text-sm font-medium">{fromBar ? 'Material & weight per piece' : jobWork ? 'Handling charge & weight per piece' : 'Weight per piece'}</p>
        {jobWork && showCost && (
          <FormField label="Handling charge (₹ / pc)">
            <Input {...reg('handlingCharge')} type="number" step="0.01" min="0" placeholder="0.00" />
          </FormField>
        )}
        <div className="grid grid-cols-2 gap-3">
          <FormField
            label={fromBar ? 'Raw material' : 'Material grade (optional)'}
            hint={fromBar ? undefined : "Not charged — the item is costed as a whole. It only decides the scrap type of the chips."}
          >
            <MaterialCombobox
              addNew
              value={w('rawMaterialId') || ''}
              selectedName={rawMaterial?.name ? `${rawMaterial.name}${rawMaterial.code ? ` (${rawMaterial.code})` : ''}` : undefined}
              onChange={(id, row) => {
                set('rawMaterialId', id, { shouldDirty: true })
                setPicked(id ? { id, name: row?.name, code: row?.code, unit: row?.unit, scrapRate: row?.scrapRate, scrapTypeName: row?.scrapTypeName } : null)
              }}
              placeholder={fromBar ? 'Pick the bar material…' : 'Material grade, e.g. EN8, CI…'}
            />
            {requireMaterial && fromBar && !w('rawMaterialId') && (
              <p className="mt-1 text-xs text-amber-700">Pick the raw material from the material master — quotes price the material from it.</p>
            )}
          </FormField>
          {fromBar && <FormField label="Form">
            <select {...reg('stockShape')} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
              <option value="">— not set —</option>
              {(Object.keys(STOCK_SHAPE_LABEL) as StockShape[]).map(s => <option key={s} value={s}>{STOCK_SHAPE_LABEL[s]}</option>)}
            </select>
          </FormField>}
        </div>
        {fromBar && isBarStock(shape) && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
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
    ...(v.hsnCode !== undefined ? { hsnCode: v.hsnCode || null } : {}),
    // The server works these out for job-work items
    ...(v.startFrom !== undefined ? { startFrom: v.startFrom || null } : {}),
    // A role that cannot see costs is not sent the price, so it leaves it alone
    ...(v.boughtPricePerPiece !== undefined ? { boughtPricePerPiece: v.boughtPricePerPiece || null } : {}),
  }
}

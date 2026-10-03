import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { UseFormRegister, UseFormWatch, UseFormSetValue } from 'react-hook-form'
import { AlertTriangle } from 'lucide-react'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { masterApi } from '@/lib/api'
import type { StockShape } from '@/types'

export const STOCK_SHAPE_LABEL: Record<StockShape, string> = {
  ROUND_BAR: 'Round bar', HEX_BAR: 'Hex bar', SQUARE_BAR: 'Square bar', FLAT_BAR: 'Flat bar', PLATE: 'Plate',
  TUBE: 'Tube', CASTING: 'Casting', FORGING: 'Forging', OTHER: 'Other',
}

/** Form values these fields use (strings, as typed). */
export interface ItemExtraValues {
  customerPartNo?: string
  stockShape?: string
  stockSizeMm?: string
  stockWidthMm?: string
  stockLengthMm?: string
  stockWeightKg?: string
}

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

/** Customer part no + raw stock (shape, size, width, cut length, gross weight). */
export function ItemExtraFields<T extends ItemExtraValues>({ register, watch, setValue }: {
  register: UseFormRegister<T>
  watch: UseFormWatch<T>
  setValue: UseFormSetValue<T>
}) {
  // react-hook-form's generics don't narrow through the shared keys; the casts only name the fields
  const reg = register as unknown as UseFormRegister<ItemExtraValues>
  const w = watch as unknown as UseFormWatch<ItemExtraValues>
  const set = setValue as unknown as UseFormSetValue<ItemExtraValues>
  const shape = w('stockShape')
  const estimate = estimateStockKg(shape, w('stockSizeMm'), w('stockWidthMm'), w('stockLengthMm'))
  const needsWidth = shape === 'FLAT_BAR' || shape === 'PLATE'
  const sizeLabel = shape === 'HEX_BAR' ? 'Across flats (mm)' : needsWidth ? 'Thickness (mm)' : shape === 'SQUARE_BAR' ? 'Side (mm)' : 'Ø / size (mm)'

  return (
    <>
      <FormField label="Customer Part No.">
        <Input {...reg('customerPartNo')} placeholder="Customer's own number" />
      </FormField>
      <FormField label="Raw Stock">
        <select {...reg('stockShape')} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
          <option value="">— not set —</option>
          {(Object.keys(STOCK_SHAPE_LABEL) as StockShape[]).map(s => <option key={s} value={s}>{STOCK_SHAPE_LABEL[s]}</option>)}
        </select>
      </FormField>
      {shape && (
        <div className="col-span-2 grid grid-cols-4 gap-3">
          <FormField label={sizeLabel}><Input {...reg('stockSizeMm')} type="number" step="0.01" min="0" /></FormField>
          {needsWidth
            ? <FormField label="Width (mm)"><Input {...reg('stockWidthMm')} type="number" step="0.01" min="0" /></FormField>
            : <div />}
          <FormField label="Cut length (mm)"><Input {...reg('stockLengthMm')} type="number" step="0.01" min="0" /></FormField>
          <FormField label="Gross weight (kg/pc)" hint={estimate ? `≈ ${estimate} kg if steel` : undefined}>
            <div className="flex gap-1">
              <Input {...reg('stockWeightKg')} type="number" step="0.001" min="0" />
              {estimate !== null && (
                <Button type="button" variant="outline" size="sm" className="h-9 px-2 text-xs" title="Use the steel estimate"
                  onClick={() => set('stockWeightKg', String(estimate), { shouldDirty: true })}>
                  Use
                </Button>
              )}
            </div>
          </FormField>
        </div>
      )}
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
export const extraPayload = (v: ItemExtraValues) => ({
  customerPartNo: v.customerPartNo?.trim() || null,
  stockShape: v.stockShape || null,
  stockSizeMm: v.stockShape ? v.stockSizeMm || null : null,
  stockWidthMm: v.stockShape ? v.stockWidthMm || null : null,
  stockLengthMm: v.stockShape ? v.stockLengthMm || null : null,
  stockWeightKg: v.stockShape ? v.stockWeightKg || null : null,
})

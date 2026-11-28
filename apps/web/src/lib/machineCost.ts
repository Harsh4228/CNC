import type { CostBasis, CostHeadCategory } from '@/types'

export const COST_HEAD_CATEGORIES: CostHeadCategory[] = [
  'ENERGY', 'MAINTENANCE', 'LUBRICATION', 'CONSUMABLE', 'LABOUR', 'OVERHEAD', 'INSURANCE', 'OTHER',
]

export const COST_BASES: CostBasis[] = ['PER_HOUR', 'PER_KWH', 'PER_MONTH', 'PER_YEAR']

export const COST_BASIS_LABEL: Record<CostBasis, string> = {
  PER_HOUR: '₹ / hour',
  PER_KWH: '₹ / kWh',
  PER_MONTH: '₹ / month',
  PER_YEAR: '₹ / year',
}

/** 'TURNING_CENTER' → 'Turning Center' */
export function enumLabel(value: string | null | undefined): string {
  if (!value) return '-'
  if (value === 'VMC' || value === 'HMC' || value === 'VTL' || value === 'EDM' || value === 'CNC') return value
  return value.toLowerCase().split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
}


// The machine hour rate is computed by the API: GET /master/machines/:id returns `rate`
// and a per-line `perHour`; POST /master/machines/calculate-rate previews unsaved values.

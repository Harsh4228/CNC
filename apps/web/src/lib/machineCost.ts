import type { CostBasis, CostHeadCategory, MachineControlType, MachineType } from '@/types'

export const MACHINE_TYPES: MachineType[] = [
  'VMC', 'HMC', 'VTL', 'LATHE', 'TURNING_CENTER', 'TURN_MILL', 'MILLING', 'BORING',
  'DRILLING', 'TAPPING', 'GRINDING', 'EDM', 'WIRE_CUT', 'SAWING', 'WELDING', 'INSPECTION', 'OTHER',
]

export const MACHINE_CONTROL_TYPES: MachineControlType[] = ['CNC', 'CONVENTIONAL', 'SEMI_AUTOMATIC', 'MANUAL']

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

/** Roles that receive machine cost data from the API (mirrors COST_ROLES on the server). */
export const COST_ROLES = ['ADMIN', 'MANAGER', 'FINANCE'] as const

// The machine hour rate is computed by the API: GET /master/machines/:id returns `rate`
// and a per-line `perHour`; POST /master/machines/calculate-rate previews unsaved values.

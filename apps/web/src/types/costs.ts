// Types: Shop costs and cutting inserts.

// ─── Shop costs (Finance → Shop costs) ───────────────────────────────────────
export type ShopCostFrequency = 'DAILY' | 'MONTHLY' | 'YEARLY'
export interface ShopCost {
  id: string
  name: string
  category: string
  amount: string
  frequency: ShopCostFrequency
  notes: string | null
  isActive: boolean
  updatedAt: string
}
/** What running the shop costs per month / day / hour / minute, and per productive machine hour */
export interface ShopOverhead {
  workingDaysPerMonth: number
  hoursPerDay: number
  monthly: number
  yearly: number
  perDay: number
  perHour: number
  perMinute: number
  machineHoursPerMonth: number
  machineCount: number
  perMachineHour: number | null
  perMachineMinute: number | null
  byCategory: { category: string; monthly: number; count: number }[]
}

/** What the AI read from a casting / forging drawing (POST /engineering/drawings/read-casting) */
export interface CastingReading {
  kind: 'CASTING' | 'FORGING' | 'OTHER'
  drawingNo: string | null
  revision: string | null
  title: string | null
  patternNo: string | null
  material: string | null
  materialStandard: string | null
  castingWeightKg: number | null
  /** true = printed on the drawing; false = estimated from the geometry */
  weightPrinted: boolean
  overallLengthMm: number | null
  overallWidthMm: number | null
  overallHeightMm: number | null
  machiningAllowanceMm: number | null
  heatTreatment: string | null
  tests: { test: string; detail: string }[]
  notes: string[]
}

// ─── Cutting Inserts ─────────────────────────────────────────────────────────

export type InsertShape = 'C' | 'D' | 'R' | 'S' | 'T' | 'V' | 'W' | 'K' | 'B'

export interface CuttingInsert {
  id: string
  code: string
  name: string
  shape?: InsertShape | null
  inscribedCircleMm?: string | null
  thicknessMm?: string | null
  cornerRadiusMm?: string | null
  cuttingEdges: number
  /** Size as written: 160404, 09T308 */
  size?: string | null
  /** Tools it fits */
  fitsToolIds?: string[]
  grade?: string | null
  make?: string | null
  imageUrl?: string | null
  coating?: string | null
  material?: string | null
  vendorId?: string | null
  vendorName?: string | null
  pricePerInsert: string
  piecesPerEdge?: number | null
  currentStock: number
  minStockQty: number
  notes?: string | null
  isActive: boolean
  createdAt: string
  updatedAt: string
}

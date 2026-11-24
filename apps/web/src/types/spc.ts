// SPC / capability per dimension (feature #20) — what GET /quality/spc/items/:id returns.
export interface SpcPoint { index: number; value: number; range: number | null; outOfControl: boolean }

export interface DimensionSpc {
  key: string
  dimensionId: string | null
  balloonNo: string | null
  characteristic: string
  nominal: string | null
  lsl: number | null
  usl: number | null
  unit: string | null
  count: number
  subgroupSize: number
  chart: 'XBAR_R' | 'I_MR'
  mean: number | null
  min: number | null
  max: number | null
  sigmaWithin: number | null
  sigmaOverall: number | null
  cp: number | null
  cpk: number | null
  pp: number | null
  ppk: number | null
  limits: { center: number; ucl: number; lcl: number; rCenter: number; rUcl: number; rLcl: number } | null
  points: SpcPoint[]
  outOfSpec: number
  tooFew: boolean
  verdict: 'CAPABLE' | 'NOT_CAPABLE' | 'TOO_FEW' | 'NO_LIMITS'
}

export interface ItemSpc {
  item: { id: string; code: string; name: string }
  target: number
  dimensions: DimensionSpc[]
  summary: { dimensions: number; capable: number; notCapable: number; tooFew: number }
}

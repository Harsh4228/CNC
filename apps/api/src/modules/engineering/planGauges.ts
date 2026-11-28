// The gauge that checks a drawing dimension, picked from the company's gauge master when the AI plan builds the
// routing's quality checks: a thread by its designation (6-15/16-12 UN-2A, M10x1.5-6H), anything else by the
// instrument the dimension names (micrometer, vernier, height gauge…) and the gauge's range. No good match → none
// (the engineer picks it on the step); a wrong-size gauge is never picked.

export interface GaugeRow {
  id: string; code: string; name: string; gaugeType: string | null
  rangeMin: string | null; rangeMax: string | null; calibrationStatus?: string | null
}
export interface DimForGauge {
  dimensionName: string; dimensionType: string; measuringInstrument: string | null; unit: string
  nominalValue: string | null; upperLimit: string | null; lowerLimit: string | null
}

import { threadKey, sameThread } from '@/services/drawingNormalize/tolerances'
export { threadKey }

const INSTRUMENTS: [RegExp, RegExp][] = [
  [/micrometer|\bmic\b/i, /micrometer/i],
  [/height/i, /height/i],
  [/bore\s*gau?ge|dial\s*bore/i, /bore/i],
  [/vernier|calip|calliper/i, /vernier|calip|calliper/i],
  [/dial|indicator/i, /dial|indicator/i],
  [/cmm/i, /cmm/i],
  [/radius/i, /radius/i],
  [/snap/i, /snap/i],
]

const toMm = (v: number, unit: string) => (/^(in|inch|")/i.test(unit.trim()) ? v * 25.4 : v)
const n = (v: string | null) => (v != null && v.trim() !== '' && isFinite(Number(v)) ? Number(v) : null)

/** The size checked, in mm (nominal, else the middle of the limits) */
const sizeMm = (d: DimForGauge) => {
  const nom = n(d.nominalValue) ?? (n(d.upperLimit) != null && n(d.lowerLimit) != null ? (n(d.upperLimit)! + n(d.lowerLimit)!) / 2 : null)
  return nom == null ? null : toMm(nom, d.unit)
}

const fits = (g: GaugeRow, mm: number | null) => {
  const lo = n(g.rangeMin), hi = n(g.rangeMax)
  if (mm == null || (lo == null && hi == null)) return true
  return (lo == null || mm >= lo - 1e-6) && (hi == null || mm <= hi + 1e-6)
}

export const pickGauge = (d: DimForGauge, gauges: GaugeRow[]): string | null => {
  const usable = gauges.filter(g => !g.calibrationStatus || g.calibrationStatus === 'VALID')
  const pool = usable.length ? usable : gauges
  // Threads: the gauge with the same designation (ring for external, plug for internal — the designation's class tells)
  const key = d.dimensionType === 'THREAD' || /\bUN|\bM\d/i.test(d.dimensionName) ? threadKey(d.dimensionName) : null
  if (key) {
    return pool.find(g => sameThread(threadKey(g.name), key))?.id ?? null
  }
  const mm = sizeMm(d)
  const wanted = INSTRUMENTS.find(([ask]) => ask.test(d.measuringInstrument ?? ''))
  const match = (re: RegExp) => pool.filter(g => re.test(`${g.gaugeType ?? ''} ${g.name}`) && fits(g, mm))
  if (wanted) return match(wanted[1])[0]?.id ?? null
  // Nothing named: a plain size is checked with the vernier that covers it
  if (['LINEAR', 'DIAMETER', 'RADIUS', 'DEPTH', 'LENGTH'].includes(d.dimensionType)) return match(/vernier|calip|calliper/i)[0]?.id ?? null
  return null
}

/** A linked drawing dimension as it comes from the database (the fields its inspection row needs) */
export interface DimForCheck extends DimForGauge {
  balloonNo: string | null; quantity: number; featureDescription: string | null; limitType: string | null
  isCritical: boolean; gaugeId: string | null
}

/** What the step's check list calls this dimension ("#12 2X Ø6.35 — bore") — also how its row is found again */
export const checkParameter = (d: Pick<DimForCheck, 'balloonNo' | 'quantity' | 'dimensionName' | 'featureDescription'>) =>
  `${d.balloonNo ? `#${d.balloonNo} ` : ''}${d.quantity > 1 ? `${d.quantity}X ` : ''}${d.dimensionName}${d.featureDescription ? ` — ${d.featureDescription}` : ''}`.slice(0, 255)

/**
 * The inspection row of a step for one drawing dimension: limits in the drawing's own unit, the gauge from the master,
 * how often (every piece for a critical size or a 100% step).
 */
export const checkRowFor = (d: DimForCheck, step: { qualityCheckType: string | null; inspectionFrequency: number | null }, gaugeMaster: GaugeRow[]) => {
  const upper = n(d.upperLimit)
  const lower = n(d.lowerLimit)
  // A size given as limits (Ø4.804-4.808) has no nominal: the middle of the limits, ± half the band
  // A thread is checked GO / NO-GO: no number to measure ("6-15/16" is not a size of 6)
  const nominal = d.dimensionType === 'THREAD' ? null : n(d.nominalValue) ?? (upper != null && lower != null ? (upper + lower) / 2 : null)
  const fmt = (v: number) => String(+v.toFixed(5))
  return {
    gaugeId: d.gaugeId ?? pickGauge(d, gaugeMaster),
    // Quantity in the parameter so the inspector checks every one of the identical features
    parameter: checkParameter(d),
    nominalMm: nominal != null ? fmt(nominal) : null,
    tolerancePlusMm: nominal != null && upper != null ? fmt(upper - nominal) : null,
    toleranceMinusMm: nominal != null && lower != null ? fmt(nominal - lower) : null,
    unit: d.unit.slice(0, 20),
    // Every piece (critical size / 100% step), every N pieces (the step's inspection frequency), else the first piece
    checkFrequency: step.qualityCheckType === '100%' || d.isCritical ? '1' : step.inspectionFrequency ? String(step.inspectionFrequency) : 'FIRST_PIECE',
    notes: [d.measuringInstrument, d.limitType === 'MIN' ? `min ${d.lowerLimit}` : d.limitType === 'MAX' ? `max ${d.upperLimit}` : null, d.isCritical ? 'CRITICAL' : null]
      .filter(Boolean).join(' · ') || null,
  }
}

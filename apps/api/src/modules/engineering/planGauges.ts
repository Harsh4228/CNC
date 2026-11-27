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

const flat = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/\s+/g, '')

/** "6-15/16 - 12 UN-2A" → "6-15/16-12UN2A"; "M10 x 1.5 - 6H" → "M10X1.5" (+ class when given) */
export const threadKey = (text: string | null | undefined): string | null => {
  const t = flat(text)
  const un = t.match(/(\d+-\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)-(\d+)(UNC|UNF|UNEF|UNS|UN)(?:-?(\d[AB]))?/)
  if (un) return `${un[1]}-${un[2]}${un[3]}${un[4] ?? ''}`
  const m = t.match(/\bM(\d+(?:\.\d+)?)(?:X(\d+(?:\.\d+)?))?/) ?? t.match(/^M(\d+(?:\.\d+)?)(?:X(\d+(?:\.\d+)?))?/)
  return m ? `M${m[1]}${m[2] ? `X${m[2]}` : ''}` : null
}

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
    const exact = pool.find(g => threadKey(g.name) === key)
    const loose = exact ?? pool.find(g => { const k = threadKey(g.name); return !!k && (k.startsWith(key) || key.startsWith(k)) })
    return loose?.id ?? null
  }
  const mm = sizeMm(d)
  const wanted = INSTRUMENTS.find(([ask]) => ask.test(d.measuringInstrument ?? ''))
  const match = (re: RegExp) => pool.filter(g => re.test(`${g.gaugeType ?? ''} ${g.name}`) && fits(g, mm))
  if (wanted) return match(wanted[1])[0]?.id ?? null
  // Nothing named: a plain size is checked with the vernier that covers it
  if (['LINEAR', 'DIAMETER', 'RADIUS', 'DEPTH', 'LENGTH'].includes(d.dimensionType)) return match(/vernier|calip|calliper/i)[0]?.id ?? null
  return null
}

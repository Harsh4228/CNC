/**
 * Deterministic post-processing of an AI drawing extraction.
 *
 * The AI transcribes what is printed (callouts, tolerance text, size-table cells, which balloon uses
 * which table column). Everything that is arithmetic happens here, never in the model:
 *   - picking the size row of a table ("parametric") drawing and reading the nominal from it
 *   - parsing tolerance text (±, one-sided, +a/-b, limit pairs, min / max, REF, ISO fits)
 *   - ISO 286 fits (h6, H7, g6 …) and ISO 2768 general tolerances
 *   - upper / lower limits and the mid-tolerance machining target
 *   - critical characteristic flag, measuring instrument (rule fallback) and gauge-master match
 *   - consistency warnings (missing balloons, values not found in the table)
 */

// ── Types ─────────────────────────────────────────────────────────────────────

export type LimitType = 'BILATERAL' | 'MIN' | 'MAX' | 'REF' | 'NOTE' | 'NONE'
export type ToleranceSource = 'DRAWING' | 'ISO286' | 'ISO2768' | 'TITLE_BLOCK' | 'DEFAULT' | 'STANDARD' | 'NONE'

/** Engineer-set tolerance for dimensions without a printed one (e.g. '±0.5'). */
export interface DefaultTolerances { linear: string | null; angular: string | null }

export interface SizeTable {
  isParametric: boolean
  columns: string[]
  rows: Array<{ size: string; itemCode: string | null; values: Array<{ column: string; value: string }> }>
}

export interface RawDimension {
  balloonNo: string | null
  featureDescription: string | null
  dimensionName: string
  dimensionType: string
  tableColumn: string | null
  nominalValue: string | null
  toleranceText: string | null
  limitType: string | null
  appliesToSizes: string[]
  quantity: number
  featureKind: string | null
  unit: string
  gdtSymbol: string | null
  datumReference: string | null
  surfaceFinishRa: string | null
  markedSpecial: boolean
  measuringInstrument: string | null
  notes: string | null
}

export interface GaugeRow { id: string; code: string; name: string; gaugeType: string | null; rangeMin: string | null; rangeMax: string | null }

export interface ResolvedDimension {
  balloonNo: string | null
  featureDescription: string | null
  dimensionName: string
  dimensionType: string
  tableColumn: string | null
  sizeVariant: string | null
  isParametric: boolean
  nominalValue: string | null
  toleranceText: string | null
  tolerancePlus: string | null
  toleranceMinus: string | null
  fitClass: string | null
  limitType: LimitType
  toleranceSource: ToleranceSource
  upperLimit: string | null
  lowerLimit: string | null
  quantity: number
  featureKind: string | null
  unit: string
  gdtSymbol: string | null
  datumReference: string | null
  surfaceFinishRa: string | null
  isCritical: boolean
  measuringInstrument: string | null
  gaugeId: string | null
  notes: string | null
}

// ── Small helpers ─────────────────────────────────────────────────────────────

const NUM = /[-+]?\d+(?:[.,]\d+)?/
const toNum = (s: string | null | undefined): number | null => {
  if (s == null) return null
  const m = String(s).replace(/\s/g, '').match(NUM)
  return m ? parseFloat(m[0].replace(',', '.')) : null
}
const decimals = (s: string) => (s.match(/[.,](\d+)/)?.[1].length ?? 0)
const fmt = (v: number, d: number) => v.toFixed(Math.min(Math.max(d, 0), 4))
const signed = (v: number, d: number) => (v >= 0 ? '+' : '-') + fmt(Math.abs(v), d)

/** '2"', '2 inch', '2 in', 'DN50' → comparable key */
export const sizeKey = (s: string) => s.toUpperCase().replace(/INCH(ES)?|IN\b|["”″']/g, '').replace(/\s+/g, '')
/** 'Ø A', '⌀a', 'T (Min)' → comparable key */
export const colKey = (s: string) => s.toUpperCase().replace(/[⌀∅]/g, 'Ø').replace(/\((MIN|MAX|REF)\)|\bMIN\.?|\bMAX\.?|\bREF\b/g, '').replace(/[\s.()]/g, '')

// ── ISO 286 fits ──────────────────────────────────────────────────────────────

const SIZE_BOUNDS = [3, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500]
const IT: Record<number, number[]> = {                     // µm, ISO 286-1 table 1 (nominal ≤ 500 mm)
  1: [0.8, 1, 1, 1.2, 1.5, 1.5, 2, 2.5, 3.5, 4.5, 6, 7, 8],
  2: [1.2, 1.5, 1.5, 2, 2.5, 2.5, 3, 4, 5, 7, 8, 9, 10],
  3: [2, 2.5, 2.5, 3, 4, 4, 5, 6, 8, 10, 12, 13, 15],
  4: [3, 4, 4, 5, 6, 7, 8, 10, 12, 14, 16, 18, 20],
  5: [4, 5, 6, 8, 9, 11, 13, 15, 18, 20, 23, 25, 27],
  6: [6, 8, 9, 11, 13, 16, 19, 22, 25, 29, 32, 36, 40],
  7: [10, 12, 15, 18, 21, 25, 30, 35, 40, 46, 52, 57, 63],
  8: [14, 18, 22, 27, 33, 39, 46, 54, 63, 72, 81, 89, 97],
  9: [25, 30, 36, 43, 52, 62, 74, 87, 100, 115, 130, 140, 155],
  10: [40, 48, 58, 70, 84, 100, 120, 140, 160, 185, 210, 230, 250],
  11: [60, 75, 90, 110, 130, 160, 190, 220, 250, 290, 320, 360, 400],
  12: [100, 120, 150, 180, 210, 250, 300, 350, 400, 460, 520, 570, 630],
  13: [140, 180, 220, 270, 330, 390, 460, 540, 630, 720, 810, 890, 970],
  14: [250, 300, 360, 430, 520, 620, 740, 870, 1000, 1150, 1300, 1400, 1550],
  15: [400, 480, 580, 700, 840, 1000, 1200, 1400, 1600, 1850, 2100, 2300, 2500],
  16: [600, 750, 900, 1100, 1300, 1600, 1900, 2200, 2500, 2900, 3200, 3600, 4000],
}
// r and s change inside the main size steps (50–65 / 65–80 …): their own, finer steps
const FINE_BOUNDS = [3, 6, 10, 18, 30, 50, 65, 80, 100, 120, 140, 160, 180, 200, 225, 250, 280, 315, 355, 400, 450, 500]
// Shaft lower deviation ei (µm) for r and s (holes R / S: from the same values with the Δ rule)
const EI_FINE: Record<string, number[]> = {
  r: [10, 15, 19, 23, 28, 34, 41, 43, 51, 54, 63, 65, 68, 77, 80, 84, 94, 98, 108, 114, 126, 132],
  s: [14, 19, 23, 28, 35, 43, 53, 59, 71, 79, 92, 100, 108, 122, 130, 140, 158, 170, 190, 208, 232, 252],
}
// Shaft upper deviation es (µm) for d–g; hole EI for D–G is the negated value
const ES: Record<string, number[]> = {
  d: [-20, -30, -40, -50, -65, -80, -100, -120, -145, -170, -190, -210, -230],
  e: [-14, -20, -25, -32, -40, -50, -60, -72, -85, -100, -110, -125, -135],
  f: [-6, -10, -13, -16, -20, -25, -30, -36, -43, -50, -56, -62, -68],
  g: [-2, -4, -5, -6, -7, -9, -10, -12, -14, -15, -17, -18, -20],
}
// Shaft lower deviation ei (µm) for k (IT4–IT7), m, n, p
const EI: Record<string, number[]> = {
  k: [0, 1, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4, 5],
  m: [2, 4, 6, 7, 8, 9, 11, 13, 15, 17, 20, 21, 23],
  n: [4, 8, 10, 12, 15, 17, 20, 23, 27, 31, 34, 37, 40],
  p: [6, 12, 15, 18, 22, 26, 32, 37, 43, 50, 56, 62, 68],
}

/** ISO 286 deviations in mm for e.g. ('h6', 25) → { upper: 0, lower: -0.013 }; null when not in the table. */
export function isoFit(fit: string, nominal: number): { upper: number; lower: number } | null {
  const m = fit.trim().match(/^([A-Za-z]{1,2})(\d{1,2})$/)
  if (!m || !(nominal > 0) || nominal > 500) return null
  const [, letters, gradeStr] = m
  const grade = Number(gradeStr)
  const idx = SIZE_BOUNDS.findIndex(b => nominal <= b)
  const it = IT[grade]?.[idx]
  if (it == null) return null
  const isHole = letters === letters.toUpperCase()
  const l = letters.toLowerCase()
  const fine = FINE_BOUNDS.findIndex(b => nominal <= b)
  // Shaft ei (µm) of k … s at this size and grade; null when not tabled
  const shaftEi = (): number | null => {
    if (l === 'k') return grade >= 4 && grade <= 7 ? EI.k[idx] : 0
    if (EI[l]) return EI[l][idx]
    if (EI_FINE[l]) return EI_FINE[l][fine]
    return null
  }
  const round = (um: number) => Math.round(um * 10) / 10
  let lowerUm: number
  if (l === 'js') return { upper: it / 2000, lower: -it / 2000 }
  if (isHole) {
    if (l === 'h') lowerUm = 0
    else if (ES[l]) lowerUm = -ES[l][idx]
    else {
      // K, M, N (to IT8), P, R, S (to IT7): ES = −ei + Δ, Δ = IT(n) − IT(n−1); above those grades ES = −ei
      // (ISO 286-1 §, the "special rule"). K and M above IT8 are not used in practice → not computed.
      const ei = shaftEi()
      if (ei == null) return null
      const deltaUpTo = l === 'k' || l === 'm' || l === 'n' ? 8 : 7
      if ((l === 'k' || l === 'm') && grade > 8) return null
      // K: the hole's fundamental value is the k-shaft ei of IT4–IT7 at every grade up to IT8 (K8 Ø40 = +12/−27)
      const eiK = l === 'k' ? EI.k[idx] : ei
      const prev = IT[grade - 1]?.[idx]
      const delta = grade <= deltaUpTo && grade >= 3 && prev != null ? it - prev : 0
      const esUm = -eiK + delta
      return { upper: round(esUm) / 1000, lower: round(esUm - it) / 1000 }
    }
  } else {
    if (l === 'h') lowerUm = -it
    else if (ES[l]) lowerUm = ES[l][idx] - it
    else {
      const ei = shaftEi()
      if (ei == null) return null
      lowerUm = ei
    }
  }
  return { upper: round(lowerUm + it) / 1000, lower: round(lowerUm) / 1000 }
}

// ── ISO 2768 general tolerances ───────────────────────────────────────────────

const LINEAR_BOUNDS = [3, 6, 30, 120, 400, 1000, 2000, 4000]
const LINEAR: Record<string, Array<number | null>> = {
  f: [0.05, 0.05, 0.1, 0.15, 0.2, 0.3, 0.5, null],
  m: [0.1, 0.1, 0.2, 0.3, 0.5, 0.8, 1.2, 2],
  c: [0.2, 0.3, 0.5, 0.8, 1.2, 2, 3, 4],
  v: [null, 0.5, 1, 1.5, 2.5, 4, 6, 8],
}
const EDGE: Record<string, number[]> = { f: [0.2, 0.5, 1], m: [0.2, 0.5, 1], c: [0.4, 1, 2], v: [0.4, 1, 2] }

const CLASS_WORDS: Record<string, string> = { fine: 'f', medium: 'm', coarse: 'c', 'very coarse': 'v' }

/**
 * The general-tolerance class (f / m / c / v) of a title-block note: ISO 2768-1, its Indian twin IS 2102-1 and the
 * old DIN 7168 use the same classes. Reads "ISO 2768-m", "ISO 2768-mK" (m linear + K geometric), "IS:2102 (m)",
 * "IS 2102 medium", "DIN 7168-g" (g = coarse, sg = very coarse).
 */
export function iso2768Class(text: string | null | undefined): string | null {
  if (!text) return null
  const t = text.replace(/[–—]/g, '-')
  // The class letter right after the standard, lower case (the geometric class after it is upper case: mK, fH)
  const m = t.match(/(?:2768|2102)(?:\s*[-:]?\s*(?:part\s*)?1)?\s*[-:(]?\s*([fmcv])(?=[HKLhkl](?![a-z])|\b|\)|\s|$)/)
    ?? t.match(/(?:2768|2102)\s*[-:(]?\s*([FMCV])(?![a-zA-Z])/)
  if (m) return m[1].toLowerCase()
  const w = t.match(/(?:2768|2102)[^.;\n]{0,25}?\b(very coarse|fine|medium|coarse)\b/i)
  if (w) return CLASS_WORDS[w[1].toLowerCase()]
  const din = t.match(/7168\s*[-:(]?\s*(sg|f|m|g)\b/i)?.[1]?.toLowerCase()
  return din ? ({ f: 'f', m: 'm', g: 'c', sg: 'v' } as Record<string, string>)[din] : null
}

/** The name of the standard in the note, for the tolerance text shown on a dimension */
export function generalStandardName(text: string | null | undefined): string {
  if (/2102/.test(text ?? '')) return 'IS 2102'
  if (/7168/.test(text ?? '')) return 'DIN 7168'
  return 'ISO 2768'
}

// ISO 2768-1 angular tolerances by the length of the shorter leg (mm): ±degrees
const ANGLE_BOUNDS = [10, 50, 120, 400]
const ANGLE: Record<string, number[]> = {
  f: [1, 0.5, 1 / 3, 1 / 6, 1 / 12],
  m: [1, 0.5, 1 / 3, 1 / 6, 1 / 12],
  c: [1.5, 1, 0.5, 0.25, 1 / 6],
  v: [3, 2, 1, 0.5, 1 / 3],
}
/** ± degrees for an angle; the leg length is rarely known from a callout, so 10–50 mm is assumed (warned) */
export function iso2768Angle(cls: string, shorterLegMm: number | null): number | null {
  const row = ANGLE[cls]
  if (!row) return null
  const i = shorterLegMm == null ? 1 : Math.max(0, ANGLE_BOUNDS.findIndex(b => shorterLegMm <= b) === -1 ? 4 : ANGLE_BOUNDS.findIndex(b => shorterLegMm <= b))
  return row[i]
}

/**
 * Title-block tolerances by decimal places, as on most job-shop drawings:
 *   "X ±0.5  X.X ±0.2  X.XX ±0.05", ".X ±0.2 .XX ±0.05 .XXX ±0.010", "0 DEC ±0.5 / 1 DEC ±0.1", "1 PLACE ±0.1",
 *   "ANGLES ±0.5°" / "ANGULAR ±1°", or one value "UNLESS OTHERWISE SPECIFIED ±0.1".
 * → ± for a dimension printed with `places` decimals (angles: ± degrees), or null.
 */
export function titleBlockTolerance(text: string | null | undefined, dimensionType: string, places: number): number | null {
  if (!text) return null
  const t = text.toUpperCase().replace(/,/g, ' ').replace(/[–—]/g, '-').replace(/\+\s*\/\s*-/g, '±')
  const num = (s: string) => Number(s.replace(/^\./, '0.'))
  if (dimensionType === 'ANGLE') {
    const a = t.match(/ANGL(?:ES|E|ULAR)[^±\d]{0,15}±\s*(\d+(?:\.\d+)?)\s*(?:°|DEG)?(?:\s*(\d+)\s*['′])?/)
    return a ? num(a[1]) + (a[2] ? Number(a[2]) / 60 : 0) : null
  }
  const byPlaces = new Map<number, number>()
  // "X ±0.5", "X.XX ±0.05", ".XX ±0.05" (not the X of MAX / BOX: nothing but a space or bracket before it)
  for (const m of t.matchAll(/(?<![A-Z0-9])(X*\.X+|\.X+|X+)\s*[:=]?\s*±\s*(\.?\d+(?:\.\d+)?)/g)) {
    byPlaces.set(m[1].includes('.') ? m[1].split('.')[1].length : 0, num(m[2]))
  }
  // "0 DEC ±0.5" / "1 PLACE ±0.1" / "2 DECIMAL ±0.05"
  for (const m of t.matchAll(/(\d)\s*(?:DEC(?:IMALS?)?|PLACES?|DP)\.?\s*[:=]?\s*±\s*(\.?\d+(?:\.\d+)?)/g)) byPlaces.set(Number(m[1]), num(m[2]))
  if (byPlaces.size) return byPlaces.get(places) ?? null
  // One value for everything ("UNLESS OTHERWISE SPECIFIED ±0.1"), only when no standard and no angle-only note
  if (/2768|2102|7168/.test(t)) return null
  const one = t.match(/(?:TOLERANCE|TOL|UNLESS|GENERAL|OTHERWISE|LINEAR)[^±]{0,40}±\s*(\.?\d+(?:\.\d+)?)(?!\s*(?:°|DEG))/)
  return one ? num(one[1]) : null
}

export function iso2768(cls: string, dimensionType: string, nominal: number): number | null {
  if (!(nominal >= 0.5)) return null
  if (dimensionType === 'RADIUS' || dimensionType === 'CHAMFER') {
    return EDGE[cls]?.[nominal <= 3 ? 0 : nominal <= 6 ? 1 : 2] ?? null
  }
  if (!['LENGTH', 'DIAMETER', 'DEPTH'].includes(dimensionType)) return null
  const idx = LINEAR_BOUNDS.findIndex(b => nominal <= b)
  return idx < 0 ? null : LINEAR[cls]?.[idx] ?? null
}

// ── Tolerance text parsing ────────────────────────────────────────────────────

export interface ParsedTolerance {
  limitType: LimitType
  plus?: number
  minus?: number                                   // signed deviations from nominal
  upperAbs?: number
  lowerAbs?: number                                // absolute limits (limit-pair callouts)
  fit?: string
  decimals: number
}

export function parseTolerance(textIn: string | null | undefined, dimensionName = ''): ParsedTolerance | null {
  const raw = (textIn ?? '').trim()
  const text = raw.replace(/\s+/g, ' ').replace(/[−–]/g, '-').replace(/,/g, '.')
  const name = dimensionName.replace(/[−–]/g, '-')

  if (/\bREF\b|\(REF\)|^\(.*\)$/i.test(text) || /\(REF\)/i.test(name)) return { limitType: 'REF', decimals: 0 }
  if (/\bMIN\b/i.test(text) || /\bMIN\.?$/i.test(name.trim())) return { limitType: 'MIN', decimals: 0 }
  if (/\bMAX\b/i.test(text) || /\bMAX\.?$/i.test(name.trim())) return { limitType: 'MAX', decimals: 0 }

  const source = text || name
  // ±x
  let m = source.match(/±\s*(\d+(?:\.\d+)?)/) ?? source.match(/\+\s*\/\s*-\s*(\d+(?:\.\d+)?)/)
  if (m) return { limitType: 'BILATERAL', plus: +m[1], minus: -m[1], decimals: decimals(m[1]) }
  // ISO fit code (h6, H7, js6) — only as the whole tolerance text or after the nominal in the callout
  // Fit letters only (x/y/z left out so thread pitches like "M16x1.5" are not read as fits)
  m = text.match(/^((?:js|JS|[a-hkmnp-u]|[A-HKMNP-U])\d{1,2})$/)
    ?? name.match(/\d(?:\.\d+)?\s*((?:js|JS|[a-hkmnp-u]|[A-HKMNP-U])\d{1,2})(?![\d.x×])/)
  const fit = m?.[1]
  // two signed deviations: +0.2/-0.1, +0.2 -0.1, -0.1/-0.3, +0.000/-0.013
  const devs = [...text.matchAll(/([+-])\s*(\d+(?:\.\d+)?)/g)]
  if (devs.length >= 2) {
    const a = +(devs[0][1] + devs[0][2]); const b = +(devs[1][1] + devs[1][2])
    return { limitType: 'BILATERAL', plus: Math.max(a, b), minus: Math.min(a, b), fit, decimals: Math.max(decimals(devs[0][2]), decimals(devs[1][2])) }
  }
  // limit pair: 25.02/25.00 or 25.00-25.02 (both numbers large relative to a tolerance)
  const pair = text.match(/^(\d+(?:\.\d+)?)\s*[/-]\s*(\d+(?:\.\d+)?)$/)
  if (pair && +pair[1] > 1 && +pair[2] > 1) {
    const x = +pair[1]; const y = +pair[2]
    return { limitType: 'BILATERAL', upperAbs: Math.max(x, y), lowerAbs: Math.min(x, y), decimals: Math.max(decimals(pair[1]), decimals(pair[2])) }
  }
  // one-sided: "-1.0" → +0/-1.0 ; "+0.5" → +0.5/0 ; "-0.0" → 0/0
  if (devs.length === 1) {
    const v = +(devs[0][1] + devs[0][2])
    return { limitType: 'BILATERAL', plus: v > 0 ? v : 0, minus: v < 0 ? v : 0, fit, decimals: decimals(devs[0][2]) }
  }
  if (fit) return { limitType: 'BILATERAL', fit, decimals: 3 }
  // a bare number as the whole tolerance text = symmetric (GD&T frames are handled by the caller)
  const bare = text.match(/^(\d+(?:\.\d+)?)$/)
  if (bare) return { limitType: 'BILATERAL', plus: +bare[1], minus: -bare[1], decimals: decimals(bare[1]) }
  return null
}

// ── Measuring instrument ──────────────────────────────────────────────────────

function micrometerRange(n: number) {
  const lo = Math.floor(n / 25) * 25
  return `${lo}-${lo + 25} mm`
}

export function suggestInstrument(d: {
  dimensionType: string; dimensionName: string; gdtSymbol: string | null; featureKind: string | null
  limitType: LimitType; fitClass: string | null; nominal: number | null; band: number | null; surfaceFinishRa: string | null
}): string {
  const n = d.nominal
  const band = d.band ?? Infinity
  const internal = d.featureKind === 'INTERNAL' || (!!d.fitClass && d.fitClass[0] === d.fitClass[0].toUpperCase())
  if (d.limitType === 'REF') return 'Reference only — not inspected'
  if (d.limitType === 'NOTE') return 'Note — visual check'
  if (/\b(PCD|BCD)\b|PITCH\s*CIRCLE|BOLT\s*CIRCLE/i.test(d.dimensionName)) return 'CMM or PCD gauge (hole positions)'
  if (d.limitType === 'MIN' && d.dimensionType === 'LENGTH' && /\bT\b|THK|THICK|WALL|\bK\b/i.test(d.dimensionName)) {
    return 'Ultrasonic thickness gauge / vernier caliper'
  }
  switch (d.dimensionType) {
    case 'THREAD': return internal ? `Thread plug gauge ${d.dimensionName} (GO/NO-GO)` : `Thread ring gauge ${d.dimensionName} (GO/NO-GO)`
    case 'GDT': {
      const g = (d.gdtSymbol ?? '').toUpperCase()
      if (/RUNOUT|CONCENTRIC|COAXIAL/.test(g)) return 'Dial indicator — part on V-blocks / between centres'
      if (/FLAT|PARALLEL|STRAIGHT/.test(g)) return 'Dial indicator on surface plate'
      if (/PERPENDIC|ANGULAR/.test(g)) return 'Precision square + dial indicator (or CMM)'
      if (/ROUND|CIRCULAR|CYLINDRIC/.test(g)) return 'Roundness tester (or CMM)'
      return 'CMM'
    }
    case 'ANGLE': return 'Universal bevel protractor'
    case 'RADIUS': return 'Radius gauge set'
    case 'CHAMFER': return 'Vernier caliper / chamfer gauge'
    case 'DEPTH': return band <= 0.02 ? 'Depth micrometer' : 'Vernier depth gauge'
    case 'DIAMETER': {
      if (n != null && n > 600) return 'Pi tape / large vernier caliper'
      if (internal) {
        if (d.fitClass) return `Plug gauge Ø${n ?? ''} ${d.fitClass} (GO/NO-GO)`
        return band <= 0.05 ? 'Bore gauge / inside micrometer' : 'Vernier caliper (inside jaws)'
      }
      if (d.fitClass) return `Snap gauge Ø${n ?? ''} ${d.fitClass} / outside micrometer ${n != null ? micrometerRange(n) : ''}`.trim()
      if (band <= 0.05 && n != null) return `Outside micrometer ${micrometerRange(n)}`
      return n != null && n > 300 ? 'Vernier caliper 0-600 mm' : 'Vernier caliper 0-300 mm'
    }
    case 'LENGTH': {
      if (n != null && n > 600) return 'Measuring tape / large vernier caliper'
      if (band <= 0.02) return 'Height gauge on surface plate / micrometer'
      if (band <= 0.1) return 'Digital vernier caliper / height gauge'
      return 'Vernier caliper'
    }
    default:
      if (d.surfaceFinishRa || /\bRa\b|\bRz\b/.test(d.dimensionName)) return 'Surface roughness tester'
      return 'Visual / as per inspection plan'
  }
}

const GAUGE_KEYWORDS: Array<[RegExp, RegExp]> = [
  [/MICROMETER|MICROMETRE/i, /MICROMETER|MICROMETRE/i],
  [/VERNIER|CALIPER|CALLIPER/i, /VERNIER|CALIPER|CALLIPER/i],
  [/HEIGHT GAUGE/i, /HEIGHT/i],
  [/BORE GAUGE/i, /BORE/i],
  [/THREAD PLUG/i, /THREAD.*PLUG|PLUG.*THREAD/i],
  [/THREAD RING/i, /THREAD.*RING|RING.*THREAD/i],
  [/PLUG GAUGE/i, /PLUG/i],
  [/SNAP GAUGE/i, /SNAP/i],
  [/DIAL/i, /DIAL/i],
  [/PROTRACTOR/i, /PROTRACTOR|BEVEL/i],
  [/RADIUS GAUGE/i, /RADIUS/i],
  [/ROUGHNESS/i, /ROUGHNESS|SURF/i],
  [/CMM/i, /CMM/i],
]

/** Best gauge-master match: same kind of instrument whose range covers the nominal (smallest range wins). */
export function matchGauge(instrument: string | null, nominal: number | null, gauges: GaugeRow[]): string | null {
  if (!instrument || !gauges.length) return null
  const kinds = GAUGE_KEYWORDS.filter(([want]) => want.test(instrument)).map(([, has]) => has)
  if (!kinds.length) return null
  const candidates = gauges.filter(g => {
    const label = `${g.gaugeType ?? ''} ${g.name}`
    if (!kinds.some(k => k.test(label))) return false
    if (nominal == null) return true
    const lo = toNum(g.rangeMin); const hi = toNum(g.rangeMax)
    return (lo == null || nominal >= lo) && (hi == null || nominal <= hi)
  })
  candidates.sort((a, b) => ((toNum(a.rangeMax) ?? 1e9) - (toNum(a.rangeMin) ?? 0)) - ((toNum(b.rangeMax) ?? 1e9) - (toNum(b.rangeMin) ?? 0)))
  return candidates[0]?.id ?? null
}

// ── One dimension ─────────────────────────────────────────────────────────────

export function resolveDimension(d: RawDimension, ctx: {
  row: SizeTable['rows'][number] | null
  table: SizeTable | null
  generalTolerance: string | null
  defaults?: DefaultTolerances
  gauges: GaugeRow[]
  warnings?: string[]
}): ResolvedDimension {
  const warn = (m: string) => ctx.warnings?.push(`${d.balloonNo ? `Balloon ${d.balloonNo}` : d.dimensionName}: ${m}`)
  let nominalText = d.nominalValue?.trim() || null
  let quantity = d.quantity > 0 ? d.quantity : 1

  // 1. Nominal from the size table (by column name — never by position)
  const printed = d.dimensionName.replace(/,/g, '.').match(/(\d+(?:\.\d+)?)/)?.[1] ?? null
  let tableColumn = d.tableColumn
  if (tableColumn && printed && d.dimensionType !== 'THREAD' && !colKey(d.dimensionName).includes(colKey(tableColumn))) {
    // e.g. a printed "90°" wrongly tied to a table column: the printed value wins
    warn(`printed value ${printed} used instead of table column "${tableColumn}"`)
    tableColumn = null
  }
  if (tableColumn && ctx.table?.isParametric && ctx.row) {
    const want = colKey(tableColumn)
    const hit = ctx.row.values.find(v => colKey(v.column) === want)
      ?? ctx.row.values.find(v => colKey(v.column).startsWith(want) || want.startsWith(colKey(v.column)))
    if (!hit) warn(`size-table column "${tableColumn}" not found for size ${ctx.row.size}`)
    else {
      const cell = hit.value.trim()
      const holes = cell.match(/^(\d+)\s*[x×X*]\s*(\d+(?:\.\d+)?)$/)       // "4 x 19.0" = 4 holes Ø19.0
      if (holes) { quantity = +holes[1]; nominalText = holes[2] }
      else if (toNum(cell) != null) nominalText = cell
      else if (cell) warn(`table value "${cell}" for "${tableColumn}" is not a number`)
    }
  }
  // 2. Fall back to the number in the callout (Ø40, R2, C1 x 45°)
  if (!nominalText && !tableColumn && d.dimensionType !== 'GDT' && printed) nominalText = printed
  const nominal = toNum(nominalText)

  // Holes are inside diameters whatever the transcription said; a "N x d" table cell gives the count
  let dimensionType = d.dimensionType
  let kindHint = d.featureKind
  if (/HOLE|Ø\s*d\b|DRILL|\bTAP|BORE/i.test(`${d.dimensionName} ${tableColumn ?? ''}`)) {
    kindHint = 'INTERNAL'
    if (dimensionType === 'OTHER' && nominal != null) dimensionType = 'DIAMETER'
  }
  // A balloon on a note / table / marking with no value is a visual check, not a dimension
  const isNote = dimensionType === 'OTHER' && nominal == null && !d.toleranceText?.trim() && !d.surfaceFinishRa
    && !/\bRa\b|\bRz\b/.test(d.dimensionName)

  // 3. Tolerance → limits
  let limitType: LimitType = 'NONE'
  let source: ToleranceSource = 'NONE'
  let plus: number | null = null
  let minus: number | null = null
  let upper: number | null = null
  let lower: number | null = null
  let fitClass: string | null = null
  let dec = nominalText ? decimals(nominalText) : 0

  if (isNote) {
    limitType = 'NOTE'; source = 'NONE'
  } else if (d.dimensionType === 'THREAD') {
    // Threads are checked with GO/NO-GO gauges to their class (6g, 6H) — no numeric limits
    limitType = 'NONE'; source = 'DRAWING'
  } else if (d.dimensionType === 'GDT') {
    // Geometric tolerance: a zone size, i.e. a maximum
    const zone = toNum(d.toleranceText) ?? nominal
    if (zone != null) { limitType = 'MAX'; source = 'DRAWING'; upper = zone; lower = 0; dec = Math.max(decimals(String(d.toleranceText ?? nominalText ?? '')), 2) }
  } else {
    // A "(Min)" / "(Max)" table header makes the value a one-sided limit ("OD (Min)", "T (Min)")
    const headerType = tableColumn && /\bMIN\b/i.test(tableColumn) ? 'MIN' : tableColumn && /\bMAX\b/i.test(tableColumn) ? 'MAX' : null
    const hintType = (headerType ?? d.limitType ?? '').toUpperCase()
    const p = (headerType && !d.toleranceText?.trim() ? { limitType: headerType as LimitType, decimals: 0 } : null)
      ?? parseTolerance(d.toleranceText, d.dimensionName)
      ?? (hintType === 'REF' || hintType === 'MIN' || hintType === 'MAX' ? { limitType: hintType as LimitType, decimals: 0 } : null)
    if (p?.limitType === 'REF') { limitType = 'REF'; source = 'DRAWING' }
    else if (p?.limitType === 'MIN') { limitType = 'MIN'; source = 'DRAWING'; lower = nominal }
    else if (p?.limitType === 'MAX') { limitType = 'MAX'; source = 'DRAWING'; upper = nominal }
    else if (p) {
      limitType = 'BILATERAL'
      dec = Math.max(dec, p.decimals)
      if (p.fit) fitClass = p.fit
      if (p.upperAbs != null && p.lowerAbs != null) {
        upper = p.upperAbs; lower = p.lowerAbs; source = 'DRAWING'
        if (nominal == null) nominalText = fmt(p.lowerAbs, dec)
      } else if (p.plus != null && p.minus != null && nominal != null) {
        plus = p.plus; minus = p.minus; source = 'DRAWING'
      } else if (p.fit && nominal != null) {
        const f = isoFit(p.fit, nominal)
        if (f) { plus = f.upper; minus = f.lower; source = 'ISO286'; dec = Math.max(dec, 3) }
        else warn(`fit ${p.fit} is not in the built-in ISO 286 table — enter the limits manually`)
      }
    } else if (d.toleranceText?.trim()) {
      warn(`tolerance "${d.toleranceText}" could not be read — enter the limits manually`)
    }
    // General tolerance when the drawing gives none for this feature
    if (source === 'NONE' && limitType !== 'REF' && nominal != null) {
      const cls = iso2768Class(ctx.generalTolerance)
      let t = cls ? iso2768(cls, dimensionType, nominal) : null
      if (t == null && cls && dimensionType === 'ANGLE') {
        t = iso2768Angle(cls, null)
        if (t != null) warn(`angle tolerance ±${fmtAngle(t)} from ${generalStandardName(ctx.generalTolerance)}-${cls} for a 10–50 mm leg — check the leg length`)
      }
      // Title-block table by decimal places (X ±0.5 / X.X ±0.1 / X.XX ±0.05, ANGLES ±0.5°)
      const tb = t == null ? titleBlockTolerance(ctx.generalTolerance, dimensionType, nominalText ? decimals(nominalText) : 0) : null
      if (t != null) { plus = t; minus = -t; limitType = 'BILATERAL'; source = 'ISO2768'; dec = Math.max(dec, dimensionType === 'ANGLE' ? 2 : decimals(String(t))) }
      else if (tb != null) { plus = tb; minus = -tb; limitType = 'BILATERAL'; source = 'TITLE_BLOCK'; dec = Math.max(dec, dimensionType === 'ANGLE' ? 2 : decimals(String(tb))) }
      else {
        // The engineer's default for this drawing (angles have their own)
        const def = dimensionType === 'ANGLE' ? ctx.defaults?.angular : ctx.defaults?.linear
        const dp = def ? parseTolerance(def) : null
        if (dp?.plus != null && dp.minus != null && ['LENGTH', 'DIAMETER', 'DEPTH', 'RADIUS', 'CHAMFER', 'ANGLE'].includes(dimensionType)) {
          plus = dp.plus; minus = dp.minus; limitType = 'BILATERAL'; source = 'DEFAULT'; dec = Math.max(dec, dp.decimals)
        } else if (ctx.generalTolerance?.trim()) source = 'STANDARD'
      }
    }
    if (plus != null && minus != null && nominal != null) { upper = nominal + plus; lower = nominal + minus }
  }

  const band = upper != null && lower != null ? upper - lower : null
  if (band === 0 && d.dimensionType !== 'GDT') warn(`tolerance "${d.toleranceText}" gives a zero tolerance band — check the drawing`)
  const featureKind = fitClass ? (fitClass[0] === fitClass[0].toUpperCase() ? 'INTERNAL' : 'EXTERNAL') : kindHint
  const isCritical = d.markedSpecial || !!fitClass
    || (band != null && band > 0 && band <= 0.02 + 1e-9 && ['DIAMETER', 'LENGTH', 'DEPTH', 'GDT'].includes(dimensionType))

  const ruled = suggestInstrument({ dimensionType, dimensionName: d.dimensionName, gdtSymbol: d.gdtSymbol, featureKind, limitType, fitClass, nominal, band, surfaceFinishRa: d.surfaceFinishRa })
  const generic = /^(CMM|Visual)/.test(ruled)
  const instrument = generic && d.measuringInstrument?.trim() ? d.measuringInstrument.trim() : ruled

  if (nominal == null && !['GDT', 'OTHER', 'THREAD'].includes(dimensionType) && limitType !== 'REF' && !(ctx.table?.isParametric && !ctx.row)) {
    warn('no nominal value found — check the drawing')
  }

  return {
    balloonNo: d.balloonNo,
    featureDescription: d.featureDescription,
    dimensionName: d.dimensionName,
    dimensionType,
    tableColumn,
    sizeVariant: ctx.row?.size ?? null,
    isParametric: !!tableColumn,
    nominalValue: nominalText,
    toleranceText: d.toleranceText?.trim()
      || (source === 'ISO2768' ? `${generalStandardName(ctx.generalTolerance)}-${iso2768Class(ctx.generalTolerance)}` : null)
      || (source === 'TITLE_BLOCK' ? `± ${dimensionType === 'ANGLE' ? fmtAngle(plus ?? 0) : plus} (title block)` : null)
      || (source === 'DEFAULT' ? (dimensionType === 'ANGLE' ? ctx.defaults?.angular : ctx.defaults?.linear) ?? null : null),
    tolerancePlus: plus != null ? signed(plus, dec) : null,
    toleranceMinus: minus != null ? signed(minus, dec) : null,
    fitClass,
    limitType,
    toleranceSource: source,
    upperLimit: upper != null ? fmt(upper, dec) : null,
    lowerLimit: lower != null ? fmt(lower, dec) : null,
    quantity,
    featureKind,
    unit: dimensionType === 'ANGLE' ? 'deg' : d.unit || 'mm',
    gdtSymbol: d.gdtSymbol,
    datumReference: d.datumReference,
    surfaceFinishRa: d.surfaceFinishRa,
    isCritical,
    measuringInstrument: instrument,
    gaugeId: matchGauge(instrument, nominal, ctx.gauges),
    notes: d.notes,
  }
}

// ── Whole drawing ─────────────────────────────────────────────────────────────

/** Picks the size row: explicit choice → item code match → only row. */
export function pickVariant(table: SizeTable | null, opts: { requested?: string | null; itemCode?: string | null; itemName?: string | null }) {
  if (!table?.isParametric || !table.rows.length) return null
  const want = opts.requested ? sizeKey(opts.requested) : null
  if (want) return table.rows.find(r => sizeKey(r.size) === want) ?? null
  const code = opts.itemCode?.trim().toUpperCase()
  if (code) {
    const byCode = table.rows.find(r => r.itemCode?.trim().toUpperCase() === code)
    if (byCode) return byCode
  }
  if (table.rows.length === 1) return table.rows[0]
  // '2"' / '2 inch' / '2in' in the item name or code
  const text = ` ${opts.itemName ?? ''} ${opts.itemCode ?? ''} `.toUpperCase()
    .replace(/[”″]/g, '"').replace(/''/g, '"').replace(/\s*(INCHES|INCH|IN)(?![A-Z])/g, '"')
  const hits = table.rows.filter(r => {
    const bare = sizeKey(r.size)
    if (!bare) return false
    const token = /^[0-9./-]+$/.test(bare) ? `${bare}"` : bare
    for (let i = text.indexOf(token); i >= 0; i = text.indexOf(token, i + 1)) {
      const before = text[i - 1] ?? ' '
      const after = text[i + token.length] ?? ' '
      if (!/[0-9./A-Z]/.test(before) && !/[0-9A-Z]/.test(after)) return true
    }
    return false
  })
  if (hits.length === 1) return hits[0]
  return null
}

/** Accepts transcriptions stored before rows had {column, value} pairs (positional "cells"). */
export function normalizeTable(t: any): SizeTable {
  if (!t?.isParametric) return { isParametric: false, columns: t?.columns ?? [], rows: [] }
  return {
    isParametric: true,
    columns: t.columns ?? [],
    rows: (t.rows ?? []).map((r: any) => ({
      size: r.size,
      itemCode: r.itemCode ?? null,
      values: r.values ?? (r.cells ?? []).map((v: string, i: number) => ({ column: t.columns?.[i] ?? '', value: v })),
    })),
  }
}

export function resolveDrawing(x: {
  sizeTable: SizeTable
  dimensions: RawDimension[]
  generalTolerance: string | null
}, opts: { variant: SizeTable['rows'][number] | null; gauges: GaugeRow[]; defaults?: DefaultTolerances }) {
  const warnings: string[] = []
  const table = x.sizeTable?.isParametric ? normalizeTable(x.sizeTable) : null
  const row = opts.variant

  if (table && !row) warnings.push(`This is a size-table drawing (${table.rows.map(r => r.size).join(', ')}). Choose the size this item is made in to fill in the values.`)

  const applies = (d: RawDimension) => !row || !d.appliesToSizes?.length || d.appliesToSizes.some(s => sizeKey(s) === sizeKey(row.size))
  const dims = x.dimensions.filter(applies).map(d => resolveDimension(d, { row, table, generalTolerance: x.generalTolerance, defaults: opts.defaults, gauges: opts.gauges, warnings }))

  // Balloon sequence check: 1..max should all be present
  const nums = new Set(x.dimensions.map(d => parseInt(d.balloonNo ?? '', 10)).filter(n => n > 0))
  if (nums.size) {
    const max = Math.max(...nums)
    const missing = Array.from({ length: max }, (_, i) => i + 1).filter(n => !nums.has(n))
    if (missing.length) warnings.push(`Balloon number(s) ${missing.join(', ')} not captured — check the drawing and add them.`)
  }
  const open = dims.filter(d => d.toleranceSource === 'STANDARD').length
  if (open) {
    warnings.push(`${open} dimension(s) have no printed tolerance; the drawing refers to "${x.generalTolerance}". Set a default tolerance for this drawing or enter those limits.`)
  }
  return { dimensions: dims, warnings, itemCode: row?.itemCode ?? null, variant: row?.size ?? null }
}

/** Mid-tolerance machining target, e.g. Ø25 h6 → 24.9935 */
export function machiningTarget(upper: string | null, lower: string | null): string | null {
  const u = toNum(upper); const l = toNum(lower)
  if (u == null || l == null) return null
  return String(+((u + l) / 2).toFixed(4))
}

/** ± degrees as people write them: 0.5 → "0°30′", 1 → "1°" */
function fmtAngle(deg: number): string {
  const d = Math.floor(deg + 1e-9)
  const m = Math.round((deg - d) * 60)
  return m ? `${d}°${m}′` : `${d}°`
}

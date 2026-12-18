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

// A leading decimal point is part of the number (inch drawings: .250, .06)
const NUM = /[-+]?(?:\d+(?:[.,]\d+)?|[.,]\d+)/
export const toNum = (s: string | null | undefined): number | null => {
  if (s == null) return null
  const m = String(s).replace(/\s/g, '').match(NUM)
  return m ? parseFloat(m[0].replace(',', '.')) : null
}
/**
 * A thread's designation, the same however it is written: "6-15/16 - 12 UN-2A" and "Thread ring 6-15/16-12 UN-2A"
 * → "6-15/16-12UN2A"; "M10 x 1.5 - 6H" → "M10X1.5". Null when the text has none.
 */
export const threadKey = (text: string | null | undefined): string | null => {
  const t = (text ?? '').toUpperCase().replace(/\s+/g, '')
  const un = t.match(/(\d+-\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)-(\d+)(UNC|UNF|UNEF|UNS|UN)(?:-?(\d[AB]))?/)
  if (un) return `${un[1]}-${un[2]}${un[3]}${un[4] ?? ''}`
  const m = (text ?? '').toUpperCase().match(/\bM\s*(\d+(?:\.\d+)?)\s*(?:[X×]\s*(\d+(?:\.\d+)?))?/)
  return m ? `M${m[1]}${m[2] ? `X${m[2]}` : ''}` : null
}
/** Same thread: same designation; the class (2A / 2B) is compared only when both state it */
export const sameThread = (a: string | null, b: string | null) => {
  if (!a || !b) return false
  if (a === b) return true
  const cls = /\d[AB]$/
  return (!cls.test(a) || !cls.test(b)) && a.replace(cls, '') === b.replace(cls, '')
}
/** Internal thread by its class: 2B / 3B (unified) or 6H / 7H (metric) */
export const isInternalThread = (text: string) => /\d\s*B\b|\d\s*H\b/i.test(text.replace(/\s+/g, ' '))

export const decimals = (s: string) => (s.match(/[.,](\d+)/)?.[1].length ?? 0)
export const fmt = (v: number, d: number) => v.toFixed(Math.min(Math.max(d, 0), 4))
export const signed = (v: number, d: number) => (v >= 0 ? '+' : '-') + fmt(Math.abs(v), d)

/** '2"', '2 inch', '2 in', 'DN50' → comparable key */
export const sizeKey = (s: string) => s.toUpperCase().replace(/INCH(ES)?|IN\b|["”″']/g, '').replace(/\s+/g, '')
/** 'Ø A', '⌀a', 'T (Min)' → comparable key */
export const colKey = (s: string) => s.toUpperCase().replace(/[⌀∅]/g, 'Ø').replace(/\((MIN|MAX|REF)\)|\bMIN\.?|\bMAX\.?|\bREF\b/g, '').replace(/[\s.()]/g, '')

// ── ISO 286 fits ──────────────────────────────────────────────────────────────

export const SIZE_BOUNDS = [3, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500]
export const IT: Record<number, number[]> = {                     // µm, ISO 286-1 table 1 (nominal ≤ 500 mm)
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
    // "ANGLES ±1°" — or "ANGLES 1" when the ± is drawn as a symbol and missing from the PDF's text
    const a = t.match(/ANGL(?:ES|E|ULAR)[^±\d]{0,15}±?\s*(\d+(?:\.\d+)?)\s*(?:°|DEG)?(?:\s*(\d+)\s*['′])?/)
    return a ? num(a[1]) + (a[2] ? Number(a[2]) / 60 : 0) : null
  }
  const byPlaces = new Map<number, number>()
  // "X ±0.5", "X.XX ±0.05", ".XX ±0.05" (not the X of MAX / BOX: nothing but a space or bracket before it)
  for (const m of t.matchAll(/(?<![A-Z0-9])(X*\.X+|\.X+|X+)\s*[:=]?\s*±\s*(\.?\d+(?:\.\d+)?)/g)) {
    byPlaces.set(m[1].includes('.') ? m[1].split('.')[1].length : 0, num(m[2]))
  }
  // Inch title blocks whose ± is a drawn symbol (absent from the PDF's text): ".XX .02 .XXX .005" — only the
  // ".X…" form, and only a value smaller than 1, so "2X 45°" or a bare X never matches
  if (!byPlaces.size) {
    for (const m of t.matchAll(/(?<![A-Z0-9.])(X*\.X+)\s*[:=]?\s+(\.\d+|0\.\d+)(?![\d.])/g)) {
      byPlaces.set(m[1].split('.')[1].length, num(m[2]))
    }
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

  // Limits written as the callout itself: "Ø4.804-4.808", "3.499/3.501" — they win over whatever was read beside it
  const inName = name.replace(/^\s*\d+\s*[xX×]\s*/, '').replace(/\s+(THRU|DEEP|TYP\.?)\b.*$/i, '').trim()
    .match(/^[ØR⌀∅]?\s*(\d*\.\d+)\s*[/-]\s*(\d*\.\d+)$/)
  if (inName && decimals(inName[1]) === decimals(inName[2]) && decimals(inName[1]) >= 2) {
    const x = +inName[1]; const y = +inName[2]
    if (x !== y && Math.abs(x - y) <= 0.05 * Math.max(x, y)) {
      return { limitType: 'BILATERAL', upperAbs: Math.max(x, y), lowerAbs: Math.min(x, y), decimals: decimals(inName[1]) }
    }
  }

  const source = text || name
  // ±x (".005" = 0.005 on inch drawings)
  let m = source.match(/±\s*(\d*\.?\d+)/) ?? source.match(/\+\s*\/\s*-\s*(\d*\.?\d+)/)
  if (m) return { limitType: 'BILATERAL', plus: +m[1], minus: -m[1], decimals: decimals(m[1]) }
  // ISO fit code (h6, H7, js6) — only as the whole tolerance text or after the nominal in the callout
  // Fit letters only (x/y/z left out so thread pitches like "M16x1.5" are not read as fits)
  m = text.match(/^((?:js|JS|[a-hkmnp-u]|[A-HKMNP-U])\d{1,2})$/)
    ?? name.match(/\d(?:\.\d+)?\s*((?:js|JS|[a-hkmnp-u]|[A-HKMNP-U])\d{1,2})(?![\d.x×])/)
  const fit = m?.[1]
  // two signed deviations: +0.2/-0.1, +0.2 -0.1, -0.1/-0.3, +0.000/-0.013
  const devs = [...text.matchAll(/([+-])\s*(\d*\.?\d+)/g)]
  if (devs.length >= 2) {
    const a = +(devs[0][1] + devs[0][2]); const b = +(devs[1][1] + devs[1][2])
    return { limitType: 'BILATERAL', plus: Math.max(a, b), minus: Math.min(a, b), fit, decimals: Math.max(decimals(devs[0][2]), decimals(devs[1][2])) }
  }
  // limit pair: 25.02/25.00 or 25.00-25.02 (both numbers large relative to a tolerance)
  const pair = text.match(/^(\d*\.?\d+)\s*[/-]\s*(\d*\.?\d+)$/)
  // Small inch sizes (.250/.245) count when the two are close; "0.2/0.1" stays a pair of deviations
  const closePair = pair && decimals(pair[1]) === decimals(pair[2]) && +pair[1] !== +pair[2]
    && Math.abs(+pair[1] - +pair[2]) <= 0.05 * Math.max(+pair[1], +pair[2])
  if (pair && ((+pair[1] > 1 && +pair[2] > 1) || closePair)) {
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

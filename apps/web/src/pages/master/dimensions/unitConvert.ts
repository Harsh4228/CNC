// Dimensions tab → "Convert units": a drawing read in inch turned into mm (or back). Only sizes change — nominal and
// the ± tolerances (limits are worked out again from them when the row is saved). Angles, threads, surface finish
// and quantities stay as they are.

export type LengthUnit = 'mm' | 'inch'

type Row = { dimensionType?: string | null; unit?: string | null; nominalValue?: string | null; tolerancePlus?: string | null; toleranceMinus?: string | null; upperLimit?: string | null; lowerLimit?: string | null; limitType?: string | null }

export type Conversion =
  | { ok: true; nominalValue: string | null; tolerancePlus: string | null; toleranceMinus: string | null; unit: LengthUnit }
  | { ok: false; reason: string }

export const unitOf = (u: string | null | undefined): LengthUnit | 'other' => {
  const t = (u ?? 'mm').trim().toLowerCase()
  if (t === '' || t === 'mm') return 'mm'
  if (['in', 'inch', 'inches', '"'].includes(t)) return 'inch'
  return 'other'
}

const num = (v: string | null | undefined) => {
  const t = (v ?? '').toString().trim().replace(',', '.')
  if (!t || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return null
  return parseFloat(t)
}

/** Rounded and without trailing zeros: 6.3500 → "6.35" */
const fmt = (v: number, dp: number) => {
  const s = (Math.round(v * 10 ** dp) / 10 ** dp).toFixed(dp)
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s
}
const signed = (v: number, dp: number, neg: boolean) => {
  const s = fmt(Math.abs(v), dp)
  return Number(s) === 0 ? (neg ? '-0' : '+0') : `${v < 0 || (neg && v <= 0) ? '-' : '+'}${s}`
}

/** One dimension in the other unit; refused (reason) when it is not a length or a value is not a plain number. */
export function convertRow(d: Row, to: LengthUnit): Conversion {
  const type = (d.dimensionType ?? '').toUpperCase()
  if (type === 'ANGLE') return { ok: false, reason: 'angle — stays in degrees' }
  if (type === 'THREAD') return { ok: false, reason: 'thread — the size is a designation' }
  if (type === 'SURFACE_FINISH' || type === 'ROUGHNESS') return { ok: false, reason: 'surface finish' }
  const from = unitOf(d.unit)
  if (from === 'other') return { ok: false, reason: `unit "${d.unit}"` }
  if (from === to) return { ok: false, reason: `already in ${to}` }
  const f = to === 'mm' ? 25.4 : 1 / 25.4
  // Sizes: 3 decimals in mm, 4 in inch; tolerances one more
  const dp = to === 'mm' ? 3 : 4

  let nominal = num(d.nominalValue)
  let plus = num(d.tolerancePlus)
  let minus = num(d.toleranceMinus)
  // Given as limits only (Ø4.804-4.808): the middle ± half the band
  if (nominal == null) {
    const up = num(d.upperLimit), low = num(d.lowerLimit)
    if (up != null && low != null && d.limitType !== 'MIN' && d.limitType !== 'MAX') {
      nominal = (up + low) / 2
      plus = (up - low) / 2
      minus = -(up - low) / 2
    }
  }
  if (nominal == null) return { ok: false, reason: d.nominalValue ? `"${d.nominalValue}" is not a number` : 'no size' }
  // Tolerance from the drawing's general / default tolerance (no ± on the row, only the limits it gave): kept as
  // a ± of its own, else the default — written in the old unit — would be applied to the converted size
  if (plus == null && minus == null && d.limitType !== 'MIN' && d.limitType !== 'MAX' && d.limitType !== 'REF') {
    const up = num(d.upperLimit), low = num(d.lowerLimit)
    if (up != null && low != null && (up !== nominal || low !== nominal)) { plus = up - nominal; minus = low - nominal }
  }
  if ((d.tolerancePlus && plus == null) || (d.toleranceMinus && minus == null)) return { ok: false, reason: 'tolerance is not a number' }
  return {
    ok: true,
    nominalValue: fmt(nominal * f, dp),
    tolerancePlus: plus == null ? null : signed(plus * f, dp + 1, false),
    toleranceMinus: minus == null ? null : signed(minus * f, dp + 1, true),
    unit: to,
  }
}

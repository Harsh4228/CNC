// SPC / capability (feature #20), the arithmetic only — no database (tests/spc.test.ts).
//
// Measurements of one dimension in time order are cut into subgroups of n (default 5, as most customer PPAP
// manuals ask). With n ≥ 2: X̄–R chart, σ within = R̄ / d2. With n = 1: individuals / moving-range chart,
// σ within = MR̄ / 1.128. σ overall = sample standard deviation of all readings.
//   Cp  = (USL − LSL) / 6σw          Cpk = min(USL − x̄, x̄ − LSL) / 3σw
//   Pp  = (USL − LSL) / 6σo          Ppk = min(USL − x̄, x̄ − LSL) / 3σo
// A one-sided limit (min / max only) gives Cpk / Ppk from that side; Cp / Pp need both.
// Constants: AIAG SPC manual, 2nd edition.

const D2: Record<number, number> = { 2: 1.128, 3: 1.693, 4: 2.059, 5: 2.326, 6: 2.534, 7: 2.704, 8: 2.847, 9: 2.970, 10: 3.078 }
const A2: Record<number, number> = { 2: 1.880, 3: 1.023, 4: 0.729, 5: 0.577, 6: 0.483, 7: 0.419, 8: 0.373, 9: 0.337, 10: 0.308 }
const D3: Record<number, number> = { 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0.076, 8: 0.136, 9: 0.184, 10: 0.223 }
const D4: Record<number, number> = { 2: 3.267, 3: 2.574, 4: 2.282, 5: 2.114, 6: 2.004, 7: 1.924, 8: 1.864, 9: 1.816, 10: 1.777 }

export const MIN_READINGS = 5
/** Common customer requirement for a stable, capable process (PPAP: Ppk ≥ 1.67 initial, Cpk ≥ 1.33 ongoing) */
export const CPK_TARGET = 1.33

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length
const round = (n: number | null, d = 4) => (n === null || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d)
const stdev = (xs: number[]) => {
  if (xs.length < 2) return 0
  const m = mean(xs)
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1))
}

export interface SpcPoint { index: number; value: number; range: number | null; outOfControl: boolean }

export interface SpcResult {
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
  /** Centre line and limits of the means / individuals chart, and of the range / moving-range chart */
  limits: { center: number; ucl: number; lcl: number; rCenter: number; rUcl: number; rLcl: number } | null
  points: SpcPoint[]
  outOfSpec: number
  /** Not enough readings for capability (fewer than MIN_READINGS) */
  tooFew: boolean
  verdict: 'CAPABLE' | 'NOT_CAPABLE' | 'TOO_FEW' | 'NO_LIMITS'
}

/** Capability and control-chart data for one dimension. `values` in measuring order. */
export const spcFor = (values: number[], lsl: number | null, usl: number | null, subgroupSize = 5): SpcResult => {
  const xs = values.filter(Number.isFinite)
  const n = xs.length >= subgroupSize * 2 && subgroupSize >= 2 ? Math.min(10, subgroupSize) : 1
  const outOfSpec = xs.filter(x => (usl !== null && x > usl) || (lsl !== null && x < lsl)).length
  const base = {
    count: xs.length, subgroupSize: n, chart: (n === 1 ? 'I_MR' : 'XBAR_R') as SpcResult['chart'],
    mean: xs.length ? round(mean(xs)) : null, min: xs.length ? Math.min(...xs) : null, max: xs.length ? Math.max(...xs) : null, outOfSpec,
  }
  if (xs.length < MIN_READINGS) {
    return { ...base, sigmaWithin: null, sigmaOverall: null, cp: null, cpk: null, pp: null, ppk: null, limits: null, points: xs.map((v, i) => ({ index: i + 1, value: v, range: null, outOfControl: false })), tooFew: true, verdict: 'TOO_FEW' }
  }

  let points: SpcPoint[]
  let sigmaWithin: number
  let limits: NonNullable<SpcResult['limits']>
  const xbar = mean(xs)
  if (n === 1) {
    const mr = xs.slice(1).map((x, i) => Math.abs(x - xs[i]))
    const mrBar = mean(mr)
    sigmaWithin = mrBar / D2[2]
    limits = { center: xbar, ucl: xbar + 2.66 * mrBar, lcl: xbar - 2.66 * mrBar, rCenter: mrBar, rUcl: 3.267 * mrBar, rLcl: 0 }
    points = xs.map((v, i) => ({ index: i + 1, value: v, range: i === 0 ? null : mr[i - 1], outOfControl: false }))
  } else {
    const groups: number[][] = []
    for (let i = 0; i + n <= xs.length; i += n) groups.push(xs.slice(i, i + n))
    const means = groups.map(mean)
    const ranges = groups.map(g => Math.max(...g) - Math.min(...g))
    const grand = mean(means)
    const rBar = mean(ranges)
    sigmaWithin = rBar / D2[n]
    limits = { center: grand, ucl: grand + A2[n] * rBar, lcl: grand - A2[n] * rBar, rCenter: rBar, rUcl: D4[n] * rBar, rLcl: D3[n] * rBar }
    points = means.map((v, i) => ({ index: i + 1, value: v, range: ranges[i], outOfControl: false }))
  }
  for (const p of points) {
    p.outOfControl = p.value > limits.ucl || p.value < limits.lcl || (p.range !== null && (p.range > limits.rUcl || p.range < limits.rLcl))
  }
  const sigmaOverall = stdev(xs)
  const capability = (sigma: number) => {
    if (sigma <= 0) return { c: null, ck: null }
    const upper = usl !== null ? (usl - xbar) / (3 * sigma) : null
    const lower = lsl !== null ? (xbar - lsl) / (3 * sigma) : null
    const ck = upper !== null && lower !== null ? Math.min(upper, lower) : upper ?? lower
    const c = usl !== null && lsl !== null ? (usl - lsl) / (6 * sigma) : null
    return { c, ck }
  }
  const w = capability(sigmaWithin)
  const o = capability(sigmaOverall)
  const verdict: SpcResult['verdict'] = usl === null && lsl === null ? 'NO_LIMITS' : (w.ck ?? -1) >= CPK_TARGET ? 'CAPABLE' : 'NOT_CAPABLE'
  return {
    ...base,
    sigmaWithin: round(sigmaWithin, 6), sigmaOverall: round(sigmaOverall, 6),
    cp: round(w.c, 2), cpk: round(w.ck, 2), pp: round(o.c, 2), ppk: round(o.ck, 2),
    limits: {
      center: round(limits.center)!, ucl: round(limits.ucl)!, lcl: round(limits.lcl)!,
      rCenter: round(limits.rCenter)!, rUcl: round(limits.rUcl)!, rLcl: round(limits.rLcl)!,
    },
    points: points.map(p => ({ ...p, value: round(p.value)!, range: round(p.range) })),
    tooFew: false,
    verdict,
  }
}

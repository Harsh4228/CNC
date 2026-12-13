// Measuring instrument, one dimension, the whole drawing.
import { type DefaultTolerances, type GaugeRow, type LimitType, type RawDimension, type ResolvedDimension, type SizeTable, type ToleranceSource, colKey, decimals, fmt, generalStandardName, iso2768, iso2768Angle, iso2768Class, isoFit, parseTolerance, signed, sizeKey, titleBlockTolerance, toNum, threadKey, sameThread, isInternalThread } from './tolerances'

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
    // The class tells which side: 2B / 6H internal (plug), 2A / 6g external (ring)
    case 'THREAD': return internal || isInternalThread(d.dimensionName) ? `Thread plug gauge ${d.dimensionName} (GO/NO-GO)` : `Thread ring gauge ${d.dimensionName} (GO/NO-GO)`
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
  // A thread gauge fits one thread only: the designation must be the same (never the plug of another size)
  const thread = /THREAD/i.test(instrument) ? threadKey(instrument) : null
  if (/THREAD/i.test(instrument) && !thread) return null
  const candidates = gauges.filter(g => {
    const label = `${g.gaugeType ?? ''} ${g.name}`
    if (!kinds.some(k => k.test(label))) return false
    if (thread) return sameThread(threadKey(g.name), thread)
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
  // The first number of the callout, a leading decimal point kept (inch: "R.06" → ".06", "6X Ø.250" → ".250")
  // A row saved without a name is called "Balloon 12": that 12 is its number, not a size
  const printed = /^\s*balloon\b/i.test(d.dimensionName) ? null : d.dimensionName.replace(/,/g, '.').replace(/^\s*\d+\s*[xX×]\s+/, '').match(/(\d*\.\d+|\d+)/)?.[1] ?? null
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

  // Instruments and gauge ranges are in mm: an inch drawing's sizes are converted for choosing them
  const toMm = /^(in|inch|inches|")$/i.test((d.unit ?? '').trim()) && dimensionType !== 'ANGLE' ? 25.4 : 1
  const sizeMm = (() => {
    const v = nominal ?? (upper != null && lower != null ? (upper + lower) / 2 : null)
    return v == null ? null : v * toMm
  })()
  const ruled = suggestInstrument({ dimensionType, dimensionName: d.dimensionName, gdtSymbol: d.gdtSymbol, featureKind, limitType, fitClass, nominal: sizeMm, band: band == null ? null : band * toMm, surfaceFinishRa: d.surfaceFinishRa })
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
    gaugeId: matchGauge(instrument, sizeMm, ctx.gauges),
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

/**
 * Limits printed one above the other ("6.9980" over "6.9955") are one dimension, but a reading can return them as
 * two rows, each then given a general / default tolerance it does not have. Two neighbouring rows that are bare
 * sizes with the same 3+ decimals, a hair apart and without a printed tolerance get the pair's limits, and a
 * warning says to keep one of them.
 */
export function stackedLimits(dims: ResolvedDimension[], warnings: string[]) {
  const bare = (d: ResolvedDimension) => d.dimensionName.trim().match(/^[Ø⌀∅]?\s*(\d*\.\d{3,})$/)?.[1] ?? null
  const unprinted = (d: ResolvedDimension) => d.toleranceSource !== 'DRAWING' && d.toleranceSource !== 'ISO286'
  for (let i = 0; i + 1 < dims.length; i++) {
    const a = dims[i], b = dims[i + 1]
    const va = bare(a), vb = bare(b)
    if (!va || !vb || decimals(va) !== decimals(vb) || a.dimensionType !== b.dimensionType || !unprinted(a) || !unprinted(b)) continue
    const x = +va, y = +vb
    if (x === y || Math.abs(x - y) > 0.005 * Math.max(x, y)) continue
    const hi = Math.max(x, y), lo = Math.min(x, y), dec = decimals(va)
    for (const d of [a, b]) {
      const n = toNum(d.nominalValue) ?? +bare(d)!
      d.limitType = 'BILATERAL'
      d.toleranceSource = 'DRAWING'
      d.toleranceText = `${fmt(hi, dec)}/${fmt(lo, dec)} (stacked limits)`
      d.upperLimit = fmt(hi, dec)
      d.lowerLimit = fmt(lo, dec)
      d.tolerancePlus = signed(hi - n, dec)
      d.toleranceMinus = signed(lo - n, dec)
      d.isCritical = d.isCritical || hi - lo <= 0.02 + 1e-9
    }
    warnings.push(`${a.balloonNo ? `Balloons ${a.balloonNo} and ${b.balloonNo}` : `${a.dimensionName} and ${b.dimensionName}`}: ${fmt(hi, dec)} over ${fmt(lo, dec)} look like ONE size printed as upper / lower limits — both rows now carry ${fmt(lo, dec)}…${fmt(hi, dec)}; keep one and delete the other.`)
    i++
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
  stackedLimits(dims, warnings)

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

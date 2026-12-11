// Cutting bars into pieces — the pure rules (no database), shared by the plan screen and the cut itself.
//
//   pieces per bar = floor((bar length − end loss) ÷ cut length)       cut length = finished + facing + parting width
//   leftover       = bar length − pieces × cut length                  kept as a remnant or scrapped (the cutter decides)
//
// Lengths are in mm, weights in kg. A lot of bars has one length per bar; its weight per mm comes from the lot itself
// (kg received ÷ bars ÷ length) so the actual invoiced weight is what stock follows, not a table value.

export const round3 = (v: number) => Math.round(v * 1000) / 1000
const round1 = (v: number) => Math.round(v * 10) / 10

/** Weight per metre of a section in steel (7.85 kg/dm³); other metals: type the weight per metre on the material. */
export const kgPerMeterOf = (shape: string | null | undefined, sizeMm: number | null | undefined): number | null => {
  if (!shape || !sizeMm || !(sizeMm > 0)) return null
  const d2 = sizeMm * sizeMm
  switch (shape.toUpperCase()) {
    case 'ROUND': return round3(d2 * 0.00617)
    case 'HEX': return round3(d2 * 0.0068)
    case 'SQUARE': return round3(d2 * 0.00785)
    default: return null
  }
}

/** Whole pieces one bar gives; 0 when the cut length does not fit. */
export const piecesPerBar = (barLengthMm: number, cutLengthMm: number, endLossMm = 0): number => {
  if (!(barLengthMm > 0) || !(cutLengthMm > 0)) return 0
  return Math.max(0, Math.floor((barLengthMm - Math.max(0, endLossMm) + 1e-9) / cutLengthMm))
}

/** What is left of one bar after `pieces` cuts. */
export const leftoverMm = (barLengthMm: number, cutLengthMm: number, pieces: number): number =>
  round1(barLengthMm - pieces * cutLengthMm)

/** kg of a length of a lot's bar (its own weight per mm). */
export const kgOfLength = (lengthMm: number, barLengthMm: number, kgPerBar: number): number =>
  barLengthMm > 0 ? round3((lengthMm / barLengthMm) * kgPerBar) : 0

/** What the cutter is offered for a leftover: keep it when it is at least the material's minimum length. */
export const suggestedDecision = (leftover: number, minRemnantMm: number | null | undefined): 'REUSE' | 'SCRAP' | 'NONE' => {
  if (leftover <= 0.05) return 'NONE'
  return minRemnantMm && minRemnantMm > 0 && leftover >= minRemnantMm ? 'REUSE' : 'SCRAP'
}

export interface CutGroupInput { bars: number; piecesPerBar: number; decision: 'REUSE' | 'SCRAP' }

export interface CutGroupResult {
  bars: number
  piecesPerBar: number
  leftoverMm: number
  leftoverKg: number
  decision: 'REUSE' | 'SCRAP' | 'NONE'
}

export interface CutResult {
  groups: CutGroupResult[]
  barsUsed: number
  piecesCut: number
  usedKg: number
  remnantKg: number
  scrapKg: number
}

/**
 * Works out one cut: for every group the leftover per bar (length and weight), and the totals. Throws a plain Error
 * (the caller turns it into a 400) when pieces do not fit the bar.
 */
export const workOutCut = (
  groups: CutGroupInput[], bar: { lengthMm: number; kgPerBar: number }, cutLengthMm: number,
): CutResult => {
  if (!groups.length) throw new Error('Say how many bars were cut')
  const out: CutGroupResult[] = []
  let barsUsed = 0, piecesCut = 0, remnantKg = 0, scrapKg = 0
  for (const g of groups) {
    if (!Number.isInteger(g.bars) || g.bars < 1) throw new Error('Bars must be a whole number, 1 or more')
    if (!Number.isInteger(g.piecesPerBar) || g.piecesPerBar < 0) throw new Error('Pieces per bar must be a whole number')
    const left = leftoverMm(bar.lengthMm, cutLengthMm, g.piecesPerBar)
    if (left < -0.05) throw new Error(`${g.piecesPerBar} pieces of ${cutLengthMm} mm do not fit in a ${bar.lengthMm} mm bar`)
    const decision = left <= 0.05 ? 'NONE' as const : g.decision
    const kgEach = kgOfLength(Math.max(0, left), bar.lengthMm, bar.kgPerBar)
    out.push({ bars: g.bars, piecesPerBar: g.piecesPerBar, leftoverMm: Math.max(0, left), leftoverKg: kgEach, decision })
    barsUsed += g.bars
    piecesCut += g.bars * g.piecesPerBar
    if (decision === 'REUSE') remnantKg += kgEach * g.bars
    else if (decision === 'SCRAP') scrapKg += kgEach * g.bars
  }
  return {
    groups: out, barsUsed, piecesCut,
    usedKg: round3(barsUsed * bar.kgPerBar), remnantKg: round3(remnantKg), scrapKg: round3(scrapKg),
  }
}

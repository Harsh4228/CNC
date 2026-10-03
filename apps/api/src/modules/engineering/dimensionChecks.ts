// Checks on a drawing revision's dimension list. AI / text reading of drawings is never 100% right, so the
// list is a draft until a person verifies every row; these checks point at what is most likely wrong.
// Pure function — no DB access.

export interface DimensionForCheck {
  id: string
  balloonNo: string | null
  nominalValue: string | null
  toleranceText: string | null
  fitClass: string | null
  limitType: string | null
  upperLimit: string | null
  lowerLimit: string | null
  gdtSymbol: string | null
  isCritical: boolean
  measuringInstrument: string | null
  gaugeId: string | null
  verifiedAt: Date | null
}

export interface DimensionChecks {
  total: number
  verified: number
  unverified: number
  /** Balloon count printed / read from the drawing, when known */
  expectedBalloons: number | null
  foundBalloons: number
  /** Numbered balloons with a gap, e.g. 1, 2, 4 → [3] */
  missingBalloons: string[]
  /** Size-table drawings: balloons that belong to other sizes only (not missing — not used for this item) */
  otherSizeBalloons: string[]
  duplicateBalloons: string[]
  /** Rows with a value but no tolerance / fit / limits (and not a reference or basic dimension) */
  noTolerance: { id: string; balloonNo: string | null }[]
  /** Critical rows without an instrument or gauge */
  criticalWithoutInstrument: { id: string; balloonNo: string | null }[]
  /** Blocks approving the revision and planning the routing */
  readyForApproval: boolean
  messages: string[]
}

const label = (b: string | null) => (b ? `#${b}` : 'a row without balloon')

export const checkDimensions = (dims: DimensionForCheck[], expectedBalloons: number | null, otherSizeBalloons: string[] = []): DimensionChecks => {
  const balloons = dims.map(d => d.balloonNo?.trim()).filter((b): b is string => !!b)
  const seen = new Map<string, number>()
  balloons.forEach(b => seen.set(b, (seen.get(b) ?? 0) + 1))
  // Identical callouts are often split into rows with the same balloon (e.g. 4X); only flag exact duplicates of
  // the same value, not every repeat — here: a balloon used by more than one row with the same nominal
  const duplicateBalloons = [...seen.entries()]
    .filter(([b, n]) => n > 1 && new Set(dims.filter(d => d.balloonNo?.trim() === b).map(d => d.nominalValue)).size < n)
    .map(([b]) => b)

  const numbers = [...seen.keys()].map(b => Number(b)).filter(n => Number.isInteger(n) && n > 0)
  const max = Math.max(0, ...numbers, expectedBalloons ?? 0)
  const have = new Set(numbers)
  const otherSize = new Set(otherSizeBalloons)
  const missingBalloons = numbers.length
    ? Array.from({ length: max }, (_, i) => i + 1).filter(n => !have.has(n) && !otherSize.has(String(n))).map(String)
    : []
  // Balloons of other sizes are not expected on this item
  const expectedHere = expectedBalloons ? expectedBalloons - otherSize.size : null

  const noTolerance = dims
    .filter(d => d.nominalValue && !['REF', 'BASIC'].includes(d.limitType ?? '') && !d.gdtSymbol
      && !d.toleranceText && !d.fitClass && !d.upperLimit && !d.lowerLimit)
    .map(d => ({ id: d.id, balloonNo: d.balloonNo }))
  const criticalWithoutInstrument = dims
    .filter(d => d.isCritical && !d.measuringInstrument && !d.gaugeId)
    .map(d => ({ id: d.id, balloonNo: d.balloonNo }))

  const verified = dims.filter(d => d.verifiedAt).length
  const unverified = dims.length - verified
  const messages: string[] = []
  if (expectedHere && seen.size !== expectedHere) {
    messages.push(otherSize.size
      ? `${expectedHere} balloons apply to this size, the list has ${seen.size}`
      : `The drawing has ${expectedHere} balloons, the list has ${seen.size}`)
  }
  if (otherSize.size) messages.push(`For other sizes only (not used on this item): ${[...otherSize].map(b => `#${b}`).join(', ')}`)
  if (missingBalloons.length) messages.push(`Missing balloon${missingBalloons.length > 1 ? 's' : ''}: ${missingBalloons.map(b => `#${b}`).join(', ')}`)
  if (duplicateBalloons.length) messages.push(`Same balloon twice: ${duplicateBalloons.map(b => `#${b}`).join(', ')}`)
  if (noTolerance.length) messages.push(`No tolerance on ${noTolerance.map(d => label(d.balloonNo)).join(', ')}`)
  if (criticalWithoutInstrument.length) messages.push(`Critical without instrument: ${criticalWithoutInstrument.map(d => label(d.balloonNo)).join(', ')}`)
  if (unverified) messages.push(`${unverified} of ${dims.length} dimension${dims.length > 1 ? 's' : ''} not verified yet`)

  const checks: DimensionChecks = {
    total: dims.length,
    verified,
    unverified,
    expectedBalloons,
    foundBalloons: seen.size,
    missingBalloons,
    otherSizeBalloons: [...otherSize],
    duplicateBalloons,
    noTolerance,
    criticalWithoutInstrument,
    readyForApproval: dims.length > 0 && unverified === 0,
    messages,
  }
  return checks
}

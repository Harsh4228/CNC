// Rules of customer returns (Dispatch → Customer returns). Pure: no database.
//
// - A dispatched line can come back at most once in total: returned so far + this return ≤ dispatched.
// - Deciding a line splits every received piece into exactly one of: good (back to stock), rework (held), scrap.
// - Commercially, up to all received pieces may be replaced (the order line re-opens for them); the others can be
//   credited. Replaced + credited can never be more than received, so a piece is never both replaced and credited.

const EPS = 1e-9
export const round3 = (v: number) => Math.round(v * 1000) / 1000

/** Message when this return would bring back more than was dispatched on the line, else null */
export const returnQtyProblem = (qty: number, dispatched: number, alreadyReturned: number, label: string): string | null => {
  if (qty <= 0) return `${label}: quantity must be more than 0`
  const left = round3(dispatched - alreadyReturned)
  if (qty > left + EPS) return `${label}: only ${Math.max(0, left)} of the ${dispatched} dispatched can still come back`
  return null
}

export interface Decision { okQty: number; reworkQty: number; scrapQty: number; replaceQty: number }

/** Message when a decision does not account for every received piece exactly once, else null */
export const decisionProblem = (received: number, d: Decision, label: string): string | null => {
  if ([d.okQty, d.reworkQty, d.scrapQty, d.replaceQty].some(v => v < 0)) return `${label}: quantities cannot be negative`
  const split = round3(d.okQty + d.reworkQty + d.scrapQty)
  if (Math.abs(split - received) > EPS) {
    return `${label}: good + rework + scrap must add up to the ${received} received (now ${split})`
  }
  if (d.replaceQty > received + EPS) return `${label}: cannot replace more than the ${received} received`
  return null
}

/** Pieces of a return line that can still be credited: received − replaced − already credited */
export const creditablePieces = (received: number, replaced: number, credited: number) =>
  round3(Math.max(0, received - replaced - credited))

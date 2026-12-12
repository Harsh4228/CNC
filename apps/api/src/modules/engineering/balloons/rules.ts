// Ballooning — the pure rules. Positions are fractions of a page (0..1, from the top left).
//
//   order    : page by page, clockwise starting with the top left (the way an inspector walks round a drawing)
//   numbering: numbers already printed on the drawing are kept; the others continue from the highest one
//   locating : on a CAD PDF the callout is found in the text layer (exact); the position the reader gave picks
//              between several matches

export interface Point { page: number; x: number; y: number }

/**
 * Clockwise angle round the middle of the page, starting at 9 o'clock — so everything in the top-left quarter
 * comes first (a start on the corner diagonal would send a callout just left of it to the very end).
 */
export const clockwiseAngle = (x: number, y: number): number => {
  const fromTop = Math.atan2(x - 0.5, 0.5 - y)          // 0 = straight up, grows clockwise
  return (fromTop + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI)
}

/** Sort positions in balloon order; items with no position go last, in the order they came. */
export const inBalloonOrder = <T extends { pos: Point | null }>(rows: T[]): T[] =>
  [...rows].sort((a, b) => {
    if (!a.pos || !b.pos) return a.pos ? -1 : b.pos ? 1 : 0
    return a.pos.page - b.pos.page || clockwiseAngle(a.pos.x, a.pos.y) - clockwiseAngle(b.pos.x, b.pos.y)
  })

/**
 * The balloon number of every row, keyed by id. renumber = true numbers everything 1..N in order; otherwise rows
 * that already have a number keep it and the rest continue after the highest.
 */
export const numberBalloons = (rows: { id: string; balloonNo: string | null; pos: Point | null }[], renumber = false): Map<string, string> => {
  const out = new Map<string, string>()
  let next = renumber ? 0 : Math.max(0, ...rows.map(r => parseInt(r.balloonNo ?? '', 10) || 0))
  for (const r of inBalloonOrder(rows)) {
    if (!renumber && r.balloonNo?.trim()) { out.set(r.id, r.balloonNo.trim()); continue }
    out.set(r.id, String(++next))
  }
  return out
}

const numberOf = (s: string | null | undefined) => /^\s*\d+\s*$/.test(s ?? '') ? Number(s) : null

/**
 * A person typed new numbers for some rows (changes: id → number). When a typed number is already used by another
 * row, the others move along the existing numbers in their present order, so typing 3 on balloon 8 makes the old
 * 3…7 become 4…8. Labels that are not plain numbers ("3A") are left alone. Returns only the rows that change.
 */
export const renumberAround = (rows: { id: string; balloonNo: string | null }[], changes: Map<string, string>): Map<string, string> => {
  const out = new Map(changes)
  const targets = [...changes.values()].map(numberOf).filter((n): n is number => n !== null)
  const others = rows.filter(r => !changes.has(r.id) && numberOf(r.balloonNo) !== null)
    .sort((a, b) => numberOf(a.balloonNo)! - numberOf(b.balloonNo)!)
  if (!others.some(r => targets.includes(numberOf(r.balloonNo)!))) return out

  const pool = rows.map(r => numberOf(r.balloonNo)).filter((n): n is number => n !== null).sort((a, b) => a - b)
  for (const t of targets) {
    const at = pool.indexOf(t)
    if (at >= 0) pool.splice(at, 1)
  }
  let top = Math.max(0, ...pool, ...targets)
  while (pool.length < others.length) pool.push(++top)
  others.forEach((r, i) => { if (numberOf(r.balloonNo) !== pool[i]) out.set(r.id, String(pool[i])) })
  return out
}

/** Where the circle starts: just above and left of the callout, not on another circle, inside the page. */
export const balloonSpot = (anchor: { x: number; y: number }, taken: { x: number; y: number }[] = []): { x: number; y: number } => {
  const clamp = (v: number) => Math.min(0.985, Math.max(0.015, v))
  const offsets = [[-0.028, -0.032], [0.028, -0.032], [-0.028, 0.032], [0.028, 0.032], [0, -0.06], [-0.055, 0], [0.055, 0], [0, 0.06]]
  for (const [dx, dy] of offsets) {
    const p = { x: clamp(anchor.x + dx), y: clamp(anchor.y + dy) }
    if (!taken.some(t => Math.abs(t.x - p.x) < 0.024 && Math.abs(t.y - p.y) < 0.03)) return p
  }
  return { x: clamp(anchor.x - 0.028), y: clamp(anchor.y - 0.032) }
}

// ── Finding a callout in the text layer ──────────────────────────────────────

export interface TextItem { page: number; text: string; x: number; y: number }

const clean = (s: string) => s.toUpperCase().replace(/[⌀∅Φ]/g, 'Ø').replace(/\s+/g, '').replace(/,/g, '.')
const numbersIn = (s: string) => (clean(s).match(/\d*\.?\d+/g) ?? []).map(Number)

/**
 * The text item that is this dimension's callout: the printed callout itself, else the item showing its value.
 * near (the reader's estimate) picks between several; used items are not given twice.
 */
export const findCallout = (
  items: TextItem[], dim: { dimensionName: string; nominalValue?: string | null; toleranceText?: string | null; tableColumn?: string | null },
  near: Point | null, used: Set<TextItem>,
): TextItem | null => {
  const name = clean(dim.dimensionName)
  const column = dim.tableColumn ? clean(dim.tableColumn) : null
  const value = dim.nominalValue ? numbersIn(dim.nominalValue)[0] : undefined
  let best: TextItem | null = null
  let bestScore = 0
  for (const item of items) {
    if (used.has(item)) continue
    const t = clean(item.text)
    if (!t) continue
    let score = 0
    if (t === name) score = 100
    else if (column && t === column) score = 80
    else if (value !== undefined && numbersIn(t).includes(value)) {
      // The value alone or with its prefix (Ø25, R2); a long line that merely contains the number scores less
      score = t.length <= name.length + 4 ? 60 : 25
      if (dim.toleranceText && t.includes(clean(dim.toleranceText))) score += 15
    } else if (name.length >= 3 && t.includes(name)) score = 50
    if (!score) continue
    if (near) score -= item.page !== near.page ? 30 : Math.min(40, Math.hypot(item.x - near.x, item.y - near.y) * 100)
    if (score > bestScore) { best = item; bestScore = score }
  }
  return best
}

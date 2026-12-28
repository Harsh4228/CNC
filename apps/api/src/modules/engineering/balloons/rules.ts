// Ballooning — the pure rules. Positions are fractions of a page (0..1, from the top left).
//
//   order    : page by page, clockwise starting with the top left (the way an inspector walks round a drawing)
//   numbering: numbers already printed on the drawing are kept; the others continue from the highest one
//   printed  : a drawing that already has balloons keeps them — ours go exactly on the printed ones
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

// ── Balloons already printed on the drawing ──────────────────────────────────

/**
 * Where each balloon number is printed, on a drawing that came already ballooned (SolidWorks Inspection, …):
 * whole numbers of one text size, inside the border (not the zone letters), that run 1..N with few gaps or
 * repeats. Empty when the drawing has no such run.
 */
export const printedBalloons = (items: TextItem[]): Map<string, TextItem> => {
  const sizes = new Map<number, TextItem[]>()
  for (const i of items) {
    if (!/^\d{1,3}$/.test(i.text.trim()) || i.x < 0.02 || i.x > 0.98 || i.y < 0.025 || i.y > 0.975) continue
    const size = Math.round((i.h ?? 0) * 2)
    sizes.set(size, [...(sizes.get(size) ?? []), i])
  }
  let best = new Map<string, TextItem>()
  for (const group of sizes.values()) {
    const found = new Map<string, TextItem>()
    for (const i of group) {
      const no = String(Number(i.text))
      if (no !== '0' && !found.has(no)) found.set(no, i)
    }
    const top = Math.max(0, ...[...found.keys()].map(Number))
    const isRun = found.size >= 5 && found.size >= top * 0.8 && group.length <= found.size * 1.1
    if (isRun && found.size > best.size) best = found
  }
  return best
}

/** The text a printed balloon stands beside: the dimension's own callout when it is close, else the nearest. */
export const calloutBeside = (
  items: TextItem[], balloon: TextItem, dim: Parameters<typeof findCallout>[1], used: Set<TextItem>,
): TextItem | null => {
  const near = items.filter(i => i.page === balloon.page && Math.abs(i.x - balloon.x) < 0.07 && Math.abs(i.y - balloon.y) < 0.035)
  const far = (i: TextItem) => Math.hypot(i.x - balloon.x, i.y - balloon.y)
  return findCallout(near, dim, balloon, used) ?? near.filter(i => !used.has(i)).sort((a, b) => far(a) - far(b))[0] ?? null
}

// ── Finding a callout in the text layer ──────────────────────────────────────

export interface TextItem {
  page: number; text: string; x: number; y: number; h?: number
  /** A piece found on the picture, not in the text layer (its letters are not read), and its height as a share of the page's */
  blob?: boolean; bhf?: number; bwf?: number
}

const clean = (s: string) => s.toUpperCase().replace(/[⌀∅Φ]/g, 'Ø').replace(/\s+/g, '').replace(/,/g, '.')
const numbersIn = (s: string) => (clean(s).match(/\d*\.?\d+/g) ?? []).map(Number)

/**
 * The text item that is this dimension's callout: the printed callout itself, else the item showing its value.
 * near (the reader's estimate) picks between several; used items are not given twice.
 */
type CalloutDim = { dimensionName: string; nominalValue?: string | null; toleranceText?: string | null; tableColumn?: string | null }

/** A match this good or better is the callout itself (its own text, or its value alone); below it is a weak guess. */
export const SURE_CALLOUT = 50

export const findCallout = (items: TextItem[], dim: CalloutDim, near: Point | null, used: Set<TextItem>): TextItem | null =>
  findCalloutScored(items, dim, near, used)?.item ?? null

/** findCallout with how sure the match is (100 = the printed callout itself, below SURE_CALLOUT = a weak guess) */
export const findCalloutScored = (
  items: TextItem[], dim: CalloutDim, near: Point | null, used: Set<TextItem>,
): { item: TextItem; score: number; ties: number } | null => {
  const name = clean(dim.dimensionName)
  const column = dim.tableColumn ? clean(dim.tableColumn) : null
  const value = dim.nominalValue ? numbersIn(dim.nominalValue)[0] : undefined
  let best: TextItem | null = null
  let bestScore = 0
  let strength = 0
  const strengths: number[] = []
  for (const item of items) {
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
    const match = score
    strengths.push(match)           // used ones count too: a value printed ten times stays ambiguous for the last of them
    if (used.has(item)) continue
    if (near) score -= item.page !== near.page ? 30 : Math.min(40, Math.hypot(item.x - near.x, item.y - near.y) * 100)
    if (score > bestScore) { best = item; bestScore = score; strength = match }
  }
  // ties: how many items (used or not) match as well as the best one (several "6"s on a sheet: which is meant is not known)
  return best ? { item: best, score: strength, ties: strengths.filter(s => s === strength).length } : null
}

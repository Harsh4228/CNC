/**
 * Balloon numbering on the screen, before it is saved (the API follows the same rule on the Dimensions tab):
 * giving a balloon a number in use moves the ones in between, removing a balloon closes its gap.
 * Labels that are not plain numbers ("3A") are left alone.
 */
export interface Numbered { key: string; balloonNo: string | null }

const numberOf = (s: string | null) => /^\s*\d+\s*$/.test(s ?? '') ? Number(s) : null

/** Balloon 1 first, rows without a number last. */
export const byNumber = (a: Pick<Numbered, 'balloonNo'>, b: Pick<Numbered, 'balloonNo'>) =>
  Number(!a.balloonNo) - Number(!b.balloonNo) || String(a.balloonNo ?? '').localeCompare(String(b.balloonNo ?? ''), undefined, { numeric: true })

export const nextNumber = (rows: Numbered[]) => String(Math.max(0, ...rows.map(r => numberOf(r.balloonNo) ?? 0)) + 1)

/** The number typed on one row. A number above the last one is brought down to it, so no gap appears. */
export function moveNumber<T extends Numbered>(rows: T[], key: string, typed: string): T[] {
  const label = typed.trim().slice(0, 10)
  const target = numberOf(label)
  if (!label || target === null) return rows.map(r => r.key === key ? { ...r, balloonNo: label || null } : r)

  const numbered = rows.filter(r => r.key !== key && numberOf(r.balloonNo) !== null)
    .sort((a, b) => numberOf(a.balloonNo)! - numberOf(b.balloonNo)!)
  const pool = rows.map(r => numberOf(r.balloonNo)).filter((n): n is number => n !== null).sort((a, b) => a - b)
  // The end of the sequence: the highest number there is (one more for a row that has none yet)
  const own = numberOf(rows.find(r => r.key === key)?.balloonNo ?? null)
  const to = Math.min(Math.max(1, target), (pool.at(-1) ?? 0) + (own === null ? 1 : 0))
  const given = new Map<string, string>([[key, String(to)]])
  if (numbered.some(r => numberOf(r.balloonNo) === to)) {
    const at = pool.indexOf(to)
    if (at >= 0) pool.splice(at, 1)
    let top = Math.max(to, ...pool)
    while (pool.length < numbered.length) pool.push(++top)
    numbered.forEach((r, i) => given.set(r.key, String(pool[i])))
  }
  return rows.map(r => given.has(r.key) ? { ...r, balloonNo: given.get(r.key)! } : r)
}

const onPage = (v: number) => Math.min(0.985, Math.max(0.015, v))

/** How far a circle stands from its dimension: farther for a bigger one, never closer than normal (it would cover it). */
const reach = (size: number) => Math.max(100, size) / 100

/** A click on a dimension: the circle goes just above and left of it, with a line back. */
export const besideClick = (x: number, y: number, size = 100) => ({
  anchorX: x, anchorY: y,
  x: onPage(x - 0.028 * reach(size)), y: onPage(y - 0.032 * reach(size)),
})

/**
 * A new size for a balloon. Above normal size the circle moves away from its dimension in the same proportion (and
 * back again), so a bigger one does not cover the value; a smaller one stays where it is.
 */
export function resized<T extends { x: number | null; y: number | null; anchorX?: number | null; anchorY?: number | null; balloonSize?: number | null }>(row: T, size: number): T {
  const by = reach(size) / reach(row.balloonSize ?? 100)
  if (row.x == null || row.y == null || row.anchorX == null || row.anchorY == null) return { ...row, balloonSize: size }
  return { ...row, balloonSize: size, x: onPage(row.anchorX + (row.x - row.anchorX) * by), y: onPage(row.anchorY + (row.y - row.anchorY) * by) }
}

/** The rows without one; the numbers above it come down, unless another row still has its number. */
export function removeRow<T extends Numbered>(rows: T[], key: string): T[] {
  const gone = numberOf(rows.find(r => r.key === key)?.balloonNo ?? null)
  const rest = rows.filter(r => r.key !== key)
  if (gone === null || rest.some(r => numberOf(r.balloonNo) === gone)) return rest
  return rest.map(r => (numberOf(r.balloonNo) ?? 0) > gone ? { ...r, balloonNo: String(numberOf(r.balloonNo)! - 1) } : r)
}

/** A click or focus that came from a box or a button in a row: the person is editing, the page must not move. */
export const fromControl = (target: EventTarget) => !!(target as Element).closest?.('input, select, textarea, button')

/**
 * Where to scroll the drawing so a point of it (in the drawing's own pixels) comes to the middle;
 * null when it can already be seen, so the drawing does not jump for nothing.
 */
export function panTo(x: number, y: number, view: { left: number; top: number; width: number; height: number }, margin = 40) {
  const seen = x >= view.left + margin && x <= view.left + view.width - margin && y >= view.top + margin && y <= view.top + view.height - margin
  return seen ? null : { left: Math.max(0, x - view.width / 2), top: Math.max(0, y - view.height / 2) }
}

/** How a balloon looks when nothing was chosen, and the choices offered (any other colour can be picked too). */
export const BALLOON_COLOR = '#dc2626'
export const BALLOON_SIZE = 100
/** The steps of − and +, in percent. Dense drawings need very small ones. */
export const BALLOON_SIZES = [20, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300]
export const sizeStep = (now: number, way: 1 | -1) =>
  (way > 0 ? BALLOON_SIZES.find(s => s > now) : [...BALLOON_SIZES].reverse().find(s => s < now)) ?? now
export const BALLOON_COLORS = [
  { name: 'Red', value: BALLOON_COLOR }, { name: 'Blue', value: '#2563eb' }, { name: 'Green', value: '#15803d' },
  { name: 'Orange', value: '#c2410c' }, { name: 'Purple', value: '#7e22ce' }, { name: 'Black', value: '#111827' },
]
export interface BalloonStyle { balloonColor?: string | null; balloonSize?: number | null }

/** The colour and size most balloons have: what a new one gets, and what "all balloons" shows. */
export function commonStyle(rows: BalloonStyle[]): { balloonColor: string; balloonSize: number } {
  const count = new Map<string, number>()
  let best = { balloonColor: BALLOON_COLOR, balloonSize: BALLOON_SIZE }
  let most = 0
  for (const r of rows) {
    const style = { balloonColor: r.balloonColor ?? BALLOON_COLOR, balloonSize: r.balloonSize ?? BALLOON_SIZE }
    const key = `${style.balloonColor}|${style.balloonSize}`
    const n = (count.get(key) ?? 0) + 1
    count.set(key, n)
    if (n > most) { most = n; best = style }
  }
  return best
}

export const clampZoom = (z: number) => Math.min(8, Math.max(0.5, z))

/** The room a dimension's text takes round its anchor, as shares of the page's width (half width, half height). */
export const TEXT_BOX = { x: 0.022, y: 0.012 }

/**
 * Where the line from a balloon to its dimension ends: at the edge of the text's room, so it does not cross the
 * value. null = the balloon is already there, no line. Points are fractions of the page; aspect = width / height.
 */
export function leaderEnd(balloon: { x: number; y: number }, anchor: { x: number; y: number }, aspect: number, box = TEXT_BOX) {
  const dx = balloon.x - anchor.x
  const dy = balloon.y - anchor.y
  const t = Math.min(dx ? box.x / Math.abs(dx) : Infinity, dy ? box.y * aspect / Math.abs(dy) : Infinity)
  return t >= 1 ? null : { x: anchor.x + dx * t, y: anchor.y + dy * t }
}

/** The circle goes along when the place of its dimension is moved, and stays on the page. */
export function movedWith(balloon: { x: number; y: number }, from: { x: number; y: number }, to: { x: number; y: number }) {
  return { x: onPage(balloon.x + to.x - from.x), y: onPage(balloon.y + to.y - from.y) }
}

/** The mark round a dimension's value when nobody stretched it (a circle), as a share of the page's width. */
export const MARK_SIZE = 0.048

/** The mark stretched to a corner held at (dx, dy) from its middle, both measured in page widths. */
export const markFrom = (dx: number, dy: number) => {
  const side = (d: number) => Math.min(0.5, Math.max(0.01, Math.abs(d) * 2))
  return { markW: side(dx), markH: side(dy) }
}

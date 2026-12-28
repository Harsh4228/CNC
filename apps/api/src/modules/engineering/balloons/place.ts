// Ballooning — numbers every dimension of a revision, remembers where each is on the drawing, and draws the balloons
// when asked to (rules.ts). Reading a drawing alone draws none: not every drawing is to be ballooned.
import { standardFontDataUrl } from '@/services/pdfFonts'
import * as fs from 'fs'
import * as path from 'path'
import { asc, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawingDimensions, drawingRevisions } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { loadDrawingPages } from '@/services/drawingPipeline/pages'
import { balloonSpot, calloutBeside, findCalloutScored, SURE_CALLOUT, numberBalloons, printedBalloons, renumberAround, type Point, type TextItem } from './rules'

/** A balloon laid on a printed one is made this small (percent): just enough to cover it */
const PRINTED_SIZE = 50
/** A circle put beside a dimension is made this size (percent): small enough not to cover the value it points at */
const AUTO_SIZE = 60

type Q = Pick<typeof db, 'select' | 'update'>

export interface PreviousSpot {
  balloonNo: string | null; dimensionName: string; balloonPage: number | null
  anchorX: string | null; anchorY: string | null; balloonX: string | null; balloonY: string | null
  balloonColor?: string | null; balloonSize?: number | null
  markW?: string | null; markH?: string | null
}

const nameKey = (n: string) => n.trim().toUpperCase()
const frac = (v: number) => v.toFixed(5)

/** "page,x%,y%" from the AI reading → page fractions. */
export const parseSpot = (s: string | null | undefined): Point | null => {
  const parts = (s ?? '').split(',')
  if (parts.length !== 3) return null
  const [page, x, y] = parts.map(v => Number(v.trim()))
  if (![page, x, y].every(Number.isFinite) || page < 1 || x < 0 || x > 100 || y < 0 || y > 100) return null
  return { page: Math.round(page), x: x / 100, y: y / 100 }
}

/** The reading's positions, keyed by callout; several equal callouts keep their order. */
export const hintsFrom = (dims: { dimensionName: string; calloutAt?: string | null }[]): Map<string, Point[]> => {
  const out = new Map<string, Point[]>()
  for (const d of dims) {
    const p = parseSpot(d.calloutAt)
    if (p) out.set(nameKey(d.dimensionName), [...(out.get(nameKey(d.dimensionName)) ?? []), p])
  }
  return out
}

/** One printed run while it is being put together: start and end of its baseline in page units (scale 1) */
interface Run { text: string; sx: number; sy: number; ex: number; ey: number; h: number }

/**
 * CAD programs often print one dimension as several pieces ("Ø", "432.8", "±0.25"; or every character on its own).
 * Pieces that follow each other on one line, in one direction, with no real gap, are joined back into one callout.
 */
export function joinRuns(runs: Run[]): Run[] {
  const out: Run[] = []
  for (const c of runs) {
    const p = out.at(-1)
    if (p) {
      const pl = Math.hypot(p.ex - p.sx, p.ey - p.sy) || 1
      const cl = Math.hypot(c.ex - c.sx, c.ey - c.sy) || 1
      const pd = { x: (p.ex - p.sx) / pl, y: (p.ey - p.sy) / pl }
      const cd = { x: (c.ex - c.sx) / cl, y: (c.ey - c.sy) / cl }
      const h = Math.max(p.h, c.h, 1)
      const along = (c.sx - p.ex) * pd.x + (c.sy - p.ey) * pd.y
      const across = Math.abs((c.sx - p.ex) * pd.y - (c.sy - p.ey) * pd.x)
      if (pd.x * cd.x + pd.y * cd.y > 0.98 && across < 0.35 * h && along > -0.25 * h && along < 0.45 * h) {
        p.text += (along > 0.2 * h ? ' ' : '') + c.text
        p.ex = c.ex; p.ey = c.ey; p.h = h
        continue
      }
    }
    out.push({ ...c })
  }
  return out
}

/** Every piece of text of a PDF drawing with its place on the page. Images and scans have none. */
export async function textItems(filePath: string): Promise<TextItem[]> {
  if (path.extname(filePath).toLowerCase() !== '.pdf') return []
  try {
    const lib = await import('pdfjs-dist/legacy/build/pdf.mjs')
    lib.GlobalWorkerOptions.workerSrc = import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')
    const task = lib.getDocument({ data: new Uint8Array(await fs.promises.readFile(filePath)), standardFontDataUrl: standardFontDataUrl(), verbosity: 0 })
    const pdf = await task.promise
    const items: TextItem[] = []
    try {
      for (let n = 1; n <= Math.min(pdf.numPages, 8); n++) {
        const page = await pdf.getPage(n)
        const vp = page.getViewport({ scale: 1 })
        const runs: Run[] = []
        for (const it of (await page.getTextContent()).items as { str?: string; transform: number[]; width: number; height: number }[]) {
          if (!it.str?.trim()) continue
          const [a, b, , , e, f] = it.transform
          const len = Math.hypot(a, b) || 1
          // The baseline from its start to its end, in page units
          const [sx, sy] = vp.convertToViewportPoint(e, f)
          const [ex, ey] = vp.convertToViewportPoint(e + (a / len) * it.width, f + (b / len) * it.width)
          runs.push({ text: it.str.trim(), sx, sy, ex, ey, h: it.height })
        }
        for (const r of joinRuns(runs)) {
          const l = Math.hypot(r.ex - r.sx, r.ey - r.sy) || 1
          // The middle of the run: half its length along the text, half its height up
          const mx = (r.sx + r.ex) / 2 + ((r.ey - r.sy) / l) * (r.h / 2)
          const my = (r.sy + r.ey) / 2 - ((r.ex - r.sx) / l) * (r.h / 2)
          items.push({ page: n, text: r.text, x: mx / vp.width, y: my / vp.height, h: r.h })
        }
      }
    } finally {
      await task.destroy()
    }
    return items
  } catch (err) {
    console.warn('[balloons] text layer unavailable:', (err as Error)?.message)
    return []
  }
}

export interface PlaceOptions {
  hints?: Map<string, Point[]>
  previous?: PreviousSpot[]
  /** Number everything 1..N again (clockwise), dropping the present numbers */
  renumber?: boolean
  /** Also move balloons already placed back onto the numbers printed on the drawing */
  snapPrinted?: boolean
  /** Draw the circles. Left out: only on a drawing that already has some */
  circles?: boolean
}

export async function placeBalloons(q: Q, revisionId: string, opts: PlaceOptions = {}) {
  const [rev] = await q.select({ filePath: drawingRevisions.filePath }).from(drawingRevisions).where(eq(drawingRevisions.id, revisionId)).limit(1)
  const rows = await q.select({
    id: drawingDimensions.id, balloonNo: drawingDimensions.balloonNo, dimensionName: drawingDimensions.dimensionName,
    nominalValue: drawingDimensions.nominalValue, toleranceText: drawingDimensions.toleranceText, tableColumn: drawingDimensions.tableColumn,
    balloonPage: drawingDimensions.balloonPage, anchorX: drawingDimensions.anchorX, anchorY: drawingDimensions.anchorY,
    balloonX: drawingDimensions.balloonX, balloonY: drawingDimensions.balloonY,
    balloonColor: drawingDimensions.balloonColor, balloonSize: drawingDimensions.balloonSize,
    markW: drawingDimensions.markW, markH: drawingDimensions.markH,
  }).from(drawingDimensions).where(eq(drawingDimensions.revisionId, revisionId)).orderBy(asc(drawingDimensions.createdAt))
  if (!rows.length) return { total: 0, placed: 0 }

  const circles = opts.circles ?? [...rows, ...(opts.previous ?? [])].some(r => r.balloonX)
  const all = rev?.filePath && (opts.snapPrinted || rows.some(r => !r.balloonX)) ? await textItems(rev.filePath) : []
  const printed = printedBalloons(all)
  const marks = new Set(printed.values())
  const items = all.filter(i => !marks.has(i))
  const used = new Set<TextItem>()
  const spots = rows.filter(r => r.balloonX && r.balloonY).map(r => ({ x: Number(r.balloonX), y: Number(r.balloonY) }))
  const previous = [...(opts.previous ?? [])]
  const hints = new Map([...(opts.hints ?? [])].map(([k, v]) => [k, [...v]]))

  const placed = rows.map(r => {
    let { balloonNo, balloonPage, anchorX, anchorY, balloonX, balloonY, balloonColor, balloonSize, markW, markH } = r
    const at = previous.findIndex(p => nameKey(p.dimensionName) === nameKey(r.dimensionName) && (!r.balloonNo || p.balloonNo === r.balloonNo))
    const before = at >= 0 ? previous.splice(at, 1)[0] : null
    if (before) {
      balloonNo ??= before.balloonNo
      balloonColor ??= before.balloonColor ?? null
      balloonSize ??= before.balloonSize ?? null
      markW ??= before.markW ?? null
      markH ??= before.markH ?? null
      if (!balloonPage && before.balloonPage) {
        ({ balloonPage, anchorX, anchorY, balloonX, balloonY } = before)
        if (balloonX && balloonY) spots.push({ x: Number(balloonX), y: Number(balloonY) })
      }
    }
    // Printed on the drawing with this number: ours goes exactly there, whatever was guessed before
    const mark = printed.get(balloonNo?.trim() ?? '')
    if (mark && (!r.balloonX || opts.snapPrinted)) {
      const beside = calloutBeside(items, mark, r, used)
      if (beside) used.add(beside)
      const anchor = beside ?? mark
      balloonPage = mark.page
      anchorX = frac(anchor.x); anchorY = frac(anchor.y)
      if (circles) {
        spots.push({ x: mark.x, y: mark.y })
        balloonX = frac(mark.x); balloonY = frac(mark.y)
        balloonSize ??= PRINTED_SIZE
      }
    }
    if (!balloonX) {
      // Where the dimension is: kept from the reading, else found now
      let anchor: Point | null = balloonPage && anchorX && anchorY ? { page: balloonPage, x: Number(anchorX), y: Number(anchorY) } : null
      if (!anchor) {
        const hint = hints.get(nameKey(r.dimensionName))?.shift() ?? null
        const found = findCalloutScored(items, r, hint, used)
        // A weak text match must not beat a located position (the drawing's own text is exact only when it is the callout)
        const sure = found && (found.score >= SURE_CALLOUT || !hint) ? found.item : null
        if (sure) used.add(sure)
        anchor = sure ?? hint
      }
      if (anchor) {
        balloonPage = anchor.page
        anchorX = frac(anchor.x); anchorY = frac(anchor.y)
        if (circles) {
          const spot = balloonSpot(anchor, spots)
          spots.push(spot)
          balloonX = frac(spot.x); balloonY = frac(spot.y)
          balloonSize ??= AUTO_SIZE
        }
      }
    }
    return { id: r.id, balloonNo, balloonPage, anchorX, anchorY, balloonX, balloonY, balloonColor, balloonSize, markW, markH, was: r }
  })

  const numbers = numberBalloons(placed.map(p => ({
    id: p.id, balloonNo: p.balloonNo,
    pos: p.balloonPage && p.anchorX && p.anchorY ? { page: p.balloonPage, x: Number(p.anchorX), y: Number(p.anchorY) } : null,
  })), opts.renumber)

  for (const p of placed) {
    const next = {
      balloonNo: numbers.get(p.id)!, balloonPage: p.balloonPage,
      anchorX: p.anchorX, anchorY: p.anchorY, balloonX: p.balloonX, balloonY: p.balloonY,
      balloonColor: p.balloonColor, balloonSize: p.balloonSize, markW: p.markW, markH: p.markH,
    }
    if ((Object.keys(next) as (keyof typeof next)[]).some(k => next[k] !== p.was[k])) {
      await q.update(drawingDimensions).set(next).where(eq(drawingDimensions.id, p.id))
    }
  }
  return { total: placed.length, placed: placed.filter(p => p.balloonX).length }
}

/**
 * Makes way for numbers a person typed: writes every row that has to move (and the typed ones that exist).
 * changes: dimension id → number; a row not saved yet goes in under its own made-up id and is not written.
 */
export async function shiftBalloonNumbers(q: Q, revisionId: string, changes: Map<string, string>) {
  if (!changes.size) return
  const rows = await q.select({ id: drawingDimensions.id, balloonNo: drawingDimensions.balloonNo })
    .from(drawingDimensions).where(eq(drawingDimensions.revisionId, revisionId))
  const exists = new Set(rows.map(r => r.id))
  for (const [id, balloonNo] of renumberAround(rows, changes)) {
    if (exists.has(id)) await q.update(drawingDimensions).set({ balloonNo }).where(eq(drawingDimensions.id, id))
  }
}

/** A balloon dragged (or first put) on the drawing by a person. Does not change the row's verification. */
export async function moveBalloon(dimId: string, spot: { page: number; x: number; y: number }) {
  const [row] = await db.select({ anchorX: drawingDimensions.anchorX }).from(drawingDimensions).where(eq(drawingDimensions.id, dimId)).limit(1)
  if (!row) throw new AppError('Dimension not found', 404)
  await db.update(drawingDimensions).set({
    balloonPage: spot.page, balloonX: frac(spot.x), balloonY: frac(spot.y),
    ...(row.anchorX ? {} : { anchorX: frac(spot.x), anchorY: frac(spot.y) }),
  }).where(eq(drawingDimensions.id, dimId))
}

/** One page of the drawing as a PNG (150 dpi) — what the balloons are drawn on — with the number of pages. */
export async function drawingPageImage(revisionId: string, page: number) {
  const [rev] = await db.select({ filePath: drawingRevisions.filePath }).from(drawingRevisions).where(eq(drawingRevisions.id, revisionId)).limit(1)
  if (!rev) throw new AppError('Drawing revision not found', 404)
  if (!rev.filePath) throw new AppError('No file attached to this revision', 400)
  const doc = await loadDrawingPages(rev.filePath, { dpi: 150, maxPages: page })
  const p = doc.pages[page - 1]
  if (!p) throw new AppError(`The drawing has no page ${page}`, 404)
  return { png: p.png, pageCount: doc.pageCount }
}

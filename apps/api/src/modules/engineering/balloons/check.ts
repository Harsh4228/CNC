// Ballooning, step 3 — check where each balloon points. A second look at the places found by locate.ts:
//   1. PDF text: the dimension's own text right at its place = right; the same text printed (once) somewhere else = wrong,
//      and that text's place is the exact suggestion. No AI.
//   2. The rest: a zoomed tile with a ring and a number on each claimed place; the AI says for each ring whether it sits
//      on that dimension, and if not, where that dimension is printed (snapped to the text layer when it is text).
// Nothing is changed here: the answer lists the wrong ones and where they should go; the person moves them or not.
import { z } from 'zod'
import { asc, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawingDimensions, drawingRevisions } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { isAiConfigured, callJson, S } from '@/services/ai/core'
import { loadDrawingPages } from '@/services/drawingPipeline/pages'
import { findCalloutScored, printedBalloons, SURE_CALLOUT, type TextItem } from './rules'
import { textItems } from './place'
import { label, makeTiles, PARALLEL, type PageMark, type Tile } from './locate'
import { sheetMarks } from './items'

export interface WrongPlace { id: string; page: number; x: number | null; y: number | null }
export interface PlaceCheck { checked: number; ok: number; wrong: WrongPlace[]; notChecked: number }

const NEAR = 0.025          // a dimension's text this close to its place = the place is right
const MAX_TILES = 30

const answerZ = z.object({ results: z.array(z.object({ id: z.number().int(), ok: z.boolean(), x: z.number().nullable(), y: z.number().nullable() })) })
const answerSchema = S.obj({ results: S.arr(S.obj({ id: S.int, ok: S.bool, x: S.nnum, y: S.nnum })) })

const SYSTEM = `You check where balloon marks point on an engineering drawing. You get one zoomed part ("tile") of a drawing with a blue ruler grid (numbers on the grid lines are percent of THIS image, 0 at the left / top edge, 100 at the right / bottom edge). Magenta rings with a number show where a tool CLAIMS each listed dimension is printed.
For each numbered ring: is the ring on (or touching) the printed text of that dimension? ok = true if yes. If not, ok = false, and give x and y: the CENTRE of where that dimension's text is really printed, in percent of this image, read against the grid — or null for both when it is not printed in this tile. A ring on a different number, on a line, or on empty paper is wrong. Never guess; when the dimension is not visible in this tile answer ok=false with null x and y.`

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, (a.y - b.y) * 0.7)

export async function checkPlaces(revisionId: string): Promise<PlaceCheck> {
  const [rev] = await db.select({ filePath: drawingRevisions.filePath }).from(drawingRevisions).where(eq(drawingRevisions.id, revisionId)).limit(1)
  if (!rev?.filePath) throw new AppError('This drawing has no file', 422)
  const rows = (await db.select({
    id: drawingDimensions.id, dimensionName: drawingDimensions.dimensionName, nominalValue: drawingDimensions.nominalValue,
    toleranceText: drawingDimensions.toleranceText, tableColumn: drawingDimensions.tableColumn,
    page: drawingDimensions.balloonPage, ax: drawingDimensions.anchorX, ay: drawingDimensions.anchorY,
  }).from(drawingDimensions).where(eq(drawingDimensions.revisionId, revisionId)).orderBy(asc(drawingDimensions.createdAt)))
    .filter(r => r.page && r.ax && r.ay)
    .map(r => ({ ...r, page: r.page!, x: Number(r.ax), y: Number(r.ay) }))
  const out: PlaceCheck = { checked: 0, ok: 0, wrong: [], notChecked: 0 }
  if (!rows.length) return out

  // 1. The text layer
  const all = await textItems(rev.filePath)
  const marks = new Set(printedBalloons(all).values())
  const items = all.filter(i => !marks.has(i) && i.x > 0.035 && i.x < 0.965 && i.y > 0.035 && i.y < 0.965)
  const none = new Set<TextItem>()
  // Right (its own text is at its place) or wrong with an exact suggestion (the same text is printed once, elsewhere)
  const byText = (pool: TextItem[], list: typeof rows) => {
    const left: typeof rows = []
    for (const r of list) {
      if (pool.length) {
        const close = findCalloutScored(pool.filter(i => i.page === r.page && dist(i, r) < NEAR), r, r, none)
        if (close && close.score >= SURE_CALLOUT) { out.ok++; out.checked++; continue }
        const far = findCalloutScored(pool, r, r, none)
        if (far && far.score >= SURE_CALLOUT && far.ties === 1) {
          out.wrong.push({ id: r.id, page: far.item.page, x: far.item.x, y: far.item.y }); out.checked++; continue
        }
      }
      left.push(r)
    }
    return left
  }
  let toAsk = byText(items, rows)
  if (!toAsk.length) return out
  if (!isAiConfigured()) { out.notChecked = toAsk.length; return out }

  const doc = await loadDrawingPages(rev.filePath, { dpi: 150, maxPages: 4 })
  // No text layer for these: the marks found on the picture and read (kept from Auto balloon) say the same
  const covered = (b: TextItem) => items.some(t => t.page === b.page && dist(t, b) < 0.006)
  const readMarks = (await sheetMarks(rev.filePath, async () => doc)).filter(m => m.text.trim() && !covered(m))
  if (readMarks.length) {
    toAsk = byText([...items, ...readMarks], toAsk)
    if (!toAsk.length) return out
  }

  // 2. The picture
  const claimed: PageMark[] = toAsk.map((r, i) => ({ id: i + 1, page: r.page, x: r.x, y: r.y }))
  const tiles = await makeTiles(doc, claimed)
  if (tiles.length > MAX_TILES) { out.notChecked = toAsk.length; return out }
  // Each claimed place is asked about in the tile where it is most central
  const centrality = (t: Tile, m: PageMark) => {
    const px = m.x * t.pageW - t.x; const py = m.y * t.pageH - t.y
    return px < 0 || py < 0 || px > t.w || py > t.h ? -1 : Math.min(px, t.w - px, py, t.h - py)
  }
  const byTile = new Map<Tile, PageMark[]>()
  for (const m of claimed) {
    let best: Tile | null = null; let score = -1
    for (const t of tiles) if (t.page === m.page) { const c = centrality(t, m); if (c > score) { best = t; score = c } }
    if (best) byTile.set(best, [...(byTile.get(best) ?? []), m])
  }
  const answers = new Map<number, { ok: boolean; x: number | null; y: number | null; tile: Tile }>()
  const jobs = [...byTile.entries()]
  for (let i = 0; i < jobs.length; i += PARALLEL) {
    await Promise.all(jobs.slice(i, i + PARALLEL).map(async ([tile, ms]) => {
      try {
        const a = await callJson({
          task: 'balloon check', system: SYSTEM,
          content: [tile.image, { type: 'text', text: `Rings to check (number: dimension):\n${ms.map(m => `${m.id}: ${label(toAsk[m.id - 1])}`).join('\n')}` }],
          jsonSchema: answerSchema, zod: answerZ, maxTokens: 8000, effort: 'medium',
        })
        for (const r of a.results) if (ms.some(m => m.id === r.id)) answers.set(r.id, { ok: r.ok, x: r.x, y: r.y, tile })
      } catch (err) { console.warn('[balloons] check tile failed:', (err as Error)?.message) }
    }))
  }
  const used = new Set<TextItem>()
  toAsk.forEach((r, i) => {
    const a = answers.get(i + 1)
    if (!a) { out.notChecked++; return }
    out.checked++
    if (a.ok) { out.ok++; return }
    if (a.x == null || a.y == null || !(a.x >= 0 && a.x <= 100 && a.y >= 0 && a.y <= 100)) { out.wrong.push({ id: r.id, page: r.page, x: null, y: null }); return }
    let x = (a.tile.x + (a.x / 100) * a.tile.w) / a.tile.pageW
    let y = (a.tile.y + (a.y / 100) * a.tile.h) / a.tile.pageH
    const near = items.filter(t => t.page === a.tile.page && dist(t, { x, y }) < 0.05)
    const snap = near.length ? findCalloutScored(near, r, { page: a.tile.page, x, y }, used) : null
    if (snap && snap.score >= SURE_CALLOUT) { used.add(snap.item); x = snap.item.x; y = snap.item.y }
    out.wrong.push({ id: r.id, page: a.tile.page, x, y })
  })
  return out
}

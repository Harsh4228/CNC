// Ballooning, step 2 — where each dimension is printed. Reading a drawing gives the values; this finds the place.
//
//   1. PDF with a text layer: the callout is found in the text (exact to the character) — no AI.
//   2. Everything else (scans, images, text drawn as lines, a callout the text layer does not show): the page is
//      cut into zoomed tiles with a ruler grid drawn on them, and the AI is asked, tile by tile, for the grid
//      position of the dimensions still missing. Reading a position off a drawn grid is far more exact than
//      estimating "42% across the page" from a picture.
//
// The answer is written into each dimension's `calloutAt` ("page,x%,y%"); placeBalloons then stores it as the
// dimension's place on the drawing and puts the balloon beside it.
import { z } from 'zod'
import { isAiConfigured, callJson, S, type ContentBlock } from '@/services/ai/core'
import { canvas, loadDrawingPages, type DrawingPages } from '@/services/drawingPipeline/pages'
import { findCalloutScored, printedBalloons, SURE_CALLOUT, type Point, type TextItem } from './rules'
import { parseSpot, textItems } from './place'
import { sheetMarks } from './items'

interface Located { dimensionName: string; nominalValue?: string | null; toleranceText?: string | null; tableColumn?: string | null; calloutAt?: string | null }

const TILE = 1568            // px of a tile (the most the AI reads without shrinking it)
const OVERLAP = 0.12
const DPI = 150
const MAX_TILES = 30         // an A0 sheet at 150 dpi is 12 tiles; every tile is read, none is skipped
export const PARALLEL = 3
const PER_CALL = 120         // dimensions asked about in one call

const pct = (v: number) => (v * 100).toFixed(2)
const spot = (page: number, x: number, y: number) => `${page},${pct(x)},${pct(y)}`

const answerZ = z.object({ found: z.array(z.object({ id: z.number().int(), x: z.number(), y: z.number() })) })
const answerSchema = S.obj({ found: S.arr(S.obj({ id: S.int, x: S.num, y: S.num })) })

const SYSTEM = `You locate printed dimension callouts on an engineering drawing for a quality balloon tool. You get one zoomed part ("tile") of a drawing with a blue ruler grid drawn over it: the numbers on the grid lines are percent of THIS image, 0 at the left / top edge, 100 at the right / bottom edge.
For each listed dimension, decide whether its callout text is printed in this tile. If it is, give x and y: the CENTRE of that printed text, in percent of this image, read against the grid lines (one decimal is fine).
Rules: return only dimensions whose text you can actually see in this tile, whole and not cut by the tile's edge. Never guess a position, never place a dimension you cannot see — leave it out. The same text can be printed more than once on a drawing: give the occurrence that matches the value and tolerance listed. Ignore the grid itself and its labels.`

export interface Tile { page: number; x: number; y: number; w: number; h: number; pageW: number; pageH: number; image: ContentBlock }

function drawGrid(ctx: any, w: number, h: number) {
  ctx.save()
  ctx.lineWidth = 1
  ctx.font = `${Math.round(Math.max(w, h) / 90)}px sans-serif`
  for (let p = 10; p < 100; p += 10) {
    const gx = (w * p) / 100; const gy = (h * p) / 100
    ctx.strokeStyle = p % 50 === 0 ? 'rgba(0,90,255,0.55)' : 'rgba(0,90,255,0.28)'
    ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke()
  }
  ctx.fillStyle = 'rgb(0,60,220)'
  for (let p = 10; p < 100; p += 10) {
    const gx = (w * p) / 100; const gy = (h * p) / 100
    for (const [lx, ly] of [[gx + 2, 12], [gx + 2, h - 3]]) ctx.fillText(String(p), lx, ly)
    for (const [lx, ly] of [[2, gy - 2], [w - 24, gy - 2]]) ctx.fillText(String(p), lx, ly)
    // Also inside, so a long grid line can be read in its middle
    ctx.fillText(String(p), gx + 2, h / 2 - 2); ctx.fillText(String(p), w / 2 + 2, gy - 2)
  }
  ctx.restore()
}

const along = (len: number, t: number) => (len <= t ? 1 : Math.ceil((len - t) / (t * (1 - OVERLAP))) + 1)

export interface PageMark { id: number; page: number; x: number; y: number }

/** A small ring and a number on the tile where a dimension is claimed to be (the check pass asks if it is true) */
function drawMarks(ctx: any, tile: { page: number; x: number; y: number; w: number; h: number; pageW: number; pageH: number }, marks: PageMark[]) {
  ctx.save()
  ctx.lineWidth = 3
  ctx.font = 'bold 26px sans-serif'
  for (const m of marks) {
    if (m.page !== tile.page) continue
    const px = m.x * tile.pageW - tile.x; const py = m.y * tile.pageH - tile.y
    if (px < 0 || py < 0 || px > tile.w || py > tile.h) continue
    ctx.strokeStyle = '#d0009a'; ctx.fillStyle = '#d0009a'
    ctx.beginPath(); ctx.arc(px, py, 15, 0, 2 * Math.PI); ctx.stroke()
    ctx.lineWidth = 5; ctx.strokeStyle = '#ffffff'; ctx.strokeText(String(m.id), px + 17, py - 15)
    ctx.lineWidth = 3; ctx.fillText(String(m.id), px + 17, py - 15)
  }
  ctx.restore()
}

/** A piece of the drawing's own text, numbered, to be tagged on the picture */
export interface TextTag { id: number; page: number; x: number; y: number; h: number; bhf?: number }

/** A small yellow number just above each piece of text, so the AI can name the text it means instead of estimating where it is */
function drawTags(ctx: any, tile: { page: number; x: number; y: number; w: number; h: number; pageW: number; pageH: number; pxPerPt: number }, tags: TextTag[]) {
  ctx.save()
  ctx.font = 'bold 15px sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  for (const t of tags) {
    if (t.page !== tile.page) continue
    const px = t.x * tile.pageW - tile.x
    // Just above the piece: from its own height when known (a mark found on the picture), else from its text size
    const above = t.bhf != null ? (t.bhf * tile.pageH) / 2 + 12 : Math.max(10, t.h * tile.pxPerPt * 0.95)
    const py = t.y * tile.pageH - tile.y - above
    if (px < 0 || py < 0 || px > tile.w || py > tile.h) continue
    const label = String(t.id)
    const w = ctx.measureText(label).width + 6
    ctx.fillStyle = 'rgba(255,235,0,0.92)'; ctx.fillRect(px - w / 2, py - 9, w, 18)
    ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.strokeRect(px - w / 2, py - 9, w, 18)
    ctx.fillStyle = '#000'; ctx.fillText(label, px, py + 1)
  }
  ctx.restore()
}

export async function makeTiles(doc: DrawingPages, marks: PageMark[] = [], tags: TextTag[] = []): Promise<Tile[]> {
  const lib = canvas()
  const tiles: Tile[] = []
  for (const p of doc.pages) {
    const img = await lib.loadImage(p.png)
    const cols = along(p.width, TILE); const rows = along(p.height, TILE)
    const tw = Math.min(TILE, p.width); const th = Math.min(TILE, p.height)
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = cols === 1 ? 0 : Math.round((c * (p.width - tw)) / (cols - 1))
        const y = rows === 1 ? 0 : Math.round((r * (p.height - th)) / (rows - 1))
        const cv = lib.createCanvas(tw, th)
        const ctx = cv.getContext('2d')
        ctx.drawImage(img, x, y, tw, th, 0, 0, tw, th)
        // The ruler is for reading a position off; with numbered tags nothing is read off, so the picture stays clean
        if (!tags.length) drawGrid(ctx, tw, th)
        if (marks.length) drawMarks(ctx, { page: p.page, x, y, w: tw, h: th, pageW: p.width, pageH: p.height }, marks)
        if (tags.length) drawTags(ctx, { page: p.page, x, y, w: tw, h: th, pageW: p.width, pageH: p.height, pxPerPt: (p.dpi ?? DPI) / 72 }, tags)
        const data = (cv.toBuffer('image/jpeg', 88) as Buffer).toString('base64')
        tiles.push({ page: p.page, x, y, w: tw, h: th, pageW: p.width, pageH: p.height, image: { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } } })
      }
    }
  }
  return tiles
}

export const label = (d: Located) => [d.dimensionName, d.tableColumn && `(column ${d.tableColumn})`, d.nominalValue && `value ${d.nominalValue}`, d.toleranceText && `tol ${d.toleranceText}`].filter(Boolean).join(' ')

/** Asks about one tile; returns id → position in page fractions. */
async function askTile(tile: Tile, ask: { id: number; text: string }[]) {
  const out = new Map<number, { x: number; y: number; centre: number }>()
  for (let i = 0; i < ask.length; i += PER_CALL) {
    const batch = ask.slice(i, i + PER_CALL)
    const answer = await callJson({
      task: 'balloon locate', system: SYSTEM,
      content: [tile.image, { type: 'text', text: `Dimensions to find (id: callout):\n${batch.map(a => `${a.id}: ${a.text}`).join('\n')}` }],
      jsonSchema: answerSchema, zod: answerZ, maxTokens: 8000, effort: 'medium',
    })
    const ids = new Set(batch.map(a => a.id))
    for (const f of answer.found) {
      if (!ids.has(f.id) || !(f.x >= 0 && f.x <= 100 && f.y >= 0 && f.y <= 100)) continue
      const centre = Math.hypot(f.x - 50, f.y - 50)
      out.set(f.id, { x: (tile.x + (f.x / 100) * tile.w) / tile.pageW, y: (tile.y + (f.y / 100) * tile.h) / tile.pageH, centre })
    }
  }
  return out
}

const tagAnswerZ = z.object({ found: z.array(z.object({ id: z.number().int(), tag: z.number().int() })) })
const tagAnswerSchema = S.obj({ found: S.arr(S.obj({ id: S.int, tag: S.int })) })
const TAG_SYSTEM = `You match dimensions to the printed text of an engineering drawing, for a quality balloon tool. You get one zoomed part ("tile") of a drawing. Small yellow numbered tags sit just above the pieces of the drawing's own text: a tag's number names that piece of text.
For each listed dimension, name the tag of the text that IS that dimension's callout (its value, e.g. the "25" or "Ø25 h6" or "R2" itself, not a note and not another dimension). When the same value is printed several times, choose the one that belongs to this feature: use the view it is in, the other numbers around it, the tolerance listed.
Only name tags you can see in this tile, for text that really is that dimension. If you are not sure, or it is not in this tile, leave it out. Never invent a tag number.`

/** Asks about one tile with the text tagged; returns dimension id → tag number */
async function askTags(tile: Tile, ask: { id: number; text: string }[]) {
  const out = new Map<number, number>()
  for (let i = 0; i < ask.length; i += PER_CALL) {
    const batch = ask.slice(i, i + PER_CALL)
    const answer = await callJson({
      task: 'balloon tags', system: TAG_SYSTEM,
      content: [tile.image, { type: 'text', text: `Dimensions to find (id: callout):\n${batch.map(a => `${a.id}: ${a.text}`).join('\n')}` }],
      jsonSchema: tagAnswerSchema, zod: tagAnswerZ, maxTokens: 8000, effort: 'medium',
    })
    const ids = new Set(batch.map(a => a.id))
    for (const f of answer.found) if (ids.has(f.id)) out.set(f.id, f.tag)
  }
  return out
}

/**
 * Writes `calloutAt` on every dimension it can place. Never throws: a drawing that cannot be located is still read,
 * its balloons then go where the reader's own estimate says (or are put on by hand).
 */
export interface LocateResult { textPieces: number; marks: number; read: number; exact: number; tagged: number; ai: number; missing: number }

export async function locateCallouts(filePath: string, dims: Located[]): Promise<LocateResult> {
  const result: LocateResult = { textPieces: 0, marks: 0, read: 0, exact: 0, tagged: 0, ai: 0, missing: 0 }
  if (!dims.length) return result
  try {
    // 1. The text layer
    const all = await textItems(filePath)
    const marks = new Set(printedBalloons(all).values())
    // Not the sheet's border (zone letters and numbers) and not the balloons already printed on it
    const items = all.filter(i => !marks.has(i) && i.x > 0.035 && i.x < 0.965 && i.y > 0.035 && i.y < 0.965)
    result.textPieces = items.length
    const used = new Set<TextItem>()
    const open: number[] = []
    dims.forEach((d, i) => {
      const hint: Point | null = parseSpot(d.calloutAt)
      const hit = items.length ? findCalloutScored(items, d, hint, used) : null
      // Sure AND the only one: a value like "6" printed ten times is not known to be this one — the picture decides
      if (hit && hit.score >= SURE_CALLOUT && hit.ties === 1) {
        used.add(hit.item)
        d.calloutAt = spot(hit.item.page, hit.item.x, hit.item.y)
        result.exact++
      } else open.push(i)
    })
    if (!open.length) return result
    if (!isAiConfigured()) { result.missing = open.length; return result }

    const doc = await loadDrawingPages(filePath, { dpi: DPI, maxPages: 4 })

    // 2. What the text layer does not show (outlined letters, scans, photos): marks of text size found on the picture
    //    and READ — each cut out, enlarged and transcribed — so they match a dimension by their text like a text layer.
    const covered = (b: TextItem) => items.some(t => t.page === b.page && Math.hypot(t.x - b.x, (t.y - b.y) * 0.7) < 0.006)
    const marksFound = (await sheetMarks(filePath, async () => doc)).filter(b => !covered(b))
    const readable = marksFound.filter(m => m.text.trim())
    result.marks = marksFound.length
    result.read = readable.length
    const pool = [...items, ...readable]
    let waiting = open
    if (readable.length) {
      waiting = []
      for (const i of open) {
        const hit = findCalloutScored(pool, dims[i], parseSpot(dims[i].calloutAt), used)
        if (hit && hit.score >= SURE_CALLOUT && hit.ties === 1) {
          used.add(hit.item)
          dims[i].calloutAt = spot(hit.item.page, hit.item.x, hit.item.y)
          result.exact++
        } else waiting.push(i)
      }
      if (!waiting.length) return result
    }

    // 3. Still open: several marks say the same (a "6" printed ten times) or none was read. Tag the pieces that could be
    //    it with numbers on the picture; the AI names the tag it means. The place is that piece's own — exact.
    const matches = (it: TextItem) => it.text.trim() ? waiting.some(i => findCalloutScored([it], dims[i], null, new Set())) : true
    const candidates = [...pool.filter(it => /\d/.test(it.text)), ...marksFound.filter(m => !m.text.trim())]
      .filter(matches).slice(0, 2500).map((it, k) => ({ it, id: k + 1 }))
    let rest = waiting
    if (candidates.length >= 1) {
      const tags: TextTag[] = candidates.map(t => ({ id: t.id, page: t.it.page, x: t.it.x, y: t.it.y, h: t.it.h ?? 8, bhf: t.it.bhf }))
      const tagTiles = await makeTiles(doc, [], tags)
      if (tagTiles.length <= MAX_TILES) {
        const ask = waiting.map(i => ({ id: i, text: label(dims[i]) }))
        const picks = new Map<number, number>()
        for (let i = 0; i < tagTiles.length; i += PARALLEL) {
          const answers = await Promise.all(tagTiles.slice(i, i + PARALLEL).map(t => askTags(t, ask).catch((err: unknown) => {
            console.warn('[balloons] tag tile failed:', (err as Error)?.message)
            return new Map<number, number>()
          })))
          for (const m of answers) for (const [id, tag] of m) if (!picks.has(id)) picks.set(id, tag)
        }
        const byId = new Map(candidates.map(t => [t.id, t.it]))
        rest = []
        for (const i of waiting) {
          const item = byId.get(picks.get(i) ?? -1)
          // A piece is given once; a piece with text must really show this dimension (an unread mark has none to check)
          if (item && !used.has(item) && (!item.text.trim() || findCalloutScored([item], dims[i], null, new Set()))) {
            used.add(item)
            dims[i].calloutAt = spot(item.page, item.x, item.y)
            result.tagged++
          } else rest.push(i)
        }
      }
      // What is still not found stays "not on the drawing" for the person to place: a guessed spot is worse than none
      result.missing = rest.length
      return result
    }

    // 3. Last resort, only when no text-like marks could be found at all: zoomed tiles with a ruler grid
    const tiles = await makeTiles(doc)
    if (tiles.length > MAX_TILES) {
      console.warn(`[balloons] ${tiles.length} tiles is too many to read; locating from the text layer only`)
      result.missing = rest.length
      return result
    }
    const ask = rest.map(i => ({ id: i, text: label(dims[i]) }))
    const best = new Map<number, { page: number; x: number; y: number; centre: number }>()
    for (let i = 0; i < tiles.length; i += PARALLEL) {
      const group = tiles.slice(i, i + PARALLEL)
      const answers = await Promise.all(group.map(t => askTile(t, ask).catch((err: unknown) => {
        console.warn('[balloons] locate tile failed:', (err as Error)?.message)
        return new Map<number, { x: number; y: number; centre: number }>()
      })))
      answers.forEach((m, k) => {
        for (const [id, p] of m) {
          const have = best.get(id)
          // Seen in two overlapping tiles: the one nearer its tile's middle is the better read
          if (!have || p.centre < have.centre) best.set(id, { page: group[k].page, ...p })
        }
      })
    }
    for (const i of rest) {
      const b = best.get(i)
      if (!b) { result.missing++; continue }
      // The AI says roughly where; the drawing's own text, if the callout is printed as text close by, says exactly where
      const near = items.filter(t => t.page === b.page && Math.hypot(t.x - b.x, (t.y - b.y) * 0.7) < 0.05)
      const snap = near.length ? findCalloutScored(near, dims[i], { page: b.page, x: b.x, y: b.y }, used) : null
      if (snap && snap.score >= SURE_CALLOUT) { used.add(snap.item); dims[i].calloutAt = spot(snap.item.page, snap.item.x, snap.item.y) }
      else dims[i].calloutAt = spot(b.page, b.x, b.y)
      result.ai++
    }
  } catch (err) {
    console.warn('[balloons] locating callouts failed:', (err as Error)?.message)
    result.missing = dims.length - result.exact - result.tagged - result.ai
  }
  return result
}

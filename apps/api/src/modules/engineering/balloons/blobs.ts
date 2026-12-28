// Ballooning — finding the printed text on a drawing that has no text layer (a scan, a photo, or a CAD PDF that prints its
// letters as outlines). No reading of the letters: only WHERE text-like marks are. Dark marks of text size are joined
// into runs (any direction: horizontal, vertical, turned), long lines, arrows and the frame are left out.
// locate.ts tags each run with a number on the picture and the AI names the tag of the dimension it means — so the
// place of a balloon is a detected mark's own centre, never a coordinate the AI estimated.
import { canvas, loadDrawingPages } from '@/services/drawingPipeline/pages'
import type { TextItem } from './rules'

const DPI = 100
const MAX_EDGE = 4700          // px: a scan or photo is brought down to this
const MAX_GLYPH = 45           // px at ~100 dpi (11 mm): bigger marks are lines, views, the frame
const MAX_RUN = 420            // px: longest text run
const MAX_THICK = 70           // px: thickest text run (several stacked lines)
const MAX_BOXES = 3500
const EDGE = 0.035             // the sheet's border zone (letters and numbers round the frame)

export interface Box { x0: number; y0: number; x1: number; y1: number }

/** Dark marks of text size → runs of them. Pure: works on a grey-level image. */
export function detectRuns(grey: Uint8ClampedArray | Uint8Array, W: number, H: number, threshold = 150): Box[] {
  const mask = new Uint8Array(W * H)
  for (let i = 0; i < mask.length; i++) mask[i] = grey[i] < threshold ? 1 : 0

  // Connected marks (8 neighbours), union-find
  const labels = new Int32Array(W * H)
  const parent = new Int32Array(Math.ceil((W * H) / 4) + 2)
  const find = (a: number) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a] } return a }
  let next = 1
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      if (!mask[i]) continue
      const ns = [x > 0 ? labels[i - 1] : 0, y > 0 ? labels[i - W] : 0, x > 0 && y > 0 ? labels[i - W - 1] : 0, x < W - 1 && y > 0 ? labels[i - W + 1] : 0].filter(Boolean)
      if (!ns.length) { parent[next] = next; labels[i] = next++; continue }
      const m = Math.min(...ns)
      labels[i] = m
      for (const n of ns) { const a = find(n); const b = find(m); if (a !== b) parent[Math.max(a, b)] = Math.min(a, b) }
    }
  }
  const x0 = new Int32Array(next).fill(1 << 30); const y0 = new Int32Array(next).fill(1 << 30)
  const x1 = new Int32Array(next).fill(-1); const y1 = new Int32Array(next).fill(-1)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const l = labels[y * W + x]
      if (!l) continue
      const r = find(l)
      if (x < x0[r]) x0[r] = x
      if (x > x1[r]) x1[r] = x
      if (y < y0[r]) y0[r] = y
      if (y > y1[r]) y1[r] = y
    }
  }
  // Marks of the size of a letter or a digit (long lines, big views and the frame are bigger)
  const marks: Box[] = []
  for (let r = 1; r < next; r++) {
    if (parent[r] !== r || x1[r] < 0) continue
    const w = x1[r] - x0[r] + 1; const h = y1[r] - y0[r] + 1
    if (Math.max(w, h) > MAX_GLYPH || Math.max(w, h) < 2) continue
    marks.push({ x0: x0[r], y0: y0[r], x1: x1[r], y1: y1[r] })
  }

  // Marks close together make one run
  const cell = 32
  const grid = new Map<number, number[]>()
  const key = (cx: number, cy: number) => cx * 100003 + cy
  marks.forEach((m, k) => {
    const cx = Math.floor((m.x0 + m.x1) / 2 / cell); const cy = Math.floor((m.y0 + m.y1) / 2 / cell)
    const list = grid.get(key(cx, cy)); if (list) list.push(k); else grid.set(key(cx, cy), [k])
  })
  const up = marks.map((_, k) => k)
  const root = (a: number) => { while (up[a] !== a) { up[a] = up[up[a]]; a = up[a] } return a }
  const size = (m: Box) => Math.max(m.x1 - m.x0 + 1, m.y1 - m.y0 + 1)
  marks.forEach((a, k) => {
    const cx = Math.floor((a.x0 + a.x1) / 2 / cell); const cy = Math.floor((a.y0 + a.y1) / 2 / cell)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of grid.get(key(cx + dx, cy + dy)) ?? []) {
          if (j <= k) continue
          const b = marks[j]
          const gap = Math.min(10, Math.max(3, 0.6 * Math.max(size(a), size(b))))
          const gx = Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1))
          const gy = Math.max(0, Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1))
          if (gx <= gap && gy <= gap) { const ra = root(k); const rb = root(j); if (ra !== rb) up[Math.max(ra, rb)] = Math.min(ra, rb) }
        }
      }
    }
  })
  const runs = new Map<number, Box & { n: number }>()
  marks.forEach((m, k) => {
    const r = root(k); const have = runs.get(r)
    if (!have) runs.set(r, { ...m, n: 1 })
    else { have.x0 = Math.min(have.x0, m.x0); have.y0 = Math.min(have.y0, m.y0); have.x1 = Math.max(have.x1, m.x1); have.y1 = Math.max(have.y1, m.y1); have.n++ }
  })
  return [...runs.values()].filter(r => {
    const w = r.x1 - r.x0 + 1; const h = r.y1 - r.y0 + 1
    // A single speck is dirt; a run longer or thicker than any text is a drawing part
    return !(r.n === 1 && Math.max(w, h) < 5) && Math.max(w, h) <= MAX_RUN && Math.min(w, h) <= MAX_THICK
  })
}

/** The text-like runs of every page, as items with no text (the letters are not read) */
export async function detectTextBlobs(filePath: string): Promise<TextItem[]> {
  try {
    const doc = await loadDrawingPages(filePath, { dpi: DPI, maxPages: 4 })
    const lib = canvas()
    const out: TextItem[] = []
    for (const p of doc.pages) {
      const img = await lib.loadImage(p.png)
      const k = Math.min(1, MAX_EDGE / Math.max(p.width, p.height))
      const W = Math.round(p.width * k); const H = Math.round(p.height * k)
      const cv = lib.createCanvas(W, H)
      const ctx = cv.getContext('2d')
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H)
      ctx.drawImage(img, 0, 0, W, H)
      const rgba = ctx.getImageData(0, 0, W, H).data
      const grey = new Uint8Array(W * H)
      for (let i = 0, j = 0; i < grey.length; i++, j += 4) grey[i] = (rgba[j] * 3 + rgba[j + 1] * 6 + rgba[j + 2]) / 10
      const pts = 72 / ((p.dpi ?? DPI) * k)         // page pixels → points
      const boxes = detectRuns(grey, W, H)
        .filter(b => {
          const cx = (b.x0 + b.x1) / 2 / W; const cy = (b.y0 + b.y1) / 2 / H
          return cx > EDGE && cx < 1 - EDGE && cy > EDGE && cy < 1 - EDGE
        })
        .slice(0, MAX_BOXES)
      for (const b of boxes) {
        out.push({
          page: p.page, text: '', blob: true,
          x: (b.x0 + b.x1 + 1) / 2 / W, y: (b.y0 + b.y1 + 1) / 2 / H,
          h: Math.min(b.x1 - b.x0 + 1, b.y1 - b.y0 + 1) * pts,
          bhf: (b.y1 - b.y0 + 1) / H,
          bwf: (b.x1 - b.x0 + 1) / W,
        })
      }
    }
    return out
  } catch (err) {
    console.warn('[balloons] text marks could not be found:', (err as Error)?.message)
    return []
  }
}

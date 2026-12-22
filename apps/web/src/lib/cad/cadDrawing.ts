// 2D drawings made from the model: the front, top and side views (visible and hidden lines) laid out on a standard sheet at a
// standard scale, with overall dimensions, hole callouts and centre marks, a frame and a title block. Output is an SVG (to look
// at and print) and a DXF (to open in a CAD or CAM program). The drawing is made again from the model on demand, so it always
// matches the model.
// This file is pure: the kernel only hands in the projected lines as SVG path text (cadBuild.projectViews).
//
// Sheet conventions: millimetres on paper, origin bottom-left, y up. Line weights: visible 0.5, hidden 0.25 dashed, dimensions 0.25.
// First-angle projection (ISO / Indian practice) puts the top view BELOW the front view and the left-side view to its RIGHT;
// third-angle (ASME) puts the top view ABOVE the front view and the right-side view to its right.

export type ViewName = 'FRONT' | 'TOP' | 'SIDE'
/** The projected lines of one view as the kernel gives them: SVG path text in the view's own millimetres, y down */
export interface RawView { name: ViewName; visible: string[]; hidden: string[] }

export const SHEETS = { A4: { w: 297, h: 210 }, A3: { w: 420, h: 297 }, A2: { w: 594, h: 420 } } as const
export type SheetName = keyof typeof SHEETS
/** Standard drawing scales (ISO 5455), as paper : part */
export const SCALES = [50, 20, 10, 5, 2, 1, 1 / 2, 1 / 5, 1 / 10, 1 / 20, 1 / 50, 1 / 100, 1 / 200, 1 / 500]

export interface DrawingOptions {
  sheet: SheetName
  angle: 'FIRST' | 'THIRD'
  /** Paper : part (2 means 2:1); null picks the largest standard scale that fits */
  scale: number | null
  hidden: boolean
  dims: boolean
  title: string
  partNo: string
  material: string
  drawnBy: string
  date: string
  /** General tolerance note, for example "ISO 2768-m" */
  tolerance: string
  weightKg: number | null
}

export type Pt = [number, number]
type Layer = 'VISIBLE' | 'HIDDEN' | 'DIM' | 'TEXT' | 'FRAME' | 'CENTER'
export type Ent =
  | { k: 'line'; a: Pt; b: Pt; layer: Layer }
  /** Counter-clockwise from a0 to a1, degrees, y up */
  | { k: 'arc'; c: Pt; r: number; a0: number; a1: number; layer: Layer }
  | { k: 'circle'; c: Pt; r: number; layer: Layer }
  | { k: 'text'; p: Pt; h: number; s: string; layer: Layer; anchor: 'L' | 'C' | 'R'; rot?: number }

export interface Drawing { svg: string; dxf: string; scale: number; sheet: { w: number; h: number }; notes: string[]; entities: Ent[] }

const D2R = Math.PI / 180
const norm360 = (a: number) => ((a % 360) + 360) % 360
const fmt = (n: number) => String(Math.round(n * 1e4) / 1e4)
/** A size as written on a drawing: 40, 12.5, 0.75 */
export const sizeText = (mm: number) => String(Math.round(mm * 100) / 100)

// ── Reading the kernel's path text ─────────────────────────────────────────────────────────────────────────

/** A line or a circular arc in view coordinates, y UP (the kernel's y-down text is flipped on reading) */
export type Prim = { k: 'line'; a: Pt; b: Pt } | { k: 'arc'; c: Pt; r: number; a0: number; a1: number }

function arcPrim(x1: number, y1: number, r: number, large: boolean, sweep: boolean, x2: number, y2: number): Prim | null {
  // SVG endpoint arc to centre form (circular, so no rotation), in the kernel's y-down coordinates
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2
  const d2 = dx * dx + dy * dy
  if (d2 < 1e-18) return null
  const rr = Math.max(r, Math.sqrt(d2))
  const k = Math.sqrt(Math.max(0, (rr * rr - d2) / d2)) * (large === sweep ? -1 : 1)
  const cx = (x1 + x2) / 2 + k * dy, cy = (y1 + y2) / 2 - k * dx
  const t1 = Math.atan2(y1 - cy, x1 - cx)
  let dt = Math.atan2(y2 - cy, x2 - cx) - t1
  if (sweep && dt < 0) dt += 2 * Math.PI
  if (!sweep && dt > 0) dt -= 2 * Math.PI
  // flip y: angles negate and the turning direction reverses; store as counter-clockwise from a0 to a1
  const s = -t1 / D2R, e = (-(t1 + dt)) / D2R
  return { k: 'arc', c: [cx, 0 - cy], r: rr, a0: norm360(dt <= 0 ? s : e), a1: norm360(dt <= 0 ? e : s) }
}

/** Lines and arcs of SVG path text (absolute commands M L H V A C Q Z); curves are cut into short lines */
export function parsePath(d: string): Prim[] {
  const out: Prim[] = []
  const tokens = d.match(/[A-Za-z]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []
  let i = 0
  let cmd = ''
  let cur: Pt = [0, 0], start: Pt = [0, 0]
  const num = () => Number(tokens[i++])
  const line = (to: Pt) => { if (Math.hypot(to[0] - cur[0], to[1] - cur[1]) > 1e-9) out.push({ k: 'line', a: [cur[0], 0 - cur[1]], b: [to[0], 0 - to[1]] }); cur = to }
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i])) cmd = tokens[i++]
    switch (cmd) {
      case 'M': cur = [num(), num()]; start = cur; cmd = 'L'; break
      case 'L': line([num(), num()]); break
      case 'H': line([num(), cur[1]]); break
      case 'V': line([cur[0], num()]); break
      case 'A': {
        const rx = num(), ry = num(); num(); const large = num() !== 0, sweep = num() !== 0
        const to: Pt = [num(), num()]
        if (Math.abs(rx - ry) > 1e-6) { line(to); break }   // an ellipse arc: kept as a straight chord (rare in machined parts)
        const p = arcPrim(cur[0], cur[1], rx, large, sweep, to[0], to[1])
        if (p) out.push(p)
        cur = to
        break
      }
      case 'C': {
        const p1: Pt = [num(), num()], p2: Pt = [num(), num()], p3: Pt = [num(), num()]
        const p0 = cur
        for (let s = 1; s <= 12; s++) {
          const t = s / 12, u = 1 - t
          line([u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]])
        }
        break
      }
      case 'Q': {
        const p1: Pt = [num(), num()], p2: Pt = [num(), num()]
        const p0 = cur
        for (let s = 1; s <= 10; s++) { const t = s / 10, u = 1 - t; line([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]) }
        break
      }
      case 'Z': case 'z': line(start); cmd = ''; break
      default: i++   // a command this reader does not know: skipped, its numbers are read as the next ones' and dropped
    }
  }
  return out
}

const sweepOf = (a: { a0: number; a1: number }) => { const s = norm360(a.a1 - a.a0); return s === 0 ? 360 : s }

/** Arcs that together make a full circle (the kernel draws a circle as two half arcs) become circles */
function mergeCircles(prims: Prim[]): (Prim | { k: 'circle'; c: Pt; r: number })[] {
  const out: (Prim | { k: 'circle'; c: Pt; r: number })[] = []
  const groups = new Map<string, { c: Pt; r: number; total: number; arcs: Prim[] }>()
  for (const p of prims) {
    if (p.k !== 'arc') { out.push(p); continue }
    const key = `${Math.round(p.c[0] * 1000)}|${Math.round(p.c[1] * 1000)}|${Math.round(p.r * 1000)}`
    const g = groups.get(key) ?? { c: p.c, r: p.r, total: 0, arcs: [] }
    g.total += sweepOf(p); g.arcs.push(p)
    groups.set(key, g)
  }
  for (const g of groups.values()) {
    if (Math.abs(g.total - 360) < 0.5) out.push({ k: 'circle', c: g.c, r: g.r })
    else out.push(...g.arcs)
  }
  return out
}

/** Hidden lines that lie exactly under a visible line are not drawn twice */
export function dropCovered(hidden: ReturnType<typeof mergeCircles>, visible: ReturnType<typeof mergeCircles>): ReturnType<typeof mergeCircles> {
  const EPS = 1e-3
  const onSeg = (p: Pt, a: Pt, b: Pt) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy
    const t = L2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2))
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy)) <= EPS
  }
  const vLines = visible.filter((p): p is Extract<Prim, { k: 'line' }> => p.k === 'line')
  const vRound = visible.filter((p): p is Exclude<typeof p, { k: 'line' }> => p.k !== 'line')
  return hidden.filter(h => {
    if (h.k === 'line') return !vLines.some(v => onSeg(h.a, v.a, v.b) && onSeg(h.b, v.a, v.b))
    return !vRound.some(v => {
      if (Math.hypot(v.c[0] - h.c[0], v.c[1] - h.c[1]) > EPS || Math.abs(v.r - h.r) > EPS) return false
      if (v.k === 'circle') return true
      if (h.k === 'circle') return false
      // a hidden arc inside the visible arc's range
      return norm360(h.a0 - v.a0) <= sweepOf(v) + 1e-6 && norm360(h.a1 - v.a0) <= sweepOf(v) + 1e-6 && sweepOf(h) <= sweepOf(v) + 1e-6
    })
  })
}

interface Box { x0: number; y0: number; x1: number; y1: number }
const boxOf = (prims: (Prim | { k: 'circle'; c: Pt; r: number })[]): Box | null => {
  let b: Box | null = null
  const add = (x: number, y: number) => { b = b ? { x0: Math.min(b.x0, x), y0: Math.min(b.y0, y), x1: Math.max(b.x1, x), y1: Math.max(b.y1, y) } : { x0: x, y0: y, x1: x, y1: y } }
  for (const p of prims) {
    if (p.k === 'line') { add(...p.a); add(...p.b) }
    else if (p.k === 'circle') { add(p.c[0] - p.r, p.c[1] - p.r); add(p.c[0] + p.r, p.c[1] + p.r) }
    else {
      // the arc's end points and any of the four extreme points it passes
      for (const a of [p.a0, p.a1]) add(p.c[0] + p.r * Math.cos(a * D2R), p.c[1] + p.r * Math.sin(a * D2R))
      for (const q of [0, 90, 180, 270]) if (norm360(q - p.a0) <= sweepOf(p)) add(p.c[0] + p.r * Math.cos(q * D2R), p.c[1] + p.r * Math.sin(q * D2R))
    }
  }
  return b
}

// ── Layout ─────────────────────────────────────────────────────────────────────────────────────────────────

const FRAME = 7, BAND = 58, GAP = 34, TB_W = 180, TB_H = 40
/** Room kept free beside the views for dimension stacks (left) and hole callouts (right), and above them */
const MARGIN_L = 38, MARGIN_R = 30, MARGIN_T = 14
/** What the views may occupy on a sheet */
const room = (sheet: { w: number; h: number }) => ({ w: sheet.w - 2 * FRAME - MARGIN_L - MARGIN_R, h: sheet.h - 2 * FRAME - MARGIN_T - BAND })

interface View { name: ViewName; visible: ReturnType<typeof mergeCircles>; hidden: ReturnType<typeof mergeCircles>; box: Box; w: number; h: number }

/** The largest standard scale at which the views fit; null when none does */
export function chooseScale(front: { w: number; h: number }, top: { w: number; h: number }, side: { w: number; h: number }, sheet: { w: number; h: number }): number | null {
  const { w: availW, h: availH } = room(sheet)
  for (const s of SCALES) {
    const w = (front.w + side.w) * s + GAP, h = (front.h + top.h) * s + GAP
    if (w <= availW && h <= availH) return s
  }
  return null
}

/** Text cut to what its cell can hold */
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)

export const scaleText = (s: number) => (s >= 1 ? `${fmt(s)}:1` : `1:${fmt(1 / s)}`)

function placeLayout(angle: 'FIRST' | 'THIRD', views: Record<ViewName, View>, s: number, sheet: { w: number; h: number }): Record<ViewName, Pt> {
  const f = views.FRONT, t = views.TOP, sd = views.SIDE
  const totalW = (f.w + sd.w) * s + GAP, totalH = (f.h + t.h) * s + GAP
  const { w: availW, h: availH } = room(sheet)
  const left = FRAME + MARGIN_L + (availW - totalW) / 2
  const bottom = FRAME + BAND + (availH - totalH) / 2
  // the front view's lower-left corner, then the others from it (centres returned)
  const frontX = left, frontY = angle === 'FIRST' ? bottom + t.h * s + GAP : bottom
  const topY = angle === 'FIRST' ? bottom : bottom + f.h * s + GAP
  return {
    FRONT: [frontX + f.w * s / 2, frontY + f.h * s / 2],
    TOP: [frontX + f.w * s / 2, topY + t.h * s / 2],
    SIDE: [frontX + f.w * s + GAP + sd.w * s / 2, frontY + f.h * s / 2],
  }
}

// ── Dimensions and marks ────────────────────────────────────────────────────────────────────────────────────

const TEXT_H = 3.5

function arrow(ents: Ent[], tip: Pt, dir: Pt) {
  // dir: unit vector pointing from the tip along the dimension line (away from the tip)
  const L = 2.6, w = 0.9
  const n: Pt = [-dir[1], dir[0]]
  const base: Pt = [tip[0] + dir[0] * L, tip[1] + dir[1] * L]
  ents.push({ k: 'line', a: tip, b: [base[0] + n[0] * w, base[1] + n[1] * w], layer: 'DIM' }, { k: 'line', a: tip, b: [base[0] - n[0] * w, base[1] - n[1] * w], layer: 'DIM' })
}

/** A horizontal or vertical dimension between two points of a view, the line `offset` away (paper millimetres, sign = side) */
function linearDim(ents: Ent[], p1: Pt, p2: Pt, axis: 'H' | 'V', offset: number, text: string) {
  const E = 1.5
  if (axis === 'H') {
    const y = (offset >= 0 ? Math.max(p1[1], p2[1]) : Math.min(p1[1], p2[1])) + offset
    const s = offset >= 0 ? 1 : -1
    for (const p of [p1, p2]) ents.push({ k: 'line', a: [p[0], p[1] + s * E], b: [p[0], y + s * E], layer: 'DIM' })
    const [xa, xb] = p1[0] <= p2[0] ? [p1[0], p2[0]] : [p2[0], p1[0]]
    ents.push({ k: 'line', a: [xa, y], b: [xb, y], layer: 'DIM' })
    arrow(ents, [xa, y], [1, 0]); arrow(ents, [xb, y], [-1, 0])
    ents.push({ k: 'text', p: [(xa + xb) / 2, y + 1.2], h: TEXT_H, s: text, layer: 'TEXT', anchor: 'C' })
  } else {
    const x = (offset >= 0 ? Math.max(p1[0], p2[0]) : Math.min(p1[0], p2[0])) + offset
    const s = offset >= 0 ? 1 : -1
    for (const p of [p1, p2]) ents.push({ k: 'line', a: [p[0] + s * E, p[1]], b: [x + s * E, p[1]], layer: 'DIM' })
    const [ya, yb] = p1[1] <= p2[1] ? [p1[1], p2[1]] : [p2[1], p1[1]]
    ents.push({ k: 'line', a: [x, ya], b: [x, yb], layer: 'DIM' })
    arrow(ents, [x, ya], [0, 1]); arrow(ents, [x, yb], [0, -1])
    ents.push({ k: 'text', p: [x - 1.2, (ya + yb) / 2], h: TEXT_H, s: text, layer: 'TEXT', anchor: 'C', rot: 90 })
  }
}

// ── Building the sheet ──────────────────────────────────────────────────────────────────────────────────────

export const DEFAULT_OPTIONS: DrawingOptions = {
  sheet: 'A3', angle: 'FIRST', scale: null, hidden: true, dims: true, title: '', partNo: '', material: '', drawnBy: '', date: '',
  tolerance: 'ISO 2768-m', weightKg: null,
}

export function buildDrawing(raw: RawView[], options: Partial<DrawingOptions> = {}): Drawing | { error: string } {
  const o: DrawingOptions = { ...DEFAULT_OPTIONS, ...options }
  const sheet = SHEETS[o.sheet] ?? SHEETS.A3
  const notes: string[] = []

  const views = {} as Record<ViewName, View>
  for (const name of ['FRONT', 'TOP', 'SIDE'] as ViewName[]) {
    const v = raw.find(r => r.name === name)
    if (!v) return { error: `The ${name.toLowerCase()} view is missing` }
    const visible = mergeCircles(v.visible.flatMap(parsePath))
    const hidden = dropCovered(mergeCircles(v.hidden.flatMap(parsePath)), visible)
    const box = boxOf(visible)
    if (!box) return { error: 'The model has no outline to draw' }
    views[name] = { name, visible, hidden, box, w: box.x1 - box.x0, h: box.y1 - box.y0 }
  }

  let s = o.scale
  const auto = chooseScale(views.FRONT, views.TOP, views.SIDE, sheet)
  if (s === null) {
    if (auto === null) {
      // Bigger than the sheet at the smallest standard scale: fit exactly and say so
      const r = room(sheet)
      s = Math.min((r.w - GAP) / (views.FRONT.w + views.SIDE.w), (r.h - GAP) / (views.FRONT.h + views.TOP.h))
      notes.push(`The part is too big for a ${o.sheet} sheet at a standard scale: drawn at ${scaleText(s)}. Use a bigger sheet.`)
    } else s = auto
  } else if (!(s > 0)) return { error: 'The scale must be above 0' }
  else if (auto === null || s > auto + 1e-9) {
    const w = (views.FRONT.w + views.SIDE.w) * s + GAP, h = (views.FRONT.h + views.TOP.h) * s + GAP
    if (w > room(sheet).w || h > room(sheet).h) notes.push(`At ${scaleText(s)} the views do not fit the ${o.sheet} sheet.`)
  }

  const centres = placeLayout(o.angle, views, s, sheet)
  const ents: Ent[] = []
  const at = (v: View, p: Pt): Pt => { const c = centres[v.name]; return [c[0] + (p[0] - (v.box.x0 + v.box.x1) / 2) * s!, c[1] + (p[1] - (v.box.y0 + v.box.y1) / 2) * s!] }

  const emit = (v: View, prims: View['visible'], layer: 'VISIBLE' | 'HIDDEN') => {
    for (const p of prims) {
      if (p.k === 'line') ents.push({ k: 'line', a: at(v, p.a), b: at(v, p.b), layer })
      else if (p.k === 'circle') ents.push({ k: 'circle', c: at(v, p.c), r: p.r * s!, layer })
      else ents.push({ k: 'arc', c: at(v, p.c), r: p.r * s!, a0: p.a0, a1: p.a1, layer })
    }
  }
  for (const v of Object.values(views)) { if (o.hidden) emit(v, v.hidden, 'HIDDEN'); emit(v, v.visible, 'VISIBLE') }

  // Centre marks, diameter callouts and position dimensions for the round holes seen end-on (visible circles)
  /** How many hole position dimensions each view has below and to the left: the overall size goes outside them */
  const stack: Record<ViewName, { below: number; left: number }> = { FRONT: { below: 0, left: 0 }, TOP: { below: 0, left: 0 }, SIDE: { below: 0, left: 0 } }
  for (const v of Object.values(views)) {
    const circles = v.visible.filter((p): p is { k: 'circle'; c: Pt; r: number } => p.k === 'circle')
    const box = { x0: at(v, [v.box.x0, v.box.y0])[0], y0: at(v, [v.box.x0, v.box.y0])[1], x1: at(v, [v.box.x1, v.box.y1])[0], y1: at(v, [v.box.x1, v.box.y1])[1] }
    const byDia = new Map<string, { n: number; first: { c: Pt; r: number } }>()
    for (const c of circles) {
      const C = at(v, c.c), r = c.r * s, m = Math.min(r + 2.5, r * 1.4 + 1.5)
      ents.push({ k: 'line', a: [C[0] - m, C[1]], b: [C[0] + m, C[1]], layer: 'CENTER' }, { k: 'line', a: [C[0], C[1] - m], b: [C[0], C[1] + m], layer: 'CENTER' })
      const key = sizeText(c.r * 2)
      const g = byDia.get(key)
      if (g) g.n++; else byDia.set(key, { n: 1, first: c })
    }
    if (o.dims) {
      // diameter callouts: a leader from the circle out past the edge of the view, then the text
      const ANGLES = [45, 135, 315, 225, 75, 105]
      let k = 0
      for (const [dia, g] of byDia) {
        if (k >= ANGLES.length) break
        const ang = ANGLES[k++] * D2R, dx = Math.cos(ang), dy = Math.sin(ang)
        const C = at(v, g.first.c), r = g.first.r * s
        const tx = dx > 0 ? (box.x1 - C[0]) / dx : dx < 0 ? (box.x0 - C[0]) / dx : Infinity
        const ty = dy > 0 ? (box.y1 - C[1]) / dy : dy < 0 ? (box.y0 - C[1]) / dy : Infinity
        const t = Math.max(r + 6, Math.min(tx, ty) + 4)
        const edge: Pt = [C[0] + r * dx, C[1] + r * dy], tip: Pt = [C[0] + t * dx, C[1] + t * dy]
        const side = dx >= 0 ? 1 : -1
        ents.push({ k: 'line', a: edge, b: tip, layer: 'DIM' }, { k: 'line', a: tip, b: [tip[0] + side * 4, tip[1]], layer: 'DIM' })
        ents.push({ k: 'text', p: [tip[0] + side * 4.5, tip[1] - TEXT_H / 2], h: TEXT_H, s: `${g.n > 1 ? `${g.n}x ` : ''}Ø${dia}`, layer: 'TEXT', anchor: side > 0 ? 'L' : 'R' })
      }
      // positions of the hole centres from the left edge and the bottom edge of the view, stacked below and to the left
      const xs = [...new Set(circles.map(c => Math.round((c.c[0] - v.box.x0) * 100) / 100))].filter(d => d > 0.01).sort((a, b) => a - b).slice(0, 3)
      const ys = [...new Set(circles.map(c => Math.round((c.c[1] - v.box.y0) * 100) / 100))].filter(d => d > 0.01).sort((a, b) => a - b).slice(0, 3)
      xs.forEach((d, i) => linearDim(ents, at(v, [v.box.x0, v.box.y0]), at(v, [v.box.x0 + d, v.box.y0]), 'H', -(9 + 7 * i), sizeText(d)))
      ys.forEach((d, i) => linearDim(ents, at(v, [v.box.x0, v.box.y0]), at(v, [v.box.x0, v.box.y0 + d]), 'V', -(9 + 7 * i), sizeText(d)))
      stack[v.name] = { below: xs.length, left: ys.length }
    }
  }

  // Overall dimensions: width and height on the front view, depth on the top view
  if (o.dims) {
    const f = views.FRONT, t = views.TOP
    const fc = (x: number, y: number) => at(f, [x, y]), tc = (x: number, y: number) => at(t, [x, y])
    linearDim(ents, fc(f.box.x0, f.box.y0), fc(f.box.x1, f.box.y0), 'H', -(9 + 7 * stack.FRONT.below), sizeText(f.w))
    linearDim(ents, fc(f.box.x0, f.box.y0), fc(f.box.x0, f.box.y1), 'V', -(9 + 7 * stack.FRONT.left), sizeText(f.h))
    linearDim(ents, tc(t.box.x0, t.box.y0), tc(t.box.x0, t.box.y1), 'V', -(9 + 7 * stack.TOP.left), sizeText(t.h))
  }

  // Frame, title block, notes
  const W = sheet.w, H = sheet.h
  const rect = (x0: number, y0: number, x1: number, y1: number) => ents.push(
    { k: 'line', a: [x0, y0], b: [x1, y0], layer: 'FRAME' }, { k: 'line', a: [x1, y0], b: [x1, y1], layer: 'FRAME' },
    { k: 'line', a: [x1, y1], b: [x0, y1], layer: 'FRAME' }, { k: 'line', a: [x0, y1], b: [x0, y0], layer: 'FRAME' })
  rect(FRAME, FRAME, W - FRAME, H - FRAME)
  const bx1 = W - FRAME, bx0 = bx1 - TB_W, by0 = FRAME, by1 = FRAME + TB_H
  rect(bx0, by0, bx1, by1)
  const hl = (y: number, x0 = bx0, x1 = bx1) => ents.push({ k: 'line', a: [x0, y], b: [x1, y], layer: 'FRAME' })
  const vl = (x: number, y0: number, y1: number) => ents.push({ k: 'line', a: [x, y0], b: [x, y1], layer: 'FRAME' })
  const cell = (x: number, y: number, label: string, value: string, h = TEXT_H) => {
    ents.push({ k: 'text', p: [x + 1.5, y - 3.2], h: 2, s: label, layer: 'TEXT', anchor: 'L' })
    ents.push({ k: 'text', p: [x + 1.5, y - 8.5], h, s: value, layer: 'TEXT', anchor: 'L' })
  }
  // rows from the top of the block: title (14), part no / material (13), scale / sheet / date / drawn (13)
  const r1 = by1 - 14, r2 = r1 - 13
  hl(r1); hl(r2)
  vl(bx0 + 100, r2, r1)
  vl(bx0 + 45, by0, r2); vl(bx0 + 90, by0, r2); vl(bx0 + 135, by0, r2)
  cell(bx0, by1, 'TITLE', clip(o.title, 55), 5)
  cell(bx0, r1, 'PART NO.', clip(o.partNo, 40))
  cell(bx0 + 100, r1, 'MATERIAL', clip(o.material, 38))
  cell(bx0, r2, 'SCALE', scaleText(s))
  cell(bx0 + 45, r2, 'SHEET', o.sheet)
  cell(bx0 + 90, r2, 'DATE', clip(o.date, 14))
  cell(bx0 + 135, r2, 'DRAWN BY', clip(o.drawnBy, 14))
  // notes at the left of the band
  const noteLines = [`${o.angle === 'FIRST' ? 'FIRST' : 'THIRD'} ANGLE PROJECTION`, 'ALL DIMENSIONS IN mm', `GENERAL TOLERANCE: ${o.tolerance || '-'}`]
  if (o.weightKg !== null && Number.isFinite(o.weightKg)) noteLines.push(`MASS: ${Math.round(o.weightKg * 1000) / 1000} kg`)
  noteLines.forEach((t, i) => ents.push({ k: 'text', p: [FRAME + 3, by0 + 22 - i * 5], h: 3, s: t, layer: 'TEXT', anchor: 'L' }))

  return { svg: toSvg(ents, W, H), dxf: toDxf(ents), scale: s, sheet: { w: W, h: H }, notes, entities: ents }
}

// ── Writers ─────────────────────────────────────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const STYLE: Record<Layer, string> = {
  VISIBLE: 'stroke="#111" stroke-width="0.5" fill="none"',
  HIDDEN: 'stroke="#444" stroke-width="0.25" stroke-dasharray="3 1.5" fill="none"',
  DIM: 'stroke="#111" stroke-width="0.25" fill="none"',
  CENTER: 'stroke="#111" stroke-width="0.18" stroke-dasharray="8 1.5 1.5 1.5" fill="none"',
  FRAME: 'stroke="#111" stroke-width="0.7" fill="none"',
  TEXT: 'fill="#111"',
}

function toSvg(ents: Ent[], W: number, H: number): string {
  const y = (v: number) => fmt(H - v)
  const parts = ents.map(e => {
    if (e.k === 'line') return `<line x1="${fmt(e.a[0])}" y1="${y(e.a[1])}" x2="${fmt(e.b[0])}" y2="${y(e.b[1])}" ${STYLE[e.layer]}/>`
    if (e.k === 'circle') return `<circle cx="${fmt(e.c[0])}" cy="${y(e.c[1])}" r="${fmt(e.r)}" ${STYLE[e.layer]}/>`
    if (e.k === 'arc') {
      const sx = e.c[0] + e.r * Math.cos(e.a0 * D2R), sy = e.c[1] + e.r * Math.sin(e.a0 * D2R)
      const ex = e.c[0] + e.r * Math.cos(e.a1 * D2R), ey = e.c[1] + e.r * Math.sin(e.a1 * D2R)
      // counter-clockwise on paper (y up) is sweep flag 0 once y is flipped for the screen
      return `<path d="M ${fmt(sx)} ${y(sy)} A ${fmt(e.r)} ${fmt(e.r)} 0 ${sweepOf(e) > 180 ? 1 : 0} 0 ${fmt(ex)} ${y(ey)}" ${STYLE[e.layer]}/>`
    }
    const anchor = e.anchor === 'L' ? 'start' : e.anchor === 'C' ? 'middle' : 'end'
    const rot = e.rot ? ` transform="rotate(${-e.rot} ${fmt(e.p[0])} ${y(e.p[1])})"` : ''
    return `<text x="${fmt(e.p[0])}" y="${y(e.p[1])}" font-size="${fmt(e.h)}" font-family="Arial, Helvetica, sans-serif" text-anchor="${anchor}"${rot} ${STYLE.TEXT}>${esc(e.s)}</text>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#fff"/>${parts.join('')}</svg>`
}

/** DXF text is plain ASCII: the diameter and degree signs have their own codes */
const dxfText = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/Ø/g, '%%c').replace(/°/g, '%%d').replace(/×/g, 'x').replace(/[^\x20-\x7E]/g, '?')

const DXF_LAYERS: { name: Layer; color: number; ltype: string }[] = [
  { name: 'VISIBLE', color: 7, ltype: 'CONTINUOUS' }, { name: 'HIDDEN', color: 8, ltype: 'DASHED' }, { name: 'DIM', color: 3, ltype: 'CONTINUOUS' },
  { name: 'TEXT', color: 7, ltype: 'CONTINUOUS' }, { name: 'FRAME', color: 7, ltype: 'CONTINUOUS' }, { name: 'CENTER', color: 1, ltype: 'CENTER' },
]

/** DXF release 12 (ASCII), the most widely read: LINE, ARC, CIRCLE and TEXT entities on named layers, in paper millimetres */
export function toDxf(ents: Ent[]): string {
  const out: (string | number)[] = []
  const g = (code: number, value: string | number) => { out.push(code, typeof value === 'number' ? fmt(value) : value) }
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009'); g(0, 'ENDSEC')
  g(0, 'SECTION'); g(2, 'TABLES')
  g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 3)
  g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 0); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, 0)
  g(0, 'LTYPE'); g(2, 'DASHED'); g(70, 0); g(3, 'Dashed'); g(72, 65); g(73, 2); g(40, 4.5); g(49, 3); g(49, -1.5)
  g(0, 'LTYPE'); g(2, 'CENTER'); g(70, 0); g(3, 'Centre'); g(72, 65); g(73, 4); g(40, 12.5); g(49, 8); g(49, -1.5); g(49, 1.5); g(49, -1.5)
  g(0, 'ENDTAB')
  g(0, 'TABLE'); g(2, 'LAYER'); g(70, DXF_LAYERS.length)
  for (const l of DXF_LAYERS) { g(0, 'LAYER'); g(2, l.name); g(70, 0); g(62, l.color); g(6, l.ltype) }
  g(0, 'ENDTAB'); g(0, 'ENDSEC')
  g(0, 'SECTION'); g(2, 'ENTITIES')
  for (const e of ents) {
    if (e.k === 'line') { g(0, 'LINE'); g(8, e.layer); g(10, e.a[0]); g(20, e.a[1]); g(30, 0); g(11, e.b[0]); g(21, e.b[1]); g(31, 0) }
    else if (e.k === 'circle') { g(0, 'CIRCLE'); g(8, e.layer); g(10, e.c[0]); g(20, e.c[1]); g(30, 0); g(40, e.r) }
    else if (e.k === 'arc') { g(0, 'ARC'); g(8, e.layer); g(10, e.c[0]); g(20, e.c[1]); g(30, 0); g(40, e.r); g(50, e.a0); g(51, e.a1) }
    else {
      g(0, 'TEXT'); g(8, e.layer); g(10, e.p[0]); g(20, e.p[1]); g(30, 0); g(40, e.h); g(1, dxfText(e.s))
      if (e.rot) g(50, e.rot)
      if (e.anchor !== 'L') { g(72, e.anchor === 'C' ? 1 : 2); g(11, e.p[0]); g(21, e.p[1]); g(31, 0) }
    }
  }
  g(0, 'ENDSEC'); g(0, 'EOF')
  return out.join('\n') + '\n'
}

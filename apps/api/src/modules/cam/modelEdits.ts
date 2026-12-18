// The model editor's overlay, as pure functions: the customer's model is never changed; these turn the saved edits
// (stock, added holes / pockets / bosses / edge marks, fixtures) into what the rest of CAM already reads:
//  - added holes and pockets are put after the model's own in the same PartFeatures lists (so H7, P3 … by-hand
//    operations, proposals, face lists and the drilling / pocket code see them like any hole or pocket of the model),
//  - the stock becomes a resolved shape for 3D roughing and the simulator,
//  - fixtures become boxes and cylinders in the machining frame, and a static clearance check compares them with the
//    stock and the finished part.
// All positions are in the machining frame: X / Y across the main axis as seen from end A, Z along it from the frame's origin.
import type { Hole, PartFeatures } from './features'
import { type Face, type V, dot, sub } from './step'
import { round3 } from './features'
import { circleLoop, type P2, type Pocket, type Seg2 } from './pockets'
import type { AssemblyChoice, FeatureEdit, FixtureEdit, StockEdit } from './camModelEdits.validation'

export interface ModelEdits { stock: StockEdit | null; features: FeatureEdit[]; fixtures: FixtureEdit[]; assembly?: AssemblyChoice | null }
export const NO_EDITS: ModelEdits = { stock: null, features: [], fixtures: [] }

/** A rectangle (corner radius `r`) as a counter-clockwise outline, the metal to remove on its left */
export function rectLoop(cx: number, cy: number, w: number, l: number, r = 0): Seg2[] {
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - l / 2, y1 = cy + l / 2
  if (r <= 1e-9) {
    const c: P2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
    return c.map((p, i) => ({ from: p, to: c[(i + 1) % 4] }))
  }
  const arc = (c: P2, from: P2, to: P2): Seg2 => ({ from, to, arc: { c, r, ccw: true } })
  return [
    { from: [x0 + r, y0], to: [x1 - r, y0] }, arc([x1 - r, y0 + r], [x1 - r, y0], [x1, y0 + r]),
    { from: [x1, y0 + r], to: [x1, y1 - r] }, arc([x1 - r, y1 - r], [x1, y1 - r], [x1 - r, y1]),
    { from: [x1 - r, y1], to: [x0 + r, y1] }, arc([x0 + r, y1 - r], [x0 + r, y1], [x0, y1 - r]),
    { from: [x0, y1 - r], to: [x0, y0 + r] }, arc([x0 + r, y0 + r], [x0, y0 + r], [x0 + r, y0]),
  ]
}

const label = (f: FeatureEdit) => ('note' in f && f.note ? f.note : '')

/** The ids a typed feature gets in the model's lists (H…, P…), so the screen can show which entry became which */
export interface AddedFeature { id: string; to: string }

/** The part with the added holes and pockets after its own. Bosses, chamfers and fillets stay marks (see `marks`). */
export function applyEdits(part: PartFeatures, edits: ModelEdits): { part: PartFeatures; added: AddedFeature[]; notes: string[] } {
  if (!edits.features.length) return { part, added: [], notes: [] }
  const holes: Hole[] = [...part.holes]
  const pockets: Pocket[] = [...part.pockets]
  const added: AddedFeature[] = []
  const notes: string[] = []
  // Positions are as seen from the side they are on: side B has Y turned over
  const inside = (x: number, y: number, side: 'A' | 'B') => {
    const ya = side === 'B' ? -y : y
    return part.turned ? Math.hypot(x, y) <= part.maxDia / 2 + 0.01 : x >= part.extent.x[0] - 0.01 && x <= part.extent.x[1] + 0.01 && ya >= part.extent.y[0] - 0.01 && ya <= part.extent.y[1] + 0.01
  }
  for (const f of edits.features) {
    if (f.type === 'HOLE') {
      const through = f.depth === null || f.depth >= part.length - 0.001
      const depth = through ? part.length : f.depth!
      if (!inside(f.x, f.y, f.side)) notes.push(`Added hole Ø${f.dia} at X${f.x} Y${f.y} lies outside the part's outline. Check its position.`)
      added.push({ id: f.id, to: `H${holes.length}` })
      holes.push({ dia: f.dia, x: f.x, y: f.y, top: 0, bottom: round3(-depth), through, flat: false, side: f.side, angle: null, note: null })
    } else if (f.type === 'POCKET') {
      const depth = Math.min(f.depth, part.length)
      const loop = f.shape === 'ROUND' ? circleLoop([f.x, f.y], f.dia! / 2) : rectLoop(f.x, f.y, f.width!, f.length!, f.cornerR)
      if (!inside(f.x, f.y, f.side)) notes.push(`Added pocket at X${f.x} Y${f.y} lies outside the part's outline. Check its position.`)
      if (f.depth > part.length) notes.push(`Added pocket at X${f.x} Y${f.y} is ${f.depth} deep but the part is ${round3(part.length)} long: cut as a through pocket.`)
      added.push({ id: f.id, to: `P${pockets.length}` })
      pockets.push({ side: f.side, top: 0, floor: round3(-depth), through: f.depth >= part.length - 0.001, loops: [loop] })
    }
  }
  return { part: { ...part, holes, pockets }, added, notes }
}

export interface Mark { id: string; type: 'BOSS' | 'CHAMFER' | 'FILLET'; side: 'A' | 'B'; text: string }
/** Bosses and edge marks: kept and listed, drawn on the model, not cut by this version (told to the person) */
export function marksOf(edits: ModelEdits): Mark[] {
  return edits.features.flatMap((f): Mark[] => {
    if (f.type === 'BOSS') return [{ id: f.id, type: 'BOSS', side: f.side, text: `Boss ${f.shape === 'ROUND' ? `Ø${f.dia}` : `${f.width} × ${f.length}`} × ${f.height} high at X${f.x} Y${f.y}` }]
    if (f.type === 'CHAMFER') return [{ id: f.id, type: 'CHAMFER', side: f.side, text: `Chamfer ${f.size} on ${f.where}` }]
    if (f.type === 'FILLET') return [{ id: f.id, type: 'FILLET', side: f.side, text: `Fillet R${f.radius} on ${f.where}` }]
    return []
  })
}

/** What each feature of the edit list says in the by-hand list: the same words as the model's own */
export const describeEdit = (f: FeatureEdit): string => {
  if (f.type === 'HOLE') return `Hole Ø${f.dia} at X${f.x} Y${f.y}, ${f.depth === null ? 'through' : `${f.depth} deep`}${label(f) ? ` · ${label(f)}` : ''}`
  if (f.type === 'POCKET') return `${f.shape === 'ROUND' ? `Round pocket Ø${f.dia}` : `Pocket ${f.width} × ${f.length}`} at X${f.x} Y${f.y}, ${f.depth} deep`
  if (f.type === 'BOSS') return `Boss ${f.shape === 'ROUND' ? `Ø${f.dia}` : `${f.width} × ${f.length}`}, ${f.height} high`
  if (f.type === 'CHAMFER') return `Chamfer ${f.size} on ${f.where}`
  return `Fillet R${f.radius} on ${f.where}`
}

/* ── The stock ─────────────────────────────────────────────────────────────────────────────────────── */

export interface ResolvedStock {
  shape: 'BOX' | 'CYLINDER' | 'TUBE' | 'POLYGON'
  /** The blank's box across the axis (as seen from end A) and its height range along the axis */
  x: [number, number]; y: [number, number]; z: [number, number]
  /** Round shapes */
  dia: number | null; bore: number | null; cx: number; cy: number
  /** Outline shapes */
  outline: P2[] | null
  /** In words, for the screen and the notes */
  text: string
}

const bounds = (pts: P2[]): { x: [number, number]; y: [number, number] } => ({
  x: [Math.min(...pts.map(p => p[0])), Math.max(...pts.map(p => p[0]))], y: [Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[1]))],
})

/** The stock as a shape in the machining frame; null when none is drawn (the automatic stock is used) */
export function resolveStock(s: StockEdit | null, part: PartFeatures): ResolvedStock | null {
  if (!s) return null
  const zTop = part.zMax + (s.shape === 'FROM_MODEL' ? s.margin : s.topExtra)
  const zBottom = s.shape === 'FROM_MODEL' ? part.zMin - s.margin : s.height ? zTop - s.height : part.zMin
  const z: [number, number] = [round3(Math.min(zTop, zBottom)), round3(Math.max(zTop, zBottom))]
  const long = round3(z[1] - z[0])
  const cx = s.centerX, cy = s.centerY
  if (s.shape === 'FROM_MODEL') {
    const reach = part.turned ? part.maxDia / 2 : null
    const x: [number, number] = reach ? [-reach, reach] : [part.extent.x[0], part.extent.x[1]]
    const y: [number, number] = reach ? [-reach, reach] : [part.extent.y[0], part.extent.y[1]]
    const m = s.margin
    return { shape: 'BOX', x: [round3(x[0] - m), round3(x[1] + m)], y: [round3(y[0] - m), round3(y[1] + m)], z, dia: null, bore: null, cx: 0, cy: 0, outline: null, text: `Model box plus ${m} mm: ${round3(x[1] - x[0] + 2 * m)} × ${round3(y[1] - y[0] + 2 * m)} × ${long}` }
  }
  if (s.shape === 'BOX') {
    return { shape: 'BOX', x: [round3(cx - s.sizeX! / 2), round3(cx + s.sizeX! / 2)], y: [round3(cy - s.sizeY! / 2), round3(cy + s.sizeY! / 2)], z, dia: null, bore: null, cx, cy, outline: null, text: `Block ${s.sizeX} × ${s.sizeY} × ${long}` }
  }
  if (s.shape === 'CYLINDER' || s.shape === 'TUBE') {
    const r = s.dia! / 2
    return { shape: s.shape, x: [round3(cx - r), round3(cx + r)], y: [round3(cy - r), round3(cy + r)], z, dia: s.dia!, bore: s.shape === 'TUBE' ? s.bore! : null, cx, cy, outline: null, text: s.shape === 'TUBE' ? `Tube Ø${s.dia} × Ø${s.bore} bore × ${long}` : `Bar Ø${s.dia} × ${long}` }
  }
  const pts = (s.outline ?? []).map(([x, y]) => [x + cx, y + cy] as P2)
  const b = bounds(pts)
  return { shape: 'POLYGON', x: [round3(b.x[0]), round3(b.x[1])], y: [round3(b.y[0]), round3(b.y[1])], z, dia: null, bore: null, cx, cy, outline: pts, text: `Drawn outline of ${pts.length} corners, ${round3(b.x[1] - b.x[0])} × ${round3(b.y[1] - b.y[0])} × ${long}` }
}

/** The stock's box as 3D roughing reads it for one side: X0, Y0, X1, Y1 as seen from that side (side B has Y turned over) */
export function stockBoxForSide(stock: ResolvedStock, side: 'A' | 'B'): [number, number, number, number] {
  return side === 'A' ? [stock.x[0], stock.y[0], stock.x[1], stock.y[1]] : [stock.x[0], -stock.y[1], stock.x[1], -stock.y[0]]
}

/** Does a point (across the axis) lie inside the stock's cross-section? Used to see whether the part fits */
export function stockHolds(stock: ResolvedStock, x: number, y: number): boolean {
  if (stock.shape === 'BOX') return x >= stock.x[0] - 1e-6 && x <= stock.x[1] + 1e-6 && y >= stock.y[0] - 1e-6 && y <= stock.y[1] + 1e-6
  if (stock.shape === 'POLYGON') {
    const ring = stock.outline!
    let hit = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j]
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit
    }
    return hit
  }
  const d = Math.hypot(x - stock.cx, y - stock.cy)
  return d <= stock.dia! / 2 + 1e-6 && (stock.bore === null || d >= stock.bore / 2 - 1e-6)
}

/** Everything the screens and the simulator read of the overlay, in one document */
export function editsView(base: PartFeatures, edits: ModelEdits, added: AddedFeature[], notes: string[], modelFixtures: ResolvedFixture[] = []) {
  const stock = resolveStock(edits.stock, base)
  const fixtures = [...resolveFixtures(edits.fixtures), ...modelFixtures]
  return { stock, fixtures, features: edits.features, marks: marksOf(edits), added, notes, findings: clearance(base, stock, fixtures) }
}

/* ── Fixtures and the static clearance check ───────────────────────────────────────────────────────── */

export interface ResolvedFixture {
  id: string; name: string; kind: FixtureEdit['kind']; shape: 'BOX' | 'CYLINDER'
  /** Bounding box in the machining frame */
  x: [number, number]; y: [number, number]; z: [number, number]
  dia: number | null; cx: number; cy: number
  /** Taken from a body of the assembly file (its box), not drawn in the editor */
  fromModel?: true
}

export function resolveFixtures(list: FixtureEdit[]): ResolvedFixture[] {
  return list.map((f) => {
    const z: [number, number] = [round3(f.zTop - f.height), round3(f.zTop)]
    if (f.shape === 'CYLINDER') {
      const r = f.dia! / 2
      return { id: f.id, name: f.name, kind: f.kind, shape: 'CYLINDER', x: [round3(f.x - r), round3(f.x + r)], y: [round3(f.y - r), round3(f.y + r)], z, dia: f.dia!, cx: f.x, cy: f.y }
    }
    return { id: f.id, name: f.name, kind: f.kind, shape: 'BOX', x: [round3(f.x - f.sizeX! / 2), round3(f.x + f.sizeX! / 2)], y: [round3(f.y - f.sizeY! / 2), round3(f.y + f.sizeY! / 2)], z, dia: null, cx: f.x, cy: f.y }
  })
}

const overlap = (a: [number, number], b: [number, number]) => Math.min(a[1], b[1]) - Math.max(a[0], b[0])
export interface Finding { level: 'warn' | 'note'; text: string }

/** Do two fixtures' solids share space? Round ones are tested as circles, the rest by their boxes */
function touches(a: ResolvedFixture, b: ResolvedFixture): boolean {
  if (overlap(a.z, b.z) <= 0.01) return false
  if (a.shape === 'CYLINDER' && b.shape === 'CYLINDER') return Math.hypot(a.cx - b.cx, a.cy - b.cy) < (a.dia! + b.dia!) / 2 - 0.01
  return overlap(a.x, b.x) > 0.01 && overlap(a.y, b.y) > 0.01
}

/**
 * A static check, not a tool path simulation: the stock must hold the finished part, fixtures must not take the
 * space of the finished part, nor each other's. Where a fixture grips the stock it is told as a note.
 */
export function clearance(part: PartFeatures, stock: ResolvedStock | null, fixtures: ResolvedFixture[]): Finding[] {
  const out: Finding[] = []
  const px = part.turned ? [-part.maxDia / 2, part.maxDia / 2] as [number, number] : part.extent.x
  const py = part.turned ? [-part.maxDia / 2, part.maxDia / 2] as [number, number] : part.extent.y
  const pz: [number, number] = [part.zMin, part.zMax]
  if (stock) {
    const corners: P2[] = [[px[0], py[0]], [px[1], py[0]], [px[1], py[1]], [px[0], py[1]]]
    const probe = part.turned
      ? Array.from({ length: 16 }, (_, i): P2 => [Math.cos(i * Math.PI / 8) * part.maxDia / 2, Math.sin(i * Math.PI / 8) * part.maxDia / 2])
      : corners
    const missing = probe.filter(([x, y]) => !stockHolds(stock, x, y)).length
    if (missing) out.push({ level: 'warn', text: `The stock does not cover the whole part seen from above (${missing} of ${probe.length} outline points are outside it). Make the stock bigger or move it.` })
    if (stock.z[0] > part.zMin + 0.01) out.push({ level: 'warn', text: `The stock stops ${round3(stock.z[0] - part.zMin)} mm short of the part's low end.` })
    if (stock.z[1] < part.zMax - 0.01) out.push({ level: 'warn', text: `The stock stops ${round3(part.zMax - stock.z[1])} mm short of the part's high end.` })
  }
  for (const f of fixtures) {
    const inX = overlap(f.x, px), inY = overlap(f.y, py), inZ = overlap(f.z, pz)
    if (inX > 0.01 && inY > 0.01 && inZ > 0.01) {
      out.push({ level: 'warn', text: `${f.name} occupies space of the finished part (${round3(inX)} × ${round3(inY)} × ${round3(inZ)} mm). Fine if it only holds the part there and this setup does not cut that area; otherwise move it.` })
    } else if (stock && overlap(f.x, stock.x) > 0.01 && overlap(f.y, stock.y) > 0.01 && overlap(f.z, stock.z) > 0.01) {
      out.push({ level: 'note', text: `${f.name} holds the stock over ${round3(overlap(f.z, stock.z))} mm of its height.` })
    }
  }
  for (let i = 0; i < fixtures.length; i++) for (let j = i + 1; j < fixtures.length; j++) {
    if (touches(fixtures[i], fixtures[j])) out.push({ level: 'note', text: `${fixtures[i].name} and ${fixtures[j].name} share space. Check that they are not drawn twice.` })
  }
  return out
}

/**
 * The bodies of an assembly file that were marked as fixtures, as boxes in the part's machining frame. The box of a body is
 * a safe (never too small) stand-in for the body: the clearance check may say "occupies space" for a clamp whose box
 * reaches over the part but whose metal does not. Round and curved bodies are boxed by their outline points.
 */
export function fixturesFromModel(solid: { fixtureBodies?: { id: string; name: string; faces: Face[] }[] }, part: PartFeatures): ResolvedFixture[] {
  const { o, d, u, v } = part.frame
  const at = (p: V): V => { const q = sub(p, o); return [dot(q, u), dot(q, v), dot(q, d)] }
  return (solid.fixtureBodies ?? []).flatMap((body): ResolvedFixture[] => {
    const min: V = [Infinity, Infinity, Infinity], max: V = [-Infinity, -Infinity, -Infinity]
    const see = (p: V) => { const q = at(p); for (let k = 0; k < 3; k++) { if (q[k] < min[k]) min[k] = q[k]; if (q[k] > max[k]) max[k] = q[k] } }
    for (const f of body.faces) {
      f.pts.forEach(see)
      for (const loop of f.bounds) for (const e of loop) e.pts.forEach(see)
      f.nurbs?.poles.forEach(see)
    }
    if (min[0] === Infinity) return []
    return [{
      id: `model:${body.id}`, name: body.name || 'Fixture body', kind: 'BLOCK', shape: 'BOX', fromModel: true,
      x: [round3(min[0]), round3(max[0])], y: [round3(min[1]), round3(max[1])], z: [round3(min[2]), round3(max[2])],
      dia: null, cx: round3((min[0] + max[0]) / 2), cy: round3((min[1] + max[1]) / 2),
    }]
  })
}

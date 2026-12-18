// The model editor's pure rules: typed form text → the document the server takes (with plain-words errors), the other
// way round for editing, starting values, and the point on the model a click gives → side, X and Y of a feature.
import type {
  CamFeatureEdit, CamFixture, CamFixtureEdit, CamFixtureEditKind, CamFrame, CamModelEdits, CamStockEdit, CamStockShape, Point3,
} from './api'

type Part = CamModelEdits['part']
export type Built<T> = { value: T } | { error: string }

const blank = (s: string) => s.trim() === ''
const num = (s: string): number | null => { if (blank(s)) return null; const n = Number(s.replace(',', '.')); return Number.isFinite(n) ? n : NaN }
const shown = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(Math.round(n * 1000) / 1000))
const r3 = (n: number) => Math.round(n * 1000) / 1000

/** A new id for an entry: letters and digits, unique enough inside one model */
export const newEditId = () => `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** Reads a required number in a range; the message names the field */
function need(s: string, label: string, min: number, max: number): { n: number } | { error: string } {
  const n = num(s)
  if (n === null) return { error: `Give ${label}.` }
  if (Number.isNaN(n)) return { error: `${label[0].toUpperCase()}${label.slice(1)} must be a number.` }
  if (n < min || n > max) return { error: `${label[0].toUpperCase()}${label.slice(1)} must be between ${min} and ${max}.` }
  return { n }
}

/* ── Where a click on the model puts a feature ─────────────────────────────────────────────────────── */

/**
 * The point clicked on the model (the model's own coordinates) as a position for a feature: the end it is nearer to,
 * and X and Y as seen from that end (side B has Y turned over), the same numbers the by-hand list shows for holes.
 */
export function placeFromPoint(frame: CamFrame, p: Point3): { side: 'A' | 'B'; x: number; y: number; z: number } {
  const w = [p[0] - frame.o[0], p[1] - frame.o[1], p[2] - frame.o[2]]
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const z = dot(w, frame.d)
  const side = z >= (frame.zMin + frame.zMax) / 2 ? 'A' : 'B'
  const v = dot(w, frame.v)
  return { side, x: r3(dot(w, frame.u)), y: r3(side === 'A' ? v : -v), z: r3(z) }
}

/* ── Stock ─────────────────────────────────────────────────────────────────────────────────────────── */

export interface StockForm {
  shape: CamStockShape; sizeX: string; sizeY: string; dia: string; bore: string; height: string
  centerX: string; centerY: string; topExtra: string; margin: string
  /** One corner per line: "x y" or "x, y" */
  outline: string
}

/** Starting values from the part: a block or bar a few mm bigger than the part, centred on it */
export function stockDefaults(part: Part, shape: CamStockShape = 'BOX'): StockForm {
  const w = part.extent.x[1] - part.extent.x[0], l = part.extent.y[1] - part.extent.y[0]
  const cx = (part.extent.x[0] + part.extent.x[1]) / 2, cy = (part.extent.y[0] + part.extent.y[1]) / 2
  return {
    shape, sizeX: shown(Math.ceil(w + 4)), sizeY: shown(Math.ceil(l + 4)), dia: shown(Math.ceil((part.turned ? part.maxDia : Math.hypot(w, l)) + 4)), bore: '',
    height: '', centerX: part.turned ? '0' : shown(cx), centerY: part.turned ? '0' : shown(cy), topExtra: '2', margin: '2', outline: '',
  }
}

export function formOfStock(s: CamStockEdit): StockForm {
  return {
    shape: s.shape, sizeX: shown(s.sizeX), sizeY: shown(s.sizeY), dia: shown(s.dia), bore: shown(s.bore), height: shown(s.height),
    centerX: shown(s.centerX), centerY: shown(s.centerY), topExtra: shown(s.topExtra), margin: shown(s.margin),
    outline: (s.outline ?? []).map(p => `${p[0]} ${p[1]}`).join('\n'),
  }
}

/** The corners typed one per line */
export function parseOutline(text: string): Built<[number, number][]> {
  const pts: [number, number][] = []
  for (const [i, line] of text.split('\n').map(l => l.trim()).filter(Boolean).entries()) {
    const parts = line.split(/[\s,;]+/).filter(Boolean)
    const x = Number(parts[0]?.replace(',', '.')), y = Number(parts[1]?.replace(',', '.'))
    if (parts.length !== 2 || !Number.isFinite(x) || !Number.isFinite(y)) return { error: `Corner ${i + 1} must be two numbers, X and Y, such as 10 25.` }
    pts.push([x, y])
  }
  if (pts.length < 3) return { error: 'Give at least 3 corners, one per line.' }
  if (pts.length > 60) return { error: 'At most 60 corners.' }
  return { value: pts }
}

export function buildStock(f: StockForm): Built<CamStockEdit> {
  const pos = (s: string, label: string) => need(s, label, -5000, 5000)
  const cx = pos(f.centerX, 'the centre X'), cy = pos(f.centerY, 'the centre Y'), top = need(f.topExtra, 'the extra on top', 0, 500), margin = need(f.margin, 'the margin', 0, 200)
  for (const r of [cx, cy, top, margin]) if ('error' in r) return r
  const base = { shape: f.shape, centerX: (cx as { n: number }).n, centerY: (cy as { n: number }).n, topExtra: (top as { n: number }).n, margin: (margin as { n: number }).n }
  let height: number | null = null
  if (!blank(f.height) && f.shape !== 'FROM_MODEL') {
    const h = need(f.height, 'the stock length', 0.1, 5000)
    if ('error' in h) return h
    height = h.n
  }
  if (f.shape === 'FROM_MODEL') return { value: base }
  if (f.shape === 'BOX') {
    const x = need(f.sizeX, 'the stock width (X)', 0.1, 5000), y = need(f.sizeY, 'the stock depth (Y)', 0.1, 5000)
    if ('error' in x) return x
    if ('error' in y) return y
    return { value: { ...base, sizeX: x.n, sizeY: y.n, height } }
  }
  if (f.shape === 'CYLINDER' || f.shape === 'TUBE') {
    const d = need(f.dia, 'the stock diameter', 0.1, 5000)
    if ('error' in d) return d
    if (f.shape === 'CYLINDER') return { value: { ...base, dia: d.n, height } }
    const b = need(f.bore, 'the bore of the tube', 0.1, 5000)
    if ('error' in b) return b
    if (b.n >= d.n) return { error: 'The bore must be smaller than the diameter.' }
    return { value: { ...base, dia: d.n, bore: b.n, height } }
  }
  const o = parseOutline(f.outline)
  if ('error' in o) return o
  return { value: { ...base, outline: o.value, height } }
}

/* ── Features ──────────────────────────────────────────────────────────────────────────────────────── */

export type FeatureType = CamFeatureEdit['type']
export const FEATURE_LABEL: Record<FeatureType, string> = { HOLE: 'Hole', POCKET: 'Pocket', BOSS: 'Boss', CHAMFER: 'Chamfer mark', FILLET: 'Fillet mark' }

export interface FeatureForm {
  type: FeatureType; side: 'A' | 'B'; x: string; y: string
  dia: string; depth: string; shape: 'RECT' | 'ROUND'; width: string; length: string; cornerR: string; height: string
  where: string; size: string; radius: string; note: string
}
export const EMPTY_FEATURE: FeatureForm = {
  type: 'HOLE', side: 'A', x: '0', y: '0', dia: '', depth: '', shape: 'RECT', width: '', length: '', cornerR: '0', height: '', where: '', size: '', radius: '', note: '',
}

export function formOfFeature(f: CamFeatureEdit): FeatureForm {
  const base = { ...EMPTY_FEATURE, type: f.type, side: f.side, note: f.note ?? '' }
  switch (f.type) {
    case 'HOLE': return { ...base, x: shown(f.x), y: shown(f.y), dia: shown(f.dia), depth: shown(f.depth) }
    case 'POCKET': return { ...base, x: shown(f.x), y: shown(f.y), shape: f.shape, width: shown(f.width), length: shown(f.length), dia: shown(f.dia), cornerR: shown(f.cornerR), depth: shown(f.depth) }
    case 'BOSS': return { ...base, x: shown(f.x), y: shown(f.y), shape: f.shape, width: shown(f.width), length: shown(f.length), dia: shown(f.dia), cornerR: shown(f.cornerR), height: shown(f.height) }
    case 'CHAMFER': return { ...base, where: f.where, size: shown(f.size) }
    case 'FILLET': return { ...base, where: f.where, radius: shown(f.radius) }
  }
}

/** The entry to save, or what is wrong with the form in plain words. `id` is kept when editing. */
export function buildFeature(f: FeatureForm, id: string): Built<CamFeatureEdit> {
  const note = f.note.trim() ? { note: f.note.trim().slice(0, 200) } : {}
  const common = { id, side: f.side, ...note }
  if (f.type === 'CHAMFER' || f.type === 'FILLET') {
    if (!f.where.trim()) return { error: 'Say where it is, for example "top edge of the flange".' }
    const v = f.type === 'CHAMFER' ? need(f.size, 'the chamfer size', 0.05, 50) : need(f.radius, 'the fillet radius', 0.05, 200)
    if ('error' in v) return v
    return { value: f.type === 'CHAMFER' ? { ...common, type: 'CHAMFER', where: f.where.trim(), size: v.n } : { ...common, type: 'FILLET', where: f.where.trim(), radius: v.n } }
  }
  const x = need(f.x, 'the X position', -5000, 5000), y = need(f.y, 'the Y position', -5000, 5000)
  if ('error' in x) return x
  if ('error' in y) return y
  if (f.type === 'HOLE') {
    const dia = need(f.dia, 'the hole diameter', 0.1, 500)
    if ('error' in dia) return dia
    let depth: number | null = null
    if (!blank(f.depth)) {
      const d = need(f.depth, 'the depth', 0.1, 2000)
      if ('error' in d) return d
      depth = d.n
    }
    return { value: { ...common, type: 'HOLE', x: x.n, y: y.n, dia: dia.n, depth } }
  }
  const sizes = f.shape === 'ROUND' ? need(f.dia, 'the diameter', 0.1, 5000) : need(f.width, 'the width (X)', 0.1, 5000)
  if ('error' in sizes) return sizes
  let shapeFields: { shape: 'RECT' | 'ROUND'; width?: number; length?: number; dia?: number; cornerR: number } = { shape: 'ROUND', dia: sizes.n, cornerR: 0 }
  if (f.shape === 'RECT') {
    const l = need(f.length, 'the length (Y)', 0.1, 5000), r = need(f.cornerR || '0', 'the corner radius', 0, 500)
    if ('error' in l) return l
    if ('error' in r) return r
    if (r.n > Math.min(sizes.n, l.n) / 2) return { error: 'The corner radius cannot be more than half the width.' }
    shapeFields = { shape: 'RECT', width: sizes.n, length: l.n, cornerR: r.n }
  }
  if (f.type === 'POCKET') {
    const d = need(f.depth, 'the pocket depth', 0.1, 2000)
    if ('error' in d) return d
    return { value: { ...common, type: 'POCKET', x: x.n, y: y.n, ...shapeFields, depth: d.n } }
  }
  const h = need(f.height, 'the boss height', 0.1, 2000)
  if ('error' in h) return h
  return { value: { ...common, type: 'BOSS', x: x.n, y: y.n, ...shapeFields, height: h.n } }
}

/** One line for the list */
export function featureSummary(f: CamFeatureEdit): string {
  const side = `side ${f.side}`
  if (f.type === 'HOLE') return `Hole Ø${f.dia} at X${f.x} Y${f.y} · ${f.depth === null ? 'through' : `${f.depth} deep`} · ${side}`
  if (f.type === 'POCKET') return `${f.shape === 'ROUND' ? `Round pocket Ø${f.dia}` : `Pocket ${f.width} × ${f.length}`} at X${f.x} Y${f.y} · ${f.depth} deep · ${side}`
  if (f.type === 'BOSS') return `Boss ${f.shape === 'ROUND' ? `Ø${f.dia}` : `${f.width} × ${f.length}`} at X${f.x} Y${f.y} · ${f.height} high · ${side}`
  if (f.type === 'CHAMFER') return `Chamfer ${f.size} on ${f.where} · ${side}`
  return `Fillet R${f.radius} on ${f.where} · ${side}`
}

/* ── Fixtures ──────────────────────────────────────────────────────────────────────────────────────── */

export interface FixtureForm {
  name: string; kind: CamFixtureEditKind; shape: 'BOX' | 'CYLINDER'
  x: string; y: string; zTop: string; sizeX: string; sizeY: string; dia: string; height: string; note: string
}
export const EMPTY_FIXTURE: FixtureForm = { name: '', kind: 'VICE', shape: 'BOX', x: '0', y: '0', zTop: '0', sizeX: '', sizeY: '', dia: '', height: '', note: '' }

/**
 * Starting values for a kind of fixture round this part: assumptions to change to the real sizes (the screen says so).
 * A vice is placed under the part, a chuck behind its low end.
 */
export function fixtureDefaults(kind: CamFixtureEditKind, part: Part): FixtureForm {
  const w = part.extent.x[1] - part.extent.x[0], l = part.extent.y[1] - part.extent.y[0]
  const cx = (part.extent.x[0] + part.extent.x[1]) / 2, cy = (part.extent.y[0] + part.extent.y[1]) / 2
  const base = { ...EMPTY_FIXTURE, kind, name: CAM_FIXTURE_NAME[kind] }
  switch (kind) {
    case 'CHUCK': return { ...base, shape: 'CYLINDER', x: '0', y: '0', dia: shown(Math.max(165, Math.ceil(part.maxDia + 60))), height: '80', zTop: shown(part.zMin - 20) }
    case 'JAWS': return { ...base, shape: 'CYLINDER', x: '0', y: '0', dia: shown(Math.ceil(part.maxDia + 30)), height: '40', zTop: shown(part.zMin + 20) }
    case 'VICE': return { ...base, shape: 'BOX', x: shown(cx), y: shown(cy), sizeX: shown(Math.ceil(w + 80)), sizeY: shown(Math.max(Math.ceil(l + 40), 100)), height: '40', zTop: shown(part.zMin + 10) }
    case 'CLAMP': return { ...base, shape: 'BOX', x: shown(part.extent.x[1] + 15), y: shown(cy), sizeX: '30', sizeY: '25', height: '25', zTop: shown(part.zMin + 20) }
    case 'PLATE': return { ...base, shape: 'BOX', x: shown(cx), y: shown(cy), sizeX: shown(Math.ceil(w + 120)), sizeY: shown(Math.ceil(l + 120)), height: '25', zTop: shown(part.zMin - 5) }
    default: return { ...base, shape: 'BOX', x: shown(cx), y: shown(cy), sizeX: '50', sizeY: '50', height: '30', zTop: shown(part.zMin) }
  }
}
export const CAM_FIXTURE_NAME: Record<CamFixtureEditKind, string> = { VICE: 'Vice', CHUCK: 'Chuck', JAWS: 'Jaws', CLAMP: 'Clamp', BLOCK: 'Block', PLATE: 'Plate' }

/** A fixture of the company's library as a placed shape: the library's sizes, put in the default place for its kind */
export function fixtureFromLibrary(fx: CamFixture, part: Part): FixtureForm {
  const n = (v: string | null) => (v === null ? null : Number(v))
  const kind: CamFixtureEditKind = fx.kind === 'VICE' ? 'VICE' : fx.kind === 'CHUCK' ? 'CHUCK' : fx.kind === 'SOFT_JAWS' ? 'JAWS' : 'BLOCK'
  const form = fixtureDefaults(kind, part)
  const out = n(fx.outerDiaMm) ?? n(fx.flangeDiaMm), len = n(fx.lengthMm) ?? n(fx.bodyHeightMm) ?? n(fx.gaugeLengthMm)
  if (fx.kind === 'VICE') return { ...form, name: fx.name, sizeX: shown(out) || form.sizeX, sizeY: shown(len) || form.sizeY, height: shown(n(fx.bodyHeightMm) ?? n(fx.jawHeightMm)) || form.height }
  if (kind === 'CHUCK' || kind === 'JAWS') return { ...form, name: fx.name, dia: shown(out) || form.dia, height: shown(len) || form.height }
  // A holder or other: a round body from the library sizes
  return { ...form, name: fx.name, shape: 'CYLINDER', dia: shown(out) || '60', height: shown(len) || '60', zTop: shown(part.zMax + (len ?? 60)) }
}

export function formOfFixture(f: CamFixtureEdit): FixtureForm {
  return { name: f.name, kind: f.kind, shape: f.shape, x: shown(f.x), y: shown(f.y), zTop: shown(f.zTop), sizeX: shown(f.sizeX), sizeY: shown(f.sizeY), dia: shown(f.dia), height: shown(f.height), note: f.note ?? '' }
}

export function buildFixture(f: FixtureForm, id: string): Built<CamFixtureEdit> {
  if (!f.name.trim()) return { error: 'Give the fixture a name.' }
  const x = need(f.x, 'the X position', -5000, 5000), y = need(f.y, 'the Y position', -5000, 5000), z = need(f.zTop, 'the height of its top (Z)', -5000, 5000), h = need(f.height, 'its height', 0.1, 5000)
  for (const r of [x, y, z, h]) if ('error' in r) return r
  const base = { id, name: f.name.trim().slice(0, 80), kind: f.kind, shape: f.shape, x: (x as { n: number }).n, y: (y as { n: number }).n, zTop: (z as { n: number }).n, height: (h as { n: number }).n, ...(f.note.trim() ? { note: f.note.trim().slice(0, 200) } : {}) }
  if (f.shape === 'CYLINDER') {
    const d = need(f.dia, 'the diameter', 0.1, 5000)
    if ('error' in d) return d
    return { value: { ...base, dia: d.n } }
  }
  const sx = need(f.sizeX, 'the width (X)', 0.1, 5000), sy = need(f.sizeY, 'the depth (Y)', 0.1, 5000)
  if ('error' in sx) return sx
  if ('error' in sy) return sy
  return { value: { ...base, sizeX: sx.n, sizeY: sy.n } }
}

export function fixtureSummary(f: CamFixtureEdit): string {
  const size = f.shape === 'CYLINDER' ? `Ø${f.dia} × ${f.height}` : `${f.sizeX} × ${f.sizeY} × ${f.height}`
  return `${size} at X${f.x} Y${f.y}, top at Z${f.zTop}`
}

/** Change one entry of a list by id (in place), or add it at the end */
export function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  return list.some(x => x.id === item.id) ? list.map(x => (x.id === item.id ? item : x)) : [...list, item]
}

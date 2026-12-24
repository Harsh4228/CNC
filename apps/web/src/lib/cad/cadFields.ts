// What the modeller screen shows for each feature type: the starting values of a new one and the fields to edit it.
// Pure data and small helpers, so the form can be generated and tested without a browser or the kernel.
import type { CadDoc, Feature, FeatureType, Loop, Profile } from './cadDoc'
import { newFeatureId } from './cadDoc'
import { THREADS } from './cadThreads'

export type LoopKind = Loop['kind']
export const LOOP_KINDS: { value: LoopKind; label: string }[] = [
  { value: 'RECT', label: 'Rectangle' }, { value: 'CIRCLE', label: 'Circle' }, { value: 'ELLIPSE', label: 'Ellipse' },
  { value: 'REGULAR', label: 'Regular polygon' }, { value: 'SLOT', label: 'Slot' }, { value: 'POLYGON', label: 'Polygon (points)' },
  { value: 'PATH', label: 'Path (line, arc, curve)' },
]

export function defaultLoop(kind: LoopKind): Loop {
  switch (kind) {
    case 'RECT': return { kind, cx: 0, cy: 0, w: 40, h: 20 }
    case 'CIRCLE': return { kind, cx: 0, cy: 0, r: 10 }
    case 'ELLIPSE': return { kind, cx: 0, cy: 0, rx: 15, ry: 8 }
    case 'REGULAR': return { kind, cx: 0, cy: 0, sides: 6, r: 12 }
    case 'SLOT': return { kind, cx: 0, cy: 0, length: 30, width: 10 }
    case 'POLYGON': return { kind, points: [[-10, -10], [10, -10], [0, 10]] }
    case 'PATH': return { kind, start: [0, 0], segs: [{ t: 'L', to: [0, 30] }] }
  }
}

export const defaultProfile = (kind: LoopKind = 'RECT'): Profile => ({ plane: 'XY', offset: 0, outer: defaultLoop(kind) })

export type Field =
  | { path: string; label: string; kind: 'number'; min?: number; step?: number; unit?: string }
  | { path: string; label: string; kind: 'select'; options: { value: string; label: string }[] }
  | { path: string; label: string; kind: 'bool' }
  /** A number where empty means "through" */
  | { path: string; label: string; kind: 'through'; unit?: string }
  /** `on`: the sketch may also go on a datum plane or a picked face (extrudes and lofts) */
  | { path: string; label: string; kind: 'profile'; on?: boolean }
  | { path: string; label: string; kind: 'loop' }
  /** One of the earlier features (patterns and mirrors repeat it) */
  | { path: string; label: string; kind: 'ref' }
  /**
   * Edges or faces clicked in the 3D view (a list), or one flat face. Shown only while the field at `when.path` holds
   * `when.is` (edges: "Edges I click").
   */
  | { path: string; label: string; kind: 'pick'; what: PickWhat; when?: { path: string; is: string } }

/** What a pick field takes: several edges, several faces, or one flat face */
export type PickWhat = 'EDGES' | 'FACES' | 'FACE'

const opts = (...v: string[]) => v.map(x => ({ value: x, label: x }))
const MODE: Field = { path: 'mode', label: 'Adds or cuts', kind: 'select', options: [
  { value: 'ADD', label: 'Adds material' }, { value: 'CUT', label: 'Cuts material' }, { value: 'INTERSECT', label: 'Keeps only the overlap' },
] }
const EDGES: Field = { path: 'edges', label: 'Edges', kind: 'select', options: [
  { value: 'PICKED', label: 'Edges I click in the view' },
  { value: 'ALL', label: 'All edges' }, { value: 'VERTICAL', label: 'Vertical edges' }, { value: 'HORIZONTAL', label: 'Edges across' },
  { value: 'TOP', label: 'Top edges' }, { value: 'BOTTOM', label: 'Bottom edges' }, { value: 'CIRCULAR', label: 'Round edges' },
] }
const PICKED_EDGES: Field = { path: 'picked', label: 'Edges', kind: 'pick', what: 'EDGES', when: { path: 'edges', is: 'PICKED' } }
const PLANES = [{ value: 'XY', label: 'XY (top)' }, { value: 'XZ', label: 'XZ (front)' }, { value: 'YZ', label: 'YZ (side)' }]
const AXIS: Field = { path: 'axis', label: 'Axis', kind: 'select', options: opts('X', 'Y', 'Z') }
const XYZ: Field[] = [
  { path: 'cx', label: 'X', kind: 'number', unit: 'mm' }, { path: 'cy', label: 'Y', kind: 'number', unit: 'mm' }, { path: 'cz', label: 'Z', kind: 'number', unit: 'mm' },
]

export const FIELDS: Record<FeatureType, Field[]> = {
  EXTRUDE: [
    { path: 'profile', label: 'Sketch', kind: 'profile', on: true }, { path: 'depth', label: 'Depth', kind: 'number', min: 0.001, unit: 'mm' },
    { path: 'symmetric', label: 'Both sides of the sketch', kind: 'bool' }, { path: 'reverse', label: 'Other way', kind: 'bool' },
    { path: 'draft', label: 'Draft angle', kind: 'number', unit: '°' },
    { path: 'twist', label: 'Twist', kind: 'number', unit: '°' }, MODE,
  ],
  REVOLVE: [
    { path: 'profile', label: 'Sketch', kind: 'profile' }, { path: 'angle', label: 'Angle', kind: 'number', min: 1, unit: '°' }, AXIS, MODE,
  ],
  SWEEP: [{ path: 'profile', label: 'Section', kind: 'profile' }, { path: 'path', label: 'Path (on the XY plane)', kind: 'loop' }, MODE],
  LOFT: [
    { path: 'sections.0', label: 'First section', kind: 'profile', on: true }, { path: 'sections.1', label: 'Second section', kind: 'profile', on: true },
    { path: 'ruled', label: 'Straight sides', kind: 'bool' }, MODE,
  ],
  HOLE: [
    { path: 'face', label: 'From the', kind: 'select', options: [{ value: 'TOP', label: 'Top face' }, { value: 'BOTTOM', label: 'Bottom face' }, { value: 'PICKED', label: 'A flat face I click' }] },
    { path: 'on', label: 'Face (X and Y run across it from its middle)', kind: 'pick', what: 'FACE', when: { path: 'face', is: 'PICKED' } },
    { path: 'x', label: 'X', kind: 'number', unit: 'mm' }, { path: 'y', label: 'Y', kind: 'number', unit: 'mm' },
    { path: 'thread', label: 'Tapped (thread size sets the diameter)', kind: 'select', options: [{ value: '', label: 'Plain hole' }, ...THREADS.map(t => ({ value: t.name, label: `${t.name} — drill Ø${t.tapDrill}` }))] },
    { path: 'dia', label: 'Diameter', kind: 'number', min: 0.001, unit: 'mm' }, { path: 'depth', label: 'Depth (empty = through)', kind: 'through', unit: 'mm' },
    { path: 'cbore.dia', label: 'Counterbore diameter', kind: 'through', unit: 'mm' }, { path: 'cbore.depth', label: 'Counterbore depth', kind: 'through', unit: 'mm' },
    { path: 'csk.dia', label: 'Countersink diameter', kind: 'through', unit: 'mm' }, { path: 'csk.angle', label: 'Countersink angle', kind: 'through', unit: '°' },
  ],
  BOX: [...XYZ, { path: 'w', label: 'Width (X)', kind: 'number', min: 0.001, unit: 'mm' }, { path: 'l', label: 'Length (Y)', kind: 'number', min: 0.001, unit: 'mm' }, { path: 'h', label: 'Height (Z)', kind: 'number', min: 0.001, unit: 'mm' }, MODE],
  CYLINDER: [...XYZ, { path: 'r', label: 'Radius', kind: 'number', min: 0.001, unit: 'mm' }, { path: 'h', label: 'Height', kind: 'number', min: 0.001, unit: 'mm' }, AXIS, MODE],
  SPHERE: [...XYZ, { path: 'r', label: 'Radius', kind: 'number', min: 0.001, unit: 'mm' }, MODE],
  FILLET: [{ path: 'radius', label: 'Radius', kind: 'number', min: 0.001, unit: 'mm' }, EDGES, PICKED_EDGES],
  CHAMFER: [{ path: 'distance', label: 'Distance', kind: 'number', min: 0.001, unit: 'mm' }, EDGES, PICKED_EDGES],
  SHELL: [
    { path: 'thickness', label: 'Wall thickness', kind: 'number', min: 0.001, unit: 'mm' },
    { path: 'open', label: 'Open face', kind: 'select', options: [{ value: 'TOP', label: 'Top' }, { value: 'BOTTOM', label: 'Bottom' }, { value: 'PICKED', label: 'Faces I click in the view' }] },
    { path: 'faces', label: 'Open faces', kind: 'pick', what: 'FACES', when: { path: 'open', is: 'PICKED' } },
  ],
  DRAFT: [
    { path: 'angle', label: 'Draft angle', kind: 'number', unit: '°' },
    { path: 'faces', label: 'Faces to tilt', kind: 'pick', what: 'FACES' },
    { path: 'plane', label: 'Pull along the normal of', kind: 'select', options: PLANES },
    { path: 'offset', label: 'Plane offset (faces keep their size there)', kind: 'number', unit: 'mm' },
  ],
  DATUM: [
    { path: 'base', label: 'Starts on', kind: 'select', options: [...PLANES, { value: 'FACE', label: 'A flat face I click' }] },
    { path: 'face', label: 'Face', kind: 'pick', what: 'FACE', when: { path: 'base', is: 'FACE' } },
    { path: 'offset', label: 'Offset along its normal', kind: 'number', unit: 'mm' },
    { path: 'angle', label: 'Tilt', kind: 'number', unit: '°' },
    { path: 'about', label: 'Tilt about its', kind: 'select', options: [{ value: 'X', label: 'X axis' }, { value: 'Y', label: 'Y axis' }] },
  ],
  PATTERN_LINEAR: [
    { path: 'of', label: 'Repeat', kind: 'ref' }, { path: 'count', label: 'Count', kind: 'number', min: 2, step: 1 },
    { path: 'dx', label: 'Step X', kind: 'number', unit: 'mm' }, { path: 'dy', label: 'Step Y', kind: 'number', unit: 'mm' }, { path: 'dz', label: 'Step Z', kind: 'number', unit: 'mm' },
  ],
  PATTERN_CIRCULAR: [
    { path: 'of', label: 'Repeat', kind: 'ref' }, { path: 'count', label: 'Count', kind: 'number', min: 2, step: 1 }, AXIS,
    { path: 'angle', label: 'Spread over', kind: 'number', min: 1, unit: '°' },
    { path: 'cx', label: 'Centre X', kind: 'number', unit: 'mm' }, { path: 'cy', label: 'Centre Y', kind: 'number', unit: 'mm' },
  ],
  MIRROR: [{ path: 'of', label: 'Mirror', kind: 'ref' }, { path: 'plane', label: 'Across the plane', kind: 'select', options: opts('XY', 'XZ', 'YZ') }, { path: 'offset', label: 'Plane offset', kind: 'number', unit: 'mm' }],
  TRANSLATE: [{ path: 'dx', label: 'Move X', kind: 'number', unit: 'mm' }, { path: 'dy', label: 'Move Y', kind: 'number', unit: 'mm' }, { path: 'dz', label: 'Move Z', kind: 'number', unit: 'mm' }],
  ROTATE: [{ path: 'angle', label: 'Angle', kind: 'number', unit: '°' }, AXIS],
  SCALE: [{ path: 'factor', label: 'Factor', kind: 'number', min: 0.001, step: 0.1 }],
}

/** The features a pattern or mirror can repeat: the ones that make a shape */
export const REPEATABLE: FeatureType[] = ['EXTRUDE', 'REVOLVE', 'SWEEP', 'LOFT', 'HOLE', 'BOX', 'CYLINDER', 'SPHERE']

export function newFeature(type: FeatureType, doc: CadDoc, id = newFeatureId()): Feature {
  const lastRepeatable = [...doc.features].reverse().find(f => REPEATABLE.includes(f.type))?.id ?? ''
  const first = doc.features.length === 0
  const mode = first ? 'ADD' : 'CUT'
  const b = { id }
  switch (type) {
    case 'EXTRUDE': return { ...b, type, profile: defaultProfile(), depth: 10, mode: first ? 'ADD' : 'ADD' }
    case 'REVOLVE': return { ...b, type, profile: { plane: 'XZ', offset: 0, outer: { kind: 'RECT', cx: 10, cy: 15, w: 20, h: 30 } }, angle: 360, axis: 'Z', mode: 'ADD' }
    case 'SWEEP': return { ...b, type, profile: { plane: 'XZ', offset: 0, outer: { kind: 'CIRCLE', cx: 0, cy: 0, r: 2 } }, path: defaultLoop('PATH'), mode: 'ADD' }
    case 'LOFT': return { ...b, type, sections: [defaultProfile(), { ...defaultProfile('CIRCLE'), offset: 20 }], ruled: false, mode: 'ADD' }
    case 'HOLE': return { ...b, type, x: 0, y: 0, dia: 8, depth: null, face: 'TOP' }
    case 'BOX': return { ...b, type, cx: 0, cy: 0, cz: 0, w: 40, l: 20, h: 10, mode: first ? 'ADD' : mode }
    case 'CYLINDER': return { ...b, type, cx: 0, cy: 0, cz: 0, r: 10, h: 20, axis: 'Z', mode: first ? 'ADD' : mode }
    case 'SPHERE': return { ...b, type, cx: 0, cy: 0, cz: 0, r: 10, mode: first ? 'ADD' : mode }
    case 'FILLET': return { ...b, type, radius: 2, edges: 'VERTICAL' }
    case 'CHAMFER': return { ...b, type, distance: 1, edges: 'TOP' }
    case 'SHELL': return { ...b, type, thickness: 2, open: 'TOP' }
    case 'DRAFT': return { ...b, type, angle: 3, faces: [], plane: 'XY', offset: 0 }
    case 'DATUM': return { ...b, type, base: 'XY', offset: 20 }
    case 'PATTERN_LINEAR': return { ...b, type, of: lastRepeatable, count: 3, dx: 10, dy: 0, dz: 0 }
    case 'PATTERN_CIRCULAR': return { ...b, type, of: lastRepeatable, count: 4, axis: 'Z', angle: 360 }
    case 'MIRROR': return { ...b, type, of: lastRepeatable, plane: 'YZ' }
    case 'TRANSLATE': return { ...b, type, dx: 0, dy: 0, dz: 0 }
    case 'ROTATE': return { ...b, type, angle: 90, axis: 'Z' }
    case 'SCALE': return { ...b, type, factor: 1 }
  }
}

/** Read a value at a dotted path ("profile.outer.w", "sections.1") */
export function getAt(o: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), o)
}

/** A copy of `o` with the value at the dotted path replaced; `undefined` removes the key */
export function setAt<T>(o: T, path: string, value: unknown): T {
  const [head, ...rest] = path.split('.')
  const copy: unknown = Array.isArray(o) ? [...o] : { ...(o as object) }
  const rec = copy as Record<string, unknown>
  if (rest.length === 0) {
    if (value === undefined) delete rec[head]
    else rec[head] = value
  } else {
    rec[head] = setAt(rec[head] ?? {}, rest.join('.'), value)
  }
  return copy as T
}

/** The editable numbers of a loop, by kind */
export const LOOP_FIELDS: Record<Exclude<LoopKind, 'POLYGON' | 'PATH'>, { key: string; label: string; min?: number; step?: number }[]> = {
  RECT: [{ key: 'cx', label: 'Centre X' }, { key: 'cy', label: 'Centre Y' }, { key: 'w', label: 'Width', min: 0.001 }, { key: 'h', label: 'Height', min: 0.001 }, { key: 'r', label: 'Corner radius', min: 0 }],
  CIRCLE: [{ key: 'cx', label: 'Centre X' }, { key: 'cy', label: 'Centre Y' }, { key: 'r', label: 'Radius', min: 0.001 }],
  ELLIPSE: [{ key: 'cx', label: 'Centre X' }, { key: 'cy', label: 'Centre Y' }, { key: 'rx', label: 'Radius X', min: 0.001 }, { key: 'ry', label: 'Radius Y', min: 0.001 }],
  REGULAR: [{ key: 'cx', label: 'Centre X' }, { key: 'cy', label: 'Centre Y' }, { key: 'sides', label: 'Sides', min: 3, step: 1 }, { key: 'r', label: 'Radius', min: 0.001 }],
  SLOT: [{ key: 'cx', label: 'Centre X' }, { key: 'cy', label: 'Centre Y' }, { key: 'length', label: 'Length', min: 0.001 }, { key: 'width', label: 'Width', min: 0.001 }, { key: 'angle', label: 'Angle' }],
}

// Polygon points and path segments are typed as lines of text: "x y" per point; "L x y", "A viaX viaY x y", "S x y x y …" per segment
import type { PathSeg, Pt } from './cadDoc'

export const pointsToText = (pts: Pt[]) => pts.map(p => `${p[0]} ${p[1]}`).join('\n')

const nums = (s: string) => s.trim().split(/[\s,;]+/).filter(Boolean).map(Number)

export function textToPoints(text: string): Pt[] | string {
  const out: Pt[] = []
  for (const [i, line] of text.split('\n').entries()) {
    if (!line.trim()) continue
    const n = nums(line)
    if (n.length !== 2 || n.some(v => !Number.isFinite(v))) return `Line ${i + 1}: write two numbers, X then Y`
    out.push([n[0], n[1]])
  }
  return out
}

export const pathToText = (segs: PathSeg[]) => segs.map(s => s.t === 'L' ? `L ${s.to[0]} ${s.to[1]}` : s.t === 'A' ? `A ${s.via[0]} ${s.via[1]} ${s.to[0]} ${s.to[1]}` : `S ${s.through.map(p => `${p[0]} ${p[1]}`).join(' ')}`).join('\n')

export function textToPath(text: string): PathSeg[] | string {
  const out: PathSeg[] = []
  for (const [i, line] of text.split('\n').entries()) {
    const l = line.trim()
    if (!l) continue
    const t = l[0].toUpperCase()
    const n = nums(l.slice(1))
    const bad = n.some(v => !Number.isFinite(v))
    if (t === 'L' && n.length === 2 && !bad) out.push({ t: 'L', to: [n[0], n[1]] })
    else if (t === 'A' && n.length === 4 && !bad) out.push({ t: 'A', via: [n[0], n[1]], to: [n[2], n[3]] })
    else if (t === 'S' && n.length >= 2 && n.length % 2 === 0 && !bad) out.push({ t: 'S', through: Array.from({ length: n.length / 2 }, (_, k) => [n[2 * k], n[2 * k + 1]] as Pt) })
    else return `Line ${i + 1}: write L x y, A viaX viaY x y, or S x y x y …`
  }
  return out
}

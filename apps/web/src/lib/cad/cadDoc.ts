// The modeller's document: an ordered feature tree. Pure data (JSON), no kernel code, so it can be saved, validated,
// compared and tested without loading the 22 MB geometry kernel. Units are millimetres, degrees.
// Frame: sketches live on a plane (XY, XZ or YZ) moved along its normal by `offset`.

import type { SketchDef } from './cadSketch'
import { tapDrillOf } from './cadThreads'

export type PlaneName = 'XY' | 'XZ' | 'YZ'
export type Pt = [number, number]

/** One closed loop in a sketch */
export type Loop =
  | { kind: 'RECT'; cx: number; cy: number; w: number; h: number; r?: number }
  | { kind: 'CIRCLE'; cx: number; cy: number; r: number }
  | { kind: 'ELLIPSE'; cx: number; cy: number; rx: number; ry: number }
  | { kind: 'POLYGON'; points: Pt[] }
  | { kind: 'REGULAR'; cx: number; cy: number; sides: number; r: number }
  | { kind: 'SLOT'; cx: number; cy: number; length: number; width: number; angle?: number }
  | { kind: 'PATH'; start: Pt; segs: PathSeg[] }

export type PathSeg =
  | { t: 'L'; to: Pt }
  /** Arc through a middle point, to an end point */
  | { t: 'A'; via: Pt; to: Pt }
  /** Smooth curve through the points */
  | { t: 'S'; through: Pt[] }

/**
 * A profile: one outer loop and the holes cut in it. With `sketch`, the outline and holes come from a constrained sketch
 * (cadSketch.ts) and `outer` / `inner` are kept equal to its solution (cadParams.resolveDoc writes them).
 */
export interface Profile { plane: PlaneName; offset: number; outer: Loop; inner?: Loop[]; sketch?: SketchDef }

/** ADD joins the shape to the solid, CUT removes it, INTERSECT keeps only what the solid and the shape share */
export type Mode = 'ADD' | 'CUT' | 'INTERSECT'

export type Selector = 'ALL' | 'VERTICAL' | 'HORIZONTAL' | 'TOP' | 'BOTTOM' | 'CIRCULAR'

/**
 * `expr` maps a dotted path of a number in the feature ("depth", "profile.outer.w") to an expression of the part's
 * parameters. The number itself is always kept up to date beside it (see cadParams.resolveDoc).
 */
export interface Base { id: string; name?: string; suppressed?: boolean; expr?: Record<string, string> }

/** A named value of the part: its expression may use the parameters above it */
export interface Param { name: string; expr: string }

export type Feature = Base & (
  | { type: 'EXTRUDE'; profile: Profile; depth: number; symmetric?: boolean; mode: Mode; draft?: number; twist?: number }
  | { type: 'REVOLVE'; profile: Profile; angle: number; axis: 'X' | 'Y' | 'Z'; mode: Mode }
  | { type: 'SWEEP'; profile: Profile; path: Loop; mode: Mode }
  | { type: 'LOFT'; sections: Profile[]; ruled?: boolean; mode: Mode }
  /** `thread` ("M8", "M10x1.25"): a tapped hole, drilled at its tap-drill diameter; `dia` is then not used */
  | { type: 'HOLE'; x: number; y: number; dia: number; depth: number | null; face: 'TOP' | 'BOTTOM'; thread?: string; cbore?: { dia: number; depth: number }; csk?: { dia: number; angle: number } }
  | { type: 'BOX'; cx: number; cy: number; cz: number; w: number; l: number; h: number; mode: Mode }
  | { type: 'CYLINDER'; cx: number; cy: number; cz: number; r: number; h: number; axis: 'X' | 'Y' | 'Z'; mode: Mode }
  | { type: 'SPHERE'; cx: number; cy: number; cz: number; r: number; mode: Mode }
  | { type: 'FILLET'; radius: number; edges: Selector }
  | { type: 'CHAMFER'; distance: number; edges: Selector }
  | { type: 'SHELL'; thickness: number; open: 'TOP' | 'BOTTOM' }
  | { type: 'PATTERN_LINEAR'; of: string; count: number; dx: number; dy: number; dz: number }
  | { type: 'PATTERN_CIRCULAR'; of: string; count: number; axis: 'X' | 'Y' | 'Z'; angle: number; cx?: number; cy?: number }
  | { type: 'MIRROR'; of: string; plane: PlaneName; offset?: number }
  | { type: 'TRANSLATE'; dx: number; dy: number; dz: number }
  | { type: 'ROTATE'; angle: number; axis: 'X' | 'Y' | 'Z' }
  | { type: 'SCALE'; factor: number }
)

export type FeatureType = Feature['type']

/**
 * `params`: named values the features' expressions use. `rollbackTo`: the model is built only up to and including this
 * feature (the later ones wait, unchanged) — to look at, or edit, an earlier state of the part.
 */
export interface CadDoc { version: 1; features: Feature[]; params?: Param[]; rollbackTo?: string }

export const emptyDoc = (): CadDoc => ({ version: 1, features: [] })

export const FEATURE_LABEL: Record<FeatureType, string> = {
  EXTRUDE: 'Extrude', REVOLVE: 'Revolve', SWEEP: 'Sweep', LOFT: 'Loft', HOLE: 'Hole', BOX: 'Block', CYLINDER: 'Cylinder',
  SPHERE: 'Sphere', FILLET: 'Fillet', CHAMFER: 'Chamfer', SHELL: 'Shell', PATTERN_LINEAR: 'Linear pattern',
  PATTERN_CIRCULAR: 'Circular pattern', MIRROR: 'Mirror', TRANSLATE: 'Move', ROTATE: 'Rotate', SCALE: 'Scale',
}

const fin = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
const pt = (p: unknown): p is Pt => Array.isArray(p) && p.length === 2 && fin(p[0]) && fin(p[1])

/** What is wrong with a loop, or null */
export function loopProblem(l: Loop): string | null {
  switch (l.kind) {
    case 'RECT': return !(fin(l.cx) && fin(l.cy) && l.w > 0 && l.h > 0) ? 'A rectangle needs a width and a height above 0'
      : l.r !== undefined && (l.r < 0 || l.r * 2 > Math.min(l.w, l.h)) ? 'The corner radius is too big for the rectangle' : null
    case 'CIRCLE': return !(fin(l.cx) && fin(l.cy) && l.r > 0) ? 'A circle needs a radius above 0' : null
    case 'ELLIPSE': return !(l.rx > 0 && l.ry > 0) ? 'An ellipse needs both radii above 0' : null
    case 'POLYGON': return l.points.length < 3 || !l.points.every(pt) ? 'A polygon needs at least 3 points' : null
    case 'REGULAR': return !(l.sides >= 3 && l.sides <= 64 && Number.isInteger(l.sides) && l.r > 0) ? 'A regular polygon needs 3 to 64 sides and a radius above 0' : null
    case 'SLOT': return !(l.length > l.width && l.width > 0) ? 'A slot needs a length longer than its width' : null
    case 'PATH': return !pt(l.start) || l.segs.length < 1 ? 'A path needs a start and at least one segment'
      : l.segs.some(s => s.t === 'L' ? !pt(s.to) : s.t === 'A' ? !pt(s.via) || !pt(s.to) : s.through.length < 1 || !s.through.every(pt)) ? 'A path segment has a bad point' : null
  }
}

export function profileProblem(p: Profile): string | null {
  if (!['XY', 'XZ', 'YZ'].includes(p.plane)) return 'Choose a plane'
  if (!fin(p.offset)) return 'The plane offset is not a number'
  return loopProblem(p.outer) ?? (p.inner ?? []).map(loopProblem).find(Boolean) ?? null
}

/** What is wrong with a feature (shown on its row), or null. `ids` are the ids that come before it. */
export function featureProblem(f: Feature, ids: Set<string>): string | null {
  switch (f.type) {
    case 'EXTRUDE': return profileProblem(f.profile) ?? (!(f.depth > 0) ? 'Depth must be above 0' : f.draft !== undefined && Math.abs(f.draft) >= 45 ? 'Draft must be under 45°' : null)
    case 'REVOLVE': return profileProblem(f.profile) ?? (!(f.angle > 0 && f.angle <= 360) ? 'Angle must be 1 to 360°' : null)
    case 'SWEEP': return profileProblem(f.profile) ?? loopProblem(f.path)
    case 'LOFT': return f.sections.length !== 2 ? 'A loft joins exactly 2 sections' : f.sections.map(profileProblem).find(Boolean) ?? null
    case 'HOLE': {
      const d = holeDia(f)
      return f.thread && tapDrillOf(f.thread) === null ? `Unknown thread size "${f.thread}"` : !(d > 0) ? 'Hole diameter must be above 0' : f.depth !== null && !(f.depth > 0) ? 'Depth must be above 0' : f.cbore && f.cbore.dia <= d ? 'The counterbore must be wider than the hole' : f.csk && f.csk.dia <= d ? 'The countersink must be wider than the hole' : null
    }
    case 'BOX': return !(f.w > 0 && f.l > 0 && f.h > 0) ? 'A block needs all three sizes above 0' : null
    case 'CYLINDER': return !(f.r > 0 && f.h > 0) ? 'A cylinder needs a radius and a height above 0' : null
    case 'SPHERE': return !(f.r > 0) ? 'A sphere needs a radius above 0' : null
    case 'FILLET': return !(f.radius > 0) ? 'Radius must be above 0' : null
    case 'CHAMFER': return !(f.distance > 0) ? 'Distance must be above 0' : null
    case 'SHELL': return !(f.thickness > 0) ? 'Wall thickness must be above 0' : null
    case 'PATTERN_LINEAR': return !ids.has(f.of) ? 'The feature to repeat is not before this one' : !(Number.isInteger(f.count) && f.count >= 2 && f.count <= 500) ? 'Count must be 2 to 500' : null
    case 'PATTERN_CIRCULAR': return !ids.has(f.of) ? 'The feature to repeat is not before this one' : !(Number.isInteger(f.count) && f.count >= 2 && f.count <= 500) ? 'Count must be 2 to 500' : !(f.angle > 0 && f.angle <= 360) ? 'Angle must be 1 to 360°' : null
    case 'MIRROR': return !ids.has(f.of) ? 'The feature to mirror is not before this one' : null
    case 'SCALE': return !(f.factor > 0) ? 'Scale must be above 0' : null
    default: return null
  }
}

/** The diameter a hole is drilled to: the tap drill of its thread, or its own diameter */
export const holeDia = (f: Extract<Feature, { type: 'HOLE' }>): number => (f.thread ? tapDrillOf(f.thread) : null) ?? f.dia

/** How many features are built: all of them, or up to and including the rollback marker */
export function builtCount(doc: CadDoc): number {
  if (!doc.rollbackTo) return doc.features.length
  const i = doc.features.findIndex(f => f.id === doc.rollbackTo)
  return i < 0 ? doc.features.length : i + 1
}

export interface DocProblem { id: string; message: string }

export function docProblems(doc: CadDoc): DocProblem[] {
  const out: DocProblem[] = []
  const ids = new Set<string>()
  for (const f of doc.features) {
    if (ids.has(f.id)) out.push({ id: f.id, message: 'Two features have the same id' })
    const m = featureProblem(f, ids)
    if (m) out.push({ id: f.id, message: m })
    ids.add(f.id)
  }
  return out
}

let counter = 0
export const newFeatureId = () => `f${Date.now().toString(36)}${(counter++).toString(36)}`

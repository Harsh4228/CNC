// Builds a CadDoc into a solid with the Replicad / OpenCascade kernel. Loading the kernel (22 MB) is the caller's job
// (a Web Worker in the app, a plain `await` in tests): call `initKernel(factory)` once, then `buildDoc(doc)`.
// A feature that fails is skipped and reported on its own row; the ones after it still build.
import {
  type Shape3D, type Drawing, type Edge, type Face, draw, drawCircle, drawEllipse, drawPolysides, drawRoundedRectangle, makeCylinder, makeSphere,
  makeBaseBox, measureVolume, measureShapeSurfaceProperties, measureShapeVolumeProperties, drawProjection, setOC, getOC, cast, Plane, type EdgeFinder,
} from 'replicad'
import type { CadDoc, Feature, Loop, Mode, Profile, Selector, Pt, V3 } from './cadDoc'
import { builtCount, docProblems, holeDia } from './cadDoc'
import { resolveDoc } from './cadParams'
import type { RawView } from './cadDrawing'
import { shapeProps, type ShapeProps } from './cadProps'
import {
  type EdgeDesc, type FaceDesc, type Frame, across, cross, diag, dot, faceFrame, matchEdges, matchFace, matchFaces, moveFrame, mul,
  planeFrame, sub, toWorld, unit,
} from './cadPick'

type Factory = () => Promise<unknown>
let ready = false

export async function initKernel(factory: Factory) {
  if (ready) return
  setOC((await factory()) as Parameters<typeof setOC>[0])
  ready = true
}

export interface BuiltFeature { id: string; ok: boolean; message?: string }
export interface Built {
  shape: Shape3D | null
  features: BuiltFeature[]
  volume: number
  bounds: { min: [number, number, number]; max: [number, number, number] } | null
  /** Where each built datum plane is, to show it in the view */
  datums: { id: string; frame: Frame }[]
}

// ---- measuring edges and faces, so a pick can be found again (cadPick.ts) ----

/** An edge's kind, middle, direction (a line's run, a circle's axis) and length */
export function edgeDesc(e: Edge): EdgeDesc {
  const g = e.geomType
  const kind = g === 'LINE' ? 'LINE' : g === 'CIRCLE' ? 'CIRCLE' : 'OTHER'
  // the middle of a few points along it: a full circle's centre, a line's midpoint
  const pts = (e.isClosed ? [0, 0.25, 0.5, 0.75] : [0, 0.5, 1]).map(t => e.pointAt(t).toTuple() as V3)
  const at = mul(pts.reduce((a, p) => [a[0] + p[0], a[1] + p[1], a[2] + p[2]] as V3, [0, 0, 0] as V3), 1 / pts.length)
  const dir = kind === 'LINE' ? unit(sub(pts[pts.length - 1], pts[0])) : kind === 'CIRCLE' ? unit(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]))) : undefined
  return { kind, at, ...(dir ? { dir } : {}), len: e.length }
}

/**
 * A face's kind, middle and (flat faces) outward normal. A flat face's middle is the middle of its outline box, put back
 * on its plane: holes cut in the face later do not move it.
 */
export function faceDesc(f: Face): FaceDesc {
  const g = f.geomType
  const kind = g === 'PLANE' ? 'PLANE' : g === 'CYLINDRE' ? 'CYLINDER' : 'OTHER'
  const c = f.center.toTuple() as V3
  if (kind !== 'PLANE') return { kind, at: c }
  const normal = unit(f.normalAt().toTuple() as V3)
  const box = f.boundingBox.center as V3
  return { kind, at: sub(box, mul(normal, dot(sub(box, c), normal))), normal }
}

/** Edges and faces of the shown solid for picking: each with where its lines / triangles are in the view's mesh */
export interface PickInfo {
  edges: (EdgeDesc & { start: number; count: number })[]
  faces: (FaceDesc & { start: number; count: number })[]
  /** the edges as line pieces, two points (six numbers) per piece; an edge's start / count are in points */
  lines: Float32Array
}

export function pickInfo(shape: Shape3D, mesh: { faceGroups: { start: number; count: number; faceId: number }[] }): PickInfo {
  const em = shape.meshEdges({ tolerance: 0.1, angularTolerance: 0.2 })
  const eg = new Map(em.edgeGroups.map(g => [g.edgeId, g]))
  const fg = new Map(mesh.faceGroups.map(g => [g.faceId, g]))
  const edges = shape.edges.flatMap(e => { const g = eg.get(e.hashCode); return g ? [{ ...edgeDesc(e), start: g.start, count: g.count }] : [] })
  const faces = shape.faces.flatMap(f => { const g = fg.get(f.hashCode); return g ? [{ ...faceDesc(f), start: g.start, count: g.count }] : [] })
  return { edges, faces, lines: new Float32Array(em.lines) }
}

const kernelPlane = (f: Frame) => new Plane(f.o, f.x, f.n)

const AXIS = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] } as const

function loopToDrawing(l: Loop): Drawing {
  switch (l.kind) {
    case 'RECT': return drawRoundedRectangle(l.w, l.h, l.r ?? 0).translate(l.cx, l.cy)
    case 'CIRCLE': return drawCircle(l.r).translate(l.cx, l.cy)
    case 'ELLIPSE': return (l.rx >= l.ry ? drawEllipse(l.rx, l.ry) : drawEllipse(l.ry, l.rx).rotate(90)).translate(l.cx, l.cy)
    case 'REGULAR': return drawPolysides(l.r, l.sides).translate(l.cx, l.cy)
    case 'SLOT': {
      const d = drawRoundedRectangle(l.length, l.width, l.width / 2 - 1e-6)
      return (l.angle ? d.rotate(l.angle) : d).translate(l.cx, l.cy)
    }
    case 'POLYGON': {
      let pen = draw(l.points[0])
      for (const p of l.points.slice(1)) pen = pen.lineTo(p)
      return pen.close()
    }
    case 'PATH': {
      let pen = draw(l.start)
      for (const s of l.segs) {
        if (s.t === 'L') pen = pen.lineTo(s.to)
        else if (s.t === 'A') pen = pen.threePointsArcTo(s.to, s.via)
        else for (const p of s.through) pen = pen.smoothSplineTo(p)
      }
      return pen.close()
    }
  }
}

/** The parts of a Replicad sketch used here (its own types widen the result to any shape) */
interface SketchLike {
  extrude(d: number, o?: { extrusionProfile?: { profile?: 'linear' | 's-curve'; endFactor?: number }; twistAngle?: number }): Shape3D
  revolve(axis: [number, number, number], o?: { angle?: number }): Shape3D
  loftWith(other: SketchLike, c: { ruled?: boolean }): Shape3D
}

/** A sketch on its named plane, or on `frame` (a datum plane or a picked face) when given */
function profileSketch(p: Profile, frame?: Frame | null): SketchLike {
  let d = loopToDrawing(p.outer)
  for (const hole of p.inner ?? []) d = d.cut(loopToDrawing(hole))
  return (frame ? d.sketchOnPlane(kernelPlane(frame)) : d.sketchOnPlane(p.plane, p.offset)) as unknown as SketchLike
}

/** The flat face of `solid` a picked face ref points at now, or an error that says to pick again */
function findFlatFace(solid: Shape3D | null, ref: NonNullable<Profile['face']>, what: string): Frame {
  if (!solid) throw new Error(`There is no solid yet to put the ${what} on`)
  const descs = solid.faces.map(faceDesc)
  const i = matchFace(ref, descs, bounds(solid))
  const fr = i < 0 ? null : faceFrame(descs[i])
  if (!fr) throw new Error(`The face the ${what} was on is gone. Pick the face again.`)
  return fr
}

function edgeFilter(sel: Selector, zTop: number, zBottom: number): ((f: EdgeFinder) => EdgeFinder) | undefined {
  switch (sel) {
    case 'ALL': return undefined
    case 'VERTICAL': return f => f.inDirection('Z')
    case 'HORIZONTAL': return f => f.not(g => g.inDirection('Z'))
    case 'TOP': return f => f.inPlane('XY', zTop)
    case 'BOTTOM': return f => f.inPlane('XY', zBottom)
    case 'CIRCULAR': return f => f.ofCurveType('CIRCLE')
    // picked edges are found by pickedEdges, not by a rule
    case 'PICKED': return undefined
  }
}

/** The smallest width of a loop: the draft angle shrinks it over the depth */
const smallest = (l: Loop): number => l.kind === 'RECT' ? Math.min(l.w, l.h) : l.kind === 'CIRCLE' ? l.r * 2 : l.kind === 'ELLIPSE' ? Math.min(l.rx, l.ry) * 2
  : l.kind === 'REGULAR' ? l.r * 2 : l.kind === 'SLOT' ? l.width
  : l.kind === 'POLYGON' ? Math.min(...[0, 1].map(i => Math.max(...l.points.map(p => p[i])) - Math.min(...l.points.map(p => p[i]))))
  : 50

const bounds = (s: Shape3D) => { const [min, max] = s.boundingBox.bounds; return { min: min as [number, number, number], max: max as [number, number, number] } }

/**
 * The tool a hole cuts: from the current top / bottom of the solid, or square into a picked flat face (x, y then run
 * across the face from its middle).
 */
function holeTool(f: Extract<Feature, { type: 'HOLE' }>, solid: Shape3D): Shape3D {
  const b = bounds(solid)
  let at: V3, dir: V3, total: number
  if (f.face === 'PICKED') {
    if (!f.on) throw new Error('Click the flat face to drill into')
    const fr = findFlatFace(solid, f.on, 'hole')
    at = toWorld(fr, f.x, f.y)
    dir = mul(fr.n, -1)
    total = diag(b)
  } else {
    const down = f.face === 'TOP'
    at = [f.x, f.y, down ? b.max[2] : b.min[2]]
    dir = [0, 0, down ? -1 : 1]
    total = b.max[2] - b.min[2]
  }
  const depth = f.depth === null ? total + 2 : f.depth
  // a through hole starts 1 before the face so the cut leaves no skin
  const start = f.depth === null ? sub(at, dir) : at
  const dia = holeDia(f)
  let tool = makeCylinder(dia / 2, depth, start, dir)
  if (f.cbore) tool = tool.fuse(makeCylinder(f.cbore.dia / 2, f.cbore.depth, at, dir))
  if (f.csk) {
    // a cone: a triangle drawn on a plane through the hole axis (its Y pointing out of the material), turned about the axis
    const r1 = f.csk.dia / 2, r0 = dia / 2
    const h = (r1 - r0) / Math.tan((f.csk.angle / 2) * Math.PI / 180)
    const out = mul(dir, -1), side = across(out)
    const tri = draw([0, 0]).lineTo([r1, 0]).lineTo([r0, -h]).lineTo([0, -h]).close().sketchOnPlane(new Plane(at, side, cross(side, out)))
    tool = tool.fuse((tri as unknown as { revolve(a: V3, o: { origin: V3 }): Shape3D }).revolve(out, { origin: at }))
  }
  return tool
}

/** The edges of `s` the picked refs point at now; an error names how many are gone */
function pickedEdges(s: Shape3D, refs: NonNullable<Extract<Feature, { type: 'FILLET' }>['picked']>): Edge[] {
  const edges = s.edges
  const { found, missing } = matchEdges(refs, edges.map(edgeDesc), bounds(s))
  if (missing) throw new Error(`${missing === refs.length ? 'The picked edges are' : `${missing} of the picked edges ${missing === 1 ? 'is' : 'are'}`} gone. Pick them again.`)
  return found.map(i => edges[i])
}

function pickedFaces(s: Shape3D, refs: NonNullable<Extract<Feature, { type: 'SHELL' }>['faces']>): Face[] {
  const faces = s.faces
  const { found, missing } = matchFaces(refs, faces.map(faceDesc), bounds(s))
  if (missing) throw new Error(`${missing === refs.length ? 'The picked faces are' : `${missing} of the picked faces ${missing === 1 ? 'is' : 'are'}`} gone. Pick them again.`)
  return found.map(i => faces[i])
}

/** A finder that keeps exactly the given edges / faces */
const only = <T extends { isSame(o: never): boolean }>(list: T[]) => ({ element }: { element: unknown }) => list.some(x => x.isSame(element as never))

/** An open path (not closed): a line, arc or spline run from its start */
function pathSketch(l: Loop): any {
  if (l.kind !== 'PATH') return loopToDrawing(l).sketchOnPlane('XY')
  let pen = draw(l.start)
  for (const s of l.segs) {
    if (s.t === 'L') pen = pen.lineTo(s.to)
    else if (s.t === 'A') pen = pen.threePointsArcTo(s.to, s.via)
    else for (const p of s.through) pen = pen.smoothSplineTo(p)
  }
  return pen.done().sketchOnPlane('XY')
}

function sweepShape(f: Extract<Feature, { type: 'SWEEP' }>): Shape3D {
  // Pipe a profile along a path using the kernel's pipe maker (Replicad has no sweep of its own)
  const oc = getOC() as any
  const spine = pathSketch(f.path).wire
  const profile = profileSketch(f.profile) as any // the profile's outline wire
  const pipe = new oc.BRepOffsetAPI_MakePipeShell(spine.wrapped)
  // sharp path corners are mitred, not left open
  pipe.SetTransitionMode(oc.BRepBuilderAPI_TransitionMode.BRepBuilderAPI_RightCorner)
  pipe.Add(profile.wire.wrapped, false, false)
  pipe.Build(new oc.Message_ProgressRange())
  pipe.MakeSolid()
  return cast(pipe.Shape()) as Shape3D
}

function rotateAbout(s: Shape3D, angle: number, axis: 'X' | 'Y' | 'Z', at: Pt = [0, 0]): Shape3D {
  return s.rotate(angle, [at[0], at[1], 0], [...AXIS[axis]])
}

export function buildDoc(input: CadDoc): Built {
  // Expressions first: their numbers go into the features; one that fails is reported on its feature
  const { doc, problems: exprProblems } = resolveDoc(input)
  const problems = new Map([...docProblems(doc), ...exprProblems].map(p => [p.id, p.message]))
  for (const p of exprProblems) problems.set(p.id, p.message)
  const done: BuiltFeature[] = []
  const tools = new Map<string, { tool: Shape3D; mode: Mode }>()
  const datums = new Map<string, Frame>()
  let solid: Shape3D | null = null
  const last = builtCount(doc)
  // Where a sketch goes: a datum plane, a picked face of the solid so far, or (null) its named plane
  const frameOf = (p: Profile): Frame | null => {
    if (p.face) return moveFrame(findFlatFace(solid, p.face, 'sketch'), p.offset)
    if (p.datum !== undefined) {
      const d = datums.get(p.datum)
      if (!d) throw new Error('The datum plane is not built before this feature')
      return moveFrame(d, p.offset)
    }
    return null
  }

  const apply = (id: string, tool: Shape3D, mode: Mode) => {
    // the kernel consumes what it combines, so keep a copy of the tool for patterns and mirrors
    tools.set(id, { tool: tool.clone(), mode })
    if (mode === 'ADD') solid = solid ? solid.fuse(tool) : tool
    else if (!solid) throw new Error(mode === 'CUT' ? 'Add a solid before you cut' : 'Add a solid before you intersect')
    else if (mode === 'CUT') solid = solid.cut(tool)
    else {
      // Work on copies: the kernel consumes what it combines, and an empty overlap must leave the solid as it was
      const kept = solid.intersect(tool.clone())
      let v = 0
      try { v = measureVolume(kept) } catch { /* an empty result has no volume */ }
      if (!(v > 1e-6)) throw new Error('The shape and the solid do not overlap, so nothing would be left')
      solid = kept
    }
  }
  const need = () => { if (!solid) throw new Error('There is no solid yet'); return solid as Shape3D }

  for (const [index, f] of doc.features.entries()) {
    // Later than the rollback marker: not built, and not an error
    if (index >= last) { done.push({ id: f.id, ok: true, message: 'After the stop marker — not built' }); continue }
    if (f.suppressed) { done.push({ id: f.id, ok: true, message: 'Suppressed' }); continue }
    const bad = problems.get(f.id)
    if (bad) { done.push({ id: f.id, ok: false, message: bad }); continue }
    try {
      switch (f.type) {
        case 'EXTRUDE': {
          const frame = frameOf(f.profile)
          const sk = profileSketch(f.profile, frame)
          const opts = {
            ...(f.draft ? { extrusionProfile: { profile: 'linear' as const, endFactor: Math.max(0.01, 1 - 2 * Math.tan(f.draft * Math.PI / 180) * f.depth / smallest(f.profile.outer)) } } : {}),
            ...(f.twist ? { twistAngle: f.twist } : {}),
          }
          let t = sk.extrude(f.depth, opts)
          const n = (frame ?? planeFrame(f.profile.plane)).n
          // a cut sketched on a face goes into the solid; `reverse` turns either way round
          const back = (f.profile.face && f.mode === 'CUT' ? -1 : 1) * (f.reverse ? -1 : 1) < 0
          if (f.symmetric) t = t.translate(...mul(n, -f.depth / 2))
          else if (back) t = t.translate(...mul(n, -f.depth))
          apply(f.id, t, f.mode)
          break
        }
        case 'REVOLVE': apply(f.id, profileSketch(f.profile).revolve([...AXIS[f.axis]], { angle: f.angle }), f.mode); break
        case 'SWEEP': apply(f.id, sweepShape(f), f.mode); break
        case 'LOFT': {
          const sks = f.sections.map(s => profileSketch(s, frameOf(s)))
          apply(f.id, sks[0].loftWith(sks[1], { ruled: f.ruled }), f.mode)
          break
        }
        case 'HOLE': { const t = holeTool(f, need()); apply(f.id, t, 'CUT'); break }
        case 'BOX': apply(f.id, makeBaseBox(f.w, f.l, f.h).translate(f.cx, f.cy, f.cz), f.mode); break
        case 'CYLINDER': apply(f.id, makeCylinder(f.r, f.h, [f.cx, f.cy, f.cz], [...AXIS[f.axis]]), f.mode); break
        case 'SPHERE': apply(f.id, makeSphere(f.r).translate(f.cx, f.cy, f.cz), f.mode); break
        case 'FILLET': case 'CHAMFER': {
          const s = need(); const b = bounds(s)
          const size = f.type === 'FILLET' ? f.radius : f.distance
          const filter = f.edges === 'PICKED'
            ? (() => { const list = pickedEdges(s, f.picked ?? []); return (e: EdgeFinder) => e.when(only(list)) })()
            : edgeFilter(f.edges, b.max[2], b.min[2])
          solid = f.type === 'FILLET' ? s.fillet(size, filter) : s.chamfer(size, filter)
          break
        }
        case 'SHELL': {
          const s = need(); const b = bounds(s)
          if (f.open === 'PICKED') { const list = pickedFaces(s, f.faces ?? []); solid = s.shell(f.thickness, face => face.when(only(list))) }
          else solid = s.shell(f.thickness, face => face.inPlane('XY', f.open === 'TOP' ? b.max[2] : b.min[2]))
          break
        }
        case 'DRAFT': {
          const s = need()
          const list = pickedFaces(s, f.faces)
          solid = s.draft(f.angle, face => face.when(only(list)), kernelPlane(planeFrame(f.plane, f.offset)))
          break
        }
        case 'DATUM': {
          const base = f.base === 'FACE' ? findFlatFace(solid, f.face ?? (() => { throw new Error('Click the flat face the plane starts from') })(), 'datum plane') : planeFrame(f.base)
          datums.set(f.id, moveFrame(base, f.offset, f.angle ?? 0, f.about ?? 'X'))
          break
        }
        case 'PATTERN_LINEAR': {
          const src = tools.get(f.of); if (!src) throw new Error('The feature to repeat has no shape')
          for (let i = 1; i < f.count; i++) apply(`${f.id}.${i}`, src.tool.clone().translate(f.dx * i, f.dy * i, f.dz * i), src.mode)
          break
        }
        case 'PATTERN_CIRCULAR': {
          const src = tools.get(f.of); if (!src) throw new Error('The feature to repeat has no shape')
          const step = f.angle >= 360 ? 360 / f.count : f.angle / (f.count - 1)
          for (let i = 1; i < f.count; i++) apply(`${f.id}.${i}`, rotateAbout(src.tool.clone(), step * i, f.axis, [f.cx ?? 0, f.cy ?? 0]), src.mode)
          break
        }
        case 'MIRROR': {
          const src = tools.get(f.of); if (!src) throw new Error('The feature to mirror has no shape')
          const origin: [number, number, number] = f.plane === 'XY' ? [0, 0, f.offset ?? 0] : f.plane === 'XZ' ? [0, f.offset ?? 0, 0] : [f.offset ?? 0, 0, 0]
          apply(`${f.id}.m`, src.tool.clone().mirror(f.plane, origin), src.mode)
          break
        }
        case 'TRANSLATE': solid = need().translate(f.dx, f.dy, f.dz); break
        case 'ROTATE': solid = rotateAbout(need(), f.angle, f.axis); break
        case 'SCALE': solid = need().scale(f.factor); break
      }
      done.push({ id: f.id, ok: true })
    } catch (e) {
      done.push({ id: f.id, ok: false, message: kernelMessage(e) })
    }
  }
  const s = solid as Shape3D | null
  // A result with nothing in it (everything cut away) has no size: report no solid, not a kernel error
  let volume = 0
  let box: Built['bounds'] = null
  if (s) { try { volume = measureVolume(s); box = bounds(s) } catch { volume = 0; box = null } }
  return { shape: box ? s : null, features: done, volume, bounds: box, datums: [...datums].map(([id, frame]) => ({ id, frame })) }
}

/** A kernel failure comes as a number or a cryptic string: say what to try instead */
function kernelMessage(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  if (/^\d+$/.test(m) || m.length > 160 || /BRep|Standard_|OCC|wasm/i.test(m)) return 'The kernel could not build this feature. Try a smaller value, or a different edge or position.'
  return m
}

export function meshOf(shape: Shape3D, tolerance = 0.1, angularTolerance = 0.2) {
  return shape.mesh({ tolerance, angularTolerance })
}

export function stepBlob(shape: Shape3D): Blob {
  return shape.blobSTEP()
}

/**
 * The three views of the solid as the drawing sheet needs them: front, top, and the side view of the chosen projection
 * (first angle shows the LEFT side to the right of the front view, third angle the RIGHT side).
 * Replicad names its cameras the other way round from drawing practice: its `top` looks up from below and its `left`
 * is the part's right side (checked against a part with an off-centre boss, cadSlice4.test.ts). So the views are asked for
 * by the planes whose directions are right: `front` (from -y, x to the right), `XY` (from +z, back of the part at the top),
 * `YZ` (from +x: the part's right side, back on the right) and Replicad's `right` (from -x: the left side, back on the left).
 */
export function projectViews(shape: Shape3D, angle: 'FIRST' | 'THIRD'): RawView[] {
  const one = (name: RawView['name'], plane: 'front' | 'XY' | 'YZ' | 'right'): RawView => {
    const p = drawProjection(shape, plane)
    // a drawing gives its paths as text, or as lists of text for shapes with holes: one flat list of path texts either way
    const paths = (d: { toSVGPaths(): unknown }) => (d.toSVGPaths() as unknown[]).flat(Infinity).filter((x): x is string => typeof x === 'string')
    return { name, visible: paths(p.visible), hidden: paths(p.hidden) }
  }
  return [one('FRONT', 'front'), one('TOP', 'XY'), one('SIDE', angle === 'FIRST' ? 'right' : 'YZ')]
}

/** Exact volume, surface area and centre from the kernel, with the second moments from the mesh (see cadProps) */
export function propsOf(shape: Shape3D, mesh: { vertices: ArrayLike<number>; triangles: ArrayLike<number> }): ShapeProps {
  const vp = measureShapeVolumeProperties(shape)
  return shapeProps({ volume: measureVolume(shape), area: measureShapeSurfaceProperties(shape).area, centre: vp.centerOfMass }, mesh)
}

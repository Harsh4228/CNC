// Builds a CadDoc into a solid with the Replicad / OpenCascade kernel. Loading the kernel (22 MB) is the caller's job
// (a Web Worker in the app, a plain `await` in tests): call `initKernel(factory)` once, then `buildDoc(doc)`.
// A feature that fails is skipped and reported on its own row; the ones after it still build.
import {
  type Shape3D, type Drawing, draw, drawCircle, drawEllipse, drawPolysides, drawRoundedRectangle, makeCylinder, makeSphere,
  makeBaseBox, measureVolume, measureShapeSurfaceProperties, measureShapeVolumeProperties, drawProjection, setOC, getOC, cast, type EdgeFinder,
} from 'replicad'
import type { CadDoc, Feature, Loop, Mode, Profile, Selector, Pt } from './cadDoc'
import { builtCount, docProblems, holeDia } from './cadDoc'
import { resolveDoc } from './cadParams'
import type { RawView } from './cadDrawing'
import { shapeProps, type ShapeProps } from './cadProps'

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
}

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

function profileSketch(p: Profile): SketchLike {
  let d = loopToDrawing(p.outer)
  for (const hole of p.inner ?? []) d = d.cut(loopToDrawing(hole))
  return d.sketchOnPlane(p.plane, p.offset) as unknown as SketchLike
}

function edgeFilter(sel: Selector, zTop: number, zBottom: number): ((f: EdgeFinder) => EdgeFinder) | undefined {
  switch (sel) {
    case 'ALL': return undefined
    case 'VERTICAL': return f => f.inDirection('Z')
    case 'HORIZONTAL': return f => f.not(g => g.inDirection('Z'))
    case 'TOP': return f => f.inPlane('XY', zTop)
    case 'BOTTOM': return f => f.inPlane('XY', zBottom)
    case 'CIRCULAR': return f => f.ofCurveType('CIRCLE')
  }
}

/** The smallest width of a loop: the draft angle shrinks it over the depth */
const smallest = (l: Loop): number => l.kind === 'RECT' ? Math.min(l.w, l.h) : l.kind === 'CIRCLE' ? l.r * 2 : l.kind === 'ELLIPSE' ? Math.min(l.rx, l.ry) * 2
  : l.kind === 'REGULAR' ? l.r * 2 : l.kind === 'SLOT' ? l.width
  : l.kind === 'POLYGON' ? Math.min(...[0, 1].map(i => Math.max(...l.points.map(p => p[i])) - Math.min(...l.points.map(p => p[i]))))
  : 50

const bounds = (s: Shape3D) => { const [min, max] = s.boundingBox.bounds; return { min: min as [number, number, number], max: max as [number, number, number] } }

/** The tool a hole cuts, from the current top / bottom of the solid */
function holeTool(f: Extract<Feature, { type: 'HOLE' }>, solid: Shape3D): Shape3D {
  const b = bounds(solid)
  const down = f.face === 'TOP'
  const z0 = down ? b.max[2] : b.min[2]
  const dir: [number, number, number] = [0, 0, down ? -1 : 1]
  const total = b.max[2] - b.min[2]
  const depth = f.depth === null ? total + 2 : f.depth
  // a through hole starts 1 above the face so the cut leaves no skin
  const start: [number, number, number] = [f.x, f.y, z0 - dir[2] * (f.depth === null ? 1 : 0)]
  const dia = holeDia(f)
  let tool = makeCylinder(dia / 2, depth, start, dir)
  if (f.cbore) tool = tool.fuse(makeCylinder(f.cbore.dia / 2, f.cbore.depth, [f.x, f.y, z0], dir))
  if (f.csk) {
    // a cone: a triangle turned about the hole axis
    const r1 = f.csk.dia / 2, r0 = dia / 2
    const h = (r1 - r0) / Math.tan((f.csk.angle / 2) * Math.PI / 180)
    const tri = (draw([0, 0]).lineTo([r1, 0]).lineTo([r0, -h]).lineTo([0, -h]).close().sketchOnPlane('XZ') as unknown as SketchLike).revolve([0, 0, 1])
    const placed = tri.translate(f.x, f.y, z0)
    tool = tool.fuse(down ? placed : (placed.mirror('XY', [0, 0, z0]) as Shape3D))
  }
  return tool
}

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
  let solid: Shape3D | null = null
  const last = builtCount(doc)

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
          const sk = profileSketch(f.profile)
          const opts = {
            ...(f.draft ? { extrusionProfile: { profile: 'linear' as const, endFactor: Math.max(0.01, 1 - 2 * Math.tan(f.draft * Math.PI / 180) * f.depth / smallest(f.profile.outer)) } } : {}),
            ...(f.twist ? { twistAngle: f.twist } : {}),
          }
          let t = sk.extrude(f.depth, opts)
          if (f.symmetric) t = t.translate(0, 0, 0).translate(...(f.profile.plane === 'XY' ? [0, 0, -f.depth / 2] : f.profile.plane === 'XZ' ? [0, f.depth / 2, 0] : [-f.depth / 2, 0, 0]) as [number, number, number])
          apply(f.id, t, f.mode)
          break
        }
        case 'REVOLVE': apply(f.id, profileSketch(f.profile).revolve([...AXIS[f.axis]], { angle: f.angle }), f.mode); break
        case 'SWEEP': apply(f.id, sweepShape(f), f.mode); break
        case 'LOFT': {
          const sks = f.sections.map(profileSketch)
          apply(f.id, sks[0].loftWith(sks[1], { ruled: f.ruled }), f.mode)
          break
        }
        case 'HOLE': { const t = holeTool(f, need()); apply(f.id, t, 'CUT'); break }
        case 'BOX': apply(f.id, makeBaseBox(f.w, f.l, f.h).translate(f.cx, f.cy, f.cz), f.mode); break
        case 'CYLINDER': apply(f.id, makeCylinder(f.r, f.h, [f.cx, f.cy, f.cz], [...AXIS[f.axis]]), f.mode); break
        case 'SPHERE': apply(f.id, makeSphere(f.r).translate(f.cx, f.cy, f.cz), f.mode); break
        case 'FILLET': { const s = need(); const b = bounds(s); solid = s.fillet(f.radius, edgeFilter(f.edges, b.max[2], b.min[2])); break }
        case 'CHAMFER': { const s = need(); const b = bounds(s); solid = s.chamfer(f.distance, edgeFilter(f.edges, b.max[2], b.min[2])); break }
        case 'SHELL': {
          const s = need(); const b = bounds(s)
          solid = s.shell(f.thickness, face => face.inPlane('XY', f.open === 'TOP' ? b.max[2] : b.min[2]))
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
  return { shape: box ? s : null, features: done, volume, bounds: box }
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

// EXPERIMENTAL multi-axis finishing on a surface the user TYPED (a wave, a twisted blade face, a cylinder patch): a flow-line path,
// the tool tilted off the surface normal by a lead angle, turned into rotary angles with lib/kinematics.ts. It is a proof for the
// simulator, not a production strategy: no gouge check against the rest of the part, no stock model, one ball end mill.
// NOT PROVEN ON A MACHINE.
//
// The program text this makes is a PREVIEW: it carries no tool-centre-point word and says so in its first lines. The server
// (modules/cam/kinematics.ts) turns the same points into a machine program only if the machine's kinematics and its control's
// own TCP word were typed by the shop and confirmed.
import { solvePath, vadd, vcross, vdot, vlen, vmul, vsub, vunit, type CamKinematics, type PathPoint, type PathSolution, type V } from './kinematics'

export type SurfaceKind = 'WAVE' | 'BLADE' | 'CYLINDER'
export interface SurfaceDef {
  kind: SurfaceKind
  /** Where the surface's corner / centre line starts, in the part frame */
  origin: V
  /** Size along the first and the second direction of the surface, mm (the second is degrees for CYLINDER) */
  length: number
  width: number
  p1: number
  p2: number
  /** Which side the tool is on: the surface normal times this */
  side: 1 | -1
}
/** What the four free numbers mean for each surface, for the form */
export const SURFACE_FIELDS: Record<SurfaceKind, { title: string; help: string; length: string; width: string; p1: string; p2: string }> = {
  WAVE: { title: 'Wavy sheet', help: 'A height field z = height x sin(x) x cos(y). The tool comes from above.', length: 'Length X (mm)', width: 'Width Y (mm)', p1: 'Wave height (mm)', p2: 'Wave length (mm)' },
  BLADE: { title: 'Twisted blade face', help: 'A flat face that turns about the vertical as it rises, like a blade. The tool comes from the side, so both rotary axes must move together.', length: 'Height (mm)', width: 'Chord (mm)', p1: 'Twist over the height (deg)', p2: 'Angle at the bottom (deg)' },
  CYLINDER: { title: 'Cylinder patch', help: 'The outside of a round part. The tool comes from the side.', length: 'Height (mm)', width: 'Arc covered (deg)', p1: 'Radius (mm)', p2: 'Start angle (deg)' },
}

/** Surface point for u, v in 0..1 */
export function surfacePoint(s: SurfaceDef, u: number, v: number): V {
  const [ox, oy, oz] = s.origin
  if (s.kind === 'WAVE') {
    const x = u * s.length, y = v * s.width
    const z = s.p1 * Math.sin((2 * Math.PI * x) / s.p2) * Math.cos((2 * Math.PI * y) / s.p2)
    return [ox + x, oy + y, oz + z]
  }
  if (s.kind === 'BLADE') {
    const phi = ((s.p2 + s.p1 * u) * Math.PI) / 180
    const along = (v - 0.5) * s.width
    return [ox + along * Math.cos(phi), oy + along * Math.sin(phi), oz + u * s.length]
  }
  const th = ((s.p2 + s.width * v) * Math.PI) / 180
  return [ox + s.p1 * Math.cos(th), oy + s.p1 * Math.sin(th), oz + u * s.length]
}

/** Unit normal by central differences, turned to the tool's side. WAVE: the up side. BLADE / CYLINDER: the side of the +normal of the (u x v) frame. */
export function surfaceNormal(s: SurfaceDef, u: number, v: number): V {
  const e = 1e-4
  const du = vsub(surfacePoint(s, Math.min(1, u + e), v), surfacePoint(s, Math.max(0, u - e), v))
  const dv = vsub(surfacePoint(s, u, Math.min(1, v + e)), surfacePoint(s, u, Math.max(0, v - e)))
  let n = vunit(vcross(du, dv))
  if (s.kind === 'WAVE' && n[2] < 0) n = vmul(n, -1)
  if (s.kind === 'CYLINDER') { const p = surfacePoint(s, u, v); const r = vunit([p[0] - s.origin[0], p[1] - s.origin[1], 0]); if (vdot(n, r) < 0) n = vmul(n, -1) }
  return vmul(n, s.side)
}

export interface FlowSettings {
  /** Ball end mill radius, mm */
  ballRadius: number
  /** Lead angle: the tool leans back from the surface normal along the feed, degrees (0 = on the normal) */
  leadDeg: number
  /** Distance between rows measured on the surface, mm */
  stepover: number
  /** Spacing of points along a row, mm */
  pointStep: number
  /** Rows run along the first direction (U) or the second (V) of the surface */
  rows: 'U' | 'V'
  /** Retract along the tool axis between rows, mm */
  retract: number
  feed: number
}
export const DEFAULT_FLOW: FlowSettings = { ballRadius: 3, leadDeg: 8, stepover: 1.5, pointStep: 1, rows: 'U', retract: 8, feed: 800 }
export const MAX_POINTS = 40000

export interface FlowPath { points: PathPoint[]; rows: number; refused?: string }

const arcLength = (f: (t: number) => V, n = 40) => { let l = 0, p = f(0); for (let i = 1; i <= n; i++) { const q = f(i / n); l += vlen(vsub(q, p)); p = q } return l }

/** Flow-line finishing: iso-parametric rows, zig-zag, tool axis = normal tilted back by the lead angle. Points are tool-tip positions with the tool direction. */
export function flowLines(s: SurfaceDef, f: FlowSettings): FlowPath {
  if (!(f.ballRadius > 0) || !(f.stepover > 0) || !(f.pointStep > 0)) return { points: [], rows: 0, refused: 'Ball radius, stepover and point spacing must be above 0.' }
  const alongU = f.rows === 'U'
  // rows are lines of constant w (the other parameter); a point at (t, w) runs along the row
  const at = (t: number, w: number) => (alongU ? [t, w] as const : [w, t] as const)
  const acrossLen = arcLength(w => surfacePoint(s, ...at(0.5, w)))
  const nRows = Math.max(2, Math.ceil(acrossLen / f.stepover) + 1)
  const rowLen = arcLength(t => surfacePoint(s, ...at(t, 0.5)), 80)
  const nPts = Math.max(2, Math.ceil(rowLen / f.pointStep) + 1)
  if (nRows * (nPts + 2) > MAX_POINTS) return { points: [], rows: 0, refused: `That would be about ${nRows * (nPts + 2)} points; the limit is ${MAX_POINTS}. Use a larger stepover or point spacing.` }
  const lead = (f.leadDeg * Math.PI) / 180
  const pts: PathPoint[] = []
  for (let r = 0; r < nRows; r++) {
    const w = r / (nRows - 1)
    const forward = r % 2 === 0
    const row: PathPoint[] = []
    for (let i = 0; i < nPts; i++) {
      const t = forward ? i / (nPts - 1) : 1 - i / (nPts - 1)
      const t2 = forward ? Math.min(1, t + 1e-3) : Math.max(0, t - 1e-3)
      const [u, v] = at(t, w)
      const S = surfacePoint(s, u, v)
      const n = surfaceNormal(s, u, v)
      const [u2, v2] = at(t2, w)
      let feedDir = vsub(surfacePoint(s, u2, v2), S)
      if (vlen(feedDir) < 1e-9) feedDir = vsub(S, surfacePoint(s, ...at(forward ? t - 1e-3 : t + 1e-3, w)))
      feedDir = vunit(vsub(feedDir, vmul(n, vdot(feedDir, n))))
      // axis = normal leaned back along the feed (the top of the tool trails)
      const axis = vunit(vsub(vmul(n, Math.cos(lead)), vmul(feedDir, Math.sin(lead))))
      const centre = vadd(S, vmul(n, f.ballRadius))
      row.push({ tip: vsub(centre, vmul(axis, f.ballRadius)), dir: axis })
    }
    const first = row[0], last = row[row.length - 1]
    pts.push({ tip: vadd(first.tip, vmul(first.dir, f.retract)), dir: first.dir, rapid: true })
    pts.push(...row)
    pts.push({ tip: vadd(last.tip, vmul(last.dir, f.retract)), dir: last.dir, rapid: true })
  }
  return { points: pts, rows: nRows }
}

const fmt = (v: number) => { const t = String(Math.round(v * 1000) / 1000); return t === '-0' ? '0' : t.includes('.') ? t : `${t}.` }

/** The preview text for the simulator. It says what it is; it carries no TCP word, so it cannot be mistaken for a machine program. */
export function previewProgram(k: CamKinematics, sol: PathSolution, feed: number, label: string): string {
  const letter = k.tiltAxis
  const out = [
    '(PREVIEW ONLY - NOT A MACHINE PROGRAM - NOT PROVEN ON A MACHINE)',
    `(${label.replace(/[()]/g, ' ').slice(0, 100)})`,
    '(No tool-centre-point word is written. For the simulator only.)',
    `(X Y Z = tool tip in the part frame, ${letter} and C = rotary command in degrees)`,
    'G90',
  ]
  sol.points.forEach((p, i) => {
    const words = `X${fmt(p.tip[0])} Y${fmt(p.tip[1])} Z${fmt(p.tip[2])} ${letter}${fmt(p.tilt)} C${fmt(p.turn)}`
    const prevRapid = i === 0 || sol.points[i - 1].rapid
    out.push(p.rapid || i === 0 ? `G0 ${words}` : `G1 ${words}${prevRapid ? ` F${Math.round(feed)}` : ''}`)
  })
  out.push('M30')
  return out.join('\n')
}

export interface MultiAxisResult { flow: FlowPath; solution: PathSolution | null; preview: string; problems: string[] }

/** Whole chain: surface -> flow-line points -> angles for the typed machine -> preview text, with the problems in plain words */
export function makeFlowFinish(k: CamKinematics, s: SurfaceDef, f: FlowSettings, label = 'Flow-line finishing'): MultiAxisResult {
  const flow = flowLines(s, f)
  if (flow.refused) return { flow, solution: null, preview: '', problems: [flow.refused] }
  const solution = solvePath(k, flow.points)
  const c = solution.counts, problems: string[] = []
  if (c.limit) problems.push(`${c.limit} point(s) need a rotary angle outside the typed limits. Change the side, the lead angle or the surface position, or fix the limits if they were typed wrongly.`)
  if (c.travel) problems.push(`${c.travel} point(s) would go past the typed linear travel.`)
  if (c.singular) problems.push(`${c.singular} point(s) have the tool almost straight up or down, where the turn axis spins very fast (the pole). Tilt the tool a few degrees (lead angle) or split the path there.`)
  if (c.jump) problems.push(`${c.jump} cutting move(s) turn a rotary axis by more than 20 degrees between two points (largest ${solution.maxStep.toFixed(0)} degrees). The feed would not hold; use smaller point spacing or split the path.`)
  return { flow, solution, preview: previewProgram(k, solution, f.feed, label), problems }
}

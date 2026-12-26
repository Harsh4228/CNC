// 3+2 axis (indexed 5-axis) positioning: features that do not point along the part's main axis (angled holes, pockets
// on a sloping face, holes in the sides of a block) are drilled and milled with the machine's two rotary axes turned
// to a fixed angle for each work plane, then the usual 3-axis code (mill.ts, called as it is) is made in that plane.
//
// What is done, and what is only assumed:
//  - the angles, and the plane's X / Y / Z in the model's coordinates, are exact maths (tested: every point goes to the
//    plane and back to the model unchanged);
//  - the machine's rotary layout is NOT known. The user chooses table-table or head-table, which axes tilt and turn,
//    their signs, offsets and limits. The defaults are a labelled stand-in, not a machine;
//  - table-table: explicit rotary positioning (G00 A.. C..) after a retract of Z to home, then 3-axis cycles. The work
//    offset of each plane (G55 …) must be set by the setter with the table at those angles, at the plane's origin;
//  - head-table: a tilted head needs the control's own tilted-plane or tool-centre-point function, whose lines differ
//    between controls. They are taken from the settings, word for word; without them only the angles are given;
//  - no G68.2, CYCLE800 or RTCP syntax is ever written by this code itself.
// Not known to it: the machine's envelope, the fixture, the table, the spindle head, the other axes' positions.
import type { PartFeatures, Hole } from './features'
import { round3 } from './features'
import type { MillSettings } from './mill'
import { drillPrograms, type DrillProgram } from './mill'
import { type Mesh, meshSolid } from './mesh'
import { type P2, type Pocket, type Seg2, across, findPockets, inside, polygonOf } from './pockets'
import { type Face, type Solid, type V, add, cross, dot, len, mul, sub, unit } from './step'
import { Slab } from './surface'

export interface Kinematics {
  type: 'TABLE_TABLE' | 'HEAD_TABLE'
  /** A tilts about X, B tilts about Y; the other rotary axis is always C, about Z */
  tiltAxis: 'A' | 'B'
  /** Command = sign × (turn the model needs) + offset: set these to what your machine does */
  tiltSign: 1 | -1
  tiltOffset: number
  turnSign: 1 | -1
  turnOffset: number
  /** The tilt axis' travel, in command degrees */
  tiltMin: number
  tiltMax: number
  /** Head-table only: your control's tilted-plane lines, {A} {B} {C} replaced by the commanded angles */
  planeOn?: string
  planeOff?: string
}

/** A stand-in, not a machine: replace it with the real machine's layout before using any program */
export const DEFAULT_KINEMATICS: Kinematics = {
  type: 'TABLE_TABLE', tiltAxis: 'A', tiltSign: 1, tiltOffset: 0, turnSign: 1, turnOffset: 0, tiltMin: -90, tiltMax: 90,
}

export interface TiltedSettings {
  kinematics: Kinematics
  mill: MillSettings
  /** The tool holder's diameter and the tool's length below it, to keep the holder off the part */
  holderDia: number
  stickOut: number
  /** Work offset of the first tilted plane (G55 by default); one more for each further plane, up to G59 */
  firstWorkOffset: number
}

type M3 = [V, V, V]
const mulM = (a: M3, b: M3): M3 => a.map(row => [0, 1, 2].map(j => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j])) as M3
const rad = (deg: number) => deg * Math.PI / 180
const deg = (r: number) => r * 180 / Math.PI
export function rotation(axis: 'X' | 'Y' | 'Z', degrees: number): M3 {
  const c = Math.cos(rad(degrees)), s = Math.sin(rad(degrees))
  if (axis === 'X') return [[1, 0, 0], [0, c, -s], [0, s, c]]
  if (axis === 'Y') return [[c, 0, s], [0, 1, 0], [-s, 0, c]]
  return [[c, -s, 0], [s, c, 0], [0, 0, 1]]
}

/** The work plane's X, Y and Z (= the tool's direction) as directions in the model, for given theoretical angles */
export function planeAxes(k: Kinematics, tilt: number, turn: number): { u: V; v: V; n: V } {
  const t = rotation(k.tiltAxis === 'A' ? 'X' : 'Y', tilt)
  if (k.type === 'TABLE_TABLE') {
    // The model turns with the table: machine point = tilt · turn · model point. The plane axes are the rows of that.
    const r = mulM(t, rotation('Z', turn))
    return { u: r[0], v: r[1], n: r[2] }
  }
  // The head tilts and the table turns: tool direction in the model = turn⁻¹ · tilt · Z
  const q = mulM(rotation('Z', -turn), t)
  return { u: [q[0][0], q[1][0], q[2][0]], v: [q[0][1], q[1][1], q[2][1]], n: [q[0][2], q[1][2], q[2][2]] }
}

export interface Angles { tilt: number; turn: number }

/** The two ways to point the tool along `n` (theoretical degrees; the second is the first turned half a turn) */
export function solveAngles(k: Kinematics, n: V): [Angles, Angles] {
  const s = Math.hypot(n[0], n[1])
  let tilt: number, turn: number
  if (k.type === 'TABLE_TABLE') {
    if (k.tiltAxis === 'A') { turn = s < 1e-9 ? 0 : deg(Math.atan2(n[0], n[1])); tilt = deg(Math.atan2(s, n[2])) }
    else { turn = s < 1e-9 ? 0 : deg(Math.atan2(-n[1], n[0])); tilt = deg(Math.atan2(-s, n[2])) }
  } else {
    tilt = deg(Math.atan2(s, n[2]))
    turn = s < 1e-9 ? 0 : k.tiltAxis === 'A' ? deg(Math.atan2(-n[0], -n[1])) : deg(Math.atan2(-n[1], n[0]))
  }
  return [{ tilt, turn }, { tilt: -tilt, turn: turn + 180 }]
}

const norm360 = (a: number) => ((a % 360) + 360) % 360
const r4 = (a: number) => Math.round(a * 1e4) / 1e4
const angleText = (a: number) => (r4(a) || 0).toFixed(4).replace(/0+$/, '').replace(/\.$/, '.')
const num = (n: number) => {
  const s = (Math.round(n * 1000) / 1000 || 0).toFixed(3).replace(/0+$/, '')
  return s === '-0.' ? '0.' : s
}

export interface Chosen { tilt: number; turn: number; theory: Angles; other: { tilt: number; turn: number } | null }

/**
 * The commanded angles for a direction: the solution inside the tilt travel with the smaller tilt. null when neither
 * is inside. Commands are rounded to 0.0001° and the plane axes are taken from the rounded commands, so the code and
 * the coordinates agree exactly.
 */
export function chooseAngles(k: Kinematics, n: V): Chosen | { error: string } {
  const sols = solveAngles(k, n)
  const cmds = sols.map(a => ({ theory: a, tilt: r4(k.tiltSign * a.tilt + k.tiltOffset), turn: r4(norm360(k.turnSign * a.turn + k.turnOffset)) }))
  const ok = cmds.filter(c => c.tilt >= k.tiltMin - 1e-9 && c.tilt <= k.tiltMax + 1e-9)
  if (!ok.length) {
    const shown = cmds.map(c => `${k.tiltAxis}${r4(c.tilt)}`).join(' or ')
    return { error: `It needs ${shown} but the ${k.tiltAxis} axis is set to travel only ${k.tiltMin}° to ${k.tiltMax}°. The machine cannot reach it as set.` }
  }
  ok.sort((a, b) => Math.abs(a.tilt) - Math.abs(b.tilt))
  const best = ok[0], other = ok[1] ?? null
  return { tilt: best.tilt, turn: best.turn, theory: best.theory, other: other && { tilt: other.tilt, turn: other.turn } }
}

/** Theoretical angles back from the commands (the rounded ones), for the plane axes */
function theoryOf(k: Kinematics, tilt: number, turn: number): Angles {
  return { tilt: (tilt - k.tiltOffset) * k.tiltSign, turn: (turn - k.turnOffset) * k.turnSign }
}

export interface PlaneFrame { o: V; u: V; v: V; n: V }
export const toPlane = (f: PlaneFrame, p: V): V => { const w = sub(p, f.o); return [dot(w, f.u), dot(w, f.v), dot(w, f.n)] }
export const toModel = (f: PlaneFrame, p: V): V => add(f.o, add(mul(f.u, p[0]), add(mul(f.v, p[1]), mul(f.n, p[2]))))

/* ── Rays, to know if a hole is open to the direction the tool comes from ────────────────────────────── */

function rayHits(mesh: Mesh, o: V, d: V): boolean {
  const t = mesh.tris
  for (let i = 0; i < t.length; i += 9) {
    const e1: V = [t[i + 3] - t[i], t[i + 4] - t[i + 1], t[i + 5] - t[i + 2]], e2: V = [t[i + 6] - t[i], t[i + 7] - t[i + 1], t[i + 8] - t[i + 2]]
    const p = cross(d, e2), det = dot(e1, p)
    if (Math.abs(det) < 1e-14) continue
    const w: V = [o[0] - t[i], o[1] - t[i + 1], o[2] - t[i + 2]]
    const u = dot(w, p) / det
    if (u < -1e-9 || u > 1 + 1e-9) continue
    const q = cross(w, e1), v = dot(d, q) / det
    if (v < -1e-9 || u + v > 1 + 1e-9) continue
    if (dot(e2, q) / det > 1e-6) return true
  }
  return false
}

/** Nothing of the part lies along the line from p in direction d, over the width of a hole of radius R (five rays) */
function openAlong(mesh: Mesh, p: V, d: V, R: number): boolean {
  const e1 = unit(cross(d, Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), e2 = cross(d, e1)
  const start = add(p, mul(d, 1e-3))
  return [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]].every(([a, b]) => !rayHits(mesh, add(start, add(mul(e1, a * R), mul(e2, b * R))), d))
}

/* ── Holes in any direction ─────────────────────────────────────────────────────────────────────────── */

interface RoundGroup { axis: V; p0: V; R: number; lo: number; hi: number; faces: Face[]; full: boolean }

const parallel = (a: V, b: V) => Math.abs(dot(a, b)) > 0.99999

/** Inward cylinders grouped by axis line and radius, with the ends of each along the axis */
function holeGroups(solid: Solid): { groups: RoundGroup[]; stepped: RoundGroup[] } {
  const found: RoundGroup[] = []
  for (const f of solid.faces) {
    if (f.kind !== 'CYL' || f.same) continue
    const axis = unit(f.d)
    const same = found.find((g) => {
      if (!parallel(g.axis, axis) || Math.abs(g.R - f.R) > 0.01) return false
      const w = sub(f.o, g.p0)
      return len(sub(w, mul(g.axis, dot(w, g.axis)))) < 0.01
    })
    const g = same ?? { axis, p0: f.o, R: f.R, lo: Infinity, hi: -Infinity, faces: [], full: false }
    if (!same) found.push(g)
    // Positions along the group's own axis (its direction may be the opposite of the face's)
    for (const p of f.pts) { const t = dot(sub(p, g.p0), g.axis); g.lo = Math.min(g.lo, t); g.hi = Math.max(g.hi, t) }
    g.faces.push(f)
  }
  for (const g of found) {
    const byEnd = new Map<number, number>()
    for (const f of g.faces) {
      for (const c of f.circles) {
        const w = sub(c.c, g.p0)
        if (Math.abs(c.r - g.R) < 0.01 && len(sub(w, mul(g.axis, dot(w, g.axis)))) < 0.01) {
          const key = Math.round(dot(w, g.axis) * 100)
          byEnd.set(key, (byEnd.get(key) ?? 0) + c.sweep)
        }
      }
    }
    g.full = [...byEnd.values()].some(x => x > 2 * Math.PI - 0.1)
  }
  const groups = found.filter(g => g.full && g.hi - g.lo > 0.01)
  // The same axis line with another radius: a counterbore or two sizes
  const stepped = groups.filter(g => groups.some(o => o !== g && parallel(o.axis, g.axis) && len(sub(sub(o.p0, g.p0), mul(g.axis, dot(sub(o.p0, g.p0), g.axis)))) < 0.01))
  return { groups: groups.filter(g => !stepped.includes(g)), stepped }
}

/* ── The planes ────────────────────────────────────────────────────────────────────────────────────── */

export interface PlaneHole extends Hole {
  /** The hole's centre at the mouth and at the bottom, in the model's own coordinates (to prove the maths and to draw) */
  mouth: V
  end: V
}

export interface TiltedPlane {
  id: string
  label: string
  /** The direction the tool comes from, in the model */
  normal: V
  angles: { axis: 'A' | 'B'; tilt: number; turn: number; other: { tilt: number; turn: number } | null } | null
  frame: PlaneFrame | null
  holes: PlaneHole[]
  pockets: number
  /** Things that could not be made, in plain words */
  refused: string[]
  program: { code: string; minutes: number; tools: string[]; notes: string[]; workOffset: number } | null
}

export interface TiltedResult { planes: TiltedPlane[]; warnings: string[] }

const dirKey = (d: V) => d.map(x => Math.round(x * 1e5)).join(',')

/* ── What every direction shares, and the work found along one ───────────────────────────────────────── */

interface Scene { solid: Solid; mesh: Mesh; groups: RoundGroup[]; stepped: RoundGroup[]; o: V; main: V; taken: Set<RoundGroup> }
type Along = { g: RoundGroup; sign: 1 | -1; mouth: V; end: V; through: boolean }

/** The part as triangles (for every clearance check) and its holes in any direction; refuses a model it cannot check */
function sceneOf(solid: Solid, part: PartFeatures, work: string): Scene {
  if (solid.freeform) {
    throw new Error(`This model has ${solid.freeform} free-form face(s), which are not read. ${work} needs the whole model to check that the tool and holder clear the part, so nothing is made. Export it with plane, cylinder, cone, sphere and torus faces only.`)
  }
  const { mesh, skipped } = meshSolid(solid)
  if (skipped) throw new Error(`${skipped} face(s) of this model could not be turned into triangles, so the tool clearance cannot be checked. Nothing is made.`)
  const { groups, stepped } = holeGroups(solid)
  return { solid, mesh, groups, stepped, o: part.frame.o, main: unit(part.frame.d), taken: new Set() }
}

/** Directions worth looking at (never the main axis): the way each hole points (both ways) and the way each flat face looks */
function directionsOf(scene: Scene, warnings: string[]): V[] {
  const dirs: V[] = []
  const addDir = (d: V) => {
    if (parallel(d, scene.main) || dirs.some(x => parallel(x, d) && dot(x, d) > 0)) return
    dirs.push(unit(d))
  }
  for (const g of scene.groups) { addDir(g.axis); addDir(mul(g.axis, -1)) }
  for (const f of scene.solid.faces) if (f.kind === 'PLANE') addDir(mul(f.d, f.same ? 1 : -1))
  if (dirs.length > 24) warnings.push(`${dirs.length} directions were found; only the first 24 are looked at.`)
  return dirs.slice(0, 24)
}

/** The highest and lowest point of the part along n, from the part's origin */
function heightsAlong(scene: Scene, n: V) {
  const t = scene.mesh.tris, o = scene.o
  let hi = -Infinity, lo = Infinity
  for (let i = 0; i < t.length; i += 3) {
    const h = (t[i] - o[0]) * n[0] + (t[i + 1] - o[1]) * n[1] + (t[i + 2] - o[2]) * n[2]
    if (h > hi) hi = h
    if (h < lo) lo = h
  }
  return { hi, lo }
}

/** The holes that point along n and are open at the end facing the tool (each hole is taken once), and the closed pockets that open this way */
function featuresAlong(scene: Scene, n: V) {
  const { hi: zTop, lo: zLow } = heightsAlong(scene, n)
  const mine: Along[] = []
  for (const g of scene.groups) {
    if (scene.taken.has(g) || !parallel(g.axis, n)) continue
    const sign = dot(g.axis, n) > 0 ? 1 : -1
    const tMouth = sign > 0 ? g.hi : g.lo, tEnd = sign > 0 ? g.lo : g.hi
    const mouth = add(g.p0, mul(g.axis, tMouth)), end = add(g.p0, mul(g.axis, tEnd))
    if (!openAlong(scene.mesh, mouth, n, g.R)) continue
    scene.taken.add(g)
    mine.push({ g, sign: sign as 1 | -1, mouth, end, through: openAlong(scene.mesh, end, mul(n, -1), g.R) })
  }
  const found = findPockets(scene.solid, { o: scene.o, d: n, zMin: zLow, zMax: zTop }, false)
  const pockets = found.pockets.filter(p => p.side === 'A' && !p.open)
  const skippedOpen = found.pockets.filter(p => p.side === 'A' && p.open).length
  return { zTop, zLow, mine, pockets, skippedOpen }
}

/** The holes and pockets in the plane's own X Y Z, those the drill and the holder can reach; the others are said in `refused` */
function placeInPlane(scene: Scene, frame: PlaneFrame, n: V, mine: Along[], pockets: Pocket[], holder: { dia: number; stickOut: number }, refused: string[]) {
  const { mesh, solid } = scene
  const tris = new Array<number>(mesh.tris.length)
  for (let i = 0; i < mesh.tris.length; i += 3) {
    const p = toPlane(frame, [mesh.tris[i], mesh.tris[i + 1], mesh.tris[i + 2]])
    tris[i] = p[0]; tris[i + 1] = p[1]; tris[i + 2] = p[2]
  }
  const slabs = new Map<number, Slab>()
  const slabFrom = (z: number) => {
    const key = Math.round(z * 100)
    let slab = slabs.get(key)
    if (!slab) { slab = new Slab(tris, z, 1e9); slabs.set(key, slab) }
    return slab
  }
  const holderR = holder.dia / 2

  const holes: PlaneHole[] = []
  for (const m of mine) {
    const at = toPlane(frame, m.g.p0)
    const dia = round3(2 * m.g.R)
    const mouth = toPlane(frame, m.mouth), end = toPlane(frame, m.end)
    const where = `Ø${dia} at X${round3(at[0])} Y${round3(at[1])}`
    // Closed end: a flat disc of the hole's size, else a drill point (or nothing: through)
    const flat = !m.through && solid.faces.some(f => f.kind === 'PLANE' && f.loops === 1 && f.circles.length > 0 && f.circles.every((c) => {
      const w = sub(c.c, m.end)
      return Math.abs(c.r - m.g.R) < 0.01 && len(w) < 0.01
    }))
    const top = round3(mouth[2]), bottom = round3(end[2])
    const tip = m.through ? bottom - 0.3 * dia - 1 : flat ? bottom : bottom - 0.3 * dia
    // Anything over the hole where the drill comes in, and the holder where it ends up
    const shank = slabFrom(top + 0.02).gap(at[0], at[1], m.g.R + 1) - m.g.R
    if (shank < -1e-6) { refused.push(`${where}: the part stands in the way of the drill above the hole. It is not made.`); continue }
    const held = slabFrom(tip + holder.stickOut).gap(at[0], at[1], holderR + 3) - holderR
    if (held < 0) { refused.push(`${where}: with a tool ${num(holder.stickOut)} mm out of the holder, the Ø${num(holder.dia)} holder would hit the part from this side. Use a longer tool or a smaller holder. It is not made.`); continue }
    holes.push({ dia, x: round3(at[0]), y: round3(at[1]), top, bottom, through: m.through, flat, side: 'A', angle: null, note: null, mouth: m.mouth, end: m.end })
  }

  // Pockets, laid in this plane's X and Y
  const [ua, va] = (() => { const a = across(n); return [a.u, a.v] })()
  const c = dot(ua, frame.u), sn = dot(va, frame.u)
  const rot = (p: P2): P2 => [c * p[0] + sn * p[1], -sn * p[0] + c * p[1]]
  const moved: Pocket[] = []
  for (const [pi, p] of pockets.entries()) {
    const loops = p.loops.map(l => l.map((seg): Seg2 => ({ from: rot(seg.from), to: rot(seg.to), ...(seg.arc && { arc: { c: rot(seg.arc.c), r: seg.arc.r, ccw: seg.arc.ccw } }) })))
    const rings = loops.map(polygonOf)
    const xs = rings[0].map(q => q[0]), ys = rings[0].map(q => q[1])
    let blocked = false
    for (let x = Math.min(...xs); x <= Math.max(...xs) + 1e-9 && !blocked; x += 6) {
      for (let y = Math.min(...ys); y <= Math.max(...ys) + 1e-9; y += 6) {
        if (inside([x, y], rings) && slabFrom(p.floor + holder.stickOut).gap(x, y, holderR + 3) - holderR < 0) { blocked = true; break }
      }
    }
    if (blocked) { refused.push(`Pocket ${pi + 1}: with a tool ${num(holder.stickOut)} mm out of the holder, the Ø${num(holder.dia)} holder would hit the part from this side. It is not made.`); continue }
    moved.push({ ...p, loops })
  }
  return { holes, moved }
}

export function tiltedPlanes(solid: Solid, part: PartFeatures, s: TiltedSettings, name: string): TiltedResult {
  const warnings: string[] = []
  const scene = sceneOf(solid, part, 'Tilted work')
  if (s.kinematics.type === 'HEAD_TABLE' && !s.kinematics.planeOn) {
    warnings.push('Head-table machine: only the angles are given. Your control\'s own tilted-plane or tool-centre-point lines are needed (Tilted-plane lines in the settings) before any code is made.')
  }
  if (s.mill.dialect !== 'FANUC') throw new Error('Tilted planes are written for Fanuc code only. Choose the Fanuc dialect.')
  const { o, stepped } = scene
  const candidates = directionsOf(scene, warnings)

  const planes: TiltedPlane[] = []
  const used = new Set<number>()

  for (const n of candidates) {
    const refused: string[] = []
    const { zTop, mine, pockets, skippedOpen } = featuresAlong(scene, n)
    if (!mine.length && !pockets.length) continue

    const k = planes.length
    const id = `T${k}`
    const base: TiltedPlane = { id, label: '', normal: n.map(x => round3(x * 1e3) / 1e3 || 0) as V, angles: null, frame: null, holes: [], pockets: pockets.length, refused, program: null }
    base.label = `Direction ${base.normal.map(x => x.toFixed(3)).join(' ')}`
    planes.push(base)
    if (skippedOpen) refused.push(`${skippedOpen} step(s) or open slot(s) in this plane are not made (only closed pockets are).`)
    for (const g of stepped) if (parallel(g.axis, n)) refused.push(`A stepped hole (counterbore or two sizes) of Ø${round3(2 * g.R)} points this way and is not made on a tilted plane.`)

    const chosen = chooseAngles(s.kinematics, n)
    if ('error' in chosen) { refused.push(chosen.error); continue }
    const theory = theoryOf(s.kinematics, chosen.tilt, chosen.turn)
    const axes = planeAxes(s.kinematics, theory.tilt, theory.turn)
    const dev = len(sub(axes.n, n))
    if (dev > 1e-3) { refused.push(`Internal check failed: the plane's Z is ${dev.toFixed(4)} away from the feature direction. Nothing is made for this plane.`); continue }
    const frame: PlaneFrame = { o: add(o, mul(n, zTop)), u: axes.u, v: axes.v, n: axes.n }
    base.frame = frame
    base.angles = { axis: s.kinematics.tiltAxis, tilt: chosen.tilt, turn: chosen.turn, other: chosen.other }
    const { holes, moved } = placeInPlane(scene, frame, n, mine, pockets, { dia: s.holderDia, stickOut: s.stickOut }, refused)
    base.holes = holes
    base.pockets = moved.length
    if (!holes.length && !moved.length) continue

    const workOffset = s.firstWorkOffset + used.size
    if (workOffset > 59) { refused.push('Only the work offsets G55 to G59 are used for tilted planes: no program is made for this one.'); continue }
    if (s.kinematics.type === 'HEAD_TABLE' && !s.kinematics.planeOn) continue
    used.add(k)

    const settings: MillSettings = { ...s.mill, workOffset, programNo: s.mill.programNo + 10 * (used.size), face: { ...s.mill.face, on: false } }
    const made = drillPrograms(holes, settings, `${name} PLANE ${id}`, moved).find(p => p.side === 'A')
    if (!made) continue
    const lines = made.code.split('\n')
    const kin = s.kinematics
    const a1 = kin.tiltAxis, cmd = `${a1}${angleText(chosen.tilt)} C${angleText(chosen.turn)}`
    const withAngles = (text: string) => text.replace(/\{A\}/g, angleText(chosen.tilt)).replace(/\{B\}/g, angleText(chosen.tilt)).replace(/\{C\}/g, angleText(chosen.turn))
    const intro = [
      `(TILTED WORK PLANE ${id}: ${cmd})`,
      `(ASSUMED MACHINE: ${kin.type === 'TABLE_TABLE' ? `TABLE-TABLE, ${a1} TILTS THE TABLE ABOUT ${a1 === 'A' ? 'X' : 'Y'}, C TURNS THE PART ON IT` : 'HEAD-TABLE'}. CHECK THE SIGNS ON THE FIRST PART)`,
      `(G${workOffset}: SET AT THE PLANE ORIGIN WITH THE TABLE AT THESE ANGLES. X Y Z OF THIS PROGRAM ARE IN THE PLANE)`,
      'G91 G28 Z0.',
      'G90',
      ...(kin.type === 'TABLE_TABLE' ? [`G00 ${cmd}`] : withAngles(kin.planeOn ?? '').split('\n').map(x => x.trim()).filter(Boolean)),
    ]
    const outro = ['G91 G28 Z0.', 'G90', ...(kin.type === 'TABLE_TABLE' ? [`G00 ${a1}0. C0.`] : withAngles(kin.planeOff ?? '').split('\n').map(x => x.trim()).filter(Boolean))]
    const at = lines.findIndex(l => l.startsWith('G21'))
    const end = lines.lastIndexOf('M30')
    const rewritten = lines.map(l => (l.includes('X0 Y0 = PART AXIS') ? '(X0 Y0 Z0 = ORIGIN OF THE TILTED WORK PLANE, Z0 = THE HIGHEST POINT OF THE PART IN THIS DIRECTION)' : l))
    const code = [...rewritten.slice(0, at + 1), ...intro, ...rewritten.slice(at + 1, end), ...outro, ...rewritten.slice(end)].join('\n')
    base.program = {
      code, minutes: round3(made.minutes + 0.3), tools: made.tools, workOffset,
      notes: [
        ...made.notes,
        kin.type === 'TABLE_TABLE'
          ? 'The rotary axes are turned by plain positioning moves, after Z goes to its home position. No tilted-plane or tool-centre-point function is used.'
          : 'The tilted plane is switched on by the lines given in the settings, word for word. They are not checked.',
        'The machine\'s envelope, the table, the fixture and the spindle head are not known: run the tilt in the control\'s graphics and dry run with the part and fixture in place.',
      ],
    }
  }

  if (!planes.length) warnings.push('Nothing points away from the part\'s main axis, so there is nothing to do with tilted planes.')
  if (stepped.length && !planes.some(p => p.refused.some(r => r.startsWith('A stepped hole')))) warnings.push(`${stepped.length} stepped hole(s) are not made on tilted planes.`)
  return { planes, warnings }
}

/* ── Re-clamping on a 3-axis machine ─────────────────────────────────────────────────────────────────── */

export interface ReclampSettings {
  mill: MillSettings
  /** The tool holder's diameter and the tool's length below it, to keep the holder off the part */
  holderDia: number
  stickOut: number
}
/** One more clamping on a 3-axis VMC: the part turned so one side faces the spindle, and its own program */
export interface ClampSetup {
  id: string
  /** "side +X" (block, as seen in setup A) or "radial 90°" (turned part, round its axis) */
  label: string
  /** How to clamp it, and where its zero is, for the setter */
  clamping: string
  zero: string
  normal: V
  frame: PlaneFrame
  holes: PlaneHole[]
  pockets: number
  refused: string[]
  program: DrillProgram | null
}
export interface ReclampResult { setups: ClampSetup[]; warnings: string[] }

/**
 * Holes and closed pockets in the sides of the part (square to its main axis), each side as one more clamping on a
 * 3-axis machine: the same drilling and milling code as side A, in that side's own X Y Z, with its zero said in the
 * program. A turned part lies in a V-block with end A to the left, one clamping per angle of its radial holes; a block
 * lies on its side with setup A's top towards the back. Directions at another angle need an angle plate or a tilting
 * table: they are counted, not made.
 */
export function reclampSetups(solid: Solid, part: PartFeatures, s: ReclampSettings, name: string): ReclampResult {
  return part.turned ? radialClampings(part, s, name) : sideClampings(solid, part, s, name)
}

const deg1 = (r: number) => Math.round(deg(r) * 10) / 10 || 0

/** The program's title names the clamping (comments keep only letters, digits and spaces): "SIDE PLUS X", "RADIAL 90 DEG" */
const titled = (code: string, label: string) => {
  const words = label.toUpperCase().replace(/\+/g, 'PLUS ').replace(/-/g, 'MINUS ').replace(/°/g, ' DEG')
  return code.replace(/^((?:O\d+ \(|; ).*?) - SIDE A MILLING/m, `$1 - ${words} MILLING`)
}

/** A turned part's radial holes (as features.ts found them), one V-block clamping per angle round the axis */
function radialClampings(part: PartFeatures, s: ReclampSettings, name: string): ReclampResult {
  const main = unit(part.frame.d), u0 = unit(part.frame.u), v0 = unit(part.frame.v), o = part.frame.o
  const topR = part.maxDia / 2
  const byAngle = new Map<number, Hole[]>()
  for (const h of part.holes) {
    if (h.side !== 'R' || h.note || h.angle === null) continue
    const key = Math.round(h.angle * 10) / 10 || 0
    byAngle.set(key, [...(byAngle.get(key) ?? []), h])
  }
  const setups: ClampSetup[] = []
  for (const [angle, list] of [...byAngle].sort((a, b) => a[0] - b[0])) {
    const n = unit(add(mul(u0, Math.cos(rad(angle))), mul(v0, Math.sin(rad(angle)))))
    const u = mul(main, -1), v = cross(n, u)
    const frame: PlaneFrame = { o: add(o, add(mul(main, part.zMax), mul(n, topR))), u, v, n }
    const holes: PlaneHole[] = list.map((h) => {
      const mouth = add(o, add(mul(main, part.zMax + h.x), mul(n, h.y)))
      const top = round3(h.y - topR)
      return { ...h, side: 'A', angle: null, x: round3(-h.x), y: 0, top, bottom: round3(top + h.bottom), mouth, end: add(mouth, mul(n, h.bottom)) }
    })
    const id = `C${setups.length + 1}`
    const label = `radial ${angle}°`
    const clamping = `In a V-block or vice, end A to the left, turned so the holes at ${angle}° (from setup A's X) face up.`
    const zero = `X0 = end A face, Y0 = part axis, Z0 = top of the largest diameter (Ø${round3(part.maxDia)})`
    const settings: MillSettings = { ...s.mill, workOffset: 54, zeroNote: zero.toUpperCase(), programNo: s.mill.programNo + 10 * (setups.length + 2), face: { ...s.mill.face, on: false } }
    const made = drillPrograms(holes, settings, `${name} ${id}`).find(p => p.side === 'A') ?? null
    setups.push({ id, label, clamping, zero, normal: n.map(x => round3(x * 1e3) / 1e3 || 0) as V, frame, holes, pockets: 0, refused: [], program: made && { ...made, code: titled(made.code, label), notes: [clamping, ...made.notes] } })
  }
  return { setups, warnings: [] }
}

/** A block's holes and closed pockets in its sides, found on the model in every direction square to its main axis */
function sideClampings(solid: Solid, part: PartFeatures, s: ReclampSettings, name: string): ReclampResult {
  const warnings: string[] = []
  const scene = sceneOf(solid, part, 'Clamping the part on its side')
  const { o, main, stepped } = scene
  const u0 = unit(part.frame.u), v0 = unit(part.frame.v)
  const setups: ClampSetup[] = []
  let angled = 0

  for (const n of directionsOf(scene, warnings)) {
    if (Math.abs(dot(n, main)) > 1e-4) {
      const { mine, pockets } = featuresAlong(scene, n)
      if (mine.length || pockets.length) angled++
      continue
    }
    const { zTop, mine, pockets, skippedOpen } = featuresAlong(scene, n)
    if (!mine.length && !pockets.length) continue
    const refused: string[] = []
    if (skippedOpen) refused.push(`${skippedOpen} step(s) or open slot(s) on this side are not made (only closed pockets are).`)
    for (const g of stepped) if (parallel(g.axis, n)) refused.push(`A stepped hole (counterbore or two sizes) of Ø${round3(2 * g.R)} points this way and is not made from the side.`)

    // The side's own X Y Z: setup A's top towards the back (+Y), zero at the part's left front top corner
    const around = deg1(Math.atan2(dot(n, v0), dot(n, u0)))
    const v = main, u = cross(v, n)
    const t = scene.mesh.tris
    let uMin = Infinity, vMin = Infinity
    for (let i = 0; i < t.length; i += 3) {
      const w: V = [t[i] - o[0], t[i + 1] - o[1], t[i + 2] - o[2]]
      uMin = Math.min(uMin, dot(w, u)); vMin = Math.min(vMin, dot(w, v))
    }
    const frame: PlaneFrame = { o: add(o, add(mul(n, zTop), add(mul(u, uMin), mul(v, vMin)))), u, v, n }
    const axisName = ([[u0, '+X'], [mul(u0, -1), '-X'], [v0, '+Y'], [mul(v0, -1), '-Y']] as [V, string][]).find(([d]) => dot(d, n) > 0.99999)?.[1]
    const label = axisName ? `side ${axisName}` : `side at ${around}°`
    const clamping = `On its side in the vice: the ${axisName ? `${axisName} side` : `side at ${around}° from setup A's X`} of setup A facing up, setup A's top face towards the back.`
    const zero = 'X0 Y0 = left front corner of the part seen from above, Z0 = top of the part in this clamping'
    const id = `C${setups.length + 1}`
    const { holes, moved } = placeInPlane(scene, frame, n, mine, pockets, { dia: s.holderDia, stickOut: s.stickOut }, refused)
    const setup: ClampSetup = { id, label, clamping, zero, normal: n.map(x => round3(x * 1e3) / 1e3 || 0) as V, frame, holes, pockets: moved.length, refused, program: null }
    setups.push(setup)
    if (!holes.length && !moved.length) continue
    const settings: MillSettings = { ...s.mill, workOffset: 54, zeroNote: zero.toUpperCase(), programNo: s.mill.programNo + 10 * (setups.length + 1), face: { ...s.mill.face, on: false } }
    const made = drillPrograms(holes, settings, `${name} ${id}`, moved).find(p => p.side === 'A')
    if (made) setup.program = { ...made, code: titled(made.code, label), notes: [clamping, ...made.notes] }
  }
  if (angled) warnings.push(`${angled} direction(s) with holes or pockets are neither along nor square to the part's axis: they need an angle plate, a tilting table or a 5-axis machine, and are not made here.`)
  return { setups, warnings }
}

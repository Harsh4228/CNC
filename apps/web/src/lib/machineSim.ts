// Machine simulation: moves the machine's parts (table, rotary axes, spindle head, tool) through an NC program using the
// kinematic chain the shop typed (lib/kinematics.ts) and checks travel, rotary limits and collisions.
//
// HONEST SCOPE - read before trusting an answer:
//  - Every shape is a simple box or cylinder with a size the USER TYPED: tool (cylinder), holder (cylinder), spindle head
//    (box), table (box), fixtures (boxes), stock (one box). The real machine's column, base, doors, tool changer, chip guards and
//    cables are NOT modelled. A real vice, clamp or odd-shaped part is only as good as the boxes you typed for it.
//  - X Y Z in the program are read as the tool TIP in the part's frame (what a tool-centre-point program means). A program that
//    uses a work offset of its own for each tilted plane (3+2 code with G55 ...) is not read that way; it is shown, and the
//    notes say it may be wrong.
//  - The tool cutting INTO the stock box is normal and not reported. The holder and head entering the stock box is reported. The
//    stock does not get cut away as the program runs, so a holder that would only touch after material is removed is reported too:
//    that is on the safe side.
//  - Moves are followed in straight lines (rapids too; a real control may move each axis on its own). Arcs are followed to their
//    end points only. Incremental (G91) and inch (G20) programs are refused.
//  - Not proven on a machine. The control's own graphics and a dry run are still the check.
import {
  app, headInPart, poseAt, tr, vadd, vdot, vlen, vmul, vsub, vunit,
  type CamKinematics, type M3, type Pose, type V,
} from './kinematics'

export interface Box { name: string; min: V; max: V }
export interface SimSetup {
  /** One tool, one holder: the sizes (mm) typed by the user, used for every tool in the program */
  toolDia: number; toolLength: number; holderDia: number; holderLength: number
  /** Stock and fixtures in the PART frame (origin at work zero) */
  stock: Box | null
  fixtures: Box[]
}

export interface SimFrame { tip: V; tilt: number; turn: number; line: number; rapid: boolean; bad: boolean }
export type EventKind = 'travel' | 'rotary' | 'collision' | 'program'
export interface SimEvent { kind: EventKind; line: number; frame: number; text: string }
export interface SimResult {
  frames: SimFrame[]
  events: SimEvent[]
  notes: string[]
  stats: { moves: number; samples: number; tilt: [number, number] | null; turn: [number, number] | null; reach: { x: [number, number]; y: [number, number]; z: [number, number] } | null }
  /** No travel, rotary or collision event */
  clear: boolean
}

interface Step { line: number; rapid: boolean; tip: V; tilt: number; turn: number }

const clean = (raw: string) => raw.replace(/\([^)]*\)/g, ' ').replace(/;.*$/, '').replace(/^\s*N\d+\s*/i, '').trim().toUpperCase()
const WORD = /([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g

/** Reads the moves of an NC text: X Y Z A/B C, G0 / G1 / arcs (end points), G90 only. What is not followed is said in `notes`. */
export function readSteps(code: string, k: CamKinematics): { steps: Step[]; notes: string[]; events: Omit<SimEvent, 'frame'>[] } {
  const steps: Step[] = []
  const notes: string[] = []
  const events: Omit<SimEvent, 'frame'>[] = []
  const note = (t: string) => { if (!notes.includes(t)) notes.push(t) }
  const wrong = k.tiltAxis === 'A' ? 'B' : 'A'
  let motion = 0, x: number | null = null, y: number | null = null, z: number | null = null, tilt = 0, turn = 0
  let arcs = false, cycles = false
  const offsets = new Set<number>()
  const lines = code.replace(/\r/g, '').split('\n')
  lines.forEach((raw, i) => {
    const t = clean(raw)
    if (!t) return
    const words: { l: string; v: number }[] = []
    WORD.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = WORD.exec(t))) words.push({ l: m[1], v: Number(m[2]) })
    const g = words.filter(w => w.l === 'G').map(w => w.v)
    if (g.includes(91)) events.push({ kind: 'program', line: i + 1, text: 'Incremental moves (G91) are not followed. Give absolute positions (G90).' })
    if (g.includes(20)) events.push({ kind: 'program', line: i + 1, text: 'Inch programs (G20) are not followed. The simulation reads millimetres.' })
    for (const w of g) {
      if (w === 0 || w === 1 || w === 2 || w === 3) motion = w
      if (w >= 54 && w <= 59) offsets.add(w)
      if (w === 68 || (w >= 73 && w <= 89 && w !== 80)) cycles = true
    }
    if (/G68\.2|CYCLE800|G43\.4|TRAORI|M128/.test(t)) note('A tilted-plane or tool-centre-point word is in the program. It is not interpreted: X Y Z are read as the tool tip in the part frame.')
    const has = (l: string) => words.some(w => w.l === l)
    const val = (l: string) => words.find(w => w.l === l)?.v ?? 0
    if (has(wrong)) events.push({ kind: 'program', line: i + 1, text: `${wrong} is used, but this machine's tilt axis is ${k.tiltAxis}. Change the program or the machine's kinematics.` })
    const moved = ['X', 'Y', 'Z', k.tiltAxis, 'C'].some(l => has(l))
    if (!moved) return
    if (g.length === 0 && motion === 0 && !words.some(w => w.l === 'G')) { /* modal rapid */ }
    if (has('X')) x = val('X')
    if (has('Y')) y = val('Y')
    if (has('Z')) z = val('Z')
    if (has(k.tiltAxis)) tilt = val(k.tiltAxis)
    if (has('C')) turn = val('C')
    if (motion === 2 || motion === 3) arcs = true
    if (x === null || y === null || z === null) return     // the start position is not in the program: the first full position sets it
    steps.push({ line: i + 1, rapid: motion === 0, tip: [x, y, z], tilt, turn })
  })
  if (arcs) note('Arcs (G2 / G3) are followed to their end points only.')
  if (offsets.size > 1) note(`Several work offsets (${[...offsets].map(o => `G${o}`).join(' ')}) are in the program. Positions are read from one zero, so a tilted-plane program is not placed correctly.`)
  if (cycles) note('Canned cycles (G73 / G81 ...) are not expanded here; only the positioning moves are followed.')
  return { steps, notes, events }
}

// ---- boxes and cylinders -------------------------------------------------------------------------------------------------------
interface Obb { c: V; u: [V, V, V]; h: V }
const aabb = (b: Box): Obb => ({ c: vmul(vadd(b.min, b.max), 0.5), u: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], h: vmul(vsub(b.max, b.min), 0.5) })
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

/** Separating axis test for two oriented boxes */
export function obbOverlap(a: Obb, b: Obb): boolean {
  const axes: V[] = [...a.u, ...b.u]
  for (const p of a.u) for (const q of b.u) { const c = cross(p, q); if (vlen(c) > 1e-9) axes.push(vunit(c)) }
  const d = vsub(b.c, a.c)
  for (const ax of axes) {
    let ra = 0, rb = 0
    for (let i = 0; i < 3; i++) { ra += a.h[i] * Math.abs(vdot(a.u[i], ax)); rb += b.h[i] * Math.abs(vdot(b.u[i], ax)) }
    if (Math.abs(vdot(d, ax)) > ra + rb + 1e-9) return false
  }
  return true
}
const distToObb = (p: V, o: Obb) => {
  const d = vsub(p, o.c)
  let s = 0
  for (let i = 0; i < 3; i++) { const e = Math.max(Math.abs(vdot(d, o.u[i])) - o.h[i], 0); s += e * e }
  return Math.sqrt(s)
}
/** A cylinder on the tool axis from `from` to `to` mm above the tip, radius r: touches the box when a sphere chain along it does */
function cylinderHits(tip: V, dir: V, from: number, to: number, r: number, o: Obb): boolean {
  const n = Math.max(2, Math.min(80, Math.ceil((to - from) / Math.max(0.5, r / 2))))
  for (let i = 0; i <= n; i++) if (distToObb(vadd(tip, vmul(dir, from + ((to - from) * i) / n)), o) < r - 1e-9) return true
  return false
}

export function tableBox(k: CamKinematics): Box | null {
  if (!k.table) return null
  const cx = k.turnPivot.x - k.workZero.x, cy = k.turnPivot.y - k.workZero.y
  return { name: 'table', min: [cx - k.table.sizeX / 2, cy - k.table.sizeY / 2, k.table.topZ - k.table.thickness], max: [cx + k.table.sizeX / 2, cy + k.table.sizeY / 2, k.table.topZ] }
}

export const MAX_SAMPLES = 12000

/** Runs the program on the machine. `stepMm` is the spacing of the check along a move (it is widened to stay under the sample limit). */
export function simulateMachine(code: string, k: CamKinematics, setup: SimSetup, stepMm = 1): SimResult {
  const { steps, notes, events: programEvents } = readSteps(code, k)
  const events: SimEvent[] = programEvents.map(e => ({ ...e, frame: 0 }))
  const frames: SimFrame[] = []
  if (steps.length < 2) {
    notes.push('The program has no complete move (X, Y and Z) to follow.')
    return { frames, events, notes, stats: { moves: 0, samples: 0, tilt: null, turn: null, reach: null }, clear: events.length === 0 }
  }
  // total path length decides the step
  let total = 0
  for (let i = 1; i < steps.length; i++) total += vlen(vsub(steps[i].tip, steps[i - 1].tip)) + Math.abs(steps[i].tilt - steps[i - 1].tilt) + Math.abs(steps[i].turn - steps[i - 1].turn)
  const step = Math.max(stepMm, total / (MAX_SAMPLES - steps.length))

  const table = tableBox(k)
  const solids: { name: string; o: Obb }[] = []
  if (setup.stock) solids.push({ name: 'the stock', o: aabb(setup.stock) })
  for (const f of setup.fixtures) solids.push({ name: `fixture "${f.name}"`, o: aabb(f) })
  if (table) solids.push({ name: 'the table', o: aabb(table) })
  const isStock = (n: string) => n === 'the stock'
  const seen = new Set<string>()
  const worst = new Map<string, { at: number; amount: number }>()
  /** One event per kind, line and part; for an overshoot the largest one on that line is the one that is told */
  const report = (kind: EventKind, line: number, key: string, text: string, amount = 0) => {
    const id = `${kind}${line}${key}`
    if (seen.has(id)) {
      const w = worst.get(id)
      if (w && amount > w.amount) { events[w.at].text = text; w.amount = amount }
      return
    }
    if (events.length >= 300) return
    seen.add(id)
    events.push({ kind, line, frame: frames.length - 1, text })
    worst.set(id, { at: events.length - 1, amount })
  }
  const tl = setup.toolLength, hl = tl + setup.holderLength
  let tiltR: [number, number] | null = null, turnR: [number, number] | null = null
  const reach = { x: [Infinity, -Infinity] as [number, number], y: [Infinity, -Infinity] as [number, number], z: [Infinity, -Infinity] as [number, number] }
  const grow = (r: [number, number], v: number) => { r[0] = Math.min(r[0], v); r[1] = Math.max(r[1], v) }

  const test = (tip: V, tilt: number, turn: number, line: number, rapid: boolean) => {
    const pose: Pose = poseAt(k, tip, tilt, turn)
    let bad = false
    frames.push({ tip, tilt, turn, line, rapid, bad })
    const idx = frames.length - 1
    grow(reach.x, pose.axes[0]); grow(reach.y, pose.axes[1]); grow(reach.z, pose.axes[2])
    tiltR = tiltR ? [Math.min(tiltR[0], tilt), Math.max(tiltR[1], tilt)] : [tilt, tilt]
    turnR = turnR ? [Math.min(turnR[0], turn), Math.max(turnR[1], turn)] : [turn, turn]
    ;(['x', 'y', 'z'] as const).forEach((a, i) => {
      const [lo, hi] = k.limits[a]
      const v = pose.axes[i]
      if (v < lo - 1e-6 || v > hi + 1e-6) { bad = true; report('travel', line, a, `${a.toUpperCase()} would go to ${v.toFixed(1)} (machine position), ${(v < lo ? lo - v : v - hi).toFixed(1)} mm past the typed end ${v < lo ? lo : hi}.`, v < lo ? lo - v : v - hi) }
    })
    if (tilt < k.tiltMin - 1e-6 || tilt > k.tiltMax + 1e-6) { bad = true; report('rotary', line, 'tilt', `${k.tiltAxis} ${tilt.toFixed(1)} is outside the typed limits ${k.tiltMin} to ${k.tiltMax}.`, Math.max(k.tiltMin - tilt, tilt - k.tiltMax)) }
    if (turn < k.turnMin - 1e-6 || turn > k.turnMax + 1e-6) { bad = true; report('rotary', line, 'turn', `C ${turn.toFixed(1)} is outside the typed limits ${k.turnMin} to ${k.turnMax}.`, Math.max(k.turnMin - turn, turn - k.turnMax)) }
    const dir = pose.dirPart
    const H: M3 = headInPart(pose)
    const hx: V = [H[0][0], H[1][0], H[2][0]], hy: V = [H[0][1], H[1][1], H[2][1]]
    const headBox: Obb | null = k.head ? { c: vadd(tip, vmul(dir, hl + k.head.height / 2)), u: [hx, hy, dir], h: [k.head.sizeX / 2, k.head.sizeY / 2, k.head.height / 2] } : null
    for (const s of solids) {
      if (!isStock(s.name) && cylinderHits(tip, dir, 0, tl, setup.toolDia / 2, s.o)) { bad = true; report('collision', line, `tool${s.name}`, `The tool touches ${s.name}.`) }
      if (cylinderHits(tip, dir, tl, hl, setup.holderDia / 2, s.o)) { bad = true; report('collision', line, `holder${s.name}`, `The tool holder touches ${s.name}.`) }
      if (headBox && obbOverlap(headBox, s.o)) { bad = true; report('collision', line, `head${s.name}`, `The spindle head touches ${s.name}.`) }
    }
    if (bad) frames[idx].bad = true
  }

  let prev = steps[0]
  test(prev.tip, prev.tilt, prev.turn, prev.line, prev.rapid)
  for (let i = 1; i < steps.length; i++) {
    const s = steps[i]
    const dist = vlen(vsub(s.tip, prev.tip)) + Math.abs(s.tilt - prev.tilt) + Math.abs(s.turn - prev.turn)
    const n = Math.max(1, Math.ceil(dist / step))
    for (let j = 1; j <= n; j++) {
      const f = j / n
      test(vadd(prev.tip, vmul(vsub(s.tip, prev.tip), f)), prev.tilt + (s.tilt - prev.tilt) * f, prev.turn + (s.turn - prev.turn) * f, s.line, s.rapid)
    }
    prev = s
  }
  if (step > stepMm) notes.push(`The program is long, so the check looks every ${step.toFixed(1)} mm along a move instead of every ${stepMm} mm.`)
  notes.push('Only the boxes and cylinders you typed are checked. The machine column, base, doors and tool changer are not modelled.')
  return {
    frames, events, notes,
    stats: { moves: steps.length, samples: frames.length, tilt: tiltR, turn: turnR, reach: Number.isFinite(reach.x[0]) ? reach : null },
    clear: events.length === 0,
  }
}

/** Transform a part-frame point to the machine frame for drawing */
export const partToMachine = (p: Pose, v: V): V => vadd(app(p.R, v), p.t)
export const machineToPart = (p: Pose, v: V): V => app(tr(p.R), vsub(v, p.t))

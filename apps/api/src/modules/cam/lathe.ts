// Turned profile → Fanuc lathe programs, one per clamping (end A, then end B), with the control's own cycles:
// G72 facing, G71 roughing, G70 finishing, plunge grooving and G76 threading. Setup coordinates: Z0 = finished
// face, Z negative into the part.
import { type Hole, type PartFeatures, type Piece, rAt, round3 } from './features'
import { faceLines, planFace, polarWords, type FaceController, type FaceMillSettings } from './latheFace'
import { fillTemplate, needWords, planMill, planTap, type LiveMillSettings, type LiveTapSettings, type Radii } from './latheLive'
import { FEED_KEY, SUB_KEYS, barFeedBlock, checkBarFeedSettings, checkSubSettings, isTransferKey, subBlocks, toSubSpindle, type BarFeedSettings, type SubSpindleSettings } from './latheSub'

export interface LatheSettings {
  /** null = largest diameter + 2 × stock */
  stockDia: number | null
  /** Material to remove per side, on diameters and on faces */
  stockPerSide: number
  /** Stock on each end face when it differs from the stock on the diameter (the item's cut length); null = stockPerSide */
  faceStock?: number | null
  /** Diameter the bore starts from (cored or drilled); null = smallest bore − 2 × stock */
  preHoleDia: number | null
  depthOfCut: number
  retract: number
  finishX: number
  finishZ: number
  roughFeed: number
  finishFeed: number
  cuttingSpeed: number
  maxRpm: number
  /** Spindle speed limit word: G50 (most Fanuc lathes) or G92 (G-code system B / C) */
  maxSpeedCode: 'G50' | 'G92'
  home: 'G28' | 'G30'
  noseComp: boolean
  programNo: number
  tools: { roughOd: string; finishOd: string; roughBore: string; finishBore: string; grooveOd: string; grooveBore: string; threadOd: string; threadBore: string }
  /** Straight-walled grooves are plunged with a tool this wide, set on its chuck side corner */
  groove: { cut: boolean; width: number; feed: number; peck: number; reach: number }
  /** Which diameters are threads: the model does not say. `dia` is the diameter as modelled, `major` the thread size. */
  threads: { dia: number; major: number; pitch: number; internal: boolean }[]
  threadSpeed: number
  /** Parting off (block PART_OFF). Off unless the person switches it on. */
  partOff?: PartOffSettings
  /** Live tooling on the turned part (blocks LIVE_AXIAL, LIVE_RADIAL). Off unless switched on; the M-codes are the machine's, set by the person. */
  live?: LiveSettings
  /** Flats and slots with the C axis (block LIVE_MILL), listed by the person. Uses the M-codes of `live`. Off unless switched on. */
  liveMill?: LiveMillSettings
  /** Pockets and slots wider than the tool, off the axis: Y axis moves or polar interpolation (block LIVE_FACE). Off unless switched on. */
  faceMill?: FaceMillSettings
  /** The control the code is written for. Only decides the words of the polar mode and whether G83 may be written (Haas only). Default Fanuc. */
  controller?: FaceController
  /** Live tool rigid tapping with the machine's own words (blocks LIVE_TAP_AXIAL, LIVE_TAP_RADIAL), listed by the person. Off unless switched on. */
  liveTap?: LiveTapSettings
  /** Centre drill and drill on the turning centre line (blocks CENTRE_DRILL, DRILL). Off unless switched on. */
  drill?: DrillSettings
  /** Grooves cut into an end face (block FACE_GROOVE), listed by the person: the model does not carry them. Off unless switched on. */
  faceGroove?: FaceGrooveSettings
  /** Recesses with angled or rounded walls (blocks PROFILE_OD, PROFILE_BORE). Off unless switched on. */
  profileGroove?: ProfileGrooveSettings
  /** Bar feed after parting off (block BAR_FEED), with the shop's own M-codes. Off unless switched on. */
  barFeed?: BarFeedSettings
  /** Sub-spindle: grips the finished front, part off, retract; end B is then machined in the sub-spindle. Off unless switched on. */
  subSpindle?: SubSpindleSettings
  /** Where Z0 is and which work offset word, per end. Missing = the finished face, no word (as before). */
  zero?: Partial<Record<'A' | 'B', LatheZero>>
}

/**
 * Work zero of one end. FACE: Z0 on the finished face. STOCK: on the face of the stock (the finished face is then at
 * Z -stockPerSide). SHOULDER: on a plane `depth` mm in from the finished face (the finished face is then at Z +depth).
 * The word is written once at the head of the program; G50 is refused (see the error text).
 */
export interface LatheZero { from: 'FACE' | 'STOCK' | 'SHOULDER'; depth: number; word: 'NONE' | 'G54' | 'G55' | 'G56' | 'G57' | 'G58' | 'G59' | 'G50' }

export interface DrillSettings {
  /** Centre drill (a short spot on the axis) and drill, chosen separately */
  centre: boolean
  drill: boolean
  tool: string
  centreTool: string
  /** Drill diameter; null = the diameter the boring starts from (the pre-hole of the settings) */
  dia: number | null
  centreDia: number
  /** How far the centre drill goes in, mm */
  centreDepth: number
  /** Cutting speed m/min of the drill, and of the centre drill */
  speed: number
  /** mm per revolution */
  feed: number
  centreFeed: number
  /** G74: the control's own peck cycle (two-line form, X and P left out so it works along Z only). MOVES: plain G01 / G00 pecks. G83 is refused. */
  cycle: 'G74' | 'G83' | 'MOVES'
  /** Depth of one peck, mm; 0 = straight in. Used when the hole is deeper than 3 × the drill diameter. */
  peck: number
  /** G74 R: how far the drill backs off after a peck to break the chip */
  retract: number
}

export interface FaceGrooveSettings {
  on: boolean
  tool: string
  /** Width of the face grooving blade (its offset is on the OUTER diameter corner) */
  width: number
  /** The smallest and largest groove diameter this blade's curve fits (from its catalogue page) */
  minDia: number
  maxDia: number
  /** Deepest axial cut the blade can make */
  reach: number
  feed: number
  peck: number
  grooves: { end: 'A' | 'B'; dia: number; width: number; depth: number }[]
}

export interface ProfileGrooveSettings {
  on: boolean
  /** Corner radius of the grooving insert (both corners); 0 = sharp */
  cornerR: number
  /** Most material the tool may leave in the recess, mm */
  tolerance: number
}

/** The parting tool's offset is on its PART SIDE corner (the corner nearer the finished face) */
export interface PartOffSettings {
  on: boolean
  /** The clamping that parts the part off: the last one (B) unless chosen */
  end: 'A' | 'B'
  tool: string
  /** Width of the parting blade */
  width: number
  /** How deep (radius) the blade can cut from the outside */
  reach: number
  /** Extra length left on the part for facing it later, mm (0 = cut at the finished length) */
  allowance: number
  feed: number
  /** Feed within `slowRadius` of the centre (the last part of the cut) */
  slowFeed: number
  slowRadius: number
  /** Depth of one peck (radius); 0 = no pecking. Used when the cut is deeper than 3 × the blade width. */
  peck: number
  /** How far (radius) the blade backs out after each peck */
  retract: number
  /** 45° chamfer on the part's back corner, size in mm; 0 = none */
  chamfer: number
  /** Part catcher M-code words ('' = none): out before the cut, back after it */
  catcherOut: string
  catcherIn: string
}

/** Every M-code here is the machine builder's: nothing is guessed, a block is refused while a needed one is empty */
export interface LiveSettings {
  on: boolean
  tool: string
  /** Diameter of the live drill; null = the most common hole diameter. Other holes are listed, not made. */
  drillDia: number | null
  /** Engage the live tool drive / C axis */
  driveOn: string
  driveOff: string
  /** Live tool spindle forward / stop */
  spindleOn: string
  spindleOff: string
  /** C axis clamp / release ('' = the machine has none) */
  cClamp: string
  cUnclamp: string
  rpm: number
  /** mm per revolution of the live tool */
  feedRev: number
  /** Chip break step, mm; 0 = drill straight in. Used when the hole is deeper than 3 × its diameter. */
  peck: number
  /** C zero and direction, as the rotary's A in the 4th axis settings */
  cOffset: number
  cReverse: boolean
  /** Axial holes: plain pecks (MOVES, default) or the G83 front drilling cycle. G83 is written for a Haas control only (maker manual); Fanuc / Mitsubishi are refused. */
  axialCycle?: 'MOVES' | 'G83'
}

interface Span { near: number; far: number; at: (z: number) => number; arc?: { zc: number; rc: number; R: number } }
interface Move { z: number; r: number; arc?: { cw: boolean; R: number } }
interface Dip { index: number; from: number; to: number; dia: number; level: number; floor: number | null }
interface Path { start: Move; moves: Move[]; dips: Dip[]; spans: Span[] }
/** A groove with straight walls and a flat floor: Z from `from` (nearer the face) to `to`, radius `level` down to `floor` */
interface Groove { from: number; to: number; level: number; floor: number }
type Sign = 1 | -1

/** One tool step of a lathe program: it can be left out, moved, given another tool or speed (programming by hand) */
export interface LatheStep { key: string; title: string; kind: 'TURN' | 'THREAD' | 'LIVE' | 'DRILL'; tool: string; minutes: number }
export interface LathePlan { A?: { key: string; tool?: string; speed?: number }[]; B?: { key: string; tool?: string; speed?: number }[] }

export interface Setup {
  end: 'A' | 'B'
  /** Every step this end can make, in the automatic order */
  steps: LatheStep[]
  code: string
  minutes: number
  stockR: number
  faceStock: number
  preHoleR: number
  /** Half section of the finished part: [z, r] outline */
  model: [number, number][]
  /** Roughing passes: z1, r1, z2, r2 */
  rough: [number, number, number, number][]
  finishOd: [number, number][]
  finishBore: [number, number][]
  /** Grooves cut: z1, z2, floor radius, top radius */
  grooves: [number, number, number, number][]
  /** Threads cut: z1, z2, minor radius, major radius */
  threads: [number, number, number, number][]
  notes: string[]
  /** Largest difference between the program's profile (read back from the code) and the model, mm */
  deviation: number
}

/** Exact diameters to aim at (middle of the drawing tolerance), by the model's diameter */
export interface Targets { outer: Map<number, number>; inner: Map<number, number> }
export const diaKey = (dia: number) => Math.round(dia * 1000)

const EPS = 0.002
const controllerPolarUnit = (c: FaceController, m: FaceMillSettings) => polarWords(c, m).unit
const num = (n: number) => {
  const s = (Math.round(n * 1000) / 1000).toFixed(3).replace(/0+$/, '')
  return s === '-0.' ? '0.' : s
}

function spansOf(pieces: Piece[], part: PartFeatures, end: 'A' | 'B', target: Map<number, number>): Span[] {
  const toZ = (z: number) => end === 'A' ? z - part.zMax : part.zMin - z
  const back = (z: number) => end === 'A' ? z + part.zMax : part.zMin - z
  const aim = (r: number) => { const d = target.get(diaKey(2 * r)); return d === undefined ? r : d / 2 }
  return pieces.flatMap(({ z1, z2, seg }): Span[] => {
    const [near, far] = end === 'A' ? [toZ(z2), toZ(z1)] : [toZ(z1), toZ(z2)]
    if (seg.arc) {
      const arc = { zc: toZ(seg.arc.zc), rc: seg.arc.rc, R: seg.arc.R }
      const at = (z: number) => rAt(seg, back(z))
      // Split at the top / bottom of the arc, so every piece only rises or only falls
      return arc.zc < near - EPS && arc.zc > far + EPS
        ? [{ near, far: arc.zc, at, arc }, { near: arc.zc, far, at, arc }]
        : [{ near, far, at, arc }]
    }
    const rNear = aim(rAt(seg, back(near))), rFar = aim(rAt(seg, back(far)))
    return [{ near, far, at: (z: number) => near === far ? rFar : rNear + (rFar - rNear) * (near - z) / (near - far) }]
  }).sort((a, b) => b.near - a.near)
}

/**
 * The first flat land at the extreme radius, going in from the face. Chamfers and radii that lead up to it are not
 * part of the land: each is cut from its own end.
 */
function extremeRun(spans: Span[], sign: Sign) {
  const values = (s: Span) => [s.near, (s.near + s.far) / 2, s.far].map(z => sign * s.at(z))
  const best = Math.max(...spans.flatMap(values))
  const flat = (s: Span) => Math.min(...values(s)) >= best - EPS
  const first = spans.findIndex(flat)
  if (first < 0) {
    // No land: the extreme is one edge, where two pieces meet
    const s = spans.find(x => Math.max(...values(x)) >= best - EPS)!
    const z = sign * s.at(s.near) >= best - EPS ? s.near : s.far
    return { near: z, far: z, r: sign * best }
  }
  let last = first
  while (spans[last + 1] && flat(spans[last + 1]) && spans[last].far - spans[last + 1].near < 0.01) last++
  return { near: spans[first].near, far: spans[last].far, r: sign * best }
}

/**
 * The tool path along the profile, from the face to `limit`. A roughing cycle only goes one way (outside: the
 * diameter never gets smaller; bore: never larger), so grooves and recesses are held level and reported.
 */
function pathOf(spans: Span[], limit: number, sign: Sign): Path | null {
  const inRange = spans.filter(s => s.near > limit + EPS)
  if (!inRange.length) return null
  const start: Move = { z: inRange[0].near, r: inRange[0].at(inRange[0].near) }
  const moves: Move[] = []
  const dips: Path['dips'] = []
  let cur = start
  const go = (m: Move) => {
    if (Math.abs(m.z - cur.z) < EPS && Math.abs(m.r - cur.r) < EPS) return
    const last = moves.at(-1), before = moves.at(-2) ?? start
    // Two level (or two vertical) straight moves in a row become one
    if (!m.arc && last && !last.arc && ((Math.abs(m.r - last.r) < EPS && Math.abs(last.r - before.r) < EPS) || (Math.abs(m.z - last.z) < EPS && Math.abs(last.z - before.z) < EPS))) moves[moves.length - 1] = m
    else moves.push(m)
    cur = m
  }
  for (const [index, s] of inRange.entries()) {
    const far = Math.max(s.far, limit)
    const a = s.at(s.near), b = s.at(far)
    if (sign * a >= sign * cur.r - EPS && sign * b >= sign * a - EPS) {
      if (Math.abs(a - cur.r) > EPS) go({ z: s.near, r: a })
      if (s.arc) {
        const { zc, rc, R } = s.arc
        const turn = (s.near - zc) * (b - rc) - (a - rc) * (far - zc)
        go({ z: far, r: b, arc: { cw: turn < 0, R } })
      } else go({ z: far, r: b })
      continue
    }
    // The wrong way (a groove, a recess, an undercut): stay level, then carry on where the profile comes back
    dips.push({ index, from: s.near, to: far, dia: round3(2 * (sign > 0 ? Math.min(a, b) : Math.max(a, b))), level: cur.r, floor: !s.arc && Math.abs(a - b) < EPS ? a : null })
    if (sign * b > sign * cur.r + EPS && sign * a <= sign * cur.r) {
      // Comes back past the level: find where, stay level up to there, then follow it
      let lo = far, hi = s.near
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2
        if (sign * s.at(mid) > sign * cur.r) lo = mid
        else hi = mid
      }
      const level = cur.r
      go({ z: hi, r: level })
      go({ z: far, r: b, ...(s.arc && { arc: { cw: (hi - s.arc.zc) * (b - s.arc.rc) - (level - s.arc.rc) * (far - s.arc.zc) < 0, R: s.arc.R } }) })
    } else if (sign * a > sign * cur.r + EPS) {
      go({ z: s.near, r: a })
      go({ z: far, r: a })
    } else go({ z: far, r: cur.r })
  }
  return { start, moves, dips, spans: inRange }
}

/**
 * The dips that are plain grooves: one flat floor, a straight wall up to the level before it and another at least as
 * high after it. Everything else (angled or rounded walls, steps inside a recess) is left and reported.
 */
function groovesOf(path: Path, sign: Sign, profile: Span[]): { grooves: Groove[]; other: Dip[] } {
  const grooves: Groove[] = [], other: Dip[] = []
  for (let i = 0; i < path.dips.length; i++) {
    const run = [path.dips[i]]
    // One floor drawn as several faces
    while (path.dips[i + 1] && path.dips[i + 1].index === run[run.length - 1].index + 1) run.push(path.dips[++i])
    const [first, last] = [run[0], run[run.length - 1]]
    const next = profile.find(x => Math.abs(x.near - last.to) < 0.01)
    const flat = first.floor !== null && run.every(d => d.floor !== null && Math.abs(d.floor - first.floor!) < EPS)
    if (flat && next && sign * next.at(next.near) >= sign * first.level - EPS) {
      grooves.push({ from: first.from, to: last.to, level: first.level, floor: first.floor! })
    } else other.push(...run)
  }
  return { grooves, other }
}

/** The straight diameters of the outside and the bore, with adjacent faces of one diameter taken together */
export function levelDiameters(part: PartFeatures): { dia: number; internal: boolean; z1: number; z2: number }[] {
  return [false, true].flatMap((internal) => {
    const out: { dia: number; internal: boolean; z1: number; z2: number }[] = []
    for (const p of internal ? part.inner : part.outer) {
      const r1 = rAt(p.seg, p.z1), r2 = rAt(p.seg, p.z2)
      if (p.seg.arc || Math.abs(r1 - r2) > 0.001) continue
      const last = out.at(-1)
      if (last && Math.abs(last.dia - 2 * r1) < 0.002 && p.z1 - last.z2 < 0.01) last.z2 = p.z2
      else out.push({ dia: round3(2 * r1), internal, z1: p.z1, z2: p.z2 })
    }
    return out
  })
}

/**
 * Radial depth of a 60° thread per mm of pitch, and the diameter to turn or bore before cutting it. A modelled
 * diameter that is already a sound size for the thread is the designer's, and is kept.
 */
const depthOf = (internal: boolean, pitch: number) => (internal ? 0.5413 : 0.6134) * pitch
const beforeThread = (t: LatheSettings['threads'][number]) => {
  if (t.internal) {
    const minor = t.major - 2 * depthOf(true, t.pitch)
    return t.dia > minor - 0.01 && t.dia < minor + 0.35 * t.pitch ? t.dia : minor
  }
  return t.dia < t.major - 0.01 && t.dia > t.major - 0.2 * t.pitch ? t.dia : t.major - 0.1 * t.pitch
}

/** Points of one move, arcs cut into short straight pieces */
function points(from: Move, to: Move): [number, number][] {
  if (!to.arc) return [[to.z, to.r]]
  const dz = to.z - from.z, dr = to.r - from.r, chord = Math.hypot(dz, dr)
  if (!chord) return [[to.z, to.r]]
  const h = Math.sqrt(Math.max(0, to.arc.R ** 2 - (chord / 2) ** 2)) * (to.arc.cw ? -1 : 1)
  const zc = (from.z + to.z) / 2 - dr / chord * h, rc = (from.r + to.r) / 2 + dz / chord * h
  const a0 = Math.atan2(from.r - rc, from.z - zc)
  let sweep = Math.atan2(to.r - rc, to.z - zc) - a0
  if (to.arc.cw) while (sweep > 0) sweep -= 2 * Math.PI
  else while (sweep < 0) sweep += 2 * Math.PI
  return Array.from({ length: 48 }, (_, i) => {
    const a = a0 + sweep * (i + 1) / 48
    return [zc + to.arc!.R * Math.cos(a), rc + to.arc!.R * Math.sin(a)] as [number, number]
  })
}

function sample(path: Path): [number, number][] {
  let from = path.start
  const out: [number, number][] = [[from.z, from.r]]
  for (const m of path.moves) { out.push(...points(from, m)); from = m }
  return out
}

/** The first position going into the part where the profile reaches the level (else the end of the path) */
function reach(line: [number, number][], level: number, sign: Sign) {
  for (let i = 0; i < line.length; i++) {
    if (sign * line[i][1] < sign * level) continue
    if (!i) return line[0][0]
    const [z0, r0] = line[i - 1], [z1, r1] = line[i]
    return r1 === r0 ? z1 : z0 + (z1 - z0) * (level - r0) / (r1 - r0)
  }
  return line.at(-1)![0]
}

/** Profile blocks of a G71 cycle, numbered N(p) … N(q) */
function cycleBlocks(path: Path, p: number, q: number, endX: number, fz = 0): string[] {
  const out = [`N${p} G00 X${num(2 * path.start.r)}`, `G01 Z${num(path.start.z + fz)}`]
  let { z, r } = path.start
  for (const m of path.moves) {
    const words = [
      ...(Math.abs(m.r - r) > EPS / 2 || m.arc ? [`X${num(2 * m.r)}`] : []),
      ...(Math.abs(m.z - z) > EPS / 2 || m.arc ? [`Z${num(m.z + fz)}`] : []),
    ]
    if (words.length) out.push(`${m.arc ? (m.arc.cw ? 'G02' : 'G03') : 'G01'} ${words.join(' ')}${m.arc ? ` R${num(m.arc.R)}` : ''}`)
    z = m.z; r = m.r
  }
  out.push(`N${q} G01 X${num(endX)}`)
  return out
}

/**
 * Independent check: read the profile blocks back from the program (as the control would) and compare them with the
 * model's outline at many positions.
 */
function deviationOf(blocks: string[], spans: Span[], limit: number, sign: Sign, fz = 0): number {
  let from: Move = { z: 0, r: 0 }
  const line: [number, number][] = []
  for (const [i, block] of blocks.slice(0, -1).entries()) {
    const word = (l: string) => { const m = new RegExp(`(?:^| )${l}(-?[\\d.]+)`).exec(block); return m ? Number(m[1]) : undefined }
    const x = word('X'), z = word('Z'), R = word('R')
    const to: Move = { z: z === undefined ? from.z : z - fz, r: x === undefined ? from.r : x / 2, ...(R !== undefined && { arc: { cw: block.includes('G02 '), R } }) }
    if (i === 0) { from = { ...to, z: spans[0].near }; line.push([from.z, from.r]); continue }
    line.push(...points(from, to))
    from = to
  }
  const inRange = spans.filter(s => s.near > limit + EPS)
  const away = (z: number, r: number) => Math.min(...line.slice(1).map(([z1, r1], i) => {
    const [z0, r0] = line[i]
    const l = (z1 - z0) ** 2 + (r1 - r0) ** 2
    const t = l ? Math.min(1, Math.max(0, ((z - z0) * (z1 - z0) + (r - r0) * (r1 - r0)) / l)) : 0
    return Math.hypot(z - z0 - t * (z1 - z0), r - r0 - t * (r1 - r0))
  }))
  let worst = 0
  for (const s of inRange) {
    const far = Math.max(s.far, limit)
    for (let k = 1; k < 8; k++) {
      const z = s.near + (far - s.near) * k / 8
      // What one-way cutting can leave at z: the extreme of everything between the face and z
      let want = sign * s.at(z)
      for (const o of inRange) {
        if (o.near <= z) continue
        for (let j = 0; j <= 8; j++) { const at = o.near + (Math.max(o.far, z) - o.near) * j / 8; want = Math.max(want, sign * o.at(at)) }
      }
      if (line.length > 1) worst = Math.max(worst, away(z, sign * want))
    }
  }
  return round3(worst)
}

/** The C angle for a hole whose direction round the part is `angle` (degrees, seen from the end it is made at) */
export const cAngle = (angle: number, live: Pick<LiveSettings, 'cOffset' | 'cReverse'>) => {
  const a = ((live.cReverse ? -angle : angle) + live.cOffset) % 360
  return round3(a < 0 ? a + 360 : a)
}

const MCODE = /^M\d{1,3}$/

/**
 * Live tool holes of one end: axial holes off the axis, at C angles (positions from the end's face), and, at end A, radial
 * holes. Moves are plain rapid and feed blocks, so no canned-cycle unit has to be guessed; the M-codes are the person's.
 */
function liveHoles(part: PartFeatures, live: LiveSettings, end: 'A' | 'B', notes: string[]) {
  const usable = part.holes.filter(h => !h.note && (h.side !== 'R' || h.angle !== null))
  const counts = new Map<number, number>()
  for (const h of usable) counts.set(h.dia, (counts.get(h.dia) ?? 0) + 1)
  const dia = live.drillDia ?? [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0]
  const mine = (h: Hole) => h.side === end || (h.side === 'R' && end === 'A')
  const fits = (h: Hole) => dia !== undefined && Math.abs(h.dia - dia) < 0.01
  const here = usable.filter(mine)
  for (const h of here.filter(x => !fits(x))) notes.push(`Live tool: the Ø${h.dia} ${h.side === 'R' ? 'radial' : 'axial'} hole is NOT made (the live drill is Ø${dia === undefined ? '?' : round3(dia)}). Drill it with another tool.`)
  const axial = here.filter(h => h.side !== 'R' && fits(h))
  for (const h of axial.filter(x => Math.hypot(x.x, x.y) < 0.05)) notes.push(`Live tool: the Ø${h.dia} hole on the axis is NOT made (no C angle): drill it with a fixed tool.`)
  return {
    dia,
    axial: axial.filter(h => Math.hypot(h.x, h.y) >= 0.05).map(h => ({ h, c: cAngle(Math.atan2(h.y, h.x) * 180 / Math.PI, live), r: Math.hypot(h.x, h.y) })).sort((a, b) => a.c - b.c),
    radial: here.filter(h => h.side === 'R' && fits(h)).map(h => ({ h, c: cAngle(h.angle!, live) })).sort((a, b) => a.c - b.c || a.h.x - b.h.x),
  }
}

/** A recess in one piece: Z from `from` (nearer the face) to `to`, held at `level`, its deepest diameter `dia` */
interface Run { from: number; to: number; level: number; dia: number }
type ProfileCut = { ok: true; zs: number[]; tips: number[]; first: number; last: number; left: number; depth: number } | { ok: false; why: string }

/**
 * Can a grooving tool of width W (offset on its chuck side corner) with corner radius rc cut this recess, and how?
 * The outline is a half section, so it has one radius at every Z: a wall can be vertical or open outwards, never an
 * overhang, and the blade's side clearance never touches the part. What limits the tool is its footprint and its
 * corners: it cannot go lower than the highest point under it, and it cannot make a corner sharper than its radius.
 * Work in "heights" (sign x radius), where more height is more metal. For every position of the tool the lowest tip that
 * leaves the model whole is found; the surface the tool can then make is compared with the model.
 */
function profileCut(run: Run, profile: Span[], sign: Sign, limit: number, W: number, rc: number, tol: number): ProfileCut {
  const step = 0.05
  const levelH = sign * run.level
  const face = profile[0].near
  const H = (z: number) => {
    if (z > face + EPS) return -1e9           // past the face: no metal
    if (z < limit - EPS) return 1e9           // not turned in this clamping: unknown, treated as in the way
    let m = -1e9
    for (const sp of profile) if (z <= sp.near + EPS && z >= sp.far - EPS) m = Math.max(m, sign * sp.at(Math.min(sp.near, Math.max(sp.far, z))))
    return m === -1e9 ? 1e9 : m
  }
  const shape = (d: number) => {
    if (rc <= 0) return 0
    const e = Math.min(d, W - d)
    return e >= rc ? 0 : rc - Math.sqrt(Math.max(0, rc * rc - (rc - e) ** 2))
  }
  const lo = Math.max(limit, run.to - W), hi = run.from
  if (hi <= lo) return { ok: false, why: 'it is too close to the end of what this clamping turns' }
  const n = Math.max(1, Math.ceil((hi - lo) / step))
  const zs = Array.from({ length: n + 1 }, (_, i) => lo + (hi - lo) * i / n)
  const nd = Math.ceil(W / step)
  const tips = zs.map((zc) => { let m = -Infinity; for (let k = 0; k <= nd; k++) { const d = W * k / nd; m = Math.max(m, H(zc + d) - shape(d)) } return m })
  let left = 0, at = run.to
  const m = Math.max(1, Math.ceil((run.from - run.to) / step))
  for (let k = 0; k <= m; k++) {
    const z = run.to + (run.from - run.to) * k / m
    let ach = levelH
    for (let i = 0; i < zs.length; i++) if (z >= zs[i] - 1e-9 && z <= zs[i] + W + 1e-9) ach = Math.min(ach, tips[i] + shape(z - zs[i]))
    const over = ach - H(z)
    if (over > left) { left = over; at = z }
  }
  if (left > tol + 1e-9) return { ok: false, why: `the tool would leave ${round3(left)} mm of metal at Z${round3(at)} (allowed ${tol}): the recess is narrower than the blade, has a corner or radius tighter than the tool's corner radius, or runs past the end of what this clamping turns` }
  const cuts = tips.map((t, i) => (t < levelH - 0.002 ? i : -1)).filter(i => i >= 0)
  if (!cuts.length) return { ok: false, why: 'there is nothing the tool can reach' }
  return { ok: true, zs, tips: tips.map(t => round3(sign * Math.min(t, levelH))), first: cuts[0], last: cuts.at(-1)!, left: round3(left), depth: round3(levelH - Math.min(...tips)) }
}

/** Fewer points on a polyline, none further than eps from the line they replace */
function simplify(pts: [number, number][], eps: number): [number, number][] {
  if (pts.length < 3) return pts
  const a = pts[0], b = pts[pts.length - 1], l = Math.hypot(b[0] - a[0], b[1] - a[1])
  let worst = 0, at = 0
  for (let i = 1; i < pts.length - 1; i++) {
    const d = l ? Math.abs((b[0] - a[0]) * (a[1] - pts[i][1]) - (a[0] - pts[i][0]) * (b[1] - a[1])) / l : Math.hypot(pts[i][0] - a[0], pts[i][1] - a[1])
    if (d > worst) { worst = d; at = i }
  }
  return worst <= eps ? [a, b] : [...simplify(pts.slice(0, at + 1), eps).slice(0, -1), ...simplify(pts.slice(at), eps)]
}

export function lathePrograms(part: PartFeatures, settings: LatheSettings, targets: Targets, name: string, plan?: LathePlan): Setup[] {
  const s = settings
  const stockR = (s.stockDia ?? part.maxDia + 2 * s.stockPerSide) / 2
  if (stockR < part.maxDia / 2 - EPS) throw new Error(`The stock Ø${round3(2 * stockR)} is smaller than the part Ø${round3(part.maxDia)}`)
  const clean = name.replace(/[^A-Za-z0-9 ._-]/g, ' ').slice(0, 40).toUpperCase()
  const bar = s.barFeed?.on ? s.barFeed : null
  const sub = s.subSpindle?.on ? s.subSpindle : null
  if (bar) checkBarFeedSettings(bar, s.partOff)
  if (sub) checkSubSettings(sub, { po: s.partOff, stockPerSide: s.faceStock ?? s.stockPerSide, zeroWords: { A: s.zero?.A?.word ?? 'NONE', B: s.zero?.B?.word ?? 'NONE' } })

  // A bore that runs through the whole part, and its smallest radius
  const through = part.inner.length > 0 && part.inner[0].z1 - part.zMin < 0.05 && part.zMax - part.inner.at(-1)!.z2 < 0.05
    && part.inner.every((p, i) => !i || p.z1 - part.inner[i - 1].z2 < 0.05)
  const throughR = through ? Math.min(...part.inner.flatMap(p => [rAt(p.seg, p.z1), rAt(p.seg, p.z2)])) : 0
  let boredLand = 0
  // How far end A turned and bored, as positions from its face: end B does the rest
  let turnedA = 0, boredA: number | null = null
  // End A drilled the hole through: end B has nothing to drill
  let drilledThrough = false

  // A threaded diameter is turned (or bored) to the size a thread is cut from
  const refused: string[] = []
  const diameters = levelDiameters(part)
  const aim: Targets = { outer: new Map(targets.outer), inner: new Map(targets.inner) }
  const threads = s.threads.flatMap((t) => {
    const found = diameters.filter(d => d.internal === t.internal && Math.abs(d.dia - t.dia) < 0.002)
    const what = `${t.internal ? 'Inside' : 'Outside'} thread ${num(t.major).replace(/\.$/, '')} x ${num(t.pitch).replace(/\.$/, '')}`
    const fits = t.internal ? t.major > t.dia - 0.01 && t.major < t.dia + 1.4 * t.pitch : Math.abs(t.major - t.dia) <= 0.25 * t.pitch
    if (found.length !== 1) refused.push(`${what}: ${found.length ? 'more than one' : 'no'} Ø${t.dia} diameter in the model, so it is NOT cut.`)
    else if (!fits) refused.push(`${what} does not fit the modelled Ø${t.dia}, so it is NOT cut.`)
    else {
      // Left alone when the model's size is kept, so a drawing tolerance on it still applies
      if (beforeThread(t) !== t.dia) (t.internal ? aim.inner : aim.outer).set(diaKey(found[0].dia), round3(beforeThread(t)))
      return [{ ...t, ...found[0], what, done: false }]
    }
    return []
  })

  return (['A', 'B'] as const).map((end, index) => {
    const notes: string[] = [...refused]
    // Work zero: Z0 on the finished face (as always), on the stock face, or on a plane inside the part. Every Z word is
    // made as (position from the finished face + fz), so the whole program moves with it.
    const zero = s.zero?.[end]
    if (zero?.word === 'G50') throw new Error(`End ${end}: the G50 coordinate shift is not made. Its form depends on the control and on where the tool stands when it is read, and it could not be confirmed from a manual. Choose a work offset G54 to G59 and set it on the machine.`)
    let fz = 0
    if (zero?.from === 'STOCK') fz = -(s.faceStock ?? s.stockPerSide)
    else if (zero?.from === 'SHOULDER') {
      if (!(zero.depth > 0.05 && zero.depth < part.length - 0.05)) throw new Error(`End ${end}: a work zero on a shoulder needs a depth between 0 and the part length (${round3(part.length)} mm).`)
      fz = zero.depth
    }
    const zn = (z: number) => num(z + fz)
    const outer = spansOf(part.outer, part, end, aim.outer)
    const inner = spansOf(part.inner, part, end, aim.inner)
    if (zero?.from === 'SHOULDER' && ![...outer, ...inner].some(x => Math.abs(x.near + zero.depth) < 0.01 || Math.abs(x.far + zero.depth) < 0.01)) notes.push(`Work zero ${num(zero.depth).replace(/\.$/, '')} mm in from the finished face: the model has no step at that depth, so it is where you typed it. Check it against the drawing.`)

    // Outside: end A goes over the largest diameter, end B stops where it starts
    const big = extremeRun(outer, 1)
    const odLimit = end === 'A' ? big.far : -part.length - turnedA
    const od = pathOf(outer, odLimit, 1)
    if (end === 'A' && od) turnedA = odLimit

    // Bore: the run that is open at this face, down to the smallest diameter (end A goes through it)
    let open = 0
    if (inner.length && inner[0].near > -0.05) {
      open = 1
      while (inner[open] && inner[open - 1].far - inner[open].near < 0.01) open++
    }
    const bore = inner.slice(0, open)
    const small = bore.length ? extremeRun(bore, -1) : null
    const boreLimit = !small ? 0 : end === 'B' && boredA !== null ? Math.max(small.far, -part.length - boredA) : small.far
    let idPath = small ? pathOf(bore, boreLimit, -1) : null

    let preHoleR = 0
    let holeDone = false
    if (idPath) {
      const smallest = Math.min(idPath.start.r, ...idPath.moves.map(m => m.r))
      // Already bored from end A: this end only takes the chamfer / counterbore
      const done = index === 1 && boredLand > 0 && Math.abs(boredLand - (small?.r ?? 0)) < 0.01
      holeDone = done
      preHoleR = done ? boredLand - 1 : s.preHoleDia != null ? s.preHoleDia / 2 : smallest - s.stockPerSide
      if (preHoleR >= smallest - EPS) throw new Error(`The pre-hole Ø${round3(2 * preHoleR)} must be smaller than the bore Ø${round3(2 * smallest)}`)
      if (preHoleR < 4) {
        notes.push(`Bore Ø${round3(2 * smallest)} is too small to rough bore from a hole: drill / ream it. No boring code is made for this end.`)
        idPath = null
        preHoleR = 0
      } else if (!done) {
        notes.push(`The boring starts from a Ø${round3(2 * preHoleR)} hole: core or drill it first.`)
        const goesOn = inner.some(x => x.near <= boreLimit + 0.01 && x.far < boreLimit - 0.01)
        if (!goesOn && -boreLimit < part.length - 0.05) notes.push(`Blind bore: drill the pre-hole to Z${round3(boreLimit + fz)}. The bottom inside the pre-hole is not faced.`)
      }
      if (idPath && index === 0) { boredLand = small!.r; boredA = boreLimit }
    }

    const length = part.length
    const toZ = (z: number) => end === 'A' ? z - part.zMax : part.zMin - z

    // Grooves: what a grooving tool can cut, and what is left for the person
    const pg = s.profileGroove?.on ? s.profileGroove : null
    if (pg && pg.cornerR * 2 > s.groove.width + 1e-9) throw new Error(`End ${end}: the insert's corner radius (${pg.cornerR} mm) cannot be more than half the grooving tool width (${s.groove.width} mm).`)
    const profileOd: { run: Run; cut: Extract<ProfileCut, { ok: true }> }[] = [], profileId: typeof profileOd = []
    const limitOf = (sign: Sign) => sign > 0 ? odLimit : boreLimit
    const sorted = [{ path: od, sign: 1 as Sign, name: 'Outside' }, { path: idPath, sign: -1 as Sign, name: 'Bore' }].map(({ path, sign, name: side }) => {
      const found = path ? groovesOf(path, sign, sign > 0 ? outer : inner) : { grooves: [], other: [] }
      if (pg && path && found.other.length) {
        const runs: Run[] = []
        for (const d of found.other) {
          const last = runs.at(-1)
          if (last && Math.abs(last.to - d.from) < 0.01) { last.to = d.to; last.dia = sign > 0 ? Math.min(last.dia, d.dia) : Math.max(last.dia, d.dia) }
          else runs.push({ from: d.from, to: d.to, level: d.level, dia: d.dia })
        }
        found.other.length = 0
        for (const run of runs) {
          const where = `${side} recess to Ø${run.dia} between Z${round3(run.from + fz)} and Z${round3(run.to + fz)}`
          const cut = profileCut(run, path.spans, sign, limitOf(sign), s.groove.width, pg.cornerR, pg.tolerance)
          let why: string | null = null
          if (!s.groove.cut) why = 'grooving is switched off'
          else if (!cut.ok) why = cut.why
          else if (cut.depth > s.groove.reach + 0.001) why = `it is ${cut.depth} mm deep and the tool reaches ${s.groove.reach} mm`
          else if (sign < 0 && 2 * run.level - 2 < 10) why = 'the bore is too small for a grooving bar'
          if (why || !cut.ok) { notes.push(`${where} is NOT cut: ${why}.`); continue }
          ;(sign > 0 ? profileOd : profileId).push({ run, cut })
          notes.push(`${where}: cut with profile passes of the ${s.groove.width} mm tool (corner radius ${pg.cornerR}), leaving at most ${cut.left} mm in the recess. Set its offset on the chuck side corner. Check the insert shape against the recess on the first part.`)
        }
      }
      for (const d of found.other) notes.push(`${side} recess to Ø${d.dia} between Z${round3(d.from + fz)} and Z${round3(d.to + fz)} has walls a plain grooving tool cannot cut. It is NOT cut.`)
      return found.grooves.filter((g) => {
        const width = round3(g.from - g.to), where = `${side} groove to Ø${round3(2 * g.floor)}, ${width} wide at Z${round3(g.from + fz)}`
        let why: string | null = null
        if (!s.groove.cut) why = 'grooving is switched off'
        else if (width < s.groove.width - 0.001) why = `it is narrower than the ${s.groove.width} mm grooving tool`
        else if (Math.abs(g.level - g.floor) > s.groove.reach + 0.001) why = `it is deeper than the tool reaches (${s.groove.reach} mm)`
        else if (sign < 0 && 2 * g.level - 2 < 10) why = 'the bore is too small for a grooving bar'
        notes.push(why ? `${where} is NOT cut: ${why}.` : `${where}: plunged with the ${s.groove.width} mm tool. Set its offset on the chuck side corner.`)
        return !why
      })
    })
    const [odGrooves, idGrooves] = sorted

    const stockD = 2 * stockR
    const faceStock = s.faceStock ?? s.stockPerSide
    const faceEndX = idPath ? Math.max(-1.6, 2 * preHoleR - 2) : through ? Math.max(-1.6, 2 * throughR - 2) : -1.6
    const home = `${s.home} U0. W0.`
    const rough: Setup['rough'] = []
    let minutes = 0
    // Cutting time is kept per step, so a step left out takes its time with it
    const spent: Record<string, number> = {}
    let cur = ''
    const spend = (v: number) => { minutes += v; spent[cur] = (spent[cur] ?? 0) + v }
    const blocks: { key: string; title: string; kind: 'TURN' | 'THREAD' | 'LIVE' | 'DRILL'; internal: boolean; lines: string[] }[] = []
    const rpm = (dia: number) => Math.min(s.maxRpm, 1000 * s.cuttingSpeed / (Math.PI * Math.max(Math.abs(dia), 1)))
    const cutTime = (length: number, dia: number, feed: number) => { spend(length / (feed * rpm(dia))) }
    const pass = (z1: number, r1: number, z2: number, r2: number) => {
      rough.push([round3(z1), round3(r1), round3(z2), round3(r2)])
      const length = Math.hypot(z2 - z1, r2 - r1)
      cutTime(length, r1 + r2, s.roughFeed)
      spend(length / 8000)   // back at rapid
    }

    const code: string[] = [
      '%',
      `O${String(s.programNo + index).padStart(4, '0')} (${clean} - END ${end})`,
      `(STOCK DIA ${num(stockD)} - LENGTH ${num(length + 2 * faceStock)})`,
      `(Z0 = ${zero?.from === 'STOCK' ? `STOCK FACE ON END ${end}` : zero?.from === 'SHOULDER' ? `PLANE ${num(zero.depth).replace(/\.$/, '')} MM IN FROM THE FINISHED FACE ON END ${end}` : `FINISHED FACE ON END ${end}`})`,
    ]
    if (zero && zero.word !== 'NONE') code.push(zero.word)
    const tool = (key: string, title: string, t: string, body: string[], internal = false) => {
      cur = key
      blocks.push({ key, title, kind: 'TURN', internal, lines: [`(${title})`, 'G21 G40 G99', home, t, `${s.maxSpeedCode} S${s.maxRpm}`, `G96 S${Math.round(s.cuttingSpeed)} M03`, ...body, 'G97 M09', 'M05', home, 'M01'] })
      spend(0.2)
    }

    // ── Roughing ────────────────────────────────────────────────────────────
    if (faceStock > s.finishZ) {
      tool('ROUGH_FACE', 'ROUGH FACE', s.tools.roughOd, [
        `G00 X${num(stockD + 4)} Z${zn(10)}`,
        `G00 Z${zn(faceStock + 1)} M08`,
        `G72 W${num(s.depthOfCut)} R${num(s.retract)}`,
        `G72 P10 Q19 U0. W${num(s.finishZ)} F${num(s.roughFeed)}`,
        `N10 G00 Z${zn(0)}`,
        `G01 X${num(faceEndX)}`,
        `N19 Z${zn(faceStock + 1)}`,
        `G00 Z${zn(10)}`,
      ])
      for (let z = faceStock - s.depthOfCut; z > s.finishZ - s.depthOfCut; z -= s.depthOfCut) {
        const at = Math.max(z, s.finishZ)
        pass(at, stockR + 2, at, Math.max(0, faceEndX / 2))
      }
    }

    // ── Centre drill and drill on the turning centre line ──
    const dr = s.drill
    if (dr && (dr.centre || dr.drill)) {
      if (dr.cycle === 'G83') throw new Error(`End ${end}: G83 on a lathe is the front drilling cycle of live tooling (C axis); its form is the machine's and was not confirmed, so it is not made. Use G74 (the control's peck cycle along Z) or plain pecks.`)
      if (holeDone || drilledThrough) notes.push(`End ${end}: no drilling: the hole was drilled or bored from the other end.`)
      else if (!small) notes.push(`End ${end}: no drilling: the model has no bore open at this face, and drilling would make a hole the part does not have.`)
      else {
        const dd = dr.dia ?? (preHoleR > 0 ? 2 * preHoleR : null)
        if (dd === null) throw new Error(`End ${end}: the bore here is too small to bore from a hole, so there is no pre-hole size to drill: give the drill diameter.`)
        if (idPath && dd < 2 * preHoleR - 0.01) throw new Error(`End ${end}: the Ø${round3(dd)} drill is smaller than the Ø${round3(2 * preHoleR)} hole the boring starts from: the boring tool would run into metal. Use a drill of at least that size or set the pre-hole to it.`)
        if (dd / 2 > small.r - (idPath ? s.finishX / 2 : 0.05) + 0.001) throw new Error(`End ${end}: the Ø${round3(dd)} drill is too big for the Ø${round3(2 * small.r)} bore: it would leave no metal for finishing.`)
        const full = -boreLimit
        const tipLen = 0.3 * dd
        const goesThrough = through && full >= part.length - 0.05
        const zTip = goesThrough ? -part.length - tipLen - 1 : -full
        const cpr = (v: number) => Math.min(s.maxRpm, 1000 * v / (Math.PI * dd))
        const dword = (key: string, title: string, toolWord: string, rpmV: number, body: string[]) => {
          cur = key
          blocks.push({ key, title, kind: 'DRILL', internal: false, lines: [`(${title})`, 'G21 G40 G99', home, toolWord, `G97 S${Math.round(rpmV)} M03`, `G00 X0. Z${zn(10)}`, `G00 Z${zn(2)} M08`, ...body, `G00 Z${zn(10)}`, 'M09', 'M05', home, 'M01'] })
          spend(0.2)
        }
        if (dr.centre) {
          if (dr.centreDia > dd + 0.01) throw new Error(`End ${end}: the Ø${round3(dr.centreDia)} centre drill is bigger than the Ø${round3(dd)} hole: it would leave a countersink in the part.`)
          if (dr.centreDepth >= full - 1) throw new Error(`End ${end}: the centre drill depth (${dr.centreDepth} mm) is not less than the bore depth.`)
          const rpmC = Math.min(s.maxRpm, 1000 * dr.speed / (Math.PI * Math.max(dr.centreDia, 1)))
          dword('CENTRE_DRILL', 'CENTRE DRILL', dr.centreTool, rpmC, [`G01 Z${zn(-dr.centreDepth)} F${num(dr.centreFeed)}`])
          spend(dr.centreDepth / (dr.centreFeed * Math.max(rpmC, 1)) + 0.02)
          notes.push(`Centre drill Ø${num(dr.centreDia).replace(/\.$/, '')} to ${num(dr.centreDepth).replace(/\.$/, '')} mm at end ${end}. Its offset is its tip.`)
        }
        if (dr.drill) {
          const rpmD = cpr(dr.speed)
          const travel = -zTip
          const body: string[] = []
          const peck = dr.peck > 0 && travel > 3 * dd
          if (peck && dr.cycle === 'G74') body.push(`G74 R${num(dr.retract)}`, `G74 Z${zn(zTip)} Q${Math.round(dr.peck * 1000)} F${num(dr.feed)}`)
          else {
            if (peck) for (let p = dr.peck; p < travel - 0.001; p += dr.peck) body.push(`G01 Z${zn(-p)} F${num(dr.feed)}`, `G00 Z${zn(-p + dr.retract)}`)
            body.push(`G01 Z${zn(zTip)} F${num(dr.feed)}`)
          }
          dword('DRILL', 'DRILL', dr.tool, rpmD, body)
          spend(travel / (dr.feed * Math.max(rpmD, 1)) + 0.02)
          notes.push(`Drill Ø${round3(dd)} on the centre line at end ${end}, ${peck ? (dr.cycle === 'G74' ? `G74 peck cycle (Q in 0.001 mm, back off ${dr.retract} mm to break the chip; X and P left out so it works along Z only)` : `pecks of ${dr.peck} mm`) : 'straight in'}; the tool's offset is the tip of the drill. ${goesThrough ? 'It goes through the part: check what is behind it (the other end of the bar, the chuck or a stop).' : 'The point of the drill ends at the bottom of the bore.'}${idPath ? '' : ' The bore is too small to bore: ream or finish it another way.'}`)
          if (goesThrough) drilledThrough = true
        }
      }
    }

    let odBlocks: string[] | null = null
    let finishOd: [number, number][] = []
    if (od) {
      finishOd = sample(od)
      odBlocks = cycleBlocks(od, 100, 199, stockD, fz)
      tool('ROUGH_OD', 'ROUGH OUTSIDE', s.tools.roughOd, [
        `G00 X${num(stockD + 4)} Z${zn(10)}`,
        `G00 Z${zn(2)} M08`,
        `G00 X${num(stockD)}`,
        `G71 U${num(s.depthOfCut)} R${num(s.retract)}`,
        `G71 P100 Q199 U${num(s.finishX)} W${num(s.finishZ)} F${num(s.roughFeed)}`,
        ...odBlocks,
        `G00 Z${zn(10)}`,
      ])
      const lowest = od.start.r + s.finishX / 2
      for (let r = stockR - s.depthOfCut; r > lowest; r -= s.depthOfCut) pass(2, r, reach(finishOd, r - s.finishX / 2, 1) + s.finishZ, r)
      const bottom = Math.min(...finishOd.map(p => p[0]))
      notes.push(`Turns the outside down to Z${round3(bottom + fz)}: keep the jaws and chuck clear of it.`)
    }

    let boreBlocks: string[] | null = null
    let finishBore: [number, number][] = []
    if (idPath) {
      finishBore = sample(idPath)
      const endZ = finishBore.at(-1)![0]
      boreBlocks = cycleBlocks(idPath, 200, 299, 2 * preHoleR, fz)
      tool('ROUGH_BORE', 'ROUGH BORE', s.tools.roughBore, [
        `G00 X${num(2 * preHoleR)} Z${zn(10)}`,
        `G00 Z${zn(2)} M08`,
        `G71 U${num(s.depthOfCut)} R${num(s.retract)}`,
        `G71 P200 Q299 U-${num(s.finishX)} W${num(s.finishZ)} F${num(s.roughFeed)}`,
        ...boreBlocks,
        `G00 Z${zn(10)}`,
      ], true)
      for (let r = preHoleR + s.depthOfCut; r < idPath.start.r - s.finishX / 2; r += s.depthOfCut) pass(2, r, Math.max(endZ, reach(finishBore, r + s.finishX / 2, -1)) + s.finishZ, r)
    }

    // ── Grooving and threading (after finishing, so they are added to the code last) ──
    const grooves: Setup['grooves'] = []
    const threadsCut: Setup['threads'] = []
    const groove = (list: Groove[], sign: Sign) => {
      const W = s.groove.width, f = `F${num(s.groove.feed)}`
      const out: string[] = [`(Z IS THE CHUCK SIDE CORNER OF THE ${num(W).replace(/\.$/, '')} MM TOOL)`]
      // Where the tool is clear: outside the stock, or just inside the smallest diameter on the way in
      // Rapid moves go in and out only at the middle of a groove; every move near a wall is at feed
      if (sign < 0) out.push(`G00 X${num(2 * list[0].level - 2)} Z${zn(10)}`, `G00 Z${zn(2)}`)
      else out.push(`G00 X${num(stockD + 4)} Z${zn(10)}`)
      for (const g of list) {
        const over = 2 * g.level + sign * 2
        const first = g.to, last = g.from - W, mid = (first + last) / 2
        const shift = (z: number) => out.push(`G01 Z${zn(z)} F0.2`)
        const down = (bottom: number) => {
          for (let r = g.level - sign * s.groove.peck; sign * r > sign * bottom; r -= sign * s.groove.peck) out.push(`G01 X${num(2 * r)} ${f}`, `G00 X${num(2 * r + sign)}`)
          out.push(`G01 X${num(2 * bottom)} ${f}`)
          spend(Math.abs(g.level - bottom) / (s.groove.feed * rpm(2 * g.level)) * 1.2)
        }
        const up = () => out.push(`G01 X${num(over)} F0.2`)
        out.push(`G00 Z${zn(mid)}`, `G01 X${num(over)} F0.2`)
        if (last - first > 0.2) {
          // Rough across the width, leaving 0.1 on the walls and the floor
          const lo = first + 0.1, hi = last - 0.1
          const count = Math.max(1, Math.ceil((hi - lo) / (W - 0.3)) + 1)
          for (let i = 0; i < count; i++) { shift(count === 1 ? mid : lo + (hi - lo) * i / (count - 1)); down(g.floor + sign * 0.1); up() }
          // One wall, then the other and along the floor
          shift(first); down(g.floor); up()
          shift(last); down(g.floor); out.push(`G01 Z${zn(first)} ${f}`); up()
        } else {
          shift(first); down(g.floor); up()
          if (last - first > 0.001) { shift(last); down(g.floor); up() }
        }
        shift(mid)
        out.push(sign < 0 ? `G00 X${num(2 * list[0].level - 2)}` : `G00 X${num(stockD + 4)}`)
        grooves.push([round3(g.from), round3(g.to), round3(g.floor), round3(g.level)])
      }
      out.push(`G00 Z${zn(10)}`)
      return out
    }

    const threadBlocks: { key: string; internal: boolean; title: string; toolWord: string; rpm: number; body: string[] }[] = []
    for (const t of threads) {
      const path = t.internal ? idPath : od
      const [z1, z2] = [toZ(t.z1), toZ(t.z2)]
      const near = Math.max(z1, z2), far = Math.min(z1, z2)
      const limit = t.internal ? boreLimit : odLimit
      if (t.done || !path || near <= limit + 0.01) continue
      const sign: Sign = t.internal ? -1 : 1
      // The whole profile, not only this clamping's path: a shoulder just past the limit is still there
      const profile = t.internal ? inner : outer
      // Metal in front of the thread (a collar, a smaller bore) means the tool cannot run in from this end
      const clear = Math.max(sign * t.dia, sign * beforeThread(t)) / 2
      if (profile.some(x => x.near > near + EPS && Math.max(sign * x.at(x.near), sign * x.at(x.far)) > clear + 0.05)) continue
      const core = t.internal ? t.major / 2 : t.major / 2 - depthOf(false, t.pitch)
      // A relief only counts when it is at least as deep as the thread
      const relief = (t.internal ? idGrooves : odGrooves).find(g => Math.abs(g.from - far) < 0.01 && sign * g.floor <= sign * core + 0.01)
      const next = profile.find(x => Math.abs(x.near - far) < 0.01)
      const shoulder = !relief && !!next && sign * next.at(next.near) > sign * beforeThread(t) / 2 + 0.01
      // Run into the relief groove, or stop one pitch short of a shoulder and pull out
      const zEnd = relief ? far - Math.min(t.pitch, (relief.from - relief.to) / 2) : shoulder ? far + t.pitch : far
      const zStart = near + 2 * t.pitch
      const depth = depthOf(t.internal, t.pitch)
      const startX = t.internal ? beforeThread(t) - 2 : t.major + 4
      if (near - zEnd < t.pitch) { notes.push(`${t.what}: the diameter is too short, so it is NOT cut.`); t.done = true; continue }
      if (t.internal && startX < 6) { notes.push(`${t.what}: too small to cut with a bar. Tap it.`); t.done = true; continue }
      t.done = true
      cur = `THREAD ${threads.indexOf(t)}`
      const speed = Math.round(Math.min(s.maxRpm, 1000 * s.threadSpeed / (Math.PI * t.major)))
      const final = t.internal ? t.major : t.major - 2 * depth
      threadBlocks.push({
        key: cur, internal: t.internal, title: t.what.toUpperCase(), toolWord: t.internal ? s.tools.threadBore : s.tools.threadOd, rpm: speed,
        body: [
          ...(t.internal ? [`G00 X${num(startX)} Z${zn(10)}`, `G00 Z${zn(zStart)} M08`] : [`G00 X${num(stockD + 4)} Z${zn(10)}`, `G00 Z${zn(zStart)} M08`, `G00 X${num(startX)}`]),
          `G76 P01${relief ? '00' : '10'}60 Q50 R0.05`,
          `G76 X${num(final)} Z${zn(zEnd)} P${Math.round(depth * 1000)} Q${Math.max(100, Math.round(depth * 1000 / 3))} F${num(t.pitch)}`,
          ...(t.internal ? [`G00 Z${zn(10)}`] : [`G00 X${num(stockD + 4)}`, `G00 Z${zn(10)}`]),
        ],
      })
      threadsCut.push([round3(near), round3(zEnd), round3(Math.min(beforeThread(t), final) / 2), round3(Math.max(beforeThread(t), final) / 2)])
      spend(10 * (zStart - zEnd) / (t.pitch * speed))
      notes.push(`${t.what}: cut with G76 (two-line form, Fanuc 0i and later). ${t.internal ? 'Bored' : 'Turned'} to Ø${round3(beforeThread(t))} first.${shoulder ? ' No relief groove: it pulls out before the shoulder, check the thread length on the drawing.' : ''} Check it with a thread gauge.`)
    }

    // ── Finishing ───────────────────────────────────────────────────────────
    const along = (line: [number, number][]) => {
      for (let i = 0; i + 1 < line.length; i++) {
        const [z0, r0] = line[i], [z1, r1] = line[i + 1]
        cutTime(Math.hypot(z1 - z0, r1 - r0), r0 + r1, s.finishFeed)
      }
    }
    cur = 'FINISH_OD'
    cutTime(stockR - Math.max(0, faceEndX / 2), stockR, s.finishFeed)
    tool('FINISH_OD', 'FINISH FACE AND OUTSIDE', s.tools.finishOd, [
      `G00 X${num(stockD + 2)} Z${zn(10)}`,
      `G00 Z${zn(0)} M08`,
      `G01 X${num(faceEndX)} F${num(s.finishFeed)}`,
      `G00 Z${zn(2)}`,
      ...(odBlocks ? [
        `G00 X${num(stockD + 4)} Z${zn(5)}`,
        `G00 ${s.noseComp ? 'G42 ' : ''}X${num(stockD)} Z${zn(2)} F${num(s.finishFeed)}`,
        'G70 P100 Q199',
        `G00 ${s.noseComp ? 'G40 ' : ''}X${num(stockD + 4)} Z${zn(10)}`,
      ] : [`G00 Z${zn(10)}`]),
    ])
    along(finishOd)
    if (boreBlocks) {
      tool('FINISH_BORE', 'FINISH BORE', s.tools.finishBore, [
        `G00 X${num(2 * preHoleR)} Z${zn(10)}`,
        `G00 Z${zn(5)} M08`,
        `G00 ${s.noseComp ? 'G41 ' : ''}X${num(2 * preHoleR)} Z${zn(2)} F${num(s.finishFeed)}`,
        'G70 P200 Q299',
        `G00 ${s.noseComp ? 'G40 ' : ''}Z${zn(10)}`,
      ], true)
      along(finishBore)
    }
    if (odGrooves.length) { cur = 'GROOVE_OD'; tool('GROOVE_OD', 'GROOVE OUTSIDE', s.tools.grooveOd, groove(odGrooves, 1)) }
    if (idGrooves.length) { cur = 'GROOVE_BORE'; tool('GROOVE_BORE', 'GROOVE BORE', s.tools.grooveBore, groove(idGrooves, -1), true) }
    // Recesses with angled or rounded walls: a rough plunge across them, then one pass along the surface the tool can make
    const profile = (list: typeof profileOd, sign: Sign) => {
      const W = s.groove.width, f = `F${num(s.groove.feed)}`
      const out: string[] = [`(Z IS THE CHUCK SIDE CORNER OF THE ${num(W).replace(/\.$/, '')} MM TOOL: PROFILE PASSES)`]
      if (sign < 0) out.push(`G00 X${num(2 * list[0].run.level - 2)} Z${zn(10)}`, `G00 Z${zn(2)}`)
      else out.push(`G00 X${num(stockD + 4)} Z${zn(10)}`)
      let first = true
      for (const { run, cut } of list) {
        const over = 2 * run.level + sign * 2
        const shift = (z: number) => out.push(`G01 Z${zn(z)} F0.2`)
        const dive = (bottom: number) => {
          for (let r = run.level - sign * s.groove.peck; sign * r > sign * bottom; r -= sign * s.groove.peck) out.push(`G01 X${num(2 * r)} ${f}`, `G00 X${num(2 * r + sign)}`)
          out.push(`G01 X${num(2 * bottom)} ${f}`)
          spend(Math.abs(run.level - bottom) / (s.groove.feed * rpm(2 * run.level)) * 1.2)
        }
        out.push(first ? `G00 Z${zn(cut.zs[cut.first])}` : `G01 Z${zn(cut.zs[cut.first])} F0.2`, `G01 X${num(over)} F0.2`)
        first = false
        // Rough: plunges across the cut zone, 0.15 mm above what the finishing pass will make
        const gap = Math.max(0.5, W - 0.3)
        let lastRough = -Infinity
        for (let i = cut.first; i <= cut.last; i++) {
          if (cut.zs[i] - lastRough < gap && i !== cut.last) continue
          const bottom = sign * Math.min(sign * cut.tips[i] + 0.15, sign * run.level)
          if (sign * bottom >= sign * run.level - 0.3) continue
          lastRough = cut.zs[i]
          shift(cut.zs[i]); dive(bottom); out.push(`G01 X${num(over)} F0.2`)
        }
        // Finish: the tool's corner along the surface it can make
        const from = Math.max(0, cut.first - 1), to = Math.min(cut.zs.length - 1, cut.last + 1)
        const line = simplify(cut.zs.slice(from, to + 1).map((z, k) => [z, cut.tips[from + k]] as [number, number]), 0.004)
        shift(line[0][0])
        out.push(`G01 X${num(2 * line[0][1])} ${f}`)
        let cz = line[0][0], cr = line[0][1]
        for (const [z, r] of line.slice(1)) {
          out.push(`G01 ${[...(Math.abs(z - cz) > 0.0005 ? [`Z${zn(z)}`] : []), ...(Math.abs(r - cr) > 0.0005 ? [`X${num(2 * r)}`] : [])].join(' ')} ${f}`)
          spend(Math.hypot(z - cz, r - cr) / (s.groove.feed * rpm(2 * run.level)))
          cz = z; cr = r
        }
        out.push(`G01 X${num(over)} F0.2`)
        grooves.push([round3(run.from), round3(run.to), round3(sign * Math.min(...cut.tips.map(t => sign * t))), round3(run.level)])
      }
      out.push(sign < 0 ? `G00 X${num(2 * list[0].run.level - 2)}` : `G00 X${num(stockD + 4)}`, `G00 Z${zn(10)}`)
      return out
    }
    if (profileOd.length) { cur = 'PROFILE_OD'; tool('PROFILE_OD', 'PROFILE GROOVE OUTSIDE', s.tools.grooveOd, profile(profileOd, 1)) }
    if (profileId.length) { cur = 'PROFILE_BORE'; tool('PROFILE_BORE', 'PROFILE GROOVE BORE', s.tools.grooveBore, profile(profileId, -1), true) }

    // Face grooves: axial grooves in the end face, given by the person. Plain moves; Z is the face, X the OUTER corner of the blade.
    const fg = s.faceGroove?.on ? s.faceGroove : null
    if (fg) {
      const mine = fg.grooves.filter(g => g.end === end)
      const wallAt = (spans: Span[], z: number, pick: 'max' | 'min') => {
        const here = spans.filter(x => z <= x.near + EPS && z >= x.far - EPS).map(x => x.at(Math.min(x.near, Math.max(x.far, z))))
        return here.length ? (pick === 'max' ? Math.max(...here) : Math.min(...here)) : null
      }
      for (const g of mine) {
        const ro = g.dia / 2, ri = ro - g.width
        const where = `End ${end}: the face groove Ø${round3(g.dia)}, ${round3(g.width)} wide, ${round3(g.depth)} deep`
        if (fg.width <= 0) throw new Error(`${where}: give the width of the face grooving blade.`)
        if (g.width < fg.width - 0.001) throw new Error(`${where} is narrower than the ${fg.width} mm blade.`)
        if (g.depth > fg.reach + 0.001) throw new Error(`${where} is deeper than the blade reaches (${fg.reach} mm).`)
        if (2 * ri < fg.minDia - 0.001 || g.dia > fg.maxDia + 0.001) throw new Error(`${where} is outside the diameters this blade's curve fits (Ø${fg.minDia} to Ø${fg.maxDia}). Choose a blade made for this diameter.`)
        if (g.depth > part.length - 1) throw new Error(`${where} would break through the back of the part (length ${round3(part.length)} mm).`)
        for (let k = 0; k <= 20; k++) {
          const z = -g.depth * k / 20
          const out = wallAt(outer, z, 'max')
          if (out === null || out < ro + 0.5) throw new Error(`${where}: the outside of the part is less than 0.5 mm from the groove at ${round3(-z)} mm deep (or there is no metal there).`)
          const bore = wallAt(inner, z, 'min')
          if (bore !== null && bore > ri - 0.5) throw new Error(`${where}: the bore is less than 0.5 mm from the groove at ${round3(-z)} mm deep.`)
        }
      }
      if (mine.length) {
        const W = fg.width, f = `F${num(fg.feed)}`
        const out: string[] = [`(X IS THE OUTER DIAMETER CORNER OF THE ${num(W).replace(/\.$/, '')} MM FACE GROOVING TOOL)`, `G00 X${num(stockD + 4)} Z${zn(10)}`, `G00 Z${zn(2)}`]
        cur = 'FACE_GROOVE'
        for (const g of mine) {
          const hi = g.dia / 2, lo = g.dia / 2 - g.width + W
          const down = (depth: number) => {
            for (let d = fg.peck; d < depth - 0.001; d += fg.peck) out.push(`G01 Z${zn(-d)} ${f}`, `G00 Z${zn(-d + 1)}`)
            out.push(`G01 Z${zn(-depth)} ${f}`)
            spend(depth / (fg.feed * rpm(g.dia)) * 1.2)
          }
          const at = (r: number) => out.push(`G00 X${num(2 * r)}`)
          const up = () => out.push(`G01 Z${zn(2)} F0.2`)
          if (hi - lo > 0.2) {
            const count = Math.max(1, Math.ceil((hi - lo - 0.2) / (W - 0.3)) + 1)
            for (let i = 0; i < count; i++) { at(count === 1 ? (hi + lo) / 2 : lo + 0.1 + (hi - lo - 0.2) * i / (count - 1)); down(g.depth - 0.1); up() }
            at(hi); down(g.depth); up()
            at(lo); down(g.depth); out.push(`G01 X${num(2 * hi)} ${f}`); up()
          } else {
            at(hi); down(g.depth); up()
            if (hi - lo > 0.001) { at(lo); down(g.depth); up() }
          }
          grooves.push([0, round3(-g.depth), round3(g.dia / 2 - g.width), round3(g.dia / 2)])
          notes.push(`Face groove Ø${round3(g.dia)}, ${round3(g.width)} wide, ${round3(g.depth)} deep: made with the ${num(W).replace(/\.$/, '')} mm face grooving tool in pecks of ${fg.peck} mm. Its offset is on the OUTER diameter corner. The blade's curve must match the groove diameter.`)
        }
        out.push(`G00 X${num(stockD + 4)}`, `G00 Z${zn(10)}`)
        tool('FACE_GROOVE', 'FACE GROOVE', fg.tool, out)
      }
    }
    for (const t of threadBlocks) {
      cur = t.key
      blocks.push({ key: t.key, title: t.title, kind: 'THREAD', internal: t.internal, lines: [`(${t.title.replace(/[()]/g, ' ')})`, 'G21 G40 G99', home, t.toolWord, `G97 S${t.rpm} M03`, ...t.body, 'M09', 'M05', home, 'M01'] })
      spend(0.2)
    }
    // ── Live tooling: holes off the axis and radial holes, made with a driven tool and the C axis ──
    const live = s.live
    if (live?.on) {
      const { dia, axial, radial } = liveHoles(part, live, end, notes)
      if (axial.length || radial.length) {
        const need: [string, string][] = [['engage the live tool / C axis', live.driveOn], ['release the live tool / C axis', live.driveOff], ['turn the live tool on', live.spindleOn], ['stop the live tool', live.spindleOff]]
        for (const [what, word] of need) if (!MCODE.test(word)) throw new Error(`End ${end}: live tooling needs the M-code to ${what}. It is different on every machine: look it up in the machine's manual and enter it in the lathe settings.`)
        for (const word of [live.cClamp, live.cUnclamp]) if (word !== '' && !MCODE.test(word)) throw new Error(`End ${end}: the C axis clamp words must be an M-code such as M10, or empty.`)
      }
      const f = Math.max(1, Math.round(live.rpm * live.feedRev))
      const clearZ = 5
      const drill = (kind: 'LIVE_AXIAL' | 'LIVE_RADIAL', title: string, body: string[]) => {
        cur = kind
        blocks.push({
          key: kind, title, kind: 'LIVE', internal: false,
          lines: [`(${title})`, 'G21 G40 G99', home, live.tool, 'M05', live.driveOn, 'G98', `G97 S${Math.round(live.rpm)} ${live.spindleOn}`, 'M08', ...body, 'M09', live.spindleOff, ...(live.cUnclamp ? [live.cUnclamp] : []), live.driveOff, 'G99', home, 'M01'],
        })
        spend(0.2)
      }
      // The point of a drill is about 0.3 × its diameter long: its tip goes that far past the end of the full diameter
      const tip = (h: Hole) => h.through ? h.bottom - 0.3 * h.dia - 1 : h.flat ? h.bottom : h.bottom - 0.3 * h.dia
      const peckTo = (out: string[], axis: 'Z' | 'X', from: number, to: number, dir: 1 | -1, d: number) => {
        // `from` and `to` are positions along the axis; `dir` is the way into the part (Z: -1, radius: -1). X words are diameters.
        const w = (v: number) => num(axis === 'X' ? 2 * v : v + fz)
        if (live.peck > 0 && Math.abs(to - from) > 3 * d) for (let p = from + dir * live.peck; dir * (to - p) > 0.001; p += dir * live.peck) out.push(`G01 ${axis}${w(p)} F${f}`, `G00 ${axis}${w(p - dir)}`)
        out.push(`G01 ${axis}${w(to)} F${f}`)
        spend(Math.abs(to - from) / f + 0.02)
      }
      if (live.axialCycle === 'G83' && (s.controller ?? 'FANUC') !== 'HAAS') throw new Error(`End ${end}: the live tool G83 front drilling cycle is written for a Haas control only. For Fanuc its form (and for Mitsubishi the meaning of R and Z, which differ) was not confirmed from a maker manual in this project, so it is not made. Use plain pecks (the default) instead.`)
      if (axial.length && dia !== undefined) {
        cur = 'LIVE_AXIAL'
        const out = [`(C AXIS ${axial.length} HOLES D${num(dia).replace(/\.$/, '')} FROM THE FACE OF END ${end})`]
        for (const { h, c, r } of axial) {
          const z = tip(h)
          out.push(`G00 Z${zn(clearZ)}`, ...(live.cUnclamp ? [live.cUnclamp] : []), `G00 C${num(c)}`, `G00 X${num(2 * r)}`, ...(live.cClamp ? [live.cClamp] : []), `G00 Z${zn(h.top + 2)}`)
          if (live.axialCycle === 'G83') {
            // Haas live tool axial cycle: G83 X C Q R Z F, Z and R absolute (Haas Y-axis lathe training manual, live tool G83 example). Q only for a deep hole.
            const q = live.peck > 0 && Math.abs(z - (h.top + 2)) > 3 * dia ? ` Q${num(live.peck)}` : ''
            out.push(`${q ? 'G83' : 'G81'} X${num(2 * r)} C${num(c)}${q} R${zn(h.top + 2)} Z${zn(z)} F${f}`, 'G80')
            spend(Math.abs(z - (h.top + 2)) / f + 0.02)
          } else {
            peckTo(out, 'Z', h.top + 2, z, -1, dia)
          }
          out.push(`G00 Z${zn(h.top + 2)}`)
        }
        out.push(`G00 Z${zn(clearZ)}`)
        drill('LIVE_AXIAL', 'LIVE TOOL AXIAL HOLES', out)
        notes.push(`Live tool axial holes: ${axial.length} made at C angles from the face of end ${end}, in G98 (mm/min). The M-codes are the ones you set: check them in the machine's manual. Tool ${live.tool} offset: tip of the drill.`)
      }
      if (radial.length && dia !== undefined) {
        const clearX = stockR + 5
        cur = 'LIVE_RADIAL'
        const out = [`(C AXIS ${radial.length} RADIAL HOLES D${num(dia).replace(/\.$/, '')})`]
        let made = 0
        for (const { h, c } of radial) {
          const r = h.y + tip(h)
          if (r < 0.5) { notes.push(`Live tool: the radial Ø${h.dia} hole at Z${zn(h.x).replace(/\.$/, '')} would pass the axis, so it is NOT made.`); continue }
          made++
          if (out.at(-1) !== `G00 X${num(2 * clearX)}`) out.push(`G00 X${num(2 * clearX)}`)
          out.push(...(live.cUnclamp ? [live.cUnclamp] : []), `G00 C${num(c)}`, `G00 Z${zn(h.x)}`, ...(live.cClamp ? [live.cClamp] : []), `G00 X${num(2 * (Math.max(h.y, stockR) + 2))}`)
          peckTo(out, 'X', Math.max(h.y, stockR) + 2, r, -1, dia)
          out.push(`G00 X${num(2 * clearX)}`)
        }
        if (made) {
          drill('LIVE_RADIAL', 'LIVE TOOL RADIAL HOLES', out)
          notes.push(`Live tool radial holes: ${made} made from the outside at C angles, Z from the face of end A; each is fed in from the stock diameter. Check the C direction on the first part.`)
        }
      }
    }

    // ── Live tooling, part two: flats and slots (C axis, plain moves) and rigid tapping with the machine's own words ──
    const radiusAt = (spans: Span[]) => (z: number) => { const sp = spans.find(x => z <= x.near + EPS && z >= x.far - EPS); return sp ? sp.at(z) : null }
    const radii: Radii = { outer: radiusAt(outer), inner: (z) => radiusAt(inner)(z) ?? 0 }
    const lm = s.liveMill?.on ? s.liveMill : null
    const myMill = lm ? lm.items.filter(i => i.end === end) : []
    if (lm && myMill.length) {
      needWords(end, 'milling flats and slots with the live tool', [['engage the live tool / C axis', live?.driveOn ?? ''], ['release the live tool / C axis', live?.driveOff ?? ''], ['turn the live tool on', live?.spindleOn ?? ''], ['stop the live tool', live?.spindleOff ?? '']], [live?.cClamp ?? '', live?.cUnclamp ?? ''])
      const lv = live!
      cur = 'LIVE_MILL'
      const clearX = num(2 * (stockR + 5))
      const out = [`(C AXIS ${myMill.length} FLATS AND SLOTS, END MILL D${num(lm.dia).replace(/\.$/, '')})`]
      for (const it of [...myMill].sort((a, b) => a.c - b.c || a.z1 - b.z1)) {
        const pl = planMill(it, lm, radii, part.length)
        out.push(`(${pl.name.toUpperCase()}: ${it.kind === 'FLAT' ? 'FLAT' : 'SLOT'} FLOOR ${num(it.floor)} FROM THE AXIS, ${num(it.z1)} TO ${num(it.z2)} FROM THE FACE)`, `G00 X${clearX}`, ...(lv.cUnclamp ? [lv.cUnclamp] : []), `G00 C${num(it.c)}`, `G00 Z${zn(pl.from)}`, ...(lv.cClamp ? [lv.cClamp] : []), `G00 X${num(2 * (pl.R + 1))}`)
        let at = pl.from
        for (const x of pl.levels) {
          const toZ = at === pl.from ? pl.to : pl.from
          out.push(`G01 X${num(2 * x)} F${num(lm.plungeFeed)}`, `G01 Z${zn(toZ)} F${num(lm.feed)}`)
          spend(Math.abs(toZ - at) / lm.feed + 0.01)
          at = toZ
        }
        out.push(`G00 X${clearX}`)
      }
      blocks.push({ key: 'LIVE_MILL', title: 'LIVE TOOL FLATS AND SLOTS', kind: 'LIVE', internal: false,
        lines: ['(LIVE TOOL FLATS AND SLOTS)', 'G21 G40 G99', home, lm.tool, 'M05', lv.driveOn, 'G98', `G97 S${Math.round(lm.rpm)} ${lv.spindleOn}`, 'M08', ...out, 'M09', lv.spindleOff, ...(lv.cUnclamp ? [lv.cUnclamp] : []), lv.driveOff, 'G99', home, 'M01'] })
      spend(0.2)
      notes.push(`Live tool flats and slots: ${myMill.length} made at the C values you typed (no offset or reverse applied), plain moves, in G98 (mm/min), the end mill's end face making the floor. Tool ${lm.tool} offset: the centre of the end face. The M-codes are yours: check them and the C direction on the control's graphics first.`)
    }
    const fm = s.faceMill?.on ? s.faceMill : null
    const myFace = fm ? fm.items.filter(i => i.end === end) : []
    if (fm && myFace.length) {
      const ctl = s.controller ?? 'FANUC'
      needWords(end, 'milling pockets with the live tool', [['engage the live tool / C axis', live?.driveOn ?? ''], ['release the live tool / C axis', live?.driveOff ?? ''], ['turn the live tool on', live?.spindleOn ?? ''], ['stop the live tool', live?.spindleOff ?? '']], [live?.cClamp ?? '', live?.cUnclamp ?? ''])
      const lv = live!
      cur = 'LIVE_FACE'
      const clearX = 2 * (stockR + 5)
      const out = [`(${myFace.length} POCKETS, END MILL D${num(fm.dia).replace(/\.$/, '')}, ${fm.mode === 'POLAR' ? 'POLAR INTERPOLATION' : 'Y AXIS'}, TOOL CENTRE PATH, NO G41 G42)`]
      if (fm.mode === 'POLAR') out.push(`(POLAR X IN ${controllerPolarUnit(ctl, fm)})`)
      let cutLen = 0
      for (const it of [...myFace].sort((a, b) => a.face.localeCompare(b.face) || a.c - b.c)) {
        const pl = planFace(it, fm, radii, part.length)
        out.push(`(${pl.name.toUpperCase()})`)
        const r = faceLines(pl, fm, ctl, { num, zn }, clearX, { unclamp: lv.cUnclamp, clamp: lv.cClamp, cAt: it.c })
        out.push(...r.lines)
        cutLen += r.length
      }
      spend(cutLen / fm.feed + 0.05 * myFace.length)
      blocks.push({ key: 'LIVE_FACE', title: 'LIVE TOOL POCKETS', kind: 'LIVE', internal: false,
        lines: ['(LIVE TOOL POCKETS)', 'G21 G40 G99', home, fm.tool, 'M05', lv.driveOn, 'G98', `G97 S${Math.round(fm.rpm)} ${lv.spindleOn}`, 'M08', ...out, 'M09', lv.spindleOff, ...(lv.cUnclamp ? [lv.cUnclamp] : []), lv.driveOff, 'G99', home, 'M01'] })
      spend(0.2)
      notes.push(fm.mode === 'POLAR'
        ? `Live tool pockets by polar interpolation (${polarWords(ctl, fm).on} ... ${polarWords(ctl, fm).off}): ${myFace.length} made as plain G01 moves of the tool centre, no G41 / G42. The mode starts with the tool at C0, X on the C0 side; a Z move is written inside the mode (the Haas example does the same; the Fanuc / Mitsubishi texts read did not forbid it): check on the control's graphics. The M-codes are yours.`
        : `Live tool pockets with the Y axis: ${myFace.length} made as plain G01 moves of the tool centre (plane G17 for the face, G19 for the outside, G18 again after). Y is the machine's Y (on a Haas lathe plus is towards the operator). Home Y before X as the maker asks. The M-codes are yours.`)
    }
    const lt = s.liveTap?.on ? s.liveTap : null
    const myTap = lt ? lt.items.filter(i => i.end === end) : []
    if (lt && myTap.length) {
      if (!lt.cancel.trim()) throw new Error(`End ${end}: live tool tapping needs the word that cancels the tapping cycle (your machine's manual gives it). It is not guessed: enter it in the lathe settings.`)
      needWords(end, 'live tool tapping', [['engage the live tool / C axis', live?.driveOn ?? ''], ['release the live tool / C axis', live?.driveOff ?? ''], ['start the live tool for tapping', lt.spindleTap], ['stop the live tool', live?.spindleOff ?? '']], [lt.rigidOn, lt.rigidOff, live?.cClamp ?? '', live?.cUnclamp ?? ''])
      if (!!lt.rigidOn !== !!lt.rigidOff) throw new Error(`End ${end}: give both the rigid tapping on and off M-codes, or neither.`)
      const lv = live!
      for (const face of ['AXIAL', 'RADIAL'] as const) {
        const here = myTap.filter(i => i.face === face)
        if (!here.length) continue
        cur = face === 'AXIAL' ? 'LIVE_TAP_AXIAL' : 'LIVE_TAP_RADIAL'
        const clearX = num(2 * (stockR + 5))
        const out = [`(C AXIS ${here.length} TAPPED HOLES ${face === 'AXIAL' ? 'IN THE END FACE' : 'IN THE OUTSIDE'})`]
        for (const it of [...here].sort((a, b) => a.c - b.c)) {
          const pl = planTap(it, radii, part.length)
          const f = lt.feedMode === 'PER_REV' ? it.pitch : it.pitch * lt.rpm
          const fill = (x: number, z: number, r: number) => fillTemplate(face === 'AXIAL' ? lt.cycleAxial : lt.cycleRadial, face === 'AXIAL' ? 'end face' : 'outside', { X: num(x), C: num(it.c), Z: num(z), R: num(r), F: num(f), S: String(Math.round(lt.rpm)) })
          out.push(`(${pl.name.toUpperCase()}, TAP DRILL ABOUT D${num(pl.minor).replace(/\.$/, '')}: DRILL IT FIRST)`)
          if (face === 'AXIAL') {
            out.push(`G00 Z${zn(5)}`, ...(lv.cUnclamp ? [lv.cUnclamp] : []), `G00 C${num(it.c)}`, `G00 X${num(2 * it.radius)}`, ...(lv.cClamp ? [lv.cClamp] : []), `G00 Z${zn(2)}`, fill(2 * it.radius, -it.depth + fz, 2 + fz), lt.cancel.trim().toUpperCase(), `G00 Z${zn(5)}`)
          } else {
            out.push(`G00 X${clearX}`, ...(lv.cUnclamp ? [lv.cUnclamp] : []), `G00 C${num(it.c)}`, `G00 Z${zn(-it.z)}`, ...(lv.cClamp ? [lv.cClamp] : []), `G00 X${num(2 * (pl.R + 2))}`, fill(2 * (pl.R - it.depth), -it.z + fz, 2 * (pl.R + 2)), lt.cancel.trim().toUpperCase(), `G00 X${clearX}`)
          }
          spend((it.depth * 2) / Math.max(f * (lt.feedMode === 'PER_REV' ? lt.rpm : 1), 1) + 0.03)
        }
        const key = face === 'AXIAL' ? 'LIVE_TAP_AXIAL' : 'LIVE_TAP_RADIAL'
        blocks.push({ key, title: face === 'AXIAL' ? 'LIVE TOOL TAPPING, END FACE' : 'LIVE TOOL TAPPING, OUTSIDE', kind: 'LIVE', internal: false,
          lines: [`(${face === 'AXIAL' ? 'LIVE TOOL TAPPING, END FACE' : 'LIVE TOOL TAPPING, OUTSIDE'})`, 'G21 G40 G99', home, lt.tool, 'M05', lv.driveOn, ...(lt.rigidOn ? [lt.rigidOn] : []), lt.feedMode === 'PER_REV' ? 'G99' : 'G98', `G97 S${Math.round(lt.rpm)} ${lt.spindleTap}`, 'M08', ...out, 'M09', lv.spindleOff, ...(lv.cUnclamp ? [lv.cUnclamp] : []), ...(lt.rigidOff ? [lt.rigidOff] : []), lv.driveOff, 'G99', home, 'M01'] })
        spend(0.2)
        notes.push(`Live tool tapping, ${face === 'AXIAL' ? 'end face' : 'outside'}: ${here.length} hole(s). The cycle line is the one you typed from your machine's manual (we filled in the positions, depth, feed ${lt.feedMode === 'PER_REV' ? 'as the pitch in mm per revolution' : 'as rpm x pitch in mm per minute'} and speed): confirm that its feed meaning, R plane (written absolute here) and spindle words match the machine. Drill the holes first. The tap offset is the tap's tip.`)
      }
    }

    // ── Parting off: the last step, after everything that needs the part held ──
    const po = s.partOff
    if (po?.on && po.end === end) {
      const stop = Math.max(0, faceEndX / 2)
      const deep = stockR - stop
      if (deep > po.reach + 0.001) throw new Error(`End ${end}: the parting tool reaches ${num(po.reach).replace(/\.$/, '')} mm but this cut is ${round3(deep)} mm deep (stock Ø${round3(stockD)}). Use a deeper parting blade and enter its reach, or use smaller stock.`)
      if (po.slowFeed > po.feed) throw new Error(`End ${end}: the feed near the centre (${po.slowFeed}) must not be higher than the parting feed (${po.feed}).`)
      for (const word of [po.catcherOut, po.catcherIn]) if (word !== '' && !MCODE.test(word)) throw new Error(`End ${end}: the part catcher words must be an M-code such as M64, or empty.`)
      const zCut = -(part.length + po.allowance)
      const c = po.chamfer
      let back = 0
      if (c > 0) {
        if (po.allowance > 0) throw new Error(`End ${end}: a chamfer on the parted corner needs the allowance to be 0: with an allowance the corner is cut in stock that is not turned.`)
        const lastSpan = outer.at(-1)
        // The outside at the part's back end must be turned to size in this setup, or in the one before it
        const finished = !!lastSpan && (end === 'B' || (!!od && odLimit <= -part.length + EPS))
        if (!lastSpan || !finished) throw new Error(`End ${end}: the chamfer needs the outside diameter at the back end of the part to be turned already. Part off at end B, or leave the chamfer out.`)
        back = lastSpan.at(lastSpan.far)
        const at = outer.find(x => x.near >= zCut + c - EPS && x.far <= zCut + c + EPS)
        if (!at || Math.abs(at.at(zCut + c) - back) > 0.02) throw new Error(`End ${end}: the outside is not level over the ${num(c).replace(/\.$/, '')} mm of the chamfer, so it is not made. Leave the chamfer out or make it smaller.`)
        if (c > 0.5 * (back - stop)) throw new Error(`End ${end}: a ${num(c).replace(/\.$/, '')} mm chamfer is too big for a wall of ${round3(back - stop)} mm.`)
      }
      const startR = c > 0 ? back - c : stockR
      const peckOn = po.peck > 0 && startR - stop > 3 * po.width
      const stops: { r: number; peck: boolean }[] = []
      if (peckOn) for (let r = startR - po.peck; r > stop + 0.01; r -= po.peck) stops.push({ r, peck: true })
      if (po.slowRadius > stop + 0.01 && po.slowRadius < startR - 0.01 && !stops.some(x => Math.abs(x.r - po.slowRadius) < 0.01)) stops.push({ r: po.slowRadius, peck: false })
      stops.sort((a, b) => b.r - a.r)
      stops.push({ r: stop, peck: false })
      const body = [
        ...(po.catcherOut ? [po.catcherOut] : []),
        `G00 X${num(stockD + 4)} Z${zn(10)}`,
        `G00 Z${zn(zCut + c)} M08`,
        `G00 X${num(c > 0 ? 2 * back + 2 : stockD + 2)}`,
      ]
      cur = 'PART_OFF'
      if (c > 0) {
        body.push(`G01 X${num(2 * back)} F${num(po.feed)}`, `G01 X${num(2 * (back - c))} Z${zn(zCut)} F${num(po.feed)}`)
        cutTime(Math.hypot(c, c), 2 * back, po.feed)
      }
      let r = startR
      for (const st of stops) {
        const f = r <= po.slowRadius + 0.001 ? po.slowFeed : po.feed
        body.push(`G01 X${num(2 * st.r)} F${num(f)}`)
        cutTime(r - st.r, r + st.r, f)
        if (st.peck) body.push(`G00 X${num(2 * (st.r + po.retract))}`)
        r = st.r
      }
      body.push(`G00 X${num(stockD + 4)}`, `G00 Z${zn(10)}`, ...(po.catcherIn ? [po.catcherIn] : []))
      // Sub-spindle: it holds the finished front before the cut and carries the part away after it
      const transfer = (key: string, title: string, b: { lines: string[]; minutes: number; notes: string[] }) => {
        cur = key
        blocks.push({ key, title, kind: 'LIVE', internal: false, lines: b.lines })
        spend(b.minutes)
        notes.push(...b.notes)
      }
      const subPair = sub && end === 'A' ? subBlocks(sub, { home, fz, partLength: part.length, turnedTo: od ? -odLimit : 0, outerAt: radii.outer }) : null
      if (subPair) transfer('SUB_GRIP', 'SUB SPINDLE GRIP', subPair.grip)
      tool('PART_OFF', 'PART OFF', po.tool, body)
      notes.push(`Parting off at Z${zn(zCut)}: the ${num(po.width).replace(/\.$/, '')} mm blade's offset is on its PART SIDE corner. The cut is ${round3(deep)} mm deep${peckOn ? `, in pecks of ${po.peck} mm` : ''}, slower (${po.slowFeed}) inside R${po.slowRadius}.${c > 0 ? ` The back corner is chamfered ${num(c).replace(/\.$/, '')} mm with the blade's corner: it must be sharp.` : ''}${po.catcherOut ? ` Part catcher: ${po.catcherOut} before the cut, ${po.catcherIn || 'nothing'} after.` : ' No part catcher words set: the part drops. Catch it by hand or set the catcher M-codes.'}`)
      if (subPair) transfer('SUB_RETRACT', 'SUB SPINDLE RETRACT', subPair.retract)
      if (bar) transfer(FEED_KEY, bar.mode === 'PULL' ? 'BAR PULL' : 'BAR FEED', barFeedBlock(bar, { home, zn, faceStock, partLength: part.length, allowance: po.allowance, width: po.width, stockD, end }))
    }
    // A thread no setup could reach is said, not silently left out
    if (index === 1) for (const t of threads) if (!t.done) notes.push(`${t.what} is NOT cut: neither clamping turns that diameter.`)
    // The steps in the order asked for (or the automatic order). A step may be left out, but not put where it would crash.
    const steps: LatheStep[] = blocks.map(b => ({ key: b.key, title: b.title, kind: b.kind, tool: b.lines[3], minutes: round3(spent[b.key] ?? 0) }))
    const order = plan?.[end] ?? blocks.map(b => ({ key: b.key }) as { key: string; tool?: string; speed?: number })
    const position = new Map(order.map((o, i) => [o.key, i]))
    if (position.size !== order.length) throw new Error(`End ${end}: a step is in the list twice.`)
    for (const o of order) if (!blocks.some(b => b.key === o.key)) throw new Error(`End ${end}: "${o.key}" is not a step of this end.`)
    const mustFollow = (b: typeof blocks[number], before: string, why: string) => {
      const at = position.get(b.key)
      if (at === undefined || !blocks.some(x => x.key === before)) return
      if (!(position.get(before) !== undefined && position.get(before)! < at)) throw new Error(`End ${end}: ${b.title.toLowerCase()} ${why}`)
    }
    for (const b of blocks) {
      if (b.key === 'FINISH_OD') mustFollow(b, 'ROUGH_OD', 'must come after rough outside: it finishes the shape the roughing cycle holds.')
      if (b.key === 'FINISH_BORE') mustFollow(b, 'ROUGH_BORE', 'must come after rough bore: it finishes the shape the roughing cycle holds.')
      if (b.key === 'GROOVE_OD' || b.key === 'PROFILE_OD' || (b.kind === 'THREAD' && !b.internal)) mustFollow(b, 'FINISH_OD', 'must come after finish outside: it is cut into the finished diameter.')
      if (b.key === 'GROOVE_BORE' || b.key === 'PROFILE_BORE' || (b.kind === 'THREAD' && b.internal)) mustFollow(b, 'FINISH_BORE', 'must come after finish bore: it is cut into the finished bore.')
      if (b.key === 'FACE_GROOVE') mustFollow(b, 'FINISH_OD', 'must come after finish face and outside: it is cut into the finished face.')
    }
    // Drilling: after the face is cut, centre drill first, and before the boring that starts from the hole (a step left out is not required)
    const earlier = (a: string, b: string, why: string) => {
      if (position.has(a) && position.has(b) && position.get(a)! > position.get(b)!) throw new Error(`End ${end}: ${why}`)
    }
    earlier('ROUGH_FACE', 'CENTRE_DRILL', 'centre drilling must come after rough face: the face is cut first.')
    earlier('ROUGH_FACE', 'DRILL', 'drilling must come after rough face: the face is cut first.')
    earlier('CENTRE_DRILL', 'DRILL', 'the centre drill must come before the drill.')
    earlier('DRILL', 'ROUGH_BORE', 'drilling must come before rough bore: the boring starts from the drilled hole.')
    earlier('CENTRE_DRILL', 'ROUGH_BORE', 'centre drilling must come before rough bore.')
    // Live tool holes go into the finished outside, and nothing may come after the part is parted off
    for (const b of blocks) if (b.kind === 'LIVE' && !isTransferKey(b.key)) mustFollow(b, 'FINISH_OD', 'must come after finish outside: the holes are made in the finished face and diameter.')
    const off = position.get('PART_OFF')
    if (off !== undefined) for (const [key, at] of position) if (at > off && !isTransferKey(key)) throw new Error(`End ${end}: parting off must be the last step: ${blocks.find(b => b.key === key)!.title.toLowerCase()} would come after the part has fallen.`)
    // Sub-spindle and bar feed: grip, then part off, then retract, then feed. Anything else, or a step missing, would crash or drop the part.
    const transfers = blocks.filter(b => isTransferKey(b.key)).map(b => b.key)
    if (transfers.length) {
      const at = (k: string) => position.get(k)
      const title = (k: string) => blocks.find(b => b.key === k)?.title.toLowerCase() ?? k
      const [G, R] = SUB_KEYS
      if (transfers.includes(G)) {
        const kept = [G, 'PART_OFF', R].filter(k => at(k) !== undefined)
        if (kept.length && kept.length < 3) throw new Error(`End ${end}: with the sub-spindle the part is held (${title(G)}), cut off, and carried away (${title(R)}): these three go together. Leaving one out would ${at(G) === undefined ? 'cut the part off with nothing holding it' : at('PART_OFF') === undefined ? 'leave the sub-spindle holding a part that is still on the bar' : 'leave the spindles synchronised and the part in the way of the next bar'}.`)
        if (kept.length === 3) {
          if (!(at(G)! < at('PART_OFF')!)) throw new Error(`End ${end}: ${title(G)} must come before parting off: the sub-spindle holds the part before it is cut off.`)
          if (!(at(R)! > at('PART_OFF')!)) throw new Error(`End ${end}: ${title(R)} must come after parting off: the sub-spindle can only carry the part away once it is cut off.`)
          for (const [key, i] of position) if (i > at(G)! && !isTransferKey(key) && key !== 'PART_OFF') throw new Error(`End ${end}: ${title(key)} would come after the sub-spindle holds the part. Machine the front first, then transfer.`)
        }
      }
      if (transfers.includes(FEED_KEY) && at(FEED_KEY) !== undefined) {
        if (at('PART_OFF') === undefined) throw new Error(`End ${end}: the bar feed follows parting off, and parting off is left out here: the bar would be advanced with the part still on it.`)
        if (at(FEED_KEY)! < at('PART_OFF')!) throw new Error(`End ${end}: ${title(FEED_KEY)} must come after parting off: the bar can only advance once the part is cut from it.`)
        if (at(R) !== undefined && at(FEED_KEY)! < at(R)!) throw new Error(`End ${end}: ${title(FEED_KEY)} must come after the sub-spindle retracts with the part: opening the main chuck while the part is in the way is not safe.`)
        for (const [key, i] of position) if (i > at(FEED_KEY)!) throw new Error(`End ${end}: ${title(FEED_KEY)} must be the last step: ${title(key)} would come after it.`)
      }
    }
    // End B in the sub-spindle: its own spindle words; live tools there would use the sub-spindle's C axis, which is not known here
    if (sub && end === 'B') {
      const live = blocks.find(b => b.kind === 'LIVE' && !isTransferKey(b.key))
      if (live) throw new Error(`End B in the sub-spindle: ${live.title.toLowerCase()} would use the sub-spindle's own C axis and live tool drive, which this code does not know. Not made: remove it from end B, or machine it on the main spindle.`)
    }
    let used = 0
    for (const o of order) {
      const b = blocks.find(x => x.key === o.key)!
      const lines = [...b.lines]
      if (o.tool && !isTransferKey(b.key)) lines[3] = o.tool
      if (o.speed) for (let i = 0; i < lines.length; i++) lines[i] = lines[i].replace(b.kind === 'TURN' ? /^G96 S\d+ M03$/ : b.kind === 'THREAD' || b.kind === 'DRILL' ? /^G97 S\d+ M03$/ : /^G97 S\d+ (?=M)/, b.kind === 'TURN' ? `G96 S${Math.round(o.speed)} M03` : b.kind === 'THREAD' || b.kind === 'DRILL' ? `G97 S${Math.round(o.speed)} M03` : `G97 S${Math.round(o.speed)} `)
      code.push(...lines)
      used += spent[b.key] ?? 0
    }
    if (plan?.[end]) {
      const left = blocks.filter(b => !position.has(b.key)).map(b => b.title.toLowerCase())
      if (left.length) notes.push(`Left out by hand: ${left.join(', ')}. Make sure another setup or tool does them.`)
      minutes = used
    }
    code.push('M30', '%')
    if (sub && end === 'B') {
      code.splice(0, code.length, ...toSubSpindle(code, sub, `${s.maxSpeedCode} S${s.maxRpm}`, s.maxRpm))
      notes.push(`This end is machined in the sub-spindle: ${sub.subStart} / ${sub.subStop} replace M03 / M05${sub.speedLimit.trim() ? ' and the speed limit line is yours' : ', and the speed limit line (' + s.maxSpeedCode + ') is the main spindle\'s: check which spindle it limits on your control'}. Z0 is the finished face of end B, with the work offset ${zero?.word ?? ''} set at the sub-spindle position. The part is held on a Ø where end A turned it: the sub jaws must clear the tools (not checked).`)
    }

    const deviation = Math.max(
      odBlocks ? deviationOf(odBlocks, outer, odLimit, 1, fz) : 0,
      boreBlocks ? deviationOf(boreBlocks, bore, boreLimit, -1, fz) : 0,
    )

    const outline = (pieces: Piece[]): [number, number][] => pieces.flatMap(p => Array.from({ length: 9 }, (_, i) => {
      const z = p.z1 + (p.z2 - p.z1) * i / 8
      return [round3(toZ(z)), round3(rAt(p.seg, z))] as [number, number]
    }))
    const inside: [number, number][] = []
    let at = part.zMin
    for (const p of part.inner) {
      if (p.z1 - at > 0.05) inside.push([round3(toZ(at)), 0], [round3(toZ(p.z1)), 0])
      inside.push(...outline([p]))
      at = p.z2
    }
    if (part.zMax - at > 0.05) inside.push([round3(toZ(at)), 0], [round3(toZ(part.zMax)), 0])
    const model: [number, number][] = [...outline(part.outer), ...inside.reverse()]
    notes.push(zero?.from === 'STOCK' ? `Z0 is the stock face on end ${end} (the finished face is at Z${num(fz)}). Finished length ${round3(part.length)}.` : zero?.from === 'SHOULDER' ? `Z0 is the plane ${num(zero.depth).replace(/\.$/, '')} mm in from the finished face on end ${end} (the finished face is at Z${num(fz)}). Finished length ${round3(part.length)}.` : `Z0 is the finished face on end ${end}. Finished length ${round3(part.length)}.`)
    if (zero && zero.word !== 'NONE') notes.push(`Work offset ${zero.word} is written at the head of the program: set it on the machine to the Z0 above (and the X0 on the axis).`)
    if (s.noseComp) notes.push('Enter each finishing tool\'s nose radius and tip number in its offset, or G42 / G41 will cut wrong.')

    return { end, steps, code: code.join('\n'), minutes: Math.round(minutes * 100) / 100, stockR, faceStock, preHoleR, model, rough, finishOd, finishBore, grooves, threads: threadsCut, notes, deviation }
  })
}

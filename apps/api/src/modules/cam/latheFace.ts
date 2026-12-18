// Lathe live tooling, part three: pockets and slots that are NOT limited to the tool's width and are off the axis.
// Two ways, both written as plain G01 moves with a tool-centre path (no G41 / G42, no arcs):
//   Y_AXIS  a lathe with a Y axis: X (diameter) and Y move the tool across the face (plane G17) or along the outside (plane G19).
//   POLAR   polar coordinate interpolation: the control turns X and a hypothetical axis into X and C.
//           Fanuc and Mitsubishi: G12.1 ... G13.1 with the hypothetical axis written as C. Haas: G112 ... G113 with it written as Y.
// Sources and what was and was not confirmed: docs/cam-lathe-extra.md and reference/sources.ts.
// Every refusal is a plain sentence with the numbers. Nothing here guesses a word.
import type { Radii } from './latheLive'

export type FaceController = 'FANUC' | 'HAAS' | 'MITSUBISHI'

export interface FaceMillItem {
  /** END = a pocket in the end face (plane of the face), OD = a pocket on the outside, tool coming in radially (Y axis only) */
  face: 'END' | 'OD'
  end: 'A' | 'B'
  /** END: centre of the pocket in the face, mm. cx along the C0 direction (X plus), cy across it (the hypothetical axis / Y). */
  cx: number
  cy: number
  /** OD: the C value the tool stands at (as typed) and the pocket's centre from the finished face */
  c: number
  zc: number
  /** Size of the pocket: length along X (END) or along Z (OD), width across it. Never narrower than the tool. */
  length: number
  width: number
  /** END: depth into the face. OD: distance from the axis to the flat floor. */
  depth: number
}

export interface FaceMillSettings {
  on: boolean
  mode: 'Y_AXIS' | 'POLAR'
  tool: string
  dia: number
  rpm: number
  feed: number
  plungeFeed: number
  passDepth: number
  /** Sideways step between rows, mm (never more than the tool diameter) */
  stepover: number
  reach: number
  /** Y travel each side of the centre line (shop setting: Haas Y-axis lathes are +/- 50.8 mm = 2 in, other machines differ) */
  yTravel: number
  /** How far below the centre line the X axis can go, mm of radius (0 = it cannot go below the centre line) */
  xBelow: number
  /** POLAR on Fanuc / Mitsubishi: the X word is a diameter (the Fanuc manual's example) or a radius (Mitsubishi parameter #8111) */
  polarXDiameter: boolean
  items: FaceMillItem[]
}

export const faceMillDefault: FaceMillSettings = {
  on: false, mode: 'Y_AXIS', tool: 'T1717', dia: 8, rpm: 3000, feed: 200, plungeFeed: 60, passDepth: 1, stepover: 4, reach: 10,
  yTravel: 50.8, xBelow: 0, polarXDiameter: true, items: [],
}

const round3 = (n: number) => Math.round(n * 1000) / 1000
const sample = (a: number, b: number): number[] => {
  const n = Math.max(2, Math.ceil(Math.abs(b - a) / 0.5) + 1)
  return Array.from({ length: n }, (_, i) => a + (b - a) * i / (n - 1))
}

/** The words of the polar mode, per control. Each is confirmed in a maker manual (see the docs). */
export function polarWords(controller: FaceController, m: Pick<FaceMillSettings, 'polarXDiameter'>) {
  if (controller === 'HAAS') return { on: 'G112', off: 'G113', axis: 'Y', xScale: 1, plane: 'G17', planeBack: 'G18', unit: 'RADIUS' as const }
  return { on: 'G12.1', off: 'G13.1', axis: 'C', xScale: m.polarXDiameter ? 2 : 1, plane: '', planeBack: '', unit: m.polarXDiameter ? 'DIAMETER' as const : 'RADIUS' as const }
}

export interface FacePlan {
  name: string
  face: 'END' | 'OD'
  /** Levels: END: Z positions from the face (0 to -depth); OD: radius of the tool-centre line, outside to floor */
  levels: number[]
  /** Rows of the tool-centre path in the pocket's own (a, b) frame: a along the long side, b across it */
  rows: { b: number }[]
  a0: number
  a1: number
  /** OD: radius of the outside; END: 0 */
  R: number
}

/** Checks and plans one pocket. Throws a plain sentence if it cannot be made safely. */
export function planFace(it: FaceMillItem, m: FaceMillSettings, rad: Radii, partLength: number): FacePlan {
  const where = it.face === 'END' ? `at X${round3(it.cx)} Y${round3(it.cy)}` : `at C${round3(it.c)}, ${round3(it.zc)} mm from the face`
  const name = `Pocket ${round3(it.length)} x ${round3(it.width)} ${it.face === 'END' ? 'in the end face' : 'on the outside'} ${where} on end ${it.end}`
  if (!(m.stepover > 0 && m.stepover <= m.dia + 1e-9)) throw new Error(`${name}: the step between rows (${round3(m.stepover)} mm) must be more than 0 and not more than the tool diameter (${round3(m.dia)} mm), or strips of metal would be left.`)
  if (it.length < m.dia - 1e-9 || it.width < m.dia - 1e-9) throw new Error(`${name}: ${round3(it.length)} x ${round3(it.width)} mm is smaller than the Ø${round3(m.dia)} mm tool. Use a smaller tool.`)
  if (it.length < it.width - 1e-9) throw new Error(`${name}: give the long side as the length (${round3(it.length)} is shorter than ${round3(it.width)}).`)
  const hx = it.length / 2 - m.dia / 2, hy = it.width / 2 - m.dia / 2
  const nRows = hy > 1e-9 ? Math.ceil(2 * hy / m.stepover - 1e-9) + 1 : 1
  const rows = Array.from({ length: nRows }, (_, k) => ({ b: nRows === 1 ? 0 : -hy + 2 * hy * k / (nRows - 1) }))
  if (it.face === 'END') {
    if (!(it.depth >= 0.3)) throw new Error(`${name}: the depth must be at least 0.3 mm.`)
    if (it.depth > m.reach + 1e-9) throw new Error(`${name}: ${round3(it.depth)} mm deep, but the tool's cutting part reaches ${round3(m.reach)} mm.`)
    if (it.depth > partLength - 1) throw new Error(`${name}: ${round3(it.depth)} mm deep leaves less than 1 mm to the back of the ${round3(partLength)} mm part.`)
    const zs = sample(0, -it.depth)
    const outer = zs.map(z => rad.outer(z))
    if (outer.some(r => r === null)) throw new Error(`${name}: the model has no outside diameter along part of its depth.`)
    const rmin = Math.min(...(outer as number[]))
    const far = Math.hypot(Math.abs(it.cx) + it.length / 2, Math.abs(it.cy) + it.width / 2)
    if (far > rmin - 0.5) throw new Error(`${name}: its far corner is ${round3(far)} mm from the axis but the part is only ${round3(rmin)} mm in radius there (a wall of at least 0.5 mm must stay). Make it smaller or move it in.`)
    const bore = Math.max(...zs.map(z => rad.inner(z)))
    if (bore > 0) {
      const near = Math.hypot(Math.max(Math.abs(it.cx) - it.length / 2, 0), Math.max(Math.abs(it.cy) - it.width / 2, 0))
      if (near < bore + 0.5) throw new Error(`${name}: its nearest edge is ${round3(near)} mm from the axis and the bore there is Ø${round3(2 * bore)}: it would break into the bore (less than 0.5 mm of wall). Not made.`)
    }
    const a0 = it.cx - hx, a1 = it.cx + hx
    // pocket frame: a = X (along C0), b = Y (across); the rows are offset by cy
    const shifted = rows.map(r => ({ b: it.cy + r.b }))
    if (m.mode === 'Y_AXIS') {
      if (a0 < -m.xBelow - 1e-9) throw new Error(`${name}: the tool centre goes to ${round3(a0)} mm of radius, below the centre line, and the X axis of this machine can go ${round3(m.xBelow)} mm below it (setting "X below centre"). Use polar interpolation, or a smaller pocket on the X plus side.`)
      const yMax = Math.max(...shifted.map(r => Math.abs(r.b)))
      if (yMax > m.yTravel + 1e-9) throw new Error(`${name}: the tool centre goes to Y${round3(yMax)} but the Y axis travels ${round3(m.yTravel)} mm each side of the centre line (setting).`)
    }
    const n = Math.max(1, Math.ceil(it.depth / m.passDepth - 1e-9))
    return { name, face: 'END', levels: Array.from({ length: n }, (_, k) => -it.depth * (k + 1) / n), rows: shifted, a0, a1, R: 0 }
  }
  // OUTSIDE pocket: tool comes in along X, rows run along Z and step across in Y
  if (m.mode !== 'Y_AXIS') throw new Error(`${name}: pockets on the outside are made with the Y axis (plane G19). Polar interpolation is for the end face only, so this one is not made in polar mode.`)
  const z1 = it.zc - it.length / 2, z2 = it.zc + it.length / 2
  if (!(z1 >= 0.5 && z2 <= partLength - 0.5)) throw new Error(`${name}: it runs from ${round3(z1)} to ${round3(z2)} mm from the face; it must stay 0.5 mm inside the ${round3(partLength)} mm part.`)
  const zs = sample(-z1, -z2)
  const outer = zs.map(z => rad.outer(z))
  if (outer.some(r => r === null)) throw new Error(`${name}: the model has no outside diameter along part of it.`)
  const R = outer[0] as number
  if ((outer as number[]).some(r => Math.abs(r - R) > 0.02)) throw new Error(`${name}: the outside diameter changes along it. It is made on one diameter only: split it, or mill it by hand.`)
  const floor = it.depth
  if (R - floor < 0.3) throw new Error(`${name}: the floor at ${round3(floor)} mm from the axis is only ${round3(R - floor)} mm below the surface (Ø${round3(2 * R)}). Give a floor at least 0.3 mm lower.`)
  if (R - floor > m.reach + 1e-9) throw new Error(`${name}: ${round3(R - floor)} mm deep, but the tool's cutting part reaches ${round3(m.reach)} mm.`)
  if (floor < 0.5) throw new Error(`${name}: the floor would pass the axis. Not made.`)
  const edge = Math.abs(it.cy) + it.width / 2
  const surfaceAtEdge = Math.sqrt(Math.max(R * R - edge * edge, 0))
  if (edge >= R || floor > surfaceAtEdge - 0.3) throw new Error(`${name}: at the side of the pocket (${round3(edge)} mm off the centre line) the outside is at ${round3(edge >= R ? 0 : surfaceAtEdge)} mm from the axis, which is not 0.3 mm above the flat floor at ${round3(floor)}. Make it narrower, move it to the centre line, or make the floor lower.`)
  const bore = Math.max(...zs.map(z => rad.inner(z)))
  if (floor < bore + 0.5) throw new Error(`${name}: the floor is ${round3(floor)} mm from the axis and the bore there is Ø${round3(2 * bore)}: it would break into the bore. Not made.`)
  const shifted = rows.map(r => ({ b: it.cy + r.b }))
  const yMax = Math.max(...shifted.map(r => Math.abs(r.b)))
  if (yMax > m.yTravel + 1e-9) throw new Error(`${name}: the tool centre goes to Y${round3(yMax)} but the Y axis travels ${round3(m.yTravel)} mm each side of the centre line (setting).`)
  const n = Math.max(1, Math.ceil((R - floor) / m.passDepth - 1e-9))
  return { name, face: 'OD', levels: Array.from({ length: n }, (_, k) => R - (R - floor) * (k + 1) / n), rows: shifted, a0: -(z1 + m.dia / 2), a1: -(z2 - m.dia / 2), R }
}

export interface Fmt { num: (n: number) => string; zn: (z: number) => string }

/**
 * The program lines of one planned pocket, tool-centre path. Y_AXIS: X is a diameter, Y a radius (plane G17 for the end face,
 * G19 for the outside). POLAR: X and the hypothetical axis in the control's polar mode (the C / Y of the first axis is
 * zero where the mode starts, so the tool is put at C0 first). Returns the lines and the cutting length for the time.
 */
export function faceLines(p: FacePlan, m: FaceMillSettings, controller: FaceController, f: Fmt, clearX: number, c: { unclamp: string; clamp: string; cAt: number }): { lines: string[]; length: number } {
  const { num, zn } = f
  const out: string[] = []
  let length = 0
  const fp = `F${num(m.plungeFeed)}`, ff = `F${num(m.feed)}`
  if (p.face === 'END') {
    const clearZ = 2
    if (m.mode === 'Y_AXIS') {
      out.push('G17', ...(c.unclamp ? [c.unclamp] : []), 'G00 C0.', ...(c.clamp ? [c.clamp] : []), `G00 Z${zn(5)}`)
      for (const z of p.levels) {
        let dir = 1
        const first = p.rows[0]
        out.push(`G00 X${num(2 * p.a0)} Y${num(first.b)}`, `G00 Z${zn(clearZ)}`, `G01 Z${zn(z)} ${fp}`)
        p.rows.forEach((r, i) => {
          if (i > 0) { out.push(`G01 Y${num(r.b)} ${ff}`); length += m.stepover }
          const to = dir > 0 ? p.a1 : p.a0
          out.push(`G01 X${num(2 * to)} ${ff}`); length += p.a1 - p.a0
          dir = -dir
        })
        out.push(`G00 Z${zn(clearZ)}`)
      }
      out.push(`G00 Z${zn(5)}`, 'G00 Y0.', `G00 X${num(clearX)}`, 'G18')
      return { lines: out, length }
    }
    const w = polarWords(controller, m)
    const X = (a: number) => num(w.xScale * a)
    out.push(...(c.unclamp ? [c.unclamp] : []), 'G00 C0.', `G00 Z${zn(5)}`)
    for (const z of p.levels) {
      let dir = 1
      out.push(`G00 X${X(p.a0)} C0.`, `G00 Z${zn(clearZ)}`, ...(w.plane ? [w.plane] : []), w.on, `G01 ${w.axis}${num(p.rows[0].b)} ${ff}`, `G01 Z${zn(z)} ${fp}`)
      p.rows.forEach((r, i) => {
        if (i > 0) { out.push(`G01 ${w.axis}${num(r.b)} ${ff}`); length += m.stepover }
        const to = dir > 0 ? p.a1 : p.a0
        out.push(`G01 X${X(to)} ${ff}`); length += p.a1 - p.a0
        dir = -dir
      })
      out.push(`G01 Z${zn(clearZ)} ${fp}`, w.off, ...(w.planeBack ? [w.planeBack] : []))
    }
    out.push(`G00 Z${zn(5)}`, `G00 X${num(clearX)}`)
    return { lines: out, length }
  }
  // OUTSIDE, Y axis, plane G19: X is the depth (diameter), Y across, Z along
  out.push(`G00 X${num(clearX)}`, ...(c.unclamp ? [c.unclamp] : []), `G00 C${num(c.cAt)}`, ...(c.clamp ? [c.clamp] : []), 'G19')
  for (const x of p.levels) {
    let dir = 1
    out.push(`G00 Z${zn(p.a0)} Y${num(p.rows[0].b)}`, `G00 X${num(2 * (p.R + 1))}`, `G01 X${num(2 * x)} ${fp}`)
    p.rows.forEach((r, i) => {
      if (i > 0) { out.push(`G01 Y${num(r.b)} ${ff}`); length += m.stepover }
      const to = dir > 0 ? p.a1 : p.a0
      out.push(`G01 Z${zn(to)} ${ff}`); length += Math.abs(p.a1 - p.a0)
      dir = -dir
    })
    out.push(`G00 X${num(2 * (p.R + 1))}`)
  }
  out.push('G00 Y0.', `G00 X${num(clearX)}`, 'G18')
  return { lines: out, length }
}

/**
 * Where each word comes from, and how sure we are. Same idea as reference/sources.ts, kept here so the reference
 * table (and its snapshot) is not changed. `confidence`: HIGH = read in the maker's own document text; MEDIUM = read in a
 * copy of the maker's manual hosted by a third party, or taken from a worked example without a sentence that says it.
 */
export const FACE_SOURCES: { word: string; used: string; source: string; url: string; confidence: 'HIGH' | 'MEDIUM'; checked: string }[] = [
  { word: 'G12.1 / G13.1 (and G112 / G113 as the alternative)', used: 'Polar mode on Fanuc and Mitsubishi lathes', source: 'Mitsubishi Electric, 700/70 Series Programming Manual (Lathe System) IB-1500057F, section 6.10', url: 'https://dl.mitsubishielectric.com/dl/fa/document/manual/cnc/ib1500057/ib1500057f.pdf', confidence: 'HIGH', checked: 'PDF text read: command format, own block, no plane change in the mode, T before the mode, no G96, hypothetical axis zero where the mode starts, F in mm/min on the polar plane, tool radius compensation only started and ended inside the mode' },
  { word: 'G12.1 / G13.1', used: 'Same words on Fanuc (C axis as the hypothetical axis, X diameter and C radius in the sample program)', source: 'FANUC Series 0i-TD operator manual B-64304EN (copy on SlideShare), polar coordinate interpolation, sample program', url: 'https://www.slideshare.net/slideshow/fanuc-0itd-users-manualpdf/259106078', confidence: 'MEDIUM', checked: 'Format lines, plane definition, limits (no start or end in G41 / G42, no coordinate system change in the mode, tool offset before the mode) and the sample program; the page is a third-party copy of the maker manual' },
  { word: 'G112 / G113 with G17, X Y moves', used: 'Polar mode on Haas lathes (hypothetical axis written as Y, X as radius)', source: 'Haas Technical Publications, Y-Axis Lathe Applications Training Manual Rev D (Aug 2016), section 10', url: 'https://service.haascnc.com/sites/default/files/Locked/3/Y-Axis%20Lathe%20Applications%20Training_Rev_D.pdf', confidence: 'MEDIUM', checked: 'Worked example O00112: M154, G17, G112 ... G113, G18. That X is a radius inside G112 is read from the numbers of the example (the same square has X 1.0 direct and X 0.5 in G112), not from a sentence' },
  { word: 'G17 / G18 / G19, Y axis moves, X diameter, Y radius', used: 'Y axis pockets on Haas lathes (and the plane words on other controls)', source: 'Haas Y-Axis Lathe Applications Training Manual Rev D, sections on axes, planes and live tool milling', url: 'https://service.haascnc.com/sites/default/files/Locked/3/Y-Axis%20Lathe%20Applications%20Training_Rev_D.pdf', confidence: 'HIGH', checked: 'G17 axial, G19 radial milling examples O00017 and O00019, X in diameter, Y plus towards the operator, +/- 2.0 in of Y travel, G18 restored after milling' },
  { word: 'G83 X C Q R Z F, then G80', used: 'Live tool front drilling cycle, written for Haas only', source: 'Haas Y-Axis Lathe Applications Training Manual Rev D, alignment of axial canned cycles (T505 example)', url: 'https://service.haascnc.com/sites/default/files/Locked/3/Y-Axis%20Lathe%20Applications%20Training_Rev_D.pdf', confidence: 'MEDIUM', checked: 'One worked example (G83 G98 X C Q R Z F, then C only blocks, G00 G80); absolute R and Z read from its numbers' },
  { word: 'G83 X C Z R Q P F K M (R incremental from the initial point)', used: 'NOT written: Mitsubishi form differs from the Haas one', source: 'Mitsubishi 700/70 Series Programming Manual (Lathe System) IB-1500057F, section 13.5.1', url: 'https://dl.mitsubishielectric.com/dl/fa/document/manual/cnc/ib1500057/ib1500057f.pdf', confidence: 'HIGH', checked: 'Read; R is incremental from the initial point, the return amount is parameter #8013, C clamp M-code is part of the block: so one text cannot serve both controls and it is refused for Mitsubishi' },
]

// 4th-axis wrapping (VMC by hand): engraving, slots or contours drawn flat and wrapped round a cylinder of a given
// diameter, written as plain rotary moves. The part lies along X (rotary A) or along Y (rotary B) on the machine's
// rotary axis; the tool comes down on it from +Z. A point of the flat drawing (mm round the part, mm along it) becomes
// an A (or B) angle and an X (or Y) position, and every straight line of the drawing becomes one G01 with both words.
//
// Rules this file keeps:
//  - NO wrap word is ever written (no G93 inverse time, G107 / G07.1 cylindrical interpolation, TRACYL, TRANSMIT): they are
//    not confirmed from a control manual here. Only G00 / G01 with X (or Y) and A (or B) are written.
//  - A rotary axis the chosen machine does not have is refused; so is a machine that was not chosen (its rotary axes
//    are not known) and every control but Fanuc (how a combined linear and rotary move is fed is not confirmed for the others).
//  - Feed: on Fanuc a combined move is fed with the rotary angle counted like millimetres. That is the rule these programs
//    write the feed for, but it is NOT confirmed from a manual here: the feed is never raised above the one asked for,
//    and the program says so. Run the first part in the air with the feed override low.
// Positions along the part are measured from the finished face of end A towards end B and written as negative X (Y for B), the
// same as the 4th-axis hole program (rotary.ts), so the simulator draws them on the model the same way.
// Not proven on a machine. The sense of the turn (A+ or A-) is the person's setting (rotary "reverse").
import { round3 } from './features'
import { ENGRAVE_FONT, engraveText } from './font'
import { type MillSettings, num } from './mill'
import type { P2 } from './pockets'
import type { SideMill } from './sideSetup'
import type { ShiftedPart } from './zero'
import { type WrapKind, type WrapParams, WRAP_NAMES } from './undercutKinds'

const RAD = Math.PI / 180

export interface WrapOpInput {
  kind: WrapKind
  toolNo: number
  toolDia?: number
  rpm?: number
  feed?: number
  stepDown?: number
  wrap?: WrapParams
}
export interface WrapProgram { side: 'R'; code: string; minutes: number; tools: string[]; notes: string[]; outlines: P2[][]; paths: P2[][] }

/** Rotary axes of the chosen machine, when the request carries them (the machine library's `rotary` value) */
type Rotary = 'NONE' | 'A' | 'B' | 'AB'
const machineRotary = (s: MillSettings): Rotary | undefined => (s as SideMill & { machineRotary?: Rotary }).machineRotary

/** Refusals that need no geometry: control, machine, rotary axis. Returns a plain sentence or null. */
export function wrapSetupProblem(dialect: string | undefined, rotary: Rotary | undefined, axis: 'A' | 'B'): string | null {
  if (dialect && dialect !== 'FANUC') return `wrapping is written for Fanuc only. How ${dialect === 'HAAS' ? 'Haas' : dialect === 'MITSUBISHI' ? 'Mitsubishi' : dialect === 'SIEMENS' ? 'Siemens' : 'this control'} feeds a move that turns the rotary axis and a linear axis together, and its own wrap words, are not confirmed from its manual here, so no wrap code is written. Choose Fanuc, or write this operation by hand.`
  if (rotary === undefined) return 'choose the machine (Code step, machine library) so its rotary axes can be checked. A wrap needs a rotary axis, and nothing is written for a machine whose axes are not known.'
  if (!rotary.includes(axis)) return `the chosen machine has no ${axis} axis (its rotary axes: ${rotary === 'NONE' ? 'none' : rotary.split('').join(' and ')}). Choose ${rotary === 'NONE' ? 'a machine with a rotary axis' : `the ${rotary[0]} axis`}, or another machine.`
  return null
}

/** How far a flat cutter's floor is off a cylinder of this diameter (mm): R - sqrt(R² - (d/2)²) */
export const floorError = (diameter: number, tool: number) => diameter / 2 - Math.sqrt(Math.max(0, (diameter / 2) ** 2 - (tool / 2) ** 2))

/** The feed to write for one move: the angle is counted like millimetres by the control, so scale to keep the surface feed; never above the feed asked for */
export function moveFeed(feed: number, along: number, degrees: number, radius: number): number {
  const surface = Math.hypot(along, radius * RAD * degrees), control = Math.hypot(along, degrees)
  if (surface < 1e-9) return feed
  return Math.max(1, Math.round(feed * Math.min(1, control / surface) * 10) / 10)
}

export function wrapProgram(args: { at: string; op: WrapOpInput; base: MillSettings; part: ShiftedPart; name: string }): WrapProgram {
  const { at, op, base: s, part, name } = args
  const fail = (text: string): never => { throw new Error(`${at}: ${text}`) }
  const w = op.wrap
  if (!w) return fail('give the diameter of the cylinder, the depth and the text or path.')
  const bad = wrapSetupProblem(s.dialect, machineRotary(s), w.axis)
  if (bad) fail(bad)
  const R = w.diameter / 2
  const tool = op.toolDia
  if (!tool) return fail(`give the diameter of the ${op.kind === 'WRAP_TEXT' ? 'engraving tool tip' : 'cutter'}.`)
  if (w.depth > R - 1) return fail(`a depth of ${w.depth} mm is too much for a Ø${w.diameter} cylinder: leave at least 1 mm to the axis.`)
  if (part.turned && w.diameter > part.maxDia + 0.05) return fail(`the cylinder is typed as Ø${w.diameter} but the biggest diameter of the model is Ø${round3(part.maxDia)}. Check the diameter.`)
  const sag = floorError(w.diameter, tool)
  if (sag > 0.1) return fail(`the Ø${tool} tool is too wide for a Ø${w.diameter} cylinder: its flat floor would be ${round3(sag)} mm off the curve (limit 0.1 mm). Use a smaller tool.`)

  // The flat drawing, as strokes of [round (mm on the surface), along (mm)]
  let strokes: P2[][]
  if (op.kind === 'WRAP_TEXT') {
    const text = (w.text ?? '').toUpperCase().trim()
    if (!text) return fail('type the text.')
    if (!w.height) return fail('give the letter height.')
    const missing = [...text].filter(ch => ch !== ' ' && !ENGRAVE_FONT[ch])
    if (missing.length) return fail(`the stroke font has no ${missing.map(m => `"${m}"`).join(' ')}.`)
    strokes = engraveText(text, w.height, 0, w.startAlong, w.textAngle ?? 0)
  } else {
    if (!w.path || w.path.length < 2) return fail('give at least two points of the path (round the part, along the part).')
    const pts = w.path.map(([u, v]): P2 => [u, v + w.startAlong])
    strokes = [w.closed ? [...pts, pts[0]] : pts]
  }
  if (part.turned) {
    const vs = strokes.flat().map(p => p[1])
    if (Math.min(...vs) < -0.01 || Math.max(...vs) > part.length + 0.01) return fail(`the work runs off the part: it covers ${round3(Math.min(...vs))} to ${round3(Math.max(...vs))} mm from the face of end A, but the model is ${round3(part.length)} mm long.`)
  }
  const us = strokes.flat().map(p => p[0])
  const span = (Math.max(...us) - Math.min(...us)) / R / RAD
  if (span > 350) return fail(`the work goes ${Math.round(span)}° round the part. More than 350° would run over itself. Make it shorter or split it.`)

  const note = (t: string) => `(${t.replace(/[()]/g, ' ')})`
  const along = w.axis === 'A' ? 'X' : 'Y', across = w.axis === 'A' ? 'Y' : 'X'
  const sign = s.rotary.reverse ? -1 : 1
  const angleOf = (u: number) => round3(s.rotary.offset + sign * (w.startAngle + u / R / RAD))
  const clean = name.replace(/[^A-Za-z0-9 ._-]/g, ' ').slice(0, 40).toUpperCase()
  const safe = round3(R + 10), clear = round3(R + 3)
  const text = op.kind === 'WRAP_TEXT'
  const rpm = op.rpm ?? Math.round(Math.min(text ? 10_000 : 8000, 1000 * (text ? s.millSpeed : s.millSpeed * 0.8) / (Math.PI * Math.max(tool, 3))))
  const feed = op.feed ?? Math.max(1, Math.round(text ? rpm * 0.01 * Math.max(1, s.flutes / 2) : rpm * s.flutes * s.feedPerTooth * 0.5))
  const plunge = Math.max(1, Math.round(feed / 3))
  const step = Math.min(op.stepDown ?? (text ? 1 : s.stepDown), text ? 1 : 1e9)
  const levels = Math.max(1, Math.ceil(w.depth / step - 1e-9))
  const t = op.toolNo
  const title = text ? `ENGRAVING TOOL ${round3(tool)}` : `END MILL ${round3(tool)}`
  const code: string[] = ['%', `O${String(s.programNo + 2).padStart(4, '0')} (${clean} - 4TH AXIS WRAP ${w.axis})`]
  code.push(note(`${along}0 = FINISHED FACE OF END A (${along} NEGATIVE TOWARDS END B), Z0 = PART AXIS, ${w.axis}0 = ${s.rotary.offset} DEG`), note(`WRAP DIA ${round3(w.diameter)} DEPTH ${round3(w.depth)}`), 'G21 G17 G40 G49 G80 G90 G94')
  code.push(note(`T${t} = ${title}`), `T${t} M06`, `G${s.workOffset ?? 54} G00 ${across}0.`, `S${rpm} M03`, `G43 Z${num(safe)} H${t} M08`)
  let minutes = 0.2
  const f = (v: number) => num(v).replace(/\.$/, '')
  for (let k = 1; k <= levels; k++) {
    const z = round3(R - w.depth * k / levels)
    for (const st of strokes) {
      if (st.length < 2) continue
      code.push(`G00 ${along}${num(-st[0][1])} ${w.axis}${num(angleOf(st[0][0]))}`, `G00 Z${num(clear)}`, `G01 Z${num(z)} F${f(plunge)}`)
      minutes += (clear - z) / plunge
      let prev = st[0]
      for (const p of st.slice(1)) {
        const dv = p[1] - prev[1], dDeg = (p[0] - prev[0]) / R / RAD
        if (Math.abs(dv) < 1e-6 && Math.abs(dDeg) < 1e-6) continue
        const fp = moveFeed(feed, Math.abs(dv), Math.abs(dDeg), R)
        code.push(`G01 ${along}${num(-p[1])} ${w.axis}${num(angleOf(p[0]))} F${f(fp)}`)
        minutes += Math.hypot(dv, dDeg) / fp
        prev = p
      }
      code.push(`G00 Z${num(clear)}`)
    }
  }
  code.push(`G00 Z${num(safe)} M09`, 'M05', 'G91 G28 Z0.', 'G90', `G00 ${w.axis}0.`, 'M30', '%')
  const notes = [
    `${WRAP_NAMES[op.kind]}: drawn flat, wrapped round a Ø${w.diameter} cylinder, ${w.depth} mm deep in ${levels} step(s), as plain G01 moves of ${along} and ${w.axis} together (${strokes.reduce((n, x) => n + x.length - 1, 0)} short moves). No wrap word (G93, G107, TRACYL) is written.`,
    `${w.axis}0 = ${s.rotary.offset}°${s.rotary.reverse ? ' (turning the other way)' : ''}: the work starts at ${w.axis}${num(angleOf(0))}, ${round3(span)}° of turn. Check the ${w.axis} direction on the first part; flip "reverse" in the settings if the work comes out mirrored.`,
    `Feed: asked ${feed} mm/min on the surface. The program counts one degree of ${w.axis} like one millimetre when it works out the feed of a move that turns and travels together, and never raises the feed. That rule is NOT confirmed from the Fanuc manual here. Run the first part in the air with the feed override low and read the real feed on the screen.`,
    `The cylinder is Ø${w.diameter} as typed; the tool is Ø${round3(tool)}, so the flat floor is ${round3(sag)} mm off the curve. ${op.kind === 'WRAP_PATH' ? 'The path is the centre of the cutter (no compensation): a slot is as wide as the cutter. ' : ''}The position along the part is measured from the finished face of end A towards end B (written as negative ${along}); the simulator can check it against the model. Not proven on a machine.`,
  ]
  return { side: 'R', code: code.join('\n'), minutes: round3(Math.round(minutes * 100) / 100), tools: [`T${t} ${title}`], notes, outlines: [], paths: [] }
}

// Lathe live tooling beyond holes: flats and slots made with a driven tool and the C axis (plain moves), and live-tool
// rigid tapping on the axial or radial face with the machine's own tapping words. Used by lathe.ts.
//
// Rules this file keeps:
//  - Plain G00 / G01 blocks for the flats and slots. No polar interpolation and no Y axis is assumed here (latheFace.ts has them), so the
//    tool is a radial end mill whose end face makes the floor: a flat or slot can be at most as wide as the tool.
//  - Every M-code and every tapping word is the machine builder's. Nothing has a default; a missing word refuses the code.
//  - Tapping: the cycle line is a template the person types from their machine's manual, with {X} {C} {Z} {R} {F} {S}
//    filled in by us. We do not know the form of a lathe live-tool tapping cycle on every control, so we do not write one.
//  - Everything that cannot be made safely is refused in plain words with the numbers, never silently skipped.

export interface LiveMillItem {
  kind: 'FLAT' | 'SLOT'
  end: 'A' | 'B'
  /** The C axis value the tool stands at (machine C, as typed: no offset or reverse is applied) */
  c: number
  /** From and to, as distances from the finished face of the end (z1 < z2); the whole length including the tool's round ends */
  z1: number
  z2: number
  /** Distance from the part axis to the floor, mm */
  floor: number
  /** Slots only: the slot's width, which must equal the tool diameter */
  width: number
}
export interface LiveMillSettings {
  on: boolean
  tool: string
  /** End mill diameter */
  dia: number
  rpm: number
  /** mm per minute along the slot, and into the part */
  feed: number
  plungeFeed: number
  /** Most the tool is stepped in per pass */
  passDepth: number
  /** How deep the tool's cutting part can go */
  reach: number
  items: LiveMillItem[]
}

export interface LiveTapItem {
  face: 'AXIAL' | 'RADIAL'
  end: 'A' | 'B'
  c: number
  /** Axial: distance of the hole from the axis. Radial: ignored. */
  radius: number
  /** Radial: distance from the finished face of the end. Axial: ignored. */
  z: number
  /** Thread nominal diameter and pitch, mm */
  dia: number
  pitch: number
  /** Thread depth from the face (axial) or from the outer surface (radial), mm */
  depth: number
}
export interface LiveTapSettings {
  on: boolean
  tool: string
  rpm: number
  /** What {F} means: PER_REV = the pitch (G99), PER_MIN = rpm x pitch (G98) */
  feedMode: 'PER_REV' | 'PER_MIN'
  /** The M-code that starts the live tool for tapping (direction for a right hand thread) */
  spindleTap: string
  /** Rigid tapping mode on / off M-codes, if the machine has them ('' = none) */
  rigidOn: string
  rigidOff: string
  /** The machine's own cycle lines, with {X} {C} {Z} {R} {F} {S}: for the end face and for the outside */
  cycleAxial: string
  cycleRadial: string
  /** The word that cancels the cycle (G80 on most controls: still typed by the person) */
  cancel: string
  items: LiveTapItem[]
}

export const liveMillDefault: LiveMillSettings = { on: false, tool: 'T1515', dia: 8, rpm: 3000, feed: 200, plungeFeed: 60, passDepth: 1, reach: 10, items: [] }
export const liveTapDefault: LiveTapSettings = { on: false, tool: 'T1616', rpm: 500, feedMode: 'PER_REV', spindleTap: '', rigidOn: '', rigidOff: '', cycleAxial: '', cycleRadial: '', cancel: '', items: [] }

/** The words a cycle template may contain */
export const TAP_PLACEHOLDERS = ['X', 'C', 'Z', 'R', 'F', 'S'] as const
export const TEMPLATE_OK = /^G\d{1,3}(\.\d)?( +([A-Z]\{[XCZRFS]\}|[A-Z]-?\d+(\.\d+)?|[A-Z]))*$/
/** Fills a cycle template. Throws in plain words if it is empty, not a G-word line, or uses a name we do not fill. */
export function fillTemplate(template: string, what: string, v: Record<(typeof TAP_PLACEHOLDERS)[number], string>): string {
  if (!template.trim()) throw new Error(`Live tool tapping on the ${what} needs the machine's tapping cycle line (for example the G-word and its X, Z, R, F words in the order your manual gives). It is different on every machine: enter it in the lathe settings.`)
  const t = template.trim().toUpperCase()
  if (!TEMPLATE_OK.test(t)) throw new Error(`The ${what} tapping cycle line "${template}" is not accepted: write the G-word then words such as Z{Z} R{R} F{F} (names we fill: X C Z R F S), nothing else.`)
  return t.replace(/\{([XCZRFS])\}/g, (_, k: (typeof TAP_PLACEHOLDERS)[number]) => v[k])
}

export interface Radii { outer: (z: number) => number | null; inner: (z: number) => number }
const round3 = (n: number) => Math.round(n * 1000) / 1000
const MCODE = /^M\d{1,3}$/
const G_WORD = /^G\d{1,3}(\.\d)?$/

/** Samples of z (program Z, face at 0 going negative) from a to b */
const sample = (a: number, b: number): number[] => {
  const n = Math.max(2, Math.ceil(Math.abs(b - a) / 0.5) + 1)
  return Array.from({ length: n }, (_, i) => a + (b - a) * i / (n - 1))
}
const nums = (v: (number | null)[]) => v as number[]

/**
 * Checks and plans one flat or slot. Returns the plan or throws a plain sentence.
 * Lengths are in the program's Z (face = 0, into the part negative) before any zero shift.
 */
export function planMill(it: LiveMillItem, m: LiveMillSettings, rad: Radii, partLength: number) {
  const name = `${it.kind === 'FLAT' ? 'Flat' : 'Slot'} at C${round3(it.c)} on end ${it.end}`
  if (!(it.z1 >= 0 && it.z2 > it.z1)) throw new Error(`${name}: it must run from one distance from the face to a larger one.`)
  if (it.z2 > partLength - 0.5) throw new Error(`${name}: it runs to ${round3(it.z2)} mm from the face but the part is ${round3(partLength)} mm long.`)
  const len = it.z2 - it.z1
  if (len < m.dia - 1e-9) throw new Error(`${name}: ${round3(len)} mm long is shorter than the Ø${round3(m.dia)} mm tool, whose round ends need that much.`)
  const zs = sample(-it.z1, -it.z2)
  const radii = zs.map(z => rad.outer(z))
  if (radii.some(r => r === null)) throw new Error(`${name}: the model has no outside diameter along part of it.`)
  const R = radii[0] as number
  if (radii.some(r => Math.abs((r as number) - R) > 0.02)) throw new Error(`${name}: the outside diameter changes along it (Ø${round3(2 * Math.min(...nums(radii)))} to Ø${round3(2 * Math.max(...nums(radii)))}). It is made on one diameter only: split it, or mill it by hand on the machine.`)
  const depth = R - it.floor
  if (depth < 0.3) throw new Error(`${name}: the floor at ${round3(it.floor)} mm from the axis is only ${round3(depth)} mm below the surface (Ø${round3(2 * R)}). Give a floor at least 0.3 mm lower.`)
  if (depth > m.reach + 1e-9) throw new Error(`${name}: ${round3(depth)} mm deep, but the tool's cutting part reaches ${round3(m.reach)} mm.`)
  if (it.floor < 0.5) throw new Error(`${name}: the floor would pass the axis (${round3(it.floor)} mm). Not made.`)
  const bore = Math.max(...zs.map(z => rad.inner(z)))
  if (it.floor < bore + 0.5) throw new Error(`${name}: the floor is ${round3(it.floor)} mm from the axis and the bore there is Ø${round3(2 * bore)}: it would break into the bore (less than 0.5 mm of wall). Not made.`)
  if (it.kind === 'FLAT') {
    const chord = 2 * Math.sqrt(Math.max(R * R - it.floor * it.floor, 0))
    if (chord > m.dia - 0.5) throw new Error(`${name}: the flat is ${round3(chord)} mm wide across the part and the tool is Ø${round3(m.dia)}. With the C axis alone the tool can only make a flat narrower than itself (by 0.5 mm). Use a bigger tool, a shallower flat, or make it as a pocket with the Y axis or polar interpolation (setting "Live tool pockets and slots wider than the tool").`)
  } else if (Math.abs(it.width - m.dia) > 0.05) {
    throw new Error(`${name}: the slot is ${round3(it.width)} mm wide and the tool is Ø${round3(m.dia)}. The slot is as wide as the tool, so they must match within 0.05 mm. A wider slot is a pocket: use the setting "Live tool pockets and slots wider than the tool" (Y axis or polar interpolation).`)
  }
  const n = Math.max(1, Math.ceil(depth / m.passDepth - 1e-9))
  return { name, R, depth, from: -(it.z1 + m.dia / 2), to: -(it.z2 - m.dia / 2), levels: Array.from({ length: n }, (_, k) => R - depth * (k + 1) / n) }
}

/** Checks the words a live block needs; the same refusal text as the live holes */
export function needWords(end: 'A' | 'B', what: string, pairs: [string, string][], optional: string[] = []) {
  for (const [label, word] of pairs) if (!MCODE.test(word)) throw new Error(`End ${end}: ${what} needs the M-code to ${label}. It is different on every machine: look it up in the machine's manual and enter it in the lathe settings.`)
  for (const w of optional) if (w !== '' && !MCODE.test(w)) throw new Error(`End ${end}: the clamp / rigid tapping words must be an M-code such as M10, or empty.`)
}

/**
 * Checks and plans one tapped hole. The hole must already be drilled (we do not know it): this only proves the thread
 * lies in solid metal on one diameter and does not break into the bore.
 */
export function planTap(it: LiveTapItem, rad: Radii, partLength: number) {
  const name = `Tapped hole M${round3(it.dia)} x ${round3(it.pitch)} (${it.face === 'AXIAL' ? 'end face' : 'outside'}) at C${round3(it.c)} on end ${it.end}`
  if (!(it.pitch > 0 && it.dia > 2 * it.pitch)) throw new Error(`${name}: the pitch does not fit the diameter.`)
  const minor = it.dia - 1.0825 * it.pitch
  if (it.face === 'AXIAL') {
    if (it.radius < it.dia / 2 + 0.5) throw new Error(`${name}: ${round3(it.radius)} mm from the axis is too near it for a C-axis hole (the hole's own radius is ${round3(it.dia / 2)}). On the axis use a fixed tool.`)
    if (it.depth > partLength - 1) throw new Error(`${name}: ${round3(it.depth)} mm deep leaves less than 1 mm to the back of the ${round3(partLength)} mm part.`)
    const bad = sample(0, -it.depth).find(z => { const o = rad.outer(z); return o === null || o < it.radius + it.dia / 2 + 0.5 || rad.inner(z) > it.radius - it.dia / 2 - 0.5 })
    if (bad !== undefined) throw new Error(`${name}: at ${round3(-bad)} mm from the face the thread (radius ${round3(it.radius)} + ${round3(it.dia / 2)}) has less than 0.5 mm of wall to the outside (Ø${round3(2 * (rad.outer(bad) ?? 0))}) or to the bore (Ø${round3(2 * rad.inner(bad))}). Not made.`)
    return { name, minor, R: 0 }
  }
  if (!(it.z > it.dia / 2 + 0.5 && it.z < partLength - it.dia / 2 - 0.5)) throw new Error(`${name}: ${round3(it.z)} mm from the face is too near an end of the ${round3(partLength)} mm part.`)
  const zs = sample(-(it.z - it.dia / 2 - 0.5), -(it.z + it.dia / 2 + 0.5))
  const radii = zs.map(z => rad.outer(z))
  if (radii.some(r => r === null) || Math.max(...nums(radii)) - Math.min(...nums(radii)) > 0.02) throw new Error(`${name}: the outside is not one plain diameter where the hole is (a step, chamfer or radius is within 0.5 mm of it). Not made.`)
  const R = radii[0] as number
  if (it.depth < it.dia) throw new Error(`${name}: ${round3(it.depth)} mm deep is less than one diameter of thread.`)
  const floor = R - it.depth
  if (floor < 0.5) throw new Error(`${name}: ${round3(it.depth)} mm deep from a Ø${round3(2 * R)} surface passes the axis.`)
  const bore = Math.max(...zs.map(z => rad.inner(z)))
  if (floor < bore + 0.5) throw new Error(`${name}: it would break into the bore (Ø${round3(2 * bore)}). Not made.`)
  return { name, minor, R }
}

export const isGWord = (w: string) => G_WORD.test(w)

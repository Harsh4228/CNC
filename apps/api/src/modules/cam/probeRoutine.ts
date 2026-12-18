// Our own probing routines for Fanuc and Haas: G1 moves toward the part, then one G31 skip move, then checks that stop the
// program (#3000) when the probe did not touch, was already on at the start, or reads out of tolerance. Results are put into
// typed offset variables as  #var = #var + [actual - target]  (tool kinds write the value itself).
// Words used: see reference/probing.ts (Haas from the maker manual; Fanuc from secondary sources only: confirm on your control).
// Nothing here has run on a machine. Siemens, Heidenhain, Renishaw and Mitsubishi have no words here: use the typed templates.
import { PROBE_FEED_CAP } from './reference/probing'
import { PROBING_END, PROBING_START } from './machineCheck'

export const ROUTINE_CONTROLS = ['FANUC', 'HAAS'] as const
export type RoutineControl = (typeof ROUTINE_CONTROLS)[number]
export const ROUTINE_KINDS = ['SURFACE_X', 'SURFACE_Y', 'SURFACE_Z', 'BORE', 'BOSS', 'WEB', 'POCKET', 'CORNER', 'TOOL_LENGTH', 'TOOL_DIAMETER'] as const
export type RoutineKind = (typeof ROUTINE_KINDS)[number]

export interface RoutineInput {
  control: RoutineControl
  kind: RoutineKind
  /** SET writes the offsets; CHECK (in-process measure) only checks against the tolerance */
  mode?: 'SET' | 'CHECK'
  safeZ: number; approach: number; positioningFeed: number; probeFeed: number; overTravel: number; ballRadius: number; tolerance: number
  x?: number; y?: number; z?: number
  /** Work Z where the sides are probed */
  depth?: number
  dir?: 1 | -1; dirX?: 1 | -1; dirY?: 1 | -1
  lateral?: number
  d?: number; width?: number; length?: number; axis?: 'X' | 'Y'
  offsetX?: string; offsetY?: string; offsetZ?: string
  probeToolNo?: number
  probeOn?: string[]; probeOff?: string[]
  lengthMin?: number; lengthMax?: number; diaMin?: number; diaMax?: number; lengthOffsetNo?: number; touchZ?: number; store?: 'DIAMETER' | 'RADIUS'
  scratchStart?: number
}

export class RoutineError extends Error {}
const bad = (m: string): never => { throw new RoutineError(m) }

export interface Segment { t: 'rapid' | 'pos' | 'probe'; x1: number; y1: number; x2: number; y2: number }
export interface RoutineResult {
  lines: string[]
  variables: { name: string; meaning: string }[]
  picture: { kind: RoutineKind; ball: number; cx: number; cy: number; shape: { type: 'circle' | 'rect' | 'none'; w: number; h: number; inside: boolean }; segments: Segment[]; touches: { x: number; y: number }[] }
  warnings: string[]
  title: string
}

const fmt = (v: number) => { const s = (Math.round(v * 1000) / 1000).toFixed(3).replace(/0+$/, ''); return s === '-0.' ? '0.' : s }
const fin = (v: unknown, label: string): number => { if (typeof v !== 'number' || !Number.isFinite(v)) return bad(`${label} is needed for this routine. Type it in.`); return v }
/** `a - c` written without a double minus */
const sub = (a: string, c: number) => (c < 0 ? `${a} + ${fmt(-c)}` : `${a} - ${fmt(c)}`)
const AXIS_VAR = { X: '#5061', Y: '#5062', Z: '#5063' } as const
type Axis = 'X' | 'Y' | 'Z'

const LINE_OK = /^[\x20-\x7E]+$/
function typedLines(lines: string[] | undefined, what: string): string[] {
  const out = (lines ?? []).map(l => l.trim()).filter(Boolean)
  if (out.length > 6) bad(`${what}: at most 6 lines.`)
  out.forEach((l, i) => {
    if (l.length > 120 || !LINE_OK.test(l)) bad(`${what} line ${i + 1} is longer than 120 characters or has a character that is not plain text.`)
    if (l.includes('%') || /^O\d/i.test(l)) bad(`${what} line ${i + 1} looks like a program start (% or an O number).`)
    if (/\bG31\b/i.test(l) || /#\s*3000/.test(l)) bad(`${what} line ${i + 1}: G31 and #3000 are written by the routine itself.`)
  })
  return out.map(l => l.toUpperCase())
}

/** Offset targets: a range the controls use for offsets; the person's own manual decides what each number means. Others are refused */
export function offsetVarOk(v: string): boolean {
  const m = /^#(\d{3,5})$/.exec(v.trim())
  if (!m) return false
  const n = Number(m[1])
  return (n >= 500 && n <= 999) || (n >= 2001 && n <= 2999) || (n >= 5201 && n <= 5326) || (n >= 10001 && n <= 13999)
}

export function generateRoutine(i: RoutineInput): RoutineResult {
  // ---- common checks
  if (!(ROUTINE_CONTROLS as readonly string[]).includes(i.control)) bad('Probing routines are written for Fanuc and Haas only. For other controls type your own macro lines (no primary source was found for them).')
  const mode = i.mode ?? 'SET'
  const r = fin(i.ballRadius, 'The stylus ball radius'), A = fin(i.approach, 'The approach distance'), O = fin(i.overTravel, 'The over-travel')
  const pf = fin(i.probeFeed, 'The probe feed'), nf = fin(i.positioningFeed, 'The positioning feed'), tol = fin(i.tolerance, 'The tolerance'), safe = fin(i.safeZ, 'The safe Z')
  if (r < 0.1 || r > 10) bad('The stylus ball radius must be between 0.1 and 10 mm.')
  if (A < 1 || A > 50) bad('The approach distance must be between 1 and 50 mm.')
  if (O < 0.5 || O > 50) bad('The over-travel must be between 0.5 and 50 mm.')
  if (pf < 1 || pf > PROBE_FEED_CAP) bad(`The probe feed must be between 1 and ${PROBE_FEED_CAP} mm/min (Haas wants G31 feed below F2500).`)
  if (nf < 1 || nf > 20000) bad('The positioning feed must be between 1 and 20000 mm/min.')
  if (pf > nf) bad('The probe feed is faster than the positioning feed. Make the probe feed the slower one.')
  if (tol < 0.001 || tol > 5) bad('The tolerance must be between 0.001 and 5 mm.')
  if (tol >= Math.min(A, O)) bad('The tolerance is as large as the approach distance or the over-travel, so the probe could not see a part that far off. Make it smaller, or make both distances larger.')
  if (safe < -1000 || safe > 5000) bad('The safe Z is out of range.')
  if (mode === 'CHECK' && (i.kind === 'TOOL_LENGTH' || i.kind === 'TOOL_DIAMETER')) bad('Checking against a tolerance is for part features. Tool length and tool diameter set the offset.')
  const start = i.scratchStart ?? 100
  const seg = start >= 100 && start <= 180 ? 199 : start >= 500 && start <= 980 ? 999 : 0
  if (!seg) bad('Scratch variables must start in #100 to #180 or #500 to #980. System variables are refused.')

  let next = start
  const vars: { name: string; meaning: string }[] = []
  const alloc = (meaning: string) => { if (next > seg) bad('The routine needs more scratch variables than fit between your start and the end of the range. Start lower.'); const n = `#${next++}`; vars.push({ name: n, meaning }); return n }
  const L: string[] = []
  const seg2: Segment[] = []
  const touches: { x: number; y: number }[] = []
  let cx = 0, cy = 0
  const comment = (s: string) => L.push(`(${s.toUpperCase().replace(/[^A-Z0-9 .,:=+\-/]/g, ' ')})`)
  const msg = (n: number, t: string) => `THEN #3000=${n} (${t})`
  const warnings: string[] = ['Not run on a machine. Prove it with the probe and tool raised, at low rapid override, before use.', 'Metric (G21) and the work offset already chosen in the program are assumed. The probe must be armed, and its tool length offset must reach the centre of the stylus ball.']
  if (i.control === 'FANUC') warnings.push('Fanuc words here (G31, #5061 to #5066, #3000) come from secondary sources only. Confirm them in your control\'s manual.')

  const move = (kind: Segment['t'], x: number, y: number) => { seg2.push({ t: kind, x1: cx, y1: cy, x2: x, y2: y }); cx = x; cy = y }
  const rapidXY = (x: number, y: number) => { L.push(`G0 X${fmt(x)} Y${fmt(y)}`); move('rapid', x, y) }
  const toSafe = () => L.push(`G0 Z${fmt(safe)}`)
  const upSafe = () => L.push(`G1 Z${fmt(safe)} F${fmt(nf)}`)
  const downTo = (z: number) => { if (z >= safe) bad('The probing depth must be below the safe Z.'); L.push(`G1 Z${fmt(z)} F${fmt(nf)}`) }
  const g1 = (a: Axis, v: number, kind: Segment['t'] = 'pos') => {
    L.push(`G1 ${a}${fmt(v)} F${fmt(nf)}`)
    if (a === 'X') move(kind, v, cy); else if (a === 'Y') move(kind, cx, v)
  }

  /** One G31 skip move from `from` to `to` on one axis, then the three checks. Returns the scratch variable with the skip position */
  const skip = (a: Axis, from: number, to: number, label: string): string => {
    const v = alloc(`${label}: skip position`)
    L.push(`G31 ${a}${fmt(to)} F${fmt(pf)}`)
    if (i.control === 'HAAS') L.push('M79')
    L.push(`${v} = ${AXIS_VAR[a]}`)
    L.push(`IF [ABS[${sub(v, from)}] LT 0.05] ${msg(2, 'PROBE ALREADY ON')}`)
    L.push(`IF [ABS[${sub(v, to)}] LT 0.01] ${msg(1, 'PROBE NO TOUCH')}`)
    if (a !== 'Z') { const nx = a === 'X' ? to : cx, ny = a === 'Y' ? to : cy; seg2.push({ t: 'probe', x1: cx, y1: cy, x2: nx, y2: ny }); cx = nx; cy = ny }
    return v
  }
  /** Surface found = skip position + dir x ball radius */
  const surface = (a: Axis, dir: number, v: string, label: string) => { const s = alloc(`${label}: surface position`); L.push(`${s} = ${v} ${dir > 0 ? '+' : '-'} ${fmt(r)}`); return s }
  /** Probe toward a surface at `nominal` (surface coordinate) along axis a, going in `dir`. The ball must be at the start already */
  const touchNominal = (a: Axis, dir: 1 | -1, nominal: number, label: string, goStart?: (start: number) => void) => {
    const contact = nominal - dir * r
    const s0 = contact - dir * A, e0 = contact + dir * O
    goStart?.(s0)
    touches.push(a === 'X' ? { x: contact, y: cy } : a === 'Y' ? { x: cx, y: contact } : { x: cx, y: cy })
    const v = skip(a, s0, e0, label)
    const s = surface(a, dir, v, label)
    return { s, start: s0 }
  }
  const startOf = (nominal: number, dir: number) => nominal - dir * (r + A)

  // ---- offset variables
  const needOff = (v: string | undefined, label: string) => {
    if (mode === 'CHECK') return ''
    if (!v || !v.trim()) return bad(`Type the offset variable for ${label} (for example #5221 for G54 X on many controls: confirm in your manual).`)
    const t = v.trim()
    if (!offsetVarOk(t)) bad(`${t} is not accepted as the offset variable for ${label}. Allowed: #500 to #999, #2001 to #2999, #5201 to #5326, #10001 to #13999. System variables such as #3000 or #5061 are refused.`)
    return t
  }

  const on = typedLines(i.probeOn, 'Probe on'), off = typedLines(i.probeOff, 'Probe off')
  const toolKind = i.kind === 'TOOL_LENGTH' || i.kind === 'TOOL_DIAMETER'
  const writes: string[] = []
  const checks: string[] = []
  // after-measure helper: error = actual - target, tolerance check, write
  const result = (label: string, actual: string, target: number, offVar: string, tolerance = tol) => {
    const e = alloc(`${label}: actual - target`)
    L.push(`${e} = ${sub(actual, target)}`)
    checks.push(`IF [ABS[${e}] GT ${fmt(tolerance)}] ${msg(3, 'PROBE OUT OF TOL')}`)
    if (mode === 'SET') writes.push(`${offVar} = ${offVar} + [${e}]`)
  }

  const title = `${i.kind.replace('_', ' ')}${mode === 'CHECK' ? ' CHECK' : ''}`
  let shape: RoutineResult['picture']['shape'] = { type: 'none', w: 0, h: 0, inside: false }

  const centreRoutine = (cxn: number, cyn: number, sx: number | null, sy: number | null, inside: boolean, depth: number, name: string) => {
    // sx / sy: full size along X / Y, or null when that axis is not probed
    const sides: { a: 'X' | 'Y'; half: number }[] = []
    if (sx !== null) sides.push({ a: 'X', half: sx / 2 })
    if (sy !== null) sides.push({ a: 'Y', half: sy / 2 })
    for (const sd of sides) {
      if (inside) {
        if (sd.half - r < 1) bad(`The ${name} is too small for the stylus ball: half its size minus the ball radius (${fmt(sd.half - r)} mm) must be at least 1 mm.`)
        if (sd.half - r < A + 0.5) bad(`The approach distance ${fmt(A)} mm is too large for this ${name}: it must be at least 0.5 mm less than half the size minus the ball radius (${fmt(sd.half - r)} mm).`)
      } else if (sd.half <= 0) bad(`The ${name} size must be more than zero.`)
    }
    shape = sx !== null && sy !== null && i.kind !== 'POCKET' && i.kind !== 'WEB'
      ? { type: 'circle', w: sx, h: sy, inside } : { type: 'rect', w: sx ?? 0, h: sy ?? 0, inside }
    const offX = sx !== null ? needOff(i.offsetX, 'the X centre') : '', offY = sy !== null ? needOff(i.offsetY, 'the Y centre') : ''
    cx = cxn; cy = cyn
    toSafe(); rapidXY(cxn, cyn)
    if (inside) downTo(depth)
    const found: Record<string, { a?: string; b?: string }> = { X: {}, Y: {} }
    for (const sd of sides) {
      const c = sd.a === 'X' ? cxn : cyn
      for (const dir of [1, -1] as const) {
        const lab = `${sd.a}${dir > 0 ? '+' : '-'} side`
        if (inside) {
          const nominal = c + dir * sd.half
          const t = touchNominal(sd.a, dir, nominal, lab, s0 => g1(sd.a, s0))
          found[sd.a][dir > 0 ? 'a' : 'b'] = t.s
          g1(sd.a, c)
        } else {
          // outside: the ball starts on the far side and moves toward the centre; the side it touches is c - dir*half
          const nominal = c - dir * sd.half
          const st = startOf(nominal, dir)
          if (sd.a === 'X') rapidXY(st, cyn); else rapidXY(cxn, st)
          downTo(depth)
          const t = touchNominal(sd.a, dir, nominal, lab)
          found[sd.a][dir > 0 ? 'a' : 'b'] = t.s
          g1(sd.a, t.start)
          upSafe()
        }
      }
    }
    if (inside) upSafe()
    for (const sd of sides) {
      const f = found[sd.a], c = sd.a === 'X' ? cxn : cyn, size = sd.half * 2
      const mid = alloc(`${sd.a} centre`)
      L.push(`${mid} = [${f.a} + ${f.b}] / 2`)
      result(`${sd.a} centre`, mid, c, sd.a === 'X' ? offX : offY)
      if (mode === 'CHECK') {
        const sz = alloc(`${sd.a} size`)
        L.push(`${sz} = ABS[${f.a} - ${f.b}]`)
        result(`${sd.a} size`, sz, size, '')
      }
    }
    return { cxn, cyn }
  }

  const needDepth = () => fin(i.depth, 'The probing depth (work Z where the sides are probed)')

  switch (i.kind) {
    case 'SURFACE_X': case 'SURFACE_Y': {
      const a: 'X' | 'Y' = i.kind === 'SURFACE_X' ? 'X' : 'Y'
      const nominal = fin(a === 'X' ? i.x : i.y, `The ${a} surface position`)
      const line = fin(a === 'X' ? i.y : i.x, `The ${a === 'X' ? 'Y' : 'X'} position of the probe line`)
      const dir = i.dir ?? bad('Choose the direction the ball moves (+ or -).')
      const dz = needDepth()
      const off1 = needOff(a === 'X' ? i.offsetX : i.offsetY, `the ${a} surface`)
      const st = startOf(nominal, dir)
      cx = a === 'X' ? st : line; cy = a === 'X' ? line : st
      toSafe(); rapidXY(cx, cy); downTo(dz)
      const t = touchNominal(a, dir, nominal, `${a} surface`)
      g1(a, t.start); upSafe()
      result(`${a} surface`, t.s, nominal, off1)
      shape = { type: 'none', w: 0, h: 0, inside: false }
      break
    }
    case 'SURFACE_Z': {
      const nominal = fin(i.z, 'The Z surface position'); const x = fin(i.x, 'The X position'); const y = fin(i.y, 'The Y position')
      const off1 = needOff(i.offsetZ, 'the Z surface')
      const st = startOf(nominal, -1) // ball moves down: start above
      if (st >= safe) bad('The start of the Z probe is at or above the safe Z. Raise the safe Z or lower the approach distance.')
      cx = x; cy = y
      toSafe(); rapidXY(x, y)
      L.push(`G1 Z${fmt(st)} F${fmt(nf)}`)
      const t = touchNominal('Z', -1, nominal, 'Z surface')
      upSafe()
      result('Z surface', t.s, nominal, off1)
      touches.push({ x, y })
      break
    }
    case 'BORE': { const d = fin(i.d, 'The bore diameter'); centreRoutine(fin(i.x, 'The centre X'), fin(i.y, 'The centre Y'), d, d, true, needDepth(), 'bore'); break }
    case 'BOSS': { const d = fin(i.d, 'The boss diameter'); centreRoutine(fin(i.x, 'The centre X'), fin(i.y, 'The centre Y'), d, d, false, needDepth(), 'boss'); break }
    case 'WEB': {
      const ax = i.axis ?? bad('Choose the axis the web width is measured along (X or Y).')
      const wd = fin(i.width, 'The web width')
      centreRoutine(fin(i.x, 'The centre X'), fin(i.y, 'The centre Y'), ax === 'X' ? wd : null, ax === 'Y' ? wd : null, false, needDepth(), 'web'); break
    }
    case 'POCKET': centreRoutine(fin(i.x, 'The centre X'), fin(i.y, 'The centre Y'), fin(i.width, 'The pocket width (X)'), fin(i.length, 'The pocket length (Y)'), true, needDepth(), 'pocket'); break
    case 'CORNER': {
      const x = fin(i.x, 'The corner X'), y = fin(i.y, 'The corner Y'), dx = i.dirX ?? bad('Choose the X direction.'), dy = i.dirY ?? bad('Choose the Y direction.')
      const lat = i.lateral ?? 10, dz = needDepth()
      if (lat < 2 || lat > 200) bad('The distance along the edge must be between 2 and 200 mm.')
      const offX = needOff(i.offsetX, 'the corner X'), offY = needOff(i.offsetY, 'the corner Y')
      shape = { type: 'rect', w: 0, h: 0, inside: false }
      cx = startOf(x, dx); cy = y + dy * lat
      toSafe(); rapidXY(cx, cy); downTo(dz)
      const tx = touchNominal('X', dx, x, 'X face'); g1('X', tx.start); upSafe()
      rapidXY(x + dx * lat, startOf(y, dy)); downTo(dz)
      const ty = touchNominal('Y', dy, y, 'Y face'); g1('Y', ty.start); upSafe()
      result('X face', tx.s, x, offX); result('Y face', ty.s, y, offY)
      break
    }
    case 'TOOL_LENGTH': {
      const x = fin(i.x, 'The setter X'), y = fin(i.y, 'The setter Y'), zs = fin(i.z, 'The setter top Z (work coordinates)')
      const lmin = fin(i.lengthMin, 'The shortest tool length (gauge line to tip)'), lmax = fin(i.lengthMax, 'The longest tool length')
      if (!(lmin > 0 && lmax >= lmin)) bad('The tool length range must run from a positive shortest to a longest that is not shorter.')
      const off1 = needOffTool(i.offsetZ, 'the tool length')
      const st = zs + lmax + A, en = zs + lmin - O
      if (st >= safe) bad('The start of the tool-length probe is at or above the safe Z. Raise the safe Z, or shorten the longest tool length or the approach distance.')
      cx = x; cy = y
      L.push('G49'); toSafe(); rapidXY(x, y)
      L.push(`G1 Z${fmt(st)} F${fmt(nf)}`)
      const v = skip('Z', st, en, 'Tool length')
      upSafe()
      const len = alloc('tool length (gauge line to tip)')
      L.push(`${len} = ${sub(v, zs)}`)
      checks.push(`IF [${len} LT ${fmt(lmin)}] ${msg(3, 'PROBE OUT OF TOL')}`, `IF [${len} GT ${fmt(lmax)}] ${msg(3, 'PROBE OUT OF TOL')}`)
      writes.push(`${off1} = ${len}`)
      break
    }
    case 'TOOL_DIAMETER': {
      const xf = fin(i.x, 'The setter face X'), y = fin(i.y, 'The Y of the probe line'), dir = i.dir ?? bad('Choose the direction the tool moves toward the setter face (+ or -).')
      const dmin = fin(i.diaMin, 'The smallest tool diameter'), dmax = fin(i.diaMax, 'The largest tool diameter')
      if (!(dmin > 0 && dmax >= dmin)) bad('The tool diameter range must run from a positive smallest to a largest that is not smaller.')
      const tz = fin(i.touchZ, 'The Z to touch at (work coordinates, tool length offset on)'), hn = fin(i.lengthOffsetNo, 'The tool length offset number')
      if (!Number.isInteger(hn) || hn < 1 || hn > 999) bad('The tool length offset number must be a whole number from 1 to 999.')
      const off1 = needOffTool(i.offsetX, 'the tool diameter (put it in the offsetX field)')
      const st = xf - dir * (dmax / 2 + A), en = xf - dir * (dmin / 2) + dir * O
      cx = st; cy = y
      toSafe(); rapidXY(st, y)
      L.push(`G43 H${hn}`)
      downTo(tz)
      const v = skip('X', st, en, 'Tool side')
      g1('X', st); upSafe()
      const rad = alloc('tool radius')
      L.push(`${rad} = ${dir > 0 ? `${fmt(xf)} - ${v}` : sub(v, xf)}`)
      checks.push(`IF [${rad} * 2 LT ${fmt(dmin)}] ${msg(3, 'PROBE OUT OF TOL')}`, `IF [${rad} * 2 GT ${fmt(dmax)}] ${msg(3, 'PROBE OUT OF TOL')}`)
      writes.push(i.store === 'RADIUS' ? `${off1} = ${rad}` : `${off1} = ${rad} * 2`)
      break
    }
  }
  function needOffTool(v: string | undefined, label: string) {
    if (!v || !v.trim()) return bad(`Type the offset variable for ${label}.`)
    const t = v.trim()
    if (!offsetVarOk(t)) bad(`${t} is not accepted as the offset variable for ${label}. Allowed: #500 to #999, #2001 to #2999, #5201 to #5326, #10001 to #13999.`)
    return t
  }

  // offsets may not be one of our own scratch variables
  const scratchNums = new Set(vars.map(v => v.name))
  for (const w of writes) { const t = w.split(' ')[0]; if (scratchNums.has(t)) bad(`${t} is also one of the routine's scratch variables. Move the scratch start (#100 to #180).`) }

  // ---- assemble
  const out: string[] = []
  comment(`PROBE ${title} ${mode === 'CHECK' ? 'MEASURE ONLY' : 'SETS OFFSETS'} - NOT RUN ON A MACHINE`)
  out.push('G90 G40 G80 G21')
  if (i.probeToolNo !== undefined && !toolKind) {
    if (!Number.isInteger(i.probeToolNo) || i.probeToolNo < 1 || i.probeToolNo > 999) bad('The probe tool number must be a whole number from 1 to 999.')
    out.push(`T${i.probeToolNo} M06`, `G43 H${i.probeToolNo} Z${fmt(safe)}`)
  }
  out.push(...on.map(l => l), ...L, ...checks)
  if (writes.length) { out.push(...writes) }
  out.push(...off)
  return { lines: out, variables: vars, picture: { kind: i.kind, ball: r, cx: i.x ?? 0, cy: i.y ?? 0, shape, segments: seg2, touches }, warnings, title }
}

/** Puts the lines after the first work offset line, inside the PROBING markers (a second routine goes before the END marker) */
export function insertRoutine(code: string, lines: string[], control: string): string {
  const eol = code.includes('\r\n') ? '\r\n' : '\n'
  const all = code.split(/\r?\n/)
  const com = (s: string) => `(${s})`
  void control
  const endAt = all.findIndex(l => l.includes(PROBING_END))
  if (all.some(l => l.includes(PROBING_START)) && endAt >= 0) { all.splice(endAt, 0, ...lines); return all.join(eol) }
  const at = all.findIndex(l => /\bG5[4-9]\b|\bG54\.1\b|\bG154\b/i.test(l.replace(/\([^)]*\)/g, '').replace(/;.*$/, '')))
  if (at < 0) bad('There is no work offset line (G54 to G59) in this program, so there is no place to put the probing. Choose a work offset in Setup and make the code again.')
  all.splice(at + 1, 0, com(`${PROBING_START} - GENERATED ROUTINES, NOT RUN ON A MACHINE`), ...lines, com(PROBING_END))
  return all.join(eol)
}

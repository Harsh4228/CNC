// NC code → the tool path it makes, for the simulator: Fanuc and Siemens, milling, drilling, tapping, rotary (A axis)
// and turning (G71 / G72 / G70 / G76 / G75). Cycles are expanded into the moves they make. What cannot be followed is
// said in `notes`, never guessed: the path shown is only as good as the code the reader understood.

export type V3 = [number, number, number]
export type Mode = 'LATHE_A' | 'LATHE_B' | 'MILL_A' | 'MILL_B' | 'ROTARY'

export interface Seg {
  a: V3; b: V3
  /** Rapid (G0) or cutting */
  rapid: boolean
  tool: number
  /** 1-based line in the code */
  line: number
  /** The A axis angle (degrees) while this move is made; 0 without a rotary */
  angle: number
  /** The A angle at the start of the move, when A turns while the tool cuts (a wrapped cut): the move is a short piece of the helix from `angle0` to `angle`. Left out: the whole move is at `angle`. */
  angle0?: number
  /** What expanded it: a drilling / turning cycle, or a profile pass */
  cycle?: string
}
export interface Parsed {
  segs: Seg[]
  tools: { n: number; label: string; line: number }[]
  notes: { line: number; text: string }[]
  mode: Mode
  lines: number
  /** Where Z0 is, as the program header says: the finished face, the stock face, or a plane `depth` mm in (lathe) */
  zero: { from: 'FACE' | 'STOCK' | 'SHOULDER'; depth: number } | null
  /** Stock length from the header "(STOCK DIA .. - LENGTH ..)", for a stock-face zero */
  stockLength: number | null
  /** True when live tool moves (C axis) are in it: their seg.angle is the C angle */
  live: boolean
  /** Heidenhain ISO text: only G200 / G201 drilling is followed */
  heidenhain: boolean
  /** A wrapped (4th axis) program: the cylinder diameter and depth from its header, to check the diameter against the model */
  wrap?: { dia: number; depth: number } | null
}

/** The A angle at the start of a move (see `Seg.angle0`) */
export const startAngle = (s: Seg) => s.angle0 ?? s.angle

/** Heidenhain ISO text: "%NAME G71 *" at the start, or a G200 cycle definition with Q parameters */
export const isHeidenhain = (code: string) => /^\s*%\S+\s+G7[01]\s*\*/.test(code) || /\bG20[01]\s+[A-Z]+\s*\n\s*Q\d+\s*=/i.test(code)

/** Z0 as the program header says it ("(Z0 = STOCK FACE ON END A)", "(Z0 = PLANE 20 MM IN FROM THE FINISHED FACE ON END B)") */
export function zeroFromCode(code: string): Parsed['zero'] {
  const m = /\(Z0 = (STOCK FACE|PLANE\s+([\d.]+)\s+MM IN|FINISHED FACE)/i.exec(code)
  if (!m) return null
  if (/^STOCK/i.test(m[1])) return { from: 'STOCK', depth: 0 }
  if (/^PLANE/i.test(m[1])) return { from: 'SHOULDER', depth: Number(m[2]) }
  return { from: 'FACE', depth: 0 }
}

/** Which kind of program this is, from what the code says about itself (CAM's header, then its G-codes) */
export function detectMode(code: string): Mode {
  if (isHeidenhain(code)) return 'MILL_A'
  const head = code.split('\n').slice(0, 6).join(' ').toUpperCase()
  if (/4TH AXIS/.test(head)) return 'ROTARY'
  const side = /SIDE ([AB])\b/.exec(head), end = /END ([AB])\b/.exec(head)
  if (end) return end[1] === 'B' ? 'LATHE_B' : 'LATHE_A'
  if (side) return side[1] === 'B' ? 'MILL_B' : 'MILL_A'
  if (/\bG(7[0-2]|76|96|99|92)\b/.test(code.toUpperCase()) && !/\bG8[1-9]\b|CYCLE8/.test(code.toUpperCase())) return 'LATHE_A'
  return /\bA-?\d/.test(code.toUpperCase().replace(/\([^)]*\)/g, '')) ? 'ROTARY' : 'MILL_A'
}

const num = (s: string) => Number(s)
const ARC_STEP = Math.PI / 36

interface Word { letter: string; value: number }
const wordsOf = (text: string): Word[] => {
  const out: Word[] = []
  const re = /([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) out.push({ letter: m[1], value: num(m[2]) })
  return out
}

/** Text without comments and the block number */
const clean = (raw: string) => raw.replace(/\([^)]*\)/g, ' ').replace(/;.*$/, '').replace(/^\s*N\d+\s+/i, '').replace(/^\s*N\d+(?=[A-Z])/i, '').trim().toUpperCase()

/**
 * A wrapped program on the B axis (header "4TH AXIS WRAP B") has the part along Y and turns it with B. The reader knows one
 * rotary layout (part along X, A turning it), so the words are swapped before reading: Y becomes X, X becomes Y, B becomes A.
 * Comments are left alone, and so are line numbers; the drawing is the same as for an A wrap.
 */
export function swapBWrap(code: string): string {
  if (!/4TH AXIS WRAP B\b/i.test(code.split('\n').slice(0, 4).join(' '))) return code
  const swap = (c: string) => c.replace(/(?<![A-Z])([XYB])(?=[-+.\d])/g, (_, l: string) => (l === 'X' ? 'Y' : l === 'Y' ? 'X' : 'A'))
  return code.split('\n').map(l => l.split(/(\([^)]*\))/).map((part, i) => (i % 2 ? part : swap(part))).join('')).join('\n')
}

export function parseNc(codeIn: string, modeIn?: Mode): Parsed {
  const code = swapBWrap(codeIn)
  const mode = modeIn ?? detectMode(code)
  const lathe = mode === 'LATHE_A' || mode === 'LATHE_B'
  const raw = code.replace(/\r/g, '').split('\n')
  const segs: Seg[] = []
  const tools: Parsed['tools'] = []
  const notes: Parsed['notes'] = []
  const note = (line: number, text: string) => { if (!notes.some(n => n.text === text)) notes.push({ line, text }) }

  // Position in machine coordinates: x (radius for a lathe), y, z
  let p: V3 = [0, 0, 0]
  let absolute = true, inch = false
  let group = 0                          // modal motion: 0 rapid, 1 line, 2 / 3 arcs
  let tool = 0, angle = 0, angFrom = 0, feedSet = false, spindle = false
  // What CAM writes for a T-slot / dovetail block and for a wrapped program is not in the finished model (the undercut, the engraving): its moves carry this tag
  const wrapHead = /\(WRAP DIA ([\d.]+) DEPTH ([\d.]+)\)/i.exec(code)
  let formBlock = wrapHead ? 'wrap' : ''
  let lastComment = ''
  let ended = false
  // Fanuc canned cycle (modal until G80) and Siemens MCALL
  let fixed = null as { g: number; r: number; z: number; q: number } | null
  let retractToInitial = true
  let initialZ = 0
  let mcall = null as { name: string; args: number[] } | null
  // Lathe cycles
  let roughing: { kind: 71 | 72; depth: number; retract: number } | null = null
  let cAng = 0, live = false, g74e = 0.5
  const heid = isHeidenhain(code)
  const q: Record<number, number> = {}               // Heidenhain Q parameters
  let heidCycle: 'G200' | 'G201' | null = null
  // Lathe live-tool drilling cycle (G81-G89 with C): modal until G80
  let lfixed = null as { g: number; r: number; z: number; q: number } | null

  // Lathe with a Y axis, or polar interpolation (G12.1 / G112): X and Y (or X and the hypothetical axis) are a flat plane on the
  // face or the outside. They are drawn as radius and C angle round the axis, in small pieces.
  const stripped = code.replace(/\([^)]*\)/g, ' ').toUpperCase()
  const cart = lathe && (/\bY-?[.\d]/.test(stripped) || /\bG(12\.1|112)\b/.test(stripped))
  let polar = null as null | { axis: 'C' | 'Y'; xScale: number } | null     // set between G12.1 / G13.1 or G112 / G113
  const polarUnit = /\(\s*POLAR X IN (RADIUS|DIAMETER)\s*\)/i.exec(code)?.[1]?.toUpperCase()
  const unit = (v: number) => (inch ? v * 25.4 : v)
  const point = (x: number, y: number, z: number): V3 => [x, y, z]
  const toPolar = (q: V3, base: number): [V3, number] => {
    const r = Math.hypot(q[0], q[1])
    return [[r, 0, q[2]], base + (r > 1e-9 ? (Math.atan2(q[1], q[0]) * 180) / Math.PI : 0)]
  }
  const add = (a: V3, b: V3, rapid: boolean, line: number, cycle?: string) => {
    // A turns while the tool cuts (wrapped engraving, slot or contour): drawn as pieces of 5 degrees at most, each from its own start angle
    const turn = Math.abs(angle - angFrom)
    if (!lathe && !rapid && turn > 1e-9) {
      const n = Math.max(1, Math.ceil(turn / 5))
      for (let k = 0; k < n; k++) {
        const f0 = k / n, f1 = (k + 1) / n
        const lerp = (t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
        segs.push({ a: lerp(f0), b: lerp(f1), rapid, tool, line, angle: angFrom + (angle - angFrom) * f1, angle0: angFrom + (angle - angFrom) * f0, ...((cycle ?? formBlock) && { cycle: cycle ?? formBlock }) })
      }
      return
    }
    if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-9) return
    if (cart && (a[1] !== 0 || b[1] !== 0 || a[0] < 0 || b[0] < 0)) {
      const len = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
      const n = Math.max(1, Math.ceil(len / 0.5))
      for (let k = 0; k < n; k++) {
        const q0: V3 = [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, a[2] + (b[2] - a[2]) * k / n]
        const q1: V3 = [a[0] + (b[0] - a[0]) * (k + 1) / n, a[1] + (b[1] - a[1]) * (k + 1) / n, a[2] + (b[2] - a[2]) * (k + 1) / n]
        const [p0] = toPolar(q0, cAng), [p1, ang] = toPolar(q1, cAng)
        segs.push({ a: p0, b: p1, rapid, tool, line, angle: ang, ...(cycle && { cycle }) })
      }
      return
    }
    segs.push({ a, b, rapid, tool, line, angle: lathe ? cAng : angle, ...(cycle && { cycle }) })
    segs.push({ a, b, rapid, tool, line, angle: lathe ? cAng : angle, ...((cycle ?? formBlock) && { cycle: cycle ?? formBlock }) })
  }
  // Where the tool starts is not in the program: the first move only sets the position
  let known = false
  const moveTo = (b: V3, rapid: boolean, line: number, cycle?: string) => {
    if (known) add(p, b, rapid, line, cycle)
    known = true
    p = b
  }

  const arcTo = (end: V3, c: [number, number], cw: boolean, line: number) => {
    // Plane: XY for a mill, X (radius) – Z for a lathe, as the three numbers are laid out
    const [i0, i1] = lathe ? [0, 2] : [0, 1]
    const r = Math.hypot(p[i0] - c[0], p[i1] - c[1])
    const a0 = Math.atan2(p[i1] - c[1], p[i0] - c[0])
    let turn = Math.atan2(end[i1] - c[1], end[i0] - c[0]) - a0
    if (cw) while (turn >= -1e-9) turn -= 2 * Math.PI
    else while (turn <= 1e-9) turn += 2 * Math.PI
    const n = Math.max(2, Math.ceil(Math.abs(turn) / ARC_STEP), Math.ceil(Math.abs(turn) * r / 1.5))
    const third = lathe ? 1 : 2
    for (let k = 1; k <= n; k++) {
      const t = a0 + turn * k / n
      const q: V3 = [0, 0, 0]
      q[i0] = c[0] + r * Math.cos(t); q[i1] = c[1] + r * Math.sin(t)
      q[third] = p[third] + (end[third] - p[third]) * k / n
      moveTo(k === n ? end : q, false, line)
    }
  }

  /** Where a block with these words goes, in machine coordinates (a lathe's X is a diameter) */
  const target = (w: Word[]): V3 => {
    const get = (l: string) => w.find(x => x.letter === l)?.value
    const next: V3 = [...p]
    const set = (k: 0 | 1 | 2, abs: number | undefined, inc: number | undefined, scale: number) => {
      if (abs !== undefined) next[k] = absolute ? unit(abs) * scale : p[k] + unit(abs) * scale
      else if (inc !== undefined) next[k] = p[k] + unit(inc) * scale
    }
    if (lathe) {
      set(0, get('X'), get('U'), polar ? polar.xScale : 0.5); set(2, get('Z'), get('W'), 1)
      if (cart) set(1, get(polar ? polar.axis : 'Y'), undefined, 1)
    }
    else { set(0, get('X'), undefined, 1); set(1, get('Y'), undefined, 1); set(2, get('Z'), undefined, 1) }
    return next
  }

  /** The moves of the blocks from N<first> to N<last>, from where the cycle starts: the profile a lathe cycle follows */
  const profileOf = (first: number, last: number, from: V3): { pts: V3[]; rapidFirst: boolean } | null => {
    const lines = raw.map(l => ({ text: l.toUpperCase() }))
    const start = lines.findIndex(l => new RegExp(`^\\s*N${first}(?!\\d)`).test(l.text))
    const stop = lines.findIndex(l => new RegExp(`^\\s*N${last}(?!\\d)`).test(l.text))
    if (start < 0 || stop < start) return null
    let at: V3 = [...from]
    const pts: V3[] = []
    let mode1 = 0
    for (let k = start; k <= stop; k++) {
      const text = clean(raw[k])
      const w = wordsOf(text)
      const g = w.filter(x => x.letter === 'G').map(x => x.value)
      if (g.includes(0)) mode1 = 0
      if (g.includes(1)) mode1 = 1
      const x = w.find(q => q.letter === 'X')?.value, z = w.find(q => q.letter === 'Z')?.value
      if (x === undefined && z === undefined) continue
      const next: V3 = [...at]
      if (x !== undefined) next[0] = unit(x) / 2
      if (z !== undefined) next[2] = unit(z)
      // A chamfer given by its angle (A135.0): the other coordinate follows from it
      const a = w.find(q => q.letter === 'A')?.value
      if (a !== undefined && (x === undefined) !== (z === undefined)) {
        const t = Math.tan(a * Math.PI / 180)
        if (x !== undefined && Math.abs(t) > 1e-9) next[2] = at[2] + (next[0] - at[0]) / t
        else if (z !== undefined) next[0] = at[0] + (next[2] - at[2]) * t
      }
      at = next
      pts.push(at)
      void mode1
    }
    return pts.length ? { pts, rapidFirst: true } : null
  }

  /** Roughing passes of G71 (cut along Z, step in X) or G72 (cut across, step in Z), as the control makes them */
  const rough = (cycle: { kind: 71 | 72; depth: number; retract: number }, prof: V3[], allowX: number, allowZ: number, line: number) => {
    const cut = cycle.kind === 71 ? 2 : 0, step = cycle.kind === 71 ? 0 : 2
    const allow = step === 0 ? allowX : allowZ
    const S = p
    const levels = prof.map(q => q[step])
    const sgn = Math.min(...levels) < S[step] ? -1 : 1               // towards the profile's far side
    const extreme = sgn < 0 ? Math.min(...levels) : Math.max(...levels)
    const endLevel = extreme - sgn * allow
    const cutSgn = Math.sign(prof[prof.length - 1][cut] - S[cut]) || -1
    const full: V3[] = [S, ...prof]
    let level = S[step]
    for (let guard = 0; guard < 500; guard++) {
      level += sgn * Math.max(cycle.depth, 0.05)
      if ((sgn < 0 && level < endLevel) || (sgn > 0 && level > endLevel)) level = endLevel
      // Along the profile, the first place where it stands in the way at this level
      let stop = prof[prof.length - 1][cut]
      for (let k = 1; k < full.length; k++) {
        const s0 = full[k - 1][step], s1 = full[k][step]
        const block = (v: number) => sgn < 0 ? v + allow >= level : v - allow <= level
        if (block(s1) && !block(s0)) {
          const t = (level - sgn * -allow - s0) / ((s1 - s0) || 1)
          const edge = full[k - 1][cut] + (full[k][cut] - full[k - 1][cut]) * Math.max(0, Math.min(1, t))
          stop = edge
          break
        }
        if (block(s0) && k > 1) { stop = full[k - 1][cut]; break }
      }
      if ((stop - S[cut]) * cutSgn < 0) stop = S[cut]
      const a: V3 = [...S]; a[step] = level
      const b: V3 = [...a]; b[cut] = stop
      const out: V3 = [...b]; out[step] = level - sgn * cycle.retract
      const back: V3 = [...out]; back[cut] = S[cut]
      moveTo(a, true, line, 'rough'); moveTo(b, false, line, 'rough'); moveTo(out, true, line, 'rough'); moveTo(back, true, line, 'rough')
      if (level === endLevel) break
    }
    moveTo(S, true, line, 'rough')
  }

  /** The moves one hole of a drilling cycle makes */
  const drillAt = (x: number, y: number, c: { g: number; r: number; z: number; q: number }, line: number) => {
    const top = initialZ
    const r = c.r
    moveTo([x, y, top], true, line, 'drill')
    moveTo([x, y, r], true, line, 'drill')
    const peck = (c.g === 83 || c.g === 73) && c.q > 0
    if (peck) {
      let depth = r
      while (depth > c.z + 1e-9) {
        depth = Math.max(c.z, depth - c.q)
        moveTo([x, y, depth], false, line, 'drill')
        if (depth > c.z + 1e-9) { moveTo([x, y, c.g === 83 ? r : depth + 1], true, line, 'drill'); if (c.g === 83) moveTo([x, y, depth + 1], true, line, 'drill') }
      }
    } else moveTo([x, y, c.z], false, line, 'drill')
    // A tap reverses out at feed; others rapid
    moveTo([x, y, retractToInitial ? top : r], c.g !== 84, line, 'drill')
  }

  /** A Siemens cycle: CYCLEnn(RTP, RFP, SDIS, DP, ...) at a position */
  const siemens = (c: { name: string; args: number[] }, x: number, y: number, line: number) => {
    const [rtp, rfp, sdis, dp] = c.args
    const dpp = c.args[3]
    if (![rtp, rfp, dpp].every(Number.isFinite)) { note(line, `${c.name}: the arguments could not be read`); return }
    const depth = Number.isFinite(sdis) && Number.isFinite(dp) ? dp : dpp
    const R = rfp + (Number.isFinite(sdis) ? sdis : 0)
    moveTo([x, y, rtp], true, line, 'drill')
    moveTo([x, y, R], true, line, 'drill')
    if (c.name === 'CYCLE83') {
      // CYCLE83(RTP,RFP,SDIS,DP,DPR,FDEP,FDPR,DAM,...): first depth, then DAM less each time
      const first = c.args[5], dam = c.args[7]
      let d = Number.isFinite(first) && first !== 0 ? (first > 0 && first < Math.abs(depth - rfp) ? rfp - first : first) : depth
      if (!Number.isFinite(d) || d < depth) d = depth
      let step = Math.abs(rfp - d)
      let cur = R
      let n = 0
      while (cur > depth + 1e-9 && n++ < 200) {
        cur = Math.max(depth, cur - Math.max(step, 0.5))
        moveTo([x, y, cur], false, line, 'drill')
        if (cur > depth + 1e-9) { moveTo([x, y, R], true, line, 'drill'); moveTo([x, y, cur + 1], true, line, 'drill') }
        step = Math.max(step - (Number.isFinite(dam) ? dam : 0), 1)
      }
    } else moveTo([x, y, depth], false, line, 'drill')
    moveTo([x, y, rtp], c.name !== 'CYCLE84', line, 'drill')
  }

  const words = (l: string) => wordsOf(l.replace(/CR\s*=\s*[-+]?\d*\.?\d+/g, ' ').replace(/\b[A-Z]{2,}\s*=\s*[-+]?\d*\.?\d+/g, ' '))
  const labelOfTool = (n: number, line: number) => {
    if (!tools.some(t => t.n === n)) tools.push({ n, label: lastComment.replace(/^T\d+\s*=\s*/i, '') || `T${n}`, line })
  }

  for (let i = 0; i < raw.length && !ended; i++) {
    const line = i + 1
    const original = raw[i]
    const comment = /^\s*(?:N\d+\s*)?[(;]\s*(.*?)\)?\s*$/.exec(original)
    if (comment && comment[1]) lastComment = comment[1].replace(/\)$/, '')
    if (comment && /^(T-SLOT|DOVETAIL) [XY]\b/i.test(comment[1])) formBlock = 'undercut'
    const text = clean(original)
    if (!text || text === '%' || /^O\d+/.test(text)) continue

    // Siemens cycle call, modal (MCALL) or once
    // (its argument list looks like a comment, so it is read before comments are cut away)
    const mc = /^(MCALL\s+)?(CYCLE\d+)\s*\(([^)]*)\)/.exec(original.replace(/;.*$/, '').replace(/^\s*N\d+\s*/i, '').trim().toUpperCase())
    if (mc) {
      const args = mc[3].split(',').map(s => (s.trim() === '' ? NaN : Number(s.trim().replace(/"/g, ''))))
      const c = { name: mc[2], args }
      if (!['CYCLE81', 'CYCLE82', 'CYCLE83', 'CYCLE84', 'CYCLE85'].includes(c.name)) { note(line, `${c.name} is not simulated`); continue }
      if (mc[1]) mcall = c
      else siemens(c, p[0], p[1], line)
      continue
    }
    if (/^MCALL\b/.test(text)) { mcall = null; continue }

    const w = words(text)
    if (!w.length) continue
    const g = w.filter(x => x.letter === 'G').map(x => x.value)
    const m = w.filter(x => x.letter === 'M').map(x => x.value)
    const has = (l: string) => w.some(x => x.letter === l)
    const get = (l: string) => w.find(x => x.letter === l)?.value

    // Heidenhain ISO: Q parameters, G200 / G201 definitions, M99 calls them. Nothing else is followed.
    if (heid) {
      const qm = /^Q(\d+)\s*=\s*([-+]?\d*\.?\d+)/.exec(text)
      if (qm) { q[Number(qm[1])] = Number(qm[2]); continue }
      if (g.some(x => x === 200 || x === 201)) { heidCycle = g.includes(200) ? 'G200' : 'G201'; continue }
      if (g.some(x => x === 207 || x === 2 || x === 3 || x === 41 || x === 42 || x === 73 || x === 76)) { note(line, 'Heidenhain ISO: only G200 / G201 drilling is simulated; this block (arc, tapping, compensation or other cycle) is not drawn') ; continue }
      if (m.includes(99) && heidCycle && (has('X') || has('Y'))) {
        const t = target(w)
        moveTo([t[0], t[1], p[2]], true, line, 'drill')
        initialZ = p[2]
        const surface = unit(q[203] ?? 0), clear = unit(q[200] ?? 2), depth = unit(q[201] ?? 0)
        drillAt(t[0], t[1], { g: heidCycle === 'G200' && (q[202] ?? Infinity) < Math.abs(depth) ? 83 : 81, r: surface + clear, z: surface + depth, q: unit(q[202] ?? 0) }, line)
        continue
      }
    }

    if (g.includes(10)) { note(line, 'G10 writes offset data: it is not a move, and the offset it sets is not applied to the path shown'); continue }
    // Polar interpolation (Fanuc / Mitsubishi G12.1 ... G13.1, Haas G112 ... G113): the hypothetical axis is zero where it starts
    if (lathe && g.some(x => x === 12.1 || x === 112 || x === 13.1 || x === 113)) {
      if (g.some(x => x === 12.1 || x === 112)) {
        const haas = g.includes(112)
        polar = { axis: haas ? 'Y' : 'C', xScale: (polarUnit ? polarUnit === 'RADIUS' : haas) ? 1 : 0.5 }
        p = [p[0], 0, p[2]]; live = true
        note(line, `${haas ? 'G112' : 'G12.1'}: polar interpolation. X and ${polar.axis} are read as a flat plane (X ${polar.xScale === 1 ? 'radius' : 'diameter'}), drawn as radius and C angle round the axis`)
      } else if (polar) {
        const [pp, ang] = toPolar(p, cAng)
        p = pp; cAng = ang; polar = null
      }
      continue
    }
    if (lathe && has('C') && !(polar && polar.axis === 'C')) { cAng = get('C')!; live = true }
    if (lathe && cart && has('Y')) live = true
    // G50 X Z (Fanuc system A) / G92 X Y Z: the control is told where the tool is; nothing moves
    if ((g.includes(50) && lathe) || g.includes(92)) {
      if (has('X') || has('Z') || has('U') || has('W') || has('Y')) {
        note(line, `G${g.includes(50) ? 50 : 92} with axis words sets the coordinate system (no move): the path before and after it is drawn in the program's own coordinates`)
        const t = target(w); p = t; known = true
      }
      continue
    }
    if (g.includes(20)) inch = true
    if (g.includes(21) || g.includes(71)) inch = false
    if (g.includes(90)) absolute = true
    if (g.includes(91)) absolute = false
    if (m.some(x => x === 30 || x === 2)) ended = true
    if (m.some(x => x === 3 || x === 4)) spindle = true
    if (m.includes(5)) spindle = false
    void spindle
    if (has('F')) feedSet = true
    if (/^G7[01]\b/.test(text) || g.some(x => [28, 30, 53, 92, 50, 54, 55, 56, 57, 58, 59, 94, 95, 96, 97, 98, 99].includes(x))) {
      if (g.includes(98)) retractToInitial = true
      if (g.includes(99) && !lathe) retractToInitial = false
      if (g.some(x => x === 28 || x === 30)) continue    // to the home position: not drawn
    }
    if (g.some(x => x === 41 || x === 42)) note(line, 'Cutter / nose compensation (G41 / G42) is not simulated: the path shown is the programmed one')

    // Tool: "T0101", "T1 M06", "T02 M06"
    const tw = w.find(x => x.letter === 'T')
    if (tw && (lathe || m.includes(6) || /^T\d+$/.test(text) || true)) {
      if (formBlock === 'undercut') formBlock = ''
      tool = tw.value
      labelOfTool(tool, line)
    }
    angFrom = angle
    if (has('A') && !lathe && !g.some(x => x === 71 || x === 72)) angle = get('A')!

    // Lathe cycles
    if (lathe && (g.includes(71) || g.includes(72))) {
      const kind = g.includes(71) ? 71 : 72
      if (has('P') && has('Q')) {
        const prof = profileOf(get('P')!, get('Q')!, p)
        if (!prof) { note(line, `G${kind}: the profile blocks N${get('P')} to N${get('Q')} were not found`); continue }
        const allowX = Math.abs(get('U') ?? 0) / 2, allowZ = Math.abs(get('W') ?? 0)
        // Fanuc: depth and retract from the first line; Haas one block: D is the depth, no retract
        const cyc = has('D') ? { kind: kind as 71 | 72, depth: unit(get('D')!), retract: 0.5 } : roughing ?? { kind: kind as 71 | 72, depth: 1, retract: 0.5 }
        rough({ ...cyc, kind: kind as 71 | 72 }, prof.pts, allowX, allowZ, line)
        // The control carries on after the profile's last block
        const stopAt = raw.findIndex((l, k) => k > i && new RegExp(`^\\s*N${get('Q')}(?!\\d)`).test(l.toUpperCase()))
        if (stopAt > i) i = stopAt
      } else roughing = { kind: kind as 71 | 72, depth: unit(get('U') ?? get('W') ?? get('D') ?? 1), retract: unit(get('R') ?? 0.5) }
      continue
    }
    if (lathe && g.includes(70) && has('P') && has('Q')) {
      const prof = profileOf(get('P')!, get('Q')!, p)
      if (!prof) { note(line, `G70: the profile blocks were not found`); continue }
      const start = p
      moveTo(prof.pts[0], true, line, 'finish')
      for (const q of prof.pts.slice(1)) moveTo(q, false, line, 'finish')
      moveTo(start, true, line, 'finish')
      continue
    }
    if (lathe && g.includes(76)) {
      if (has('X') && has('Z')) {
        // One line at the thread's depth along its length; the tool comes back to where it started
        const end = target(w), start: V3 = [...p]
        moveTo([end[0], 0, start[2]], true, line, 'thread')
        moveTo([end[0], 0, end[2]], false, line, 'thread')
        moveTo([start[0], 0, end[2]], true, line, 'thread')
        moveTo(start, true, line, 'thread')
      }
      continue
    }
    if (lathe && g.includes(74)) {
      // Peck drilling along Z: "G74 R<back off>" then "G74 Z<end> Q<peck, 0.001 mm if no point> F" (Haas: K = peck in mm)
      if (!has('Z') && !has('W') && !has('X')) { if (has('R')) g74e = unit(get('R')!); continue }
      const end = target(w), start: V3 = [...p]
      const qm = /Q\s*(-?\d+\.?\d*)/.exec(text)?.[1]
      const peck = has('K') ? unit(get('K')!) : qm === undefined ? 0 : qm.includes('.') ? unit(Number(qm)) : unit(Number(qm)) / 1000
      if (has('X') && Math.abs(end[0] - start[0]) > 1e-6) { note(line, 'G74 with X is drawn as one straight cut (its X pecking is not followed)'); moveTo(end, false, line, 'groove'); moveTo(start, true, line, 'groove'); continue }
      const dir = Math.sign(end[2] - start[2]) || -1
      let z = start[2]
      for (let guard = 0; guard < 500 && (end[2] - z) * dir > 1e-9; guard++) {
        z = (end[2] - z) * dir > peck && peck > 0 ? z + dir * peck : end[2]
        moveTo([start[0], 0, z], false, line, 'drill')
        if ((end[2] - z) * dir > 1e-9) moveTo([start[0], 0, z - dir * g74e], true, line, 'drill')
      }
      moveTo(start, true, line, 'drill')
      continue
    }
    // Live tool drilling cycles on a lathe (G81-G89 with the C axis): front = along Z (G81-G85), side = along X (G86-G89)
    if (lathe && g.some(x => x >= 80 && x <= 89)) {
      const cy = g.find(x => x >= 80 && x <= 89)!
      if (cy === 80) { lfixed = null; continue }
      const side = cy >= 86
      const prev = lfixed
      const zz = side ? (has('X') ? get('X')! / 2 : prev?.z) : (has('Z') ? get('Z')! : prev?.z)
      const qm = /Q\s*(-?\d+\.?\d*)/.exec(text)?.[1]
      lfixed = { g: cy, r: has('R') ? unit(get('R')!) : prev?.r ?? (side ? p[0] : p[2]), z: zz === undefined ? (side ? p[0] : p[2]) : unit(zz), q: qm === undefined ? prev?.q ?? 0 : unit(Number(qm)) / (qm.includes('.') ? 1 : 1000) }
      note(line, `G${cy} on a lathe is read as the live tool drilling cycle (${side ? 'side, along X' : 'front, along Z'}), hole at the C angle (Haas form G83 X C Q R Z F is written by our generator when asked)`)
      if (!side && has('X')) p = [unit(get('X')!) / 2, p[1], p[2]]
      const c = lfixed, here: V3 = [...p]
      const at = (v: number): V3 => (side ? [v, 0, here[2]] : [here[0], 0, v])
      const top = side ? here[0] : here[2]
      moveTo(at(c.r), true, line, 'drill')
      const dir = Math.sign(c.z - c.r) || -1
      let d = c.r
      for (let guard = 0; guard < 500 && (c.z - d) * dir > 1e-9; guard++) {
        d = c.q > 0 && (c.z - d) * dir > c.q ? d + dir * c.q : c.z
        moveTo(at(d), false, line, 'drill')
        if ((c.z - d) * dir > 1e-9) moveTo(at(c.g === 83 || c.g === 87 ? c.r : d - dir), true, line, 'drill')
      }
      moveTo(at(top), true, line, 'drill')
      continue
    }
    if (lathe && g.includes(75)) {
      if (has('X')) {
        const end = target(w)
        const here: V3 = [...p]
        moveTo([end[0], 0, p[2]], false, line, 'groove')
        moveTo(here, true, line, 'groove')
        if (has('Z') && Math.abs(end[2] - p[2]) > 1e-6) {
          moveTo([p[0], 0, end[2]], true, line, 'groove')
          moveTo([end[0], 0, end[2]], false, line, 'groove')
          moveTo([p[0], 0, end[2]], true, line, 'groove')
          moveTo(here, true, line, 'groove')
        }
      }
      continue
    }

    // Fanuc canned cycles
    const cyc = g.find(x => [73, 74, 76, 80, 81, 82, 83, 84, 85, 86, 89].includes(x) && !lathe)
    if (cyc !== undefined) {
      if (cyc === 80) fixed = null
      else {
        const prev = fixed
        initialZ = p[2]
        fixed = {
          g: cyc, r: has('R') ? unit(get('R')!) : prev?.r ?? p[2], z: has('Z') ? unit(get('Z')!) : prev?.z ?? p[2],
          q: has('Q') ? unit(get('Q')!) : prev?.q ?? 0,
        }
        if (g.includes(98)) retractToInitial = true
        if (g.includes(99)) retractToInitial = false
        if (has('X') || has('Y')) {
          const t = target(w)
          drillAt(t[0], t[1], fixed, line)
        }
      }
      continue
    }
    if (fixed && !g.some(x => [0, 1, 2, 3].includes(x)) && (has('X') || has('Y'))) {
      const t = target(w)
      drillAt(t[0], t[1], fixed, line)
      continue
    }
    if (mcall && !g.some(x => [1, 2, 3].includes(x)) && (has('X') || has('Y')) && !has('Z')) {
      const t = target(w)
      moveTo([t[0], t[1], p[2]], true, line, 'drill')
      siemens(mcall, t[0], t[1], line)
      continue
    }

    // Plain moves
    for (const x of g) if ([0, 1, 2, 3].includes(x)) group = x
    if (!(has('X') || has('Y') || has('Z') || has('U') || has('W') || has('A') || (polar?.axis === 'C' && has('C')))) continue
    const end = target(w)
    if (group === 1 && !feedSet) note(line, 'A cutting move is made before any feed (F) is set')
    if (group === 0 || (group === 1 && false)) moveTo(end, true, line)
    else if (group === 1) moveTo(end, false, line)
    else {
      // Arc: centre from I / J / K (relative to the start), or from a radius
      const [ci, cj] = lathe ? [get('K'), get('I')] : [get('I'), get('J')]
      const cr = w.length ? /CR\s*=\s*(-?\d*\.?\d+)/.exec(text)?.[1] : undefined
      const radius = cr !== undefined ? Number(cr) : get('R')
      let c: [number, number] | null = null
      const [i0, i1] = lathe ? [0, 2] : [0, 1]
      if (ci !== undefined || cj !== undefined) {
        // On a lathe I is a radius (the diameter programmed) and K along Z
        const di = lathe ? unit(cj ?? 0) : unit(ci ?? 0), dj = lathe ? unit(ci ?? 0) : unit(cj ?? 0)
        c = [p[i0] + di, p[i1] + dj]
      } else if (radius !== undefined) {
        const mx = (p[i0] + end[i0]) / 2, my = (p[i1] + end[i1]) / 2
        const dx = end[i0] - p[i0], dy = end[i1] - p[i1], d = Math.hypot(dx, dy)
        const h = Math.sqrt(Math.max(0, radius * radius - d * d / 4))
        // To the left of the chord for a counter clockwise arc with a positive radius, to the right for a clockwise one
        const side = (group === 3 ? 1 : -1) * (radius > 0 ? 1 : -1)
        c = d ? [mx - side * h * dy / d, my + side * h * dx / d] : [mx, my]
      }
      if (!c) { note(line, 'An arc without a centre or radius is drawn as a line'); moveTo(end, false, line) }
      else arcTo(end, c, group === 2, line)
    }
  }
  if (!ended) note(raw.length, 'The program has no end (M30 / M02)')
  if (code !== codeIn) note(1, 'B axis wrap: the part lies along Y. It is shown the way an A wrap is, with the part axis drawn as X.')
  if (segs.some(s => s.cycle === 'undercut')) note(1, 'T-slot / dovetail: the undercut is not in the finished model, so the moves of the slot cutter are drawn but not checked against it. The throat and the way in are checked by the program maker.')
  if (live) note(1, 'Live tool (C axis) moves: shown at their C angle round the axis, with C zero and direction as in the live tool settings (zero, not reversed). The live tool itself is drawn as a point, and the machine builder\'s M-codes are not read.')
  if (heid) note(1, 'Heidenhain ISO: only G200 / G201 drilling called with M99 is drawn. Anything else is not simulated.')
  return { segs, tools, notes, mode, lines: raw.length, zero: zeroFromCode(code), stockLength: /\(STOCK DIA\s+[\d.]+\s*-\s*LENGTH\s+([\d.]+)\)/i.exec(code)?.[1] ? Number(/\(STOCK DIA\s+[\d.]+\s*-\s*LENGTH\s+([\d.]+)\)/i.exec(code)![1]) : null, live, heidenhain: heid, wrap: wrapHead ? { dia: Number(wrapHead[1]), depth: Number(wrapHead[2]) } : null }
}

/** The extent of a path along each machine axis */
export function extents(segs: Seg[]) {
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity]
  for (const s of segs) for (const q of [s.a, s.b]) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]) }
  return { lo, hi }
}

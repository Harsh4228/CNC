// Checks a made milling program against a machine of the company's machine library, and prices its time.
// Pure: it reads the program text this module wrote (Fanuc text, or Siemens plain moves) and the machine's numbers.
//  - Travel: every X Y Z the program reaches, from the work zero, must stay inside the machine's travel. The machine
//    position of the work offset (what the control's machine position screen shows when the tool stands at work zero)
//    has to be typed in; without it the travel is NOT checked, and the answer says so.
//  - Speed, feed, tool pockets and rotary axes against the machine's limits.
// What it does not read is counted and told, never guessed: Siemens CYCLE calls, incremental moves (G91), macro lines,
// and the swing of an arc between its end points (only end points are tested).
import { round3 } from './features'

export interface MachineSpec {
  name: string
  travelX: number; travelY: number; travelZ: number
  /** NEGATIVE: the machine position runs from 0 (home) to minus the travel; POSITIVE: from 0 to plus the travel */
  coordSign: 'NEGATIVE' | 'POSITIVE'
  maxRpm: number; maxFeed: number; rapidRate: number; toolChangeSec: number
  toolPockets: number
  rotary: 'NONE' | 'A' | 'B' | 'AB'
}
/** Machine position of the work offset's origin (X0 Y0 Z0 of the program), as the control shows it, in mm */
export interface WorkZeroAt { x: number; y: number; z: number }

export type FindingLevel = 'refuse' | 'warn' | 'note'
export interface CheckFinding { level: FindingLevel; text: string; line?: number }
export interface MachineCheck {
  /** No refusal: the program is inside every limit that could be checked */
  ok: boolean
  /** False when the work zero's machine position was not given: the travel was not checked */
  travelChecked: boolean
  findings: CheckFinding[]
  /** Highest and lowest value the program reaches on each axis, from work zero (mm); null when it never moves on that axis */
  reach: { x: [number, number] | null; y: [number, number] | null; z: [number, number] | null }
  tools: number[]
  /** Lines this check could not follow */
  unread: number
}

/** Marker comments that the probing insert writes around the shop's own macro lines: not program moves */
export const PROBING_START = 'PROBING START'
export const PROBING_END = 'PROBING END'

const fmt = (n: number) => String(round3(n))
const stripComments = (line: string) => line.replace(/\([^)]*\)/g, ' ').replace(/;.*$/, '')
const wordsOf = (clean: string) => [...clean.matchAll(/([A-Z])\s*(-?\d*\.?\d+|-?\d+\.)/g)].map(m => [m[1], Number(m[2])] as const)

type Ext = { min: number; minLine: number; max: number; maxLine: number }
const widen = (e: Ext | undefined, v: number, line: number): Ext =>
  !e ? { min: v, minLine: line, max: v, maxLine: line } : { min: v < e.min ? v : e.min, minLine: v < e.min ? line : e.minLine, max: v > e.max ? v : e.max, maxLine: v > e.max ? line : e.maxLine }

/** The machine position of the work zero is needed for the travel; `zero` null = not given */
export function checkProgram(code: string, m: MachineSpec, zero: WorkZeroAt | null): MachineCheck {
  const findings: CheckFinding[] = []
  const ext: Partial<Record<'X' | 'Y' | 'Z', Ext>> = {}
  const tools = new Set<number>()
  let abs = true, incremental = 0, unread = 0, pendingT: number | null = null
  let cycle = false, perRev = false, css = false, inProbe = false
  let rpmMax = null as { v: number; line: number } | null, feedMax = null as { v: number; line: number } | null
  const offsets = new Set<string>()
  const rotaryAxes = new Map<string, number>()
  let g91Line = 0, fixedZero = 0

  code.split('\n').forEach((raw, i) => {
    const line = i + 1
    if (raw.includes(PROBING_START)) { inProbe = true; return }
    if (raw.includes(PROBING_END)) { inProbe = false; return }
    if (inProbe) return
    const clean = stripComments(raw).toUpperCase()
    if (!clean.trim()) return
    if (/^\s*(CYCLE\d+|MCALL|POCKET\d|SLOT\d|CYCLE\d+\()/.test(clean)) { unread++; return }
    if (/#|\[|G65\b|G66\b|M98\b|M198\b|=/.test(clean)) { unread++; return }
    const w = wordsOf(clean)
    if (!w.length) return
    const get = (k: string) => w.find(([l]) => l === k)?.[1]
    const gs = w.filter(([l]) => l === 'G').map(([, v]) => v)
    const ms = w.filter(([l]) => l === 'M').map(([, v]) => v)

    for (const g of gs) if (g >= 54 && g <= 59) offsets.add(`G${g}`)
    if (/G5[4-9]\.\d/.test(clean) || /G154|G54\.1/.test(clean)) offsets.add('extra work offset')

    // Tool, speed, feed words
    const t = get('T')
    if (t !== undefined) pendingT = t
    if (ms.includes(6) && pendingT !== null) { tools.add(pendingT); pendingT = null }
    if (gs.includes(96)) css = true
    if (gs.includes(97)) css = false
    if (gs.includes(95)) perRev = true
    if (gs.includes(94)) perRev = false
    const s = get('S')
    if (s !== undefined && !css && (!rpmMax || s > rpmMax.v)) rpmMax = { v: s, line }
    const f = get('F')
    if (f !== undefined && !perRev && (!feedMax || f > feedMax.v)) feedMax = { v: f, line }
    for (const a of ['A', 'B']) if (get(a) !== undefined && !rotaryAxes.has(a)) rotaryAxes.set(a, line)

    // Positions
    if (gs.includes(53) || gs.includes(28) || gs.includes(30)) { if (gs.includes(91)) abs = true; return }
    if (gs.includes(92) || gs.includes(10)) { fixedZero = fixedZero || line; return }
    if (gs.includes(91)) { abs = false; g91Line = g91Line || line }
    if (gs.includes(90)) abs = true
    if (gs.includes(80)) cycle = false
    if (gs.some(g => g === 73 || g === 74 || g === 76 || (g >= 81 && g <= 89))) cycle = true
    const moves = gs.some(g => g >= 0 && g <= 3) || cycle || get('X') !== undefined || get('Y') !== undefined || get('Z') !== undefined
    if (!moves) return
    if (!abs) { if (get('X') !== undefined || get('Y') !== undefined || get('Z') !== undefined) incremental++; return }
    for (const k of ['X', 'Y', 'Z'] as const) {
      const v = get(k)
      if (v !== undefined) ext[k] = widen(ext[k], v, line)
    }
    if (cycle) { const r = get('R'); if (r !== undefined) ext.Z = widen(ext.Z, r, line) }
  })

  const reach = (k: 'X' | 'Y' | 'Z'): [number, number] | null => (ext[k] ? [round3(ext[k]!.min), round3(ext[k]!.max)] : null)
  const out: MachineCheck = { ok: true, travelChecked: false, findings, reach: { x: reach('X'), y: reach('Y'), z: reach('Z') }, tools: [...tools].sort((a, b) => a - b), unread: unread + incremental }

  // Travel
  if (!zero) {
    findings.push({ level: 'refuse', text: `The travel was not checked: the machine position of the work offset is needed. Move the tool to work zero on ${m.name}, read X, Y and Z on the machine position screen, and type them in.` })
  } else {
    out.travelChecked = true
    const axes = [['X', m.travelX, zero.x], ['Y', m.travelY, zero.y], ['Z', m.travelZ, zero.z]] as const
    for (const [k, travel, z0] of axes) {
      const e = ext[k]
      if (!e) continue
      // Machine position = zero + work position; it must be inside the travel
      const lo = m.coordSign === 'NEGATIVE' ? -travel : 0
      const hi = m.coordSign === 'NEGATIVE' ? 0 : travel
      const workLo = lo - z0, workHi = hi - z0
      if (e.max > workHi + 1e-6) findings.push({ level: 'refuse', line: e.maxLine, text: `${k} goes to ${fmt(e.max)} from work zero (line ${e.maxLine}), which is ${fmt(e.max - workHi)} mm past the end of ${m.name}'s ${k} travel on the plus side. Move the part or the work zero, or use a bigger machine.` })
      if (e.min < workLo - 1e-6) findings.push({ level: 'refuse', line: e.minLine, text: `${k} goes to ${fmt(e.min)} from work zero (line ${e.minLine}), which is ${fmt(workLo - e.min)} mm past the end of ${m.name}'s ${k} travel on the minus side. Move the part or the work zero, or use a bigger machine.` })
    }
    if (m.coordSign === 'NEGATIVE' && (zero.x > 0 || zero.y > 0 || zero.z > 0)) findings.push({ level: 'warn', text: 'A work zero position above 0 on a machine whose position runs from 0 to minus: check the signs you typed.' })
    if (m.coordSign === 'POSITIVE' && (zero.x < 0 || zero.y < 0 || zero.z < 0)) findings.push({ level: 'warn', text: 'A negative work zero position on a machine whose position runs from 0 to plus: check the signs you typed.' })
  }
  if (offsets.size > 1) findings.push({ level: 'warn', text: `The program uses several work offsets (${[...offsets].join(', ')}); the travel is checked against the one work zero you typed, so check each offset's own position.` })
  if (fixedZero) findings.push({ level: 'warn', text: `Line ${fixedZero} sets a coordinate system (G92 / G10): moves after it are measured from a different zero than the one checked.` })

  // Speed and feed
  if (rpmMax && rpmMax.v > m.maxRpm) findings.push({ level: 'refuse', line: rpmMax.line, text: `The program asks for S${fmt(rpmMax.v)} (line ${rpmMax.line}) but ${m.name} turns at most ${m.maxRpm} rpm. Lower the speed.` })
  if (feedMax && feedMax.v > m.maxFeed) findings.push({ level: 'refuse', line: feedMax.line, text: `The program asks for F${fmt(feedMax.v)} (line ${feedMax.line}) but ${m.name} cuts at most ${m.maxFeed} mm/min. Lower the feed.` })

  // Tool pockets
  const biggest = Math.max(0, ...tools)
  if (tools.size > m.toolPockets) findings.push({ level: 'refuse', text: `The program uses ${tools.size} different tools but ${m.name} has ${m.toolPockets} tool pockets. Cut the job in two programs or use fewer tools.` })
  if (biggest > m.toolPockets) findings.push({ level: 'warn', text: `The highest tool number is T${biggest} but the magazine has ${m.toolPockets} pockets. That is fine only if your machine takes tool numbers above the pocket count (random magazine); check.` })

  // Rotary axes
  for (const [axis, line] of rotaryAxes) {
    if (!m.rotary.includes(axis)) findings.push({ level: 'refuse', line, text: `The program moves the ${axis} axis (line ${line}) but ${m.name} has no ${axis} rotary axis in its machine record.` })
  }

  if (incremental) findings.push({ level: 'warn', text: `${incremental} move(s) in incremental mode (G91, from line ${g91Line}) were not followed, so the travel check does not cover them.` })
  if (unread && unread !== incremental) findings.push({ level: 'note', text: `${unread - incremental} line(s) (cycle calls, macro lines) were not read by this check.` })
  if (ext.X || ext.Y || ext.Z) findings.push({ level: 'note', text: 'Only the end points of arcs are tested, not how far an arc swings out between them.' })
  out.ok = !findings.some(f => f.level === 'refuse')
  return out
}

export interface CostLine {
  cutMin: number; rapidMin: number; changeMin: number; dwellMin: number; totalMin: number
  /** ₹ per machine hour, or null when no rate is set */
  ratePerHour: number | null
  /** ₹ for the whole program, or null when there is no rate */
  cost: number | null
  /** Plain words: where the rate comes from, or what to set so there is one */
  rateText: string
}

/** Cutting + rapid + tool change (+ dwell) minutes times the machine's hour rate. No rate: no price, and it says so. */
export function programCost(t: { cutMin: number; rapidMin: number; changeMin: number; dwellMin: number; totalMin: number }, machineName: string, ratePerHour: number | null, why?: string): CostLine {
  const has = ratePerHour !== null && ratePerHour > 0
  return {
    cutMin: t.cutMin, rapidMin: t.rapidMin, changeMin: t.changeMin, dwellMin: t.dwellMin, totalMin: t.totalMin,
    ratePerHour: has ? ratePerHour : null,
    cost: has ? Math.round(t.totalMin * (ratePerHour! / 60) * 100) / 100 : null,
    rateText: has ? `Rate Rs ${ratePerHour}/hour for ${machineName}, from Machine rates (machine costs and the shop costs share).`
      : (why ?? `No machine hour rate is set for ${machineName}, so no cost is shown. Choose its machine type on the machine, and set the rate under Machine rates.`),
  }
}

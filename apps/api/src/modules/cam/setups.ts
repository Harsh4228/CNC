// Tombstone, pallet and fixture-plate setups (VMC): several parts or faces fixed at once, each with its OWN work offset, and
// ONE program that runs the positions in order. Pure functions: positions in, text and findings out. The program of each
// position is the one the generators already made (Fanuc or Siemens text); this file only
//   - gives it the position's work offset (G54-G59, rewritten in every place the generator wrote one),
//   - strips its start and end, and joins the positions with a safe move between them,
//   - checks each position against the machine from ITS OWN work zero (machineCheck.ts), and checks the layout.
// Refused in words, never guessed: G54.1 Pxx / G154 Pxx (no primary source for them is in this project, so six positions at
// most), a position whose program already sets a coordinate system (G92 / G10), a rotary index on a machine without that
// axis, and a one-program setup for controls other than Fanuc and Siemens text.
import { type CheckFinding, type MachineSpec, checkProgram } from './machineCheck'
import { round3 } from './features'
import { readCodeTime } from './codeTime'

export const WORK_OFFSETS = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59'] as const
export type WorkOffsetWord = (typeof WORK_OFFSETS)[number]
export const SETUP_KINDS = ['TOMBSTONE', 'PALLET', 'FIXTURE'] as const
export type SetupKind = (typeof SETUP_KINDS)[number]

export interface SetupPos {
  id: string
  positionNo: number
  label: string
  workOffset: string
  /** Machine position of the work zero; null = not typed in */
  zero: { x: number; y: number; z: number } | null
  rotaryAxis: 'A' | 'B' | null
  rotaryAngle: number | null
}

export class SetupError extends Error {}

const WORDS_FOR_MORE = 'G54.1 Pxx (G154 Pxx on some controls) is not written by this program: no primary manual for it has been read here. A setup holds at most six positions, one for each of G54 to G59. Split the rest into a second setup.'

const fmt = (n: number) => String(round3(n))
/** Fanuc writes an axis position with a decimal point */
const angleWord = (axis: string, a: number, fanuc: boolean) => `${axis}${fanuc && Number.isInteger(round3(a)) ? `${round3(a)}.` : fmt(a)}`

/** Findings about the layout itself (before any code): offsets, count, rotary axes, missing zeros */
export function checkLayout(positions: SetupPos[], machine: MachineSpec | null): CheckFinding[] {
  const out: CheckFinding[] = []
  if (!positions.length) { out.push({ level: 'refuse', text: 'This setup has no position yet. Add at least one.' }); return out }
  if (positions.length > WORK_OFFSETS.length) out.push({ level: 'refuse', text: `${positions.length} positions: ${WORDS_FOR_MORE}` })
  const seen = new Map<string, SetupPos>()
  for (const p of positions) {
    if (!(WORK_OFFSETS as readonly string[]).includes(p.workOffset)) out.push({ level: 'refuse', text: `Position ${p.positionNo} (${p.label}) uses "${p.workOffset}". Only G54 to G59 are written.` })
    const dup = seen.get(p.workOffset)
    if (dup) out.push({ level: 'refuse', text: `Positions ${dup.positionNo} (${dup.label}) and ${p.positionNo} (${p.label}) both use ${p.workOffset}. Each position needs its own work offset, or the second would cut where the first one is.` })
    else seen.set(p.workOffset, p)
    if (p.rotaryAxis && p.rotaryAngle === null) out.push({ level: 'refuse', text: `Position ${p.positionNo} (${p.label}) names the ${p.rotaryAxis} axis but has no angle.` })
    if (!p.rotaryAxis && p.rotaryAngle !== null) out.push({ level: 'refuse', text: `Position ${p.positionNo} (${p.label}) has an angle but no rotary axis. Choose the axis.` })
    if (p.rotaryAxis && machine && !machine.rotary.includes(p.rotaryAxis)) out.push({ level: 'refuse', text: `Position ${p.positionNo} (${p.label}) turns the ${p.rotaryAxis} axis but ${machine.name} has no ${p.rotaryAxis} rotary axis in the machine library.` })
    if (!p.zero) out.push({ level: 'warn', text: `Position ${p.positionNo} (${p.label}) has no machine position of its work zero, so its travel is not checked.` })
  }
  for (let i = 0; i < positions.length; i++) for (let j = i + 1; j < positions.length; j++) {
    const a = positions[i], b = positions[j]
    if (a.zero && b.zero && a.rotaryAxis === b.rotaryAxis && (a.rotaryAngle ?? 0) === (b.rotaryAngle ?? 0)
      && Math.hypot(a.zero.x - b.zero.x, a.zero.y - b.zero.y, a.zero.z - b.zero.z) < 0.01) {
      out.push({ level: 'refuse', text: `Positions ${a.positionNo} (${a.label}) and ${b.positionNo} (${b.label}) have the same work zero at the same angle, so they are one place on the fixture. Check the numbers.` })
    }
  }
  if (!machine) out.push({ level: 'note', text: 'No machine is chosen, so no travel, tool pocket or rotary axis is checked.' })
  if (positions.some(p => p.rotaryAxis)) out.push({ level: 'note', text: 'Each work offset must be measured with the table already turned to that position\'s angle. The program turns the table, it does not shift the offset for you.' })
  return out
}

const HEAD = /^(\(|; )T\d+ = /
/** The cutting part of one generated program, with the position's work offset in every place the generator put one */
export function positionBody(code: string, pos: Pick<SetupPos, 'workOffset' | 'positionNo' | 'label'>): string[] {
  const at = `Position ${pos.positionNo} (${pos.label})`
  const lines = code.split('\n').map(l => l.replace(/\r$/, ''))
  const text = lines.map(l => l.replace(/\([^)]*\)/g, ' ').replace(/;.*$/, '').toUpperCase()).join('\n')
  if (/\bG5[4-9]\.\d|\bG154\b|\bG54\.1\b/.test(text)) throw new SetupError(`${at}: its program uses G54.1 Pxx / G154 Pxx. ${WORDS_FOR_MORE}`)
  if (/\bG92\b|\bG10\b/.test(text)) throw new SetupError(`${at}: its program sets a coordinate system itself (G92 or G10). On a setup with several positions that would move every position after it. Remove that line, or run the program alone.`)
  const first = lines.findIndex(l => HEAD.test(l))
  if (first < 0) throw new SetupError(`${at}: its program has no tool in it (no "T1 = ..." line), so there is nothing to run at this position.`)
  let end = -1
  lines.forEach((l, i) => { if (/^\s*M(30|0?2)\b/.test(l)) end = i })
  const body = lines.slice(first, end < 0 ? lines.length : end).filter(l => l.trim() !== '%')
  if (!body.some(l => /\bG5[4-9]\b/.test(l.replace(/\([^)]*\)/g, '').replace(/;.*$/, '')))) throw new SetupError(`${at}: its program has no work offset line (G54 to G59), so the position's offset cannot be put in. Make the program again from the CAM steps.`)
  // Only outside comments
  return body.map((l) => {
    const cut = l.search(/[(;]/)
    const code0 = cut < 0 ? l : l.slice(0, cut)
    return code0.replace(/\bG5[4-9]\b/g, pos.workOffset) + (cut < 0 ? '' : l.slice(cut))
  })
}

export interface PositionResult {
  id: string
  positionNo: number
  label: string
  workOffset: string
  lines: number
  tools: number[]
  findings: CheckFinding[]
  ok: boolean
  travelChecked: boolean
  reach: { x: [number, number] | null; y: [number, number] | null; z: [number, number] | null }
  minutes: number
}
export interface SetupProgram {
  /** Empty when the layout is refused */
  code: string
  ok: boolean
  findings: CheckFinding[]
  positions: PositionResult[]
  tools: number[]
  totalMin: number
  /** Plain-words lines for the setup sheet */
  sheet: string[]
}

export interface BuildInput {
  name: string
  dialect: string
  programNo: number
  positions: SetupPos[]
  /** The generated program for each position, by position id */
  programs: Record<string, string>
  machine: MachineSpec | null
  safeZ: number
}

/** One program for all positions, in the order of `positionNo` */
export function buildSetupProgram(input: BuildInput): SetupProgram {
  const positions = [...input.positions].sort((a, b) => a.positionNo - b.positionNo)
  const layout = checkLayout(positions, input.machine)
  const empty: SetupProgram = { code: '', ok: false, findings: layout, positions: [], tools: [], totalMin: 0, sheet: [] }
  if (layout.some(f => f.level === 'refuse')) return empty
  const fanuc = input.dialect === 'FANUC', siemens = input.dialect === 'SIEMENS'
  if (!fanuc && !siemens) {
    return { ...empty, findings: [...layout, { level: 'refuse', text: `One program for all positions is written for Fanuc and Siemens text only. For ${input.dialect.replace('_', ' ')}, download each position's program from the Code step and run them one after the other; the position list and the checks above still apply.` }] }
  }
  if (siemens && positions.some(p => p.rotaryAxis)) {
    return { ...empty, findings: [...layout, { level: 'refuse', text: 'Turning the rotary axis inside the program is written for Fanuc only: the Siemens words for it were not confirmed. Make one program for each angle, or choose the Fanuc dialect.' }] }
  }
  const note = (t: string) => fanuc ? `(${t.replace(/[()]/g, ' ')})` : `; ${t}`
  const clean = input.name.replace(/[^A-Za-z0-9 ._-]/g, ' ').slice(0, 40).toUpperCase()
  const code: string[] = fanuc
    ? ['%', `O${String(input.programNo).padStart(4, '0')} (${clean} - ${positions.length} POSITIONS)`, 'G21 G17 G40 G49 G80 G90 G94']
    : [`; ${clean} - ${positions.length} POSITIONS`, 'G71 G17 G40 G90 G94']
  const results: PositionResult[] = []
  const findings: CheckFinding[] = [...layout]
  const allTools = new Set<number>()
  let totalMin = 0

  for (const [i, p] of positions.entries()) {
    const text = input.programs[p.id]
    if (!text) throw new SetupError(`Position ${p.positionNo} (${p.label}) has no program. Choose the program that runs at this position.`)
    const body = positionBody(text, p)
    code.push(note(`POSITION ${p.positionNo} OF ${positions.length} - ${p.label.toUpperCase()} - ${p.workOffset}${p.rotaryAxis ? ` - ${p.rotaryAxis}${fmt(p.rotaryAngle!)}` : ''}`))
    if (i > 0 || p.rotaryAxis) {
      code.push(note('SAFE MOVE: Z TO HOME BEFORE THE NEXT POSITION'))
      if (fanuc) code.push('G91 G28 Z0.', 'G90')
    }
    if (p.rotaryAxis) code.push(`G00 ${angleWord(p.rotaryAxis, p.rotaryAngle!, fanuc)}`)
    code.push(...body)

    const own = [fanuc ? 'G21 G17 G40 G49 G80 G90 G94' : 'G71 G17 G40 G90 G94', ...(p.rotaryAxis ? [`G00 ${angleWord(p.rotaryAxis, p.rotaryAngle!, fanuc)}`] : []), ...body].join('\n')
    const check = input.machine ? checkProgram(own, input.machine, p.zero) : null
    const time = input.machine ? readCodeTime(own, input.safeZ, { maxFeed: input.machine.maxFeed, rapidRate: input.machine.rapidRate, toolChangeSec: input.machine.toolChangeSec }) : readCodeTime(own, input.safeZ)
    const fs = (check?.findings ?? [])
      .map(f => ({ ...f, text: `Position ${p.positionNo} (${p.label}): ${f.text}` }))
    findings.push(...fs.filter(f => f.level !== 'note'))
    for (const t of check?.tools ?? []) allTools.add(t)
    totalMin += time.totalMin
    results.push({
      id: p.id, positionNo: p.positionNo, label: p.label, workOffset: p.workOffset, lines: body.length, tools: check?.tools ?? [],
      findings: fs, ok: check ? check.ok : true, travelChecked: check?.travelChecked ?? false, reach: check?.reach ?? { x: null, y: null, z: null }, minutes: round3(time.totalMin),
    })
  }
  code.push(note('END OF SETUP'), 'M30', ...(fanuc ? ['%'] : []))

  if (input.machine && allTools.size > input.machine.toolPockets) {
    findings.push({ level: 'refuse', text: `The positions use ${allTools.size} different tool numbers in all, but ${input.machine.name} has ${input.machine.toolPockets} tool pockets.` })
  }
  findings.push({ level: 'note', text: 'A tool used at two positions is changed again at each position (tools are not re-ordered across positions). The same T number must be the same tool at every position.' })
  const tools = [...allTools].sort((a, b) => a - b)
  const ok = !findings.some(f => f.level === 'refuse')
  const sheet = results.map(r => {
    const p = positions.find(x => x.id === r.id)!
    return `${r.positionNo}. ${r.label}: ${r.workOffset}${p.rotaryAxis ? `, ${p.rotaryAxis} ${fmt(p.rotaryAngle!)}°` : ''}${p.zero ? `, zero at machine X${fmt(p.zero.x)} Y${fmt(p.zero.y)} Z${fmt(p.zero.z)}` : ', zero position not typed in'}${r.tools.length ? `, tools ${r.tools.map(t => `T${t}`).join(' ')}` : ''}${r.travelChecked ? (r.ok ? ', travel OK' : ', TRAVEL REFUSED') : ', travel not checked'}`
  })
  return { code: code.join('\n'), ok, findings, positions: results, tools, totalMin: round3(totalMin), sheet }
}

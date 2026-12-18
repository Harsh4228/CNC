// Lathe bar feed and sub-spindle (second operation). Used by lathe.ts.
//
// Rules this file keeps:
//  - Both are OFF until the person switches them on; with them off the programs are byte for byte what they were.
//  - Every M-code (bar feeder, chucks, spindle synchronisation, sub-spindle start / stop, orientation, puller) is the
//    machine builder's. Nothing has a default; a block is refused in plain words while a needed word is empty.
//  - The sub-spindle axis letter is B or V (W is the incremental Z word these programs use for the home move).
//  - Order is enforced: the sub-spindle grips the FINISHED FRONT of the part (end A) -> part off -> sub retracts with the
//    part (spindle sync off) -> bar feed (main chuck) while the sub-spindle machines end B. Unsafe orders are refused.
//  - Not proven on any machine: the sequence of words is the one a transfer usually follows, the shop checks it against
//    the machine's own transfer macro.
import { fillTemplate, TAP_PLACEHOLDERS } from './latheLive'

const MCODE = /^M\d{1,3}$/
const TWORD = /^T\d{1,4}$/
const round3 = (n: number) => Math.round(n * 1000) / 1000
const num = (n: number) => {
  const s = (Math.round(n * 1000) / 1000).toFixed(3).replace(/0+$/, '')
  return s === '-0.' ? '0.' : s
}
const plain = (n: number) => num(n).replace(/\.$/, '')

export interface BarFeedSettings {
  on: boolean
  /** FEEDER: the bar feeder pushes the bar (its own M-code, optionally to a stop tool). PULL: a turret bar puller pulls it out. */
  mode: 'FEEDER' | 'PULL'
  /** FEEDER: the M-code that makes the feeder advance the bar */
  feedCode: string
  /** The main chuck open / close M-codes used around the advance */
  chuckOpen: string
  chuckClose: string
  /** FEEDER: a stock stop in the turret ('' = the feeder's own length setting decides) */
  stopTool: string
  /** PULL: the bar puller tool and its grip / release M-codes */
  pullTool: string
  grabCode: string
  releaseCode: string
  /** PULL: feed of the touch and pull moves, mm per minute */
  pullFeed: number
  /** The longest advance the feeder / puller makes in one stroke, mm (0 = not limited) */
  maxAdvance: number
  /** For the part count: the bar's length and what of it cannot be used (held by the feeder pusher, chuck, collet), mm (0 = no count) */
  barLength: number
  remnant: number
}
export const barFeedDefault: BarFeedSettings = {
  on: false, mode: 'FEEDER', feedCode: '', chuckOpen: '', chuckClose: '', stopTool: '', pullTool: '', grabCode: '', releaseCode: '',
  pullFeed: 1500, maxAdvance: 0, barLength: 3000, remnant: 150,
}

export interface SubSpindleSettings {
  on: boolean
  /** The sub-spindle's axis letter in the program: B or V (W is refused: it is the incremental Z word of these programs) */
  axis: 'B' | 'V'
  /** The axis value when the sub chuck's front is at the main work zero Z0, as measured on the machine */
  axisAtZ0: number
  /** +1 when the axis value rises as the sub-spindle moves away from the main spindle (towards +Z), -1 when it falls */
  axisDir: 1 | -1
  /** How far the sub jaws reach over the finished front of the part, mm */
  gripLength: number
  /** The sub chuck's jaw range on the part's diameter, mm (max 0 = not checked) */
  gripMin: number
  gripMax: number
  /** Distance short of the gripping position where the fast move stops, mm */
  approach: number
  /** Feed of the last move onto the part, mm per minute */
  gripFeed: number
  /** The axis value where the sub holds the part for end B (the sub's own work zero is set there) */
  workAxis: number
  /** The axis travel limits (both 0 = not checked) */
  axisMin: number
  axisMax: number
  /** Main spindle speed while the part is transferred, rpm */
  syncRpm: number
  syncOn: string
  syncOff: string
  subChuckClose: string
  subChuckOpen: string
  /** Sub-spindle forward / stop M-codes, replacing M03 / M05 in the end B program */
  subStart: string
  subStop: string
  /** Optional spindle orientation M-code and C angle written before the sync ('' / null = none) */
  orientCode: string
  cAngle: number | null
  /** Optional speed limit line for the sub-spindle with {S} for the limit (empty = the main spindle's G50 / G92 line is kept) */
  speedLimit: string
}
export const subSpindleDefault: SubSpindleSettings = {
  on: false, axis: 'B', axisAtZ0: 0, axisDir: 1, gripLength: 15, gripMin: 0, gripMax: 0, approach: 20, gripFeed: 1000, workAxis: 0, axisMin: 0, axisMax: 0,
  syncRpm: 300, syncOn: '', syncOff: '', subChuckClose: '', subChuckOpen: '', subStart: '', subStop: '', orientCode: '', cAngle: null, speedLimit: '',
}

/** Blocks of these two features: not tools, never moved by a tool override, and allowed after parting off */
export const SUB_KEYS = ['SUB_GRIP', 'SUB_RETRACT'] as const
export const FEED_KEY = 'BAR_FEED'
export const isTransferKey = (key: string) => key === SUB_KEYS[0] || key === SUB_KEYS[1] || key === FEED_KEY

const needM = (what: string, pairs: [string, string][]) => {
  for (const [label, word] of pairs) if (!MCODE.test(word)) throw new Error(`${what} needs the M-code to ${label}. It is different on every machine: look it up in the machine's manual and enter it in the lathe settings.`)
}

/** The advance of the bar for one part: the face stock cut off the front, the part, what is left on it and the blade's width */
export function barAdvance(faceStock: number, partLength: number, allowance: number, width: number) {
  return round3(faceStock + partLength + allowance + width)
}

export interface TransferBlock { lines: string[]; minutes: number; notes: string[] }

/** Settings checks that do not depend on the part. Throws in plain words. */
export function checkBarFeedSettings(bf: BarFeedSettings, po: { on: boolean } | undefined) {
  if (!bf.on) return
  if (!po?.on) throw new Error('Bar feed follows parting off: switch Part off on (the bar is advanced after the part is cut from it).')
  needM('Bar feed', [['open the main chuck', bf.chuckOpen], ['close the main chuck', bf.chuckClose]])
  if (bf.mode === 'FEEDER') {
    needM('Bar feed with the bar feeder', [['make the feeder advance the bar', bf.feedCode]])
    if (bf.stopTool !== '' && !TWORD.test(bf.stopTool)) throw new Error('Bar feed: the stock stop tool must be a tool word such as T0909, or empty.')
  } else {
    if (!TWORD.test(bf.pullTool)) throw new Error('Bar pull needs the bar puller tool (a tool word such as T0909).')
    needM('Bar pull', [['make the puller grip the bar', bf.grabCode], ['release the bar from the puller', bf.releaseCode]])
  }
}

/** The bar feed block, made after parting off. `front` is where the bar's new front is after the cut: -(part + left on + blade). */
export function barFeedBlock(bf: BarFeedSettings, c: { home: string; zn: (z: number) => string; faceStock: number; partLength: number; allowance: number; width: number; stockD: number; end: 'A' | 'B' }): TransferBlock {
  const adv = barAdvance(c.faceStock, c.partLength, c.allowance, c.width)
  if (bf.maxAdvance > 0 && adv > bf.maxAdvance + 1e-9) throw new Error(`End ${c.end}: the bar must advance ${plain(adv)} mm for one part (${plain(c.faceStock)} face stock + ${plain(c.partLength)} part + ${plain(c.allowance)} left on + ${plain(c.width)} blade) but your feeder / puller advances at most ${plain(bf.maxAdvance)} mm in one stroke. Not made: use a longer stroke, or advance the bar in two strokes by hand.`)
  let parts = 0
  const notes: string[] = []
  if (bf.barLength > 0) {
    const usable = bf.barLength - bf.remnant
    if (usable < adv) throw new Error(`End ${c.end}: the bar is ${plain(bf.barLength)} mm and ${plain(bf.remnant)} mm of it cannot be used, which leaves ${plain(usable)} mm: less than the ${plain(adv)} mm one part takes.`)
    parts = Math.floor(usable / adv + 1e-9)
  }
  const front = -(c.partLength + c.allowance + c.width)
  const comment = `(ADVANCE ${plain(adv)} MM = FACE ${plain(c.faceStock)} + PART ${plain(c.partLength)} + LEFT ON ${plain(c.allowance)} + BLADE ${plain(c.width)})`
  const clear = `G00 X${num(c.stockD + 4)}`
  let lines: string[]
  if (bf.mode === 'FEEDER') {
    lines = ['(BAR FEED)', 'G21 G40 G99', c.home, bf.stopTool || '(NO TOOL: THE FEEDER SETS THE LENGTH)', comment, bf.chuckOpen,
      ...(bf.stopTool ? [`G00 Z${c.zn(c.faceStock + 5)}`, 'G00 X0.', `G00 Z${c.zn(c.faceStock)}`] : []),
      bf.feedCode, bf.chuckClose, ...(bf.stopTool ? [`G00 Z${c.zn(c.faceStock + 10)}`, clear] : []), c.home, 'M01']
    notes.push(`Bar feed: the bar advances ${plain(adv)} mm for each part (face stock ${plain(c.faceStock)} + part ${plain(c.partLength)} + left on ${plain(c.allowance)} + blade ${plain(c.width)}).${bf.stopTool ? ` The stop ${bf.stopTool} is moved to the stock face at Z${c.zn(c.faceStock)}: its offset must be on its face, and the feeder pushes the bar to it.` : ' No stop tool: set the advance on the feeder to that length.'} The words (chuck open ${bf.chuckOpen}, advance ${bf.feedCode}, chuck close ${bf.chuckClose}) are yours: check their order against your feeder's manual.`)
  } else {
    lines = ['(BAR PULL)', 'G21 G40 G99', c.home, bf.pullTool, comment, `G00 Z${c.zn(front + 5)}`, 'G00 X0.', 'G98', `G01 Z${c.zn(front)} F${num(bf.pullFeed)}`, bf.grabCode, bf.chuckOpen,
      `G01 Z${c.zn(front + adv)} F${num(bf.pullFeed)}`, bf.chuckClose, bf.releaseCode, 'G99', `G00 Z${c.zn(c.faceStock + 10)}`, clear, c.home, 'M01']
    notes.push(`Bar pull: ${bf.pullTool} touches the bar's end at Z${c.zn(front)} (its offset must be on the face that grips) and pulls it ${plain(adv)} mm to the stock face at Z${c.zn(c.faceStock)} (face stock ${plain(c.faceStock)} + part ${plain(c.partLength)} + left on ${plain(c.allowance)} + blade ${plain(c.width)}). Grip ${bf.grabCode}, chuck open ${bf.chuckOpen} / close ${bf.chuckClose}, release ${bf.releaseCode} are yours: check their order against the puller's manual.`)
  }
  if (parts) notes.push(`A ${plain(bf.barLength)} mm bar with ${plain(bf.remnant)} mm that cannot be used gives about ${parts} part(s) at ${plain(adv)} mm each (an estimate: the real remnant depends on the feeder and chuck).`)
  else notes.push('No bar length given: the number of parts per bar is not estimated.')
  return { lines, minutes: 0.15 + adv / Math.max(bf.pullFeed, 1) * (bf.mode === 'PULL' ? 2 : 0), notes }
}

/** Checks that need nothing from the part. Throws in plain words. */
export function checkSubSettings(sub: SubSpindleSettings, c: { po: { on: boolean; end: 'A' | 'B'; allowance: number } | undefined; stockPerSide: number; zeroWords: Record<'A' | 'B', string> }) {
  if (!sub.on) return
  if ((sub.axis as string) === 'W') throw new Error('Sub-spindle: the axis letter W is the incremental Z word of these programs (G-code system A). Use the sub-spindle axis letter B or V.')
  if (sub.axis !== 'B' && sub.axis !== 'V') throw new Error('Sub-spindle: the axis letter must be B or V.')
  if (!c.po?.on) throw new Error('Sub-spindle: the sub-spindle takes the part when it is cut off, so Part off must be switched on.')
  if (c.po.end !== 'A') throw new Error('Sub-spindle: part off must be at end A. The sub-spindle grips the finished front (end A), the part is cut off, and end B is machined in the sub-spindle. At end B the part is cut off only after it was machined, so there is nothing for the sub-spindle to do.')
  if (Math.abs(c.po.allowance - c.stockPerSide) > 0.01) throw new Error(`Sub-spindle: the part is cut off ${plain(c.po.allowance)} mm long and end B faces it back to the finished length, which is made for ${plain(c.stockPerSide)} mm of stock on the face. Set the part off "length left on" equal to the stock on each side (${plain(c.stockPerSide)} mm).`)
  needM('Sub-spindle transfer', [
    ['synchronise the spindles', sub.syncOn], ['switch the synchronisation off', sub.syncOff], ['close the sub-spindle chuck', sub.subChuckClose], ['open the sub-spindle chuck', sub.subChuckOpen],
    ['start the sub-spindle', sub.subStart], ['stop the sub-spindle', sub.subStop],
  ])
  if (sub.orientCode !== '' && !MCODE.test(sub.orientCode)) throw new Error('Sub-spindle: the orientation word must be an M-code such as M19, or empty.')
  if (sub.syncRpm < 20) throw new Error('Sub-spindle: give the speed (rpm) the spindles turn at during the transfer.')
  if (c.zeroWords.B === 'NONE') throw new Error('Sub-spindle: end B is machined with the part at a different place on the machine, so it needs its own work offset. Choose G54 to G59 for end B under Work zero, and set it on the machine at the sub-spindle position.')
  if (c.zeroWords.A !== 'NONE' && c.zeroWords.A === c.zeroWords.B) throw new Error(`Sub-spindle: end A and end B both use ${c.zeroWords.B}. The part is at two different places, so they need different work offsets.`)
  if (sub.speedLimit.trim()) {
    const t = sub.speedLimit.trim().toUpperCase()
    if (/\{[XCZRF]\}/.test(t)) throw new Error('Sub-spindle: the speed limit line may only use {S} for the limit.')
    fillTemplate(t, 'sub-spindle speed limit', Object.fromEntries(TAP_PLACEHOLDERS.map(k => [k, ''])) as Record<(typeof TAP_PLACEHOLDERS)[number], string>)
  }
}

/**
 * The two blocks around parting off, in the program of end A. `fz` is the work zero shift; `outerAt(z)` is the outside radius of
 * the finished part at z (face = 0, into the part negative) or null where the model has none.
 */
export function subBlocks(sub: SubSpindleSettings, c: { home: string; fz: number; partLength: number; turnedTo: number; outerAt: (z: number) => number | null }): { grip: TransferBlock; retract: TransferBlock } {
  if (sub.gripLength < 2) throw new Error('Sub-spindle: the jaws must reach at least 2 mm over the part: enter the grip length.')
  if (c.partLength - sub.gripLength < 2) throw new Error(`Sub-spindle: the jaws reach ${plain(sub.gripLength)} mm over a ${plain(c.partLength)} mm part: they would come within 2 mm of the cut. Shorten the grip.`)
  if (c.turnedTo < sub.gripLength - 0.01) throw new Error(`Sub-spindle: end A turns only ${plain(c.turnedTo)} mm from the face but the sub jaws take ${plain(sub.gripLength)} mm: the part would be gripped where it is not finished. Shorten the grip or turn further at end A.`)
  const zs = Array.from({ length: Math.max(2, Math.ceil(sub.gripLength / 0.5) + 1) }, (_, i) => -sub.gripLength * i / Math.max(1, Math.ceil(sub.gripLength / 0.5)))
  const radii = zs.map(z => c.outerAt(z))
  if (radii.some(r => r === null)) throw new Error('Sub-spindle: the model has no outside diameter along the part of the front the sub jaws would hold.')
  const rs = radii as number[]
  if (Math.max(...rs) - Math.min(...rs) > 0.02) throw new Error(`Sub-spindle: the outside changes between Ø${plain(2 * Math.min(...rs))} and Ø${plain(2 * Math.max(...rs))} where the sub jaws would hold the front ${plain(sub.gripLength)} mm. The jaws need one plain diameter: shorten the grip.`)
  const dia = 2 * rs[0]
  if (sub.gripMax > 0 && (dia < sub.gripMin - 0.01 || dia > sub.gripMax + 0.01)) throw new Error(`Sub-spindle: the part is Ø${plain(dia)} where the sub jaws hold it, outside the jaw range Ø${plain(sub.gripMin)} to Ø${plain(sub.gripMax)} you entered. Use other jaws or collet.`)
  // Positions along the sub axis: the chuck front sits `gripLength` in front of the finished face when it holds the part
  const atGrip = sub.axisAtZ0 + sub.axisDir * (-sub.gripLength + c.fz)
  const atApproach = atGrip + sub.axisDir * sub.approach
  if (sub.axisMax > sub.axisMin) for (const [label, v] of [['grips the part', atGrip], ['stops short of it', atApproach], ['holds the part for end B', sub.workAxis]] as [string, number][]) {
    if (v < sub.axisMin - 1e-9 || v > sub.axisMax + 1e-9) throw new Error(`Sub-spindle: the position where the sub-spindle ${label} is ${sub.axis}${plain(v)}, outside its travel ${plain(sub.axisMin)} to ${plain(sub.axisMax)}. Check the position of Z0 on the sub axis, the direction, and the work position.`)
  }
  const ax = sub.axis
  const none = '(NO TOOL: SUB SPINDLE)'
  const grip: TransferBlock = {
    lines: ['(SUB SPINDLE GRIPS THE FINISHED FRONT)', 'G21 G40 G99', c.home, none, 'M05',
      ...(sub.orientCode ? [sub.orientCode] : []), ...(sub.cAngle !== null ? [`G00 C${num(sub.cAngle)}`] : []),
      sub.subChuckOpen, `G97 S${Math.round(sub.syncRpm)} M03`, sub.syncOn, `G00 ${ax}${num(atApproach)}`, 'G98', `G01 ${ax}${num(atGrip)} F${num(sub.gripFeed)}`, 'G99', sub.subChuckClose, 'M01'],
    minutes: 0.3 + sub.approach / Math.max(sub.gripFeed, 1),
    notes: [`Sub-spindle grip: the sub chuck comes to ${ax}${num(atGrip)} (its front ${plain(sub.gripLength)} mm in front of the finished face, on a plain Ø${plain(dia)}) after a stop at ${ax}${num(atApproach)}, with the spindles synchronised at ${Math.round(sub.syncRpm)} rpm. Order of your words: spindle stop${sub.orientCode ? `, orientation ${sub.orientCode}` : ''}, sub chuck open ${sub.subChuckOpen}, sync on ${sub.syncOn}, move, sub chuck close ${sub.subChuckClose}. Check it against the machine's own transfer sequence, and that the parting tool and its holder clear the sub jaws (not checked here).`],
  }
  const retract: TransferBlock = {
    lines: ['(SUB SPINDLE RETRACTS WITH THE PART)', 'G21 G40 G99', c.home, none, sub.syncOff, `G00 ${ax}${num(sub.workAxis)}`, 'M01'],
    minutes: 0.2,
    notes: [`After parting off the spindle sync is switched off (${sub.syncOff}) and the sub-spindle carries the part to ${ax}${num(sub.workAxis)}, where end B is machined: set the work offset of end B on the machine for that position (Z0 on the finished end B face).`],
  }
  return { grip, retract }
}

/**
 * The end B program as run in the sub-spindle: the sub-spindle's own forward / stop M-codes replace M03 / M05, the speed limit line is
 * the sub-spindle's if one was entered, and the header says so. Only lines our own generator writes are changed.
 */
export function toSubSpindle(code: string[], sub: SubSpindleSettings, speedLimitLine: string, maxRpm: number): string[] {
  const out = code.map((line) => {
    if (line === 'M05') return sub.subStop
    const m = /^(G9[67] S\d+) M03$/.exec(line)
    if (m) return `${m[1]} ${sub.subStart}`
    if (sub.speedLimit.trim() && line === speedLimitLine) return fillTemplate(sub.speedLimit.trim().toUpperCase(), 'sub-spindle speed limit', { X: '', C: '', Z: '', R: '', F: '', S: String(maxRpm) })
    return line
  })
  const at = out.findIndex(l => l.startsWith('(Z0 ='))
  out.splice(at < 0 ? 3 : at + 1, 0, `(RUN IN THE SUB SPINDLE: SPINDLE WORDS ${sub.subStart} / ${sub.subStop})`)
  return out
}

// Control dialects: HAAS, MITSUBISHI and HEIDENHAIN (ISO mode only), written from the Fanuc text the CAM module makes.
//
// The generators (mill.ts, lathe.ts, manual.ts) only know Fanuc and Siemens. For the other controls this file TRANSLATES the
// finished Fanuc text, line by line, with a strict reader: a line it does not understand is never passed on. It stops with a
// plain message (DialectError). Motion words (X Y Z U W and the feeds) keep their digits; the only numbers that are
// computed are the ones a different cycle form needs (the Heidenhain cycle depth, the Haas dwell in seconds, the Haas thread
// height), and those are decimal sums done on the digits (no floating point). What was read, and what could not be
// confirmed, is in docs/cam.md ("Other controls"). Nothing here is proven on a real machine.

export const MILL_DIALECTS = ['FANUC', 'SIEMENS', 'HAAS', 'MITSUBISHI', 'HEIDENHAIN_ISO'] as const
export type MillDialect = (typeof MILL_DIALECTS)[number]

export const LATHE_CONTROLLERS = ['FANUC', 'HAAS', 'MITSUBISHI'] as const
export type LatheController = (typeof LATHE_CONTROLLERS)[number]

/** The generators write Fanuc or Siemens text; every other control is made from the Fanuc text */
export const generationDialect = (d: MillDialect | undefined): 'FANUC' | 'SIEMENS' => (d === 'SIEMENS' ? 'SIEMENS' : 'FANUC')

/** The extension of the downloaded file. Haas and Mitsubishi take what the shop uses (.nc is a guess); the Heidenhain ISO file type .I is in the manual. */
export function programExtension(dialect: MillDialect | undefined, lathe = false): string {
  if (lathe) return 'nc'
  return dialect === 'SIEMENS' ? 'mpf' : dialect === 'HEIDENHAIN_ISO' ? 'i' : 'nc'
}

/** The control cannot be written for this program: said in plain words */
export class DialectError extends Error {}

export type TranslateKind = 'LATHE' | 'FANUC_MILL' | 'SIEMENS_MILL'
export interface Targets { mill?: MillDialect; lathe?: LatheController }

/** True when the programs of these controls differ from what the generators write */
export const needsTranslation = (t: Targets) => (t.mill !== undefined && t.mill !== 'FANUC' && t.mill !== 'SIEMENS') || (t.lathe !== undefined && t.lathe !== 'FANUC')

/* ── Exact decimals (no floating point) ───────────────────────────────────── */

interface Dec { v: bigint; sc: number }

function parseDec(s: string): Dec {
  const m = /^([+-]?)(\d*)\.?(\d*)$/.exec(s)
  if (!m || (m[2] === '' && m[3] === '')) throw new DialectError(`The number "${s}" cannot be read`)
  const v = BigInt((m[2] || '0') + m[3])
  return { v: m[1] === '-' ? -v : v, sc: m[3].length }
}
const rescale = (d: Dec, sc: number): bigint => d.v * 10n ** BigInt(sc - d.sc)
function sub(a: Dec, b: Dec): Dec { const sc = Math.max(a.sc, b.sc); return { v: rescale(a, sc) - rescale(b, sc), sc } }
const abs = (a: Dec): Dec => ({ v: a.v < 0n ? -a.v : a.v, sc: a.sc })
function fmtDec(d: Dec, plus = false): string {
  const neg = d.v < 0n
  const digits = (neg ? -d.v : d.v).toString().padStart(d.sc + 1, '0')
  const int = digits.slice(0, digits.length - d.sc)
  const frac = digits.slice(digits.length - d.sc).replace(/0+$/, '')
  const body = int + (frac ? `.${frac}` : '')
  return d.v === 0n ? (plus ? '+0' : '0') : `${neg ? '-' : plus ? '+' : ''}${body}`
}
/** The value divided by 1000, by moving the decimal point (milliseconds to seconds, micrometres to millimetres) */
const perThousand = (raw: string): string => {
  if (raw.includes('.')) throw new DialectError(`The number "${raw}" is not a whole number, so its unit cannot be changed safely`)
  const d = parseDec(raw)
  return fmtDec({ v: d.v, sc: d.sc + 3 })
}

/* ── Reading a line ───────────────────────────────────────────────────────── */

interface Word { letter: string; raw: string }
interface Line { words: Word[]; comment: string; other: boolean; text: string }

const WORD = /([A-Za-z])([+-]?(?:\d+\.?\d*|\.\d+))/y

function readLine(text: string): Line {
  const cut = text.search(/[(;]/)
  const code = cut < 0 ? text : text.slice(0, cut)
  const comment = cut < 0 ? '' : text.slice(cut).trimEnd()
  const words: Word[] = []
  let i = 0
  let other = false
  while (i < code.length) {
    if (code[i] === ' ' || code[i] === '\t') { i++; continue }
    WORD.lastIndex = i
    const m = WORD.exec(code)
    if (!m) { other = true; break }
    words.push({ letter: m[1].toUpperCase(), raw: m[2] })
    i = WORD.lastIndex
  }
  return { words, comment, other, text }
}
const build = (words: Word[], comment = ''): string => [...words.map(w => w.letter + w.raw), ...(comment ? [comment] : [])].join(' ')
const has = (l: Line, letter: string, value: number) => l.words.some(w => w.letter === letter && Number(w.raw) === value)
const get = (l: Line, letter: string) => l.words.find(w => w.letter === letter)?.raw
const gOf = (l: Line) => l.words.filter(w => w.letter === 'G').map(w => Number(w.raw))
const only = (l: Line, letters: string) => l.words.every(w => letters.includes(w.letter))
const quote = (l: Line) => `"${l.text.trim()}"`

/* ── HAAS ─────────────────────────────────────────────────────────────────── */
// Read in the Haas mill programming workbook (rev. 10.13 and later: G84 text, G82 / G76 words, program format) and the Haas
// lathe programming workbook (G50, G71, G72, G76, G28). See docs/cam.md for the pages.

function oneMCode(l: Line, who: string) {
  if (l.words.filter(w => w.letter === 'M').length > 1) throw new DialectError(`${who} allows one M code in a block, and this line has more: ${quote(l)}`)
}

/** Fanuc mill text -> Haas: no M29 (G84 / G74 switch the spindle on themselves), dwell P in seconds */
function haasMill(lines: string[]): string[] {
  const out: string[] = []
  for (const text of lines) {
    const l = readLine(text)
    if (l.other) { out.push(text); continue }
    oneMCode(l, 'Haas')
    let words = l.words
    let changed = false
    if (words.some(w => w.letter === 'M' && Number(w.raw) === 29)) {
      words = words.filter(w => !(w.letter === 'M' && Number(w.raw) === 29)); changed = true
      if (!words.length && !l.comment) continue
    }
    // Haas G82 and G76 take P as seconds (the workbook writes P0.2 for two tenths of a second); Fanuc takes milliseconds
    if (gOf(l).some(g => g === 82 || g === 76 || g === 86 || g === 89)) {
      words = words.map(w => (w.letter === 'P' ? { ...w, raw: perThousand(w.raw) } : w)); changed = true
    }
    out.push(changed ? build(words, l.comment) : text)
  }
  return out
}

/** Fanuc lathe text -> Haas: G50 for the speed limit, G28 for home, one-block G71 / G72 with D, G76 with K D A */
function haasLathe(lines: string[]): string[] {
  const out: string[] = []
  const notes = new Set<string>()
  let comp = false
  for (let i = 0; i < lines.length; i++) {
    const l = readLine(lines[i])
    if (l.other) { out.push(lines[i]); continue }
    oneMCode(l, 'Haas')
    const g = gOf(l)
    if (g.includes(41) || g.includes(42)) comp = true
    if (g.includes(40)) comp = false
    if (g.includes(70) && comp) throw new DialectError('Haas does not run G70 / G71 / G72 after a nose radius compensation (G41 / G42) written before the cycle; it must be inside the path blocks. Switch "Nose compensation" off in the CAM settings, or write this finish pass by hand.')

    // G92 S.. is the Fanuc (system B / C) speed limit; on Haas G92 is a threading cycle, the limit is G50
    if (g.includes(92) && get(l, 'S') !== undefined && only(l, 'GS')) {
      out.push(build(l.words.map(w => (w.letter === 'G' ? { ...w, raw: '50' } : w)), l.comment)); continue
    }
    // G30 is the second home on Haas; the workbook's home move is G28 U0. W0.
    if (g.includes(30) && !g.includes(28)) {
      out.push(build(l.words.map(w => (w.letter === 'G' && Number(w.raw) === 30 ? { ...w, raw: '28' } : w)), l.comment)); continue
    }
    // G71 U.. R.. then G71 P.. Q.. U.. W.. F..  ->  G71 P.. Q.. U.. W.. D<depth> F..
    for (const cycle of [71, 72]) {
      if (g.includes(cycle) && !get(l, 'P') && !get(l, 'Q')) {
        const depthLetter = cycle === 71 ? 'U' : 'W'
        const depth = get(l, depthLetter)
        const next = readLine(lines[i + 1] ?? '')
        if (!depth || !only(l, `G${depthLetter}R`) || next.other || !has(next, 'G', cycle) || get(next, 'P') === undefined || get(next, 'Q') === undefined) {
          throw new DialectError(`Haas G${cycle} could not be written from ${quote(l)}`)
        }
        if (parseDec(depth).v <= 0n) throw new DialectError(`Haas G${cycle} needs a positive depth of cut (D); the line has ${depth}`)
        const at = next.words.findIndex(w => w.letter === 'F')
        const words = [...next.words]
        words.splice(at < 0 ? words.length : at, 0, { letter: 'D', raw: depth })
        out.push(build(words, next.comment))
        notes.add(`(HAAS G${cycle}: DEPTH OF CUT IS D, THE RETRACT R IS NOT USED)`)
        i++
        // Done with this line
        l.words.length = 0
        break
      }
    }
    if (!l.words.length && (g.includes(71) || g.includes(72))) continue

    // G76 P011060 Q50 R0.05 then G76 X.. Z.. P1535 Q300 F1.5  ->  G76 X.. Z.. K1.535 D0.3 A60 F1.5
    if (g.includes(76) && get(l, 'P') !== undefined && get(l, 'X') === undefined) {
      const next = readLine(lines[i + 1] ?? '')
      const p1 = get(l, 'P')!
      if (next.other || !has(next, 'G', 76) || get(next, 'X') === undefined || get(next, 'Z') === undefined || !only(next, 'GXZPQF') || get(next, 'P') === undefined || get(next, 'Q') === undefined || !/^\d{6}$/.test(p1.padStart(6, '0'))) {
        throw new DialectError(`Haas G76 could not be written from ${quote(l)}`)
      }
      const angle = p1.padStart(6, '0').slice(4)
      const words: Word[] = [{ letter: 'G', raw: '76' }, { letter: 'X', raw: get(next, 'X')! }, { letter: 'Z', raw: get(next, 'Z')! },
        { letter: 'K', raw: perThousand(get(next, 'P')!) }, { letter: 'D', raw: perThousand(get(next, 'Q')!) }]
      if (angle !== '00') words.push({ letter: 'A', raw: String(Number(angle)) })
      words.push({ letter: 'F', raw: get(next, 'F') ?? '' })
      if (!get(next, 'F')) throw new DialectError(`Haas G76 needs a feed: ${quote(next)}`)
      out.push('(HAAS G76: FINISH ALLOWANCE IS SETTING 86, LAST CUT IS SETTING 99, CHAMFER IS M23 AND SETTINGS 95 / 96)', build(words))
      i++
      continue
    }
    out.push(lines[i])
  }
  if (notes.size) {
    const at = Math.max(0, out.findIndex(l => /^O\d/.test(l.trim())) + 1)
    out.splice(at, 0, ...notes)
  }
  return out
}

/* ── MITSUBISHI ───────────────────────────────────────────────────────────── */
// Read in the Mitsubishi 700/70 series programming manuals (lathe system, machining center system): G70-G72, G76, G30 and the
// fixed cycles G81-G85 use the Fanuc words; what depends on parameters is refused, not guessed.

function mitsubishiMill(lines: string[]): string[] {
  for (const text of lines) {
    const l = readLine(text)
    if (l.other) continue
    const g = gOf(l)
    if (l.words.some(w => w.letter === 'M' && Number(w.raw) === 29) || g.includes(84) || g.includes(74)) {
      throw new DialectError('Mitsubishi tapping is not written: the manual has no M29, and rigid (synchronous) or floating (asynchronous) tapping, and what F means, depend on parameters of the machine. Leave the taps out of this program or write them by hand.')
    }
    if (g.includes(76) || g.includes(87)) {
      throw new DialectError('Mitsubishi fine boring (G76 / G87) is not written: the shift word (Q, or I J K) depends on a parameter of the machine.')
    }
    if ((g.includes(82) || g.includes(89)) && get(l, 'P') !== undefined && Number(get(l, 'P')) !== 0) {
      throw new DialectError('Mitsubishi dwell in a drilling cycle (P) is not written: its unit (milliseconds or seconds) depends on parameters (#8112, #1078) of the machine. Use a dwell of 0.')
    }
  }
  return lines
}

/* ── HEIDENHAIN, ISO mode ─────────────────────────────────────────────────── */
// Read in the TNC 640 ISO programming manual (10/2023) and the cycle programming manual (10/2022): blocks %NAME G71 * ... N99999999 %NAME G71 *,
// "T5 G17 S4500" tool call, M99 cycle call, G200 DRILLING and G201 REAMING with Q parameters. Only plain drilling programs are written.

const heidFail = (l: Line, why = 'This is not written for Heidenhain ISO') => new DialectError(`${why}: ${quote(l)}. Only drilling programs (spot drilling, drilling, reaming, counterbore with G200 / G201) are written for Heidenhain ISO; ISO arcs, tapping, fine boring, radius compensation and milling are not.`)

function heidenhainMill(lines: string[]): string[] {
  const out: string[] = []
  let n = 0
  const block = (text: string) => { n += 10; out.push(`N${n} ${text}*`) }
  const comment = (text: string) => { const t = text.replace(/^[(;]\s*/, '').replace(/\)\s*$/, '').trim(); if (t) out.push(`;${t}`) }
  const pos = (letter: string, raw: string) => `${letter}${fmtDec(parseDec(raw), true)}`

  let name = 'PROGRAM'
  let tool: string | null = null
  let spindle: 'M3' | 'M4' | null = null
  let initialZ: string | null = null
  let move: string | null = null
  let defined: string | null = null
  let started = false
  let sawEnd = false

  const flushSpindle = () => { if (spindle) { block(spindle); spindle = null } if (move) { block(move); move = null } }

  for (const text of lines) {
    if (text.trim() === '') continue
    if (text.trim() === '%') continue
    const l = readLine(text)
    if (l.other) throw heidFail(l, 'This line is not understood')
    if (!l.words.length) { if (l.comment) comment(l.comment); continue }

    const first = l.words[0]
    // O2000 (NAME): the program line
    if (first.letter === 'O' && !started) {
      name = `O${first.raw.replace(/^[+-]/, '')}`
      out.push(`%${name} G71 *`)
      if (l.comment) comment(l.comment)
      out.push(';HEIDENHAIN ISO: DATUM FROM THE ACTIVE PRESET, TOOL LENGTH FROM THE TOOL TABLE (TOOL NUMBER = H OFFSET NUMBER)')
      started = true
      continue
    }
    if (!started) throw heidFail(l, 'The program does not start with its O number')

    // G21 G17 G40 G49 G80 G90 G94: G80 would reset the working plane on a TNC, G21 / G49 / G94 do not exist; written as G90 G40
    if (l.words.map(w => w.letter + w.raw).join(' ') === 'G21 G17 G40 G49 G80 G90 G94') { block('G90 G40'); continue }

    // T3 M06: the tool is called with the speed on the next line
    if (l.words.length === 2 && first.letter === 'T' && has(l, 'M', 6)) { flushSpindle(); tool = String(Number(first.raw)); continue }

    // G54 G00 X.. Y..: the datum selection has no place here (G54 is a datum shift cycle on a TNC), the move stays
    if (gOf(l).some(g => g >= 54 && g <= 59) && has(l, 'G', 0) && only(l, 'GXY')) {
      const w = l.words.filter(x => x.letter === 'X' || x.letter === 'Y')
      flushSpindle()
      move = `G00 G90 G40 ${w.map(x => pos(x.letter, x.raw)).join(' ')}`    // after the tool call, as the manual's examples do
      continue
    }
    // S1910 M03: tool call, the spindle word follows with the first move down
    if (first.letter === 'S' && l.words.length === 2 && l.words[1].letter === 'M' && [3, 4].includes(Number(l.words[1].raw))) {
      if (!tool) throw heidFail(l, 'A speed without a tool call')
      block(`T${tool} G17 S${fmtDec(parseDec(first.raw))}`)
      spindle = Number(l.words[1].raw) === 3 ? 'M3' : 'M4'
      if (move) { block(move); move = null }
      continue
    }
    // G43 Z50. H1 M08: the length comes from the tool table, so the move stays and H must be the tool
    if (has(l, 'G', 43)) {
      const z = get(l, 'Z'), h = get(l, 'H')
      if (!z || !h || !only(l, 'GZHM') || Number(h) !== Number(tool)) throw heidFail(l, 'The length offset H must be the tool number')
      const m = l.words.filter(w => w.letter === 'M').map(w => `M${Number(w.raw)}`)
      initialZ = z
      block(['G00 G90', pos('Z', z), ...(spindle ? [spindle] : []), ...m].join(' '))
      spindle = null
      continue
    }
    flushSpindle()
    if (l.words.some(w => w.letter === 'M' && Number(w.raw) === 29) || gOf(l).some(x => x === 84 || x === 74)) {
      throw new DialectError('Heidenhain tapping (cycle G207) is not written: the pitch is not in the Fanuc text and cannot be taken back from the feed exactly. Leave the taps out of this program or write them by hand.')
    }

    // G98 G8x X.. Y.. Z.. R.. [Q..] [P..] F..
    const g = gOf(l)
    const cycle = g.find(x => [81, 82, 83, 85].includes(x))
    if (cycle !== undefined) {
      if (g.some(x => ![98, 99, cycle].includes(x)) || !only(l, 'GXYZRQPF')) throw heidFail(l)
      const xs = get(l, 'X'), ys = get(l, 'Y'), z = get(l, 'Z'), r = get(l, 'R'), f = get(l, 'F')
      if (!xs || !ys || !z || !r || !f || initialZ === null) throw heidFail(l, 'A cycle needs X Y Z R F and a Z position before it')
      const depth = sub(parseDec(z), parseDec(r))
      if (depth.v >= 0n) throw heidFail(l, 'The cycle depth is not below the R plane')
      const second = g.includes(99) ? '0' : fmtDec(sub(parseDec(initialZ), parseDec(r)))
      if (g.includes(98) && sub(parseDec(initialZ), parseDec(r)).v < 0n) throw heidFail(l, 'The start height is below the R plane')
      const q = (id: string, v: string, label: string) => `Q${id}=${v} ;${label}`
      let def: string[]
      if (cycle === 85) {
        def = ['G201 REAMING', q('200', '0', 'SET-UP CLEARANCE'), q('201', fmtDec(depth), 'DEPTH'), q('206', fmtDec(parseDec(f)), 'FEED RATE FOR PLNGNG'),
          q('211', '0', 'DWELL TIME AT DEPTH'), q('208', fmtDec(parseDec(f)), 'RETRACTION FEED RATE'), q('203', fmtDec(parseDec(r)), 'SURFACE COORDINATE'), q('204', second, '2ND SET-UP CLEARANCE')]
        if (get(l, 'Q') !== undefined || get(l, 'P') !== undefined) throw heidFail(l)
      } else {
        const peck = cycle === 83 ? get(l, 'Q') : undefined
        if (cycle === 83 && !peck) throw heidFail(l, 'G83 needs a peck depth Q')
        if (cycle !== 83 && get(l, 'Q') !== undefined) throw heidFail(l)
        if (cycle !== 82 && get(l, 'P') !== undefined) throw heidFail(l)
        const dwell = cycle === 82 ? perThousand(get(l, 'P') ?? '0') : '0'
        def = ['G200 DRILLING', q('200', '0', 'SET-UP CLEARANCE'), q('201', fmtDec(depth), 'DEPTH'), q('206', fmtDec(parseDec(f)), 'FEED RATE FOR PLNGNG'),
          q('202', peck ? fmtDec(abs(parseDec(peck))) : fmtDec(abs(depth)), 'PLUNGING DEPTH'), q('210', '0', 'DWELL TIME AT TOP'), q('203', fmtDec(parseDec(r)), 'SURFACE COORDINATE'),
          q('204', second, '2ND SET-UP CLEARANCE'), q('211', dwell, 'DWELL TIME AT DEPTH'), q('395', '0', 'DEPTH REFERENCE')]
      }
      const key = def.join('\n')
      if (key !== defined) {
        n += 10
        out.push(`N${n} ${def[0]}`, ...def.slice(1))
        defined = key
      }
      block(`G00 G90 G40 ${pos('X', xs)} ${pos('Y', ys)} M99`)
      continue
    }
    if (g.length === 1 && g[0] === 80 && l.words.length === 1) continue            // cancel of a Fanuc cycle: G80 on a TNC is a different function
    if (l.words.length === 2 && g[0] === 0 && has(l, 'G', 0) && get(l, 'Z') !== undefined && l.words[1].letter === 'Z') { block(`G00 G90 ${pos('Z', l.words[1].raw)}`); continue }
    // G00 Z50. M09 and plain straight moves (X Y Z and a feed only)
    if ((has(l, 'G', 0) || has(l, 'G', 1)) && g.length === 1 && l.words.every(w => 'GXYZFM'.includes(w.letter)) && l.words.filter(w => w.letter === 'M').every(w => [3, 5, 8, 9].includes(Number(w.raw)))) {
      const parts = l.words.map(w => (w.letter === 'G' ? `G0${Number(w.raw)}` : w.letter === 'M' ? `M${Number(w.raw)}` : w.letter === 'F' ? `F${fmtDec(parseDec(w.raw))}` : pos(w.letter, w.raw)))
      block(['G90', ...parts].join(' '))
      continue
    }
    if (l.words.length === 1 && first.letter === 'M') {
      const m = Number(first.raw)
      if (m === 5 || m === 1 || m === 9 || m === 8 || m === 0) { block(`M${m}`); continue }
      if (m === 30) { block('M30'); sawEnd = true; continue }
    }
    if (l.words.length === 1 && first.letter === 'G' && Number(first.raw) === 90) continue
    // G91 G28 Z0.: G28 is the mirroring cycle on a TNC, so the home move is left to the tool change of the control
    if (l.words.length === 3 && has(l, 'G', 91) && has(l, 'G', 28) && has(l, 'Z', 0)) continue
    throw heidFail(l)
  }
  if (!started) throw new DialectError('The program has no O number line, so it cannot be written for Heidenhain ISO')
  if (!sawEnd) throw new DialectError('The program has no M30, so it cannot be written for Heidenhain ISO')
  out.push(`N99999999 %${name} G71 *`)
  return out
}

/* ── Entry ────────────────────────────────────────────────────────────────── */

/** Translates one finished program (Fanuc text from the generators) for the chosen control */
export function translateProgram(code: string, kind: TranslateKind, t: Targets): string {
  const eol = code.includes('\r\n') ? '\r\n' : '\n'
  const lines = code.split(/\r?\n/)
  if (kind === 'LATHE') {
    if (t.lathe === 'HAAS') return haasLathe(lines).join(eol)
    return code
  }
  if (kind !== 'FANUC_MILL') return code
  if (t.mill === 'HAAS') return haasMill(lines).join(eol)
  if (t.mill === 'MITSUBISHI') return mitsubishiMill(lines).join(eol)
  if (t.mill === 'HEIDENHAIN_ISO') return heidenhainMill(lines).join(eol)
  return code
}

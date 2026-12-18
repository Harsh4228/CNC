// Post-processor: restyles the program text the CAM module writes, so it reads like the shop's own programs.
//
// It works on the finished text, word by word, with a tokenizer. It never re-computes anything: every number keeps
// its digits (only a trailing dot, a ".0" or a leading zero may come or go), so a coordinate can not change.
// Words it does not understand (CYCLE81(...), MCALL, CR=.5, "text") and all comments are passed through whole.
// The style "DEFAULT" changes nothing, byte for byte.

import { applyFanucStandard, type FanucStdOptions } from './fanucStd'
import { translateProgram, needsTranslation, type MillDialect, type LatheController } from './dialects'
export { MILL_DIALECTS, LATHE_CONTROLLERS, DialectError, generationDialect, programExtension, translateProgram, type MillDialect, type LatheController } from './dialects'

export const STYLE_NAMES = ['DEFAULT', 'SHOP', 'FANUC_STD'] as const
export type StyleName = (typeof STYLE_NAMES)[number]

export type ProgramKind = 'LATHE' | 'FANUC_MILL' | 'SIEMENS_MILL'

/** How a number is written. Only the notation changes, never the value. */
export interface NumberStyle {
  /** A whole number: leave it, write "10." or "10.0" */
  integer: 'keep' | 'dot' | 'dotZero'
  /** Zero on its own: as a whole number, or always "0.0" */
  zero: 'sameAsInteger' | 'dot' | 'dotZero'
  /** "0.5" or ".5" (numbers between -1 and 1 with a fraction) */
  leadingZero: 'keep' | 'always' | 'never'
}

export interface ProgramStyle {
  /** Between words on a line: as written, one space, or none */
  spacing: 'keep' | 'spaced' | 'compact'
  numbers: NumberStyle
  /** G words: G00 or G0 (G with a decimal point, such as G10.1, is never touched) */
  gCodes: 'keep' | 'padded' | 'short'
  mCodes: 'keep' | 'padded' | 'short'
  /** Tool numbers are written with at least this many digits (T1 -> T01) */
  toolDigits: number | null
  commentCase: 'keep' | 'upper'
  /** N words: leave, remove (not those a G70-G73 cycle jumps to), or number every block */
  numbering: 'keep' | 'strip' | 'every'
  numberStep: number
  /** Spindle on is M03 or M04 on every line that sets a speed (the direction depends on how the tool is mounted) */
  spindleWord: null | 'M03' | 'M04'
  /** The coolant-on word to use in place of M07 / M08 */
  coolantWord: null | 'M07' | 'M08'
  /** Lathe: the last tool ends with M30 only, with no M01 stop before it */
  dropLastStop: boolean
  /** Lathe: a tool's title comment becomes N1(TITLE), N2(TITLE) ... */
  titleBlockNumbers: boolean
  /** Lathe: O number taken from the drawing number (PI-1729 -> O1729, the next setup O1730) */
  programNoFromDrawing: boolean
  /** Siemens: lines put after the safety line of programs that mill (not of drilling-only ones) */
  millInitLines: string[]
  /** Siemens: lines put before the last M30 */
  endLines: string[]
  /** Siemens: the ";%_N_name_MPF" and ";$ PATH=/_N_MPF_DIR" lines at the top, as an NX post writes them */
  fileHeader: boolean
}

export interface PostStyle {
  name: StyleName
  label: string
  lathe: ProgramStyle
  fanucMill: ProgramStyle
  siemensMill: ProgramStyle
}

const plain: ProgramStyle = {
  spacing: 'keep',
  numbers: { integer: 'keep', zero: 'sameAsInteger', leadingZero: 'keep' },
  gCodes: 'keep', mCodes: 'keep', toolDigits: null, commentCase: 'keep',
  numbering: 'keep', numberStep: 1,
  spindleWord: null, coolantWord: null, dropLastStop: false, titleBlockNumbers: false, programNoFromDrawing: false,
  millInitLines: [], endLines: [], fileHeader: false,
}

/** What the CAM module writes today: no change at all */
export const DEFAULT_STYLE: PostStyle = { name: 'DEFAULT', label: 'Default', lathe: plain, fanucMill: plain, siemensMill: plain }

/**
 * Derived from the PI-1729 programs: the lathe files O1729 / O1730 (Fanuc, no spaces, ".0" on every number, G0 G1,
 * N1(TITLE) per tool, G92 S, coolant M7 / M9, the last tool ends M30) and the Siemens VMC files from the NX post
 * (G00 G01 M03 M06 M08, "Z60." and "Y0.0", no zero before a decimal point, N numbers on every block, SOFT COMPCAD FFWON,
 * the ;%_N_ file header). Guesses are listed in docs/cam.md. There is no Fanuc VMC program in the folder, so the
 * Fanuc milling style stays as it is.
 */
export const SHOP_STYLE: PostStyle = {
  name: 'SHOP',
  label: 'Shop style (PI-1729)',
  lathe: {
    ...plain,
    spacing: 'compact',
    numbers: { integer: 'dotZero', zero: 'dotZero', leadingZero: 'keep' },
    gCodes: 'short',
    titleBlockNumbers: true, dropLastStop: true, programNoFromDrawing: true, coolantWord: 'M07',
  },
  fanucMill: plain,
  siemensMill: {
    ...plain,
    numbers: { integer: 'dot', zero: 'dotZero', leadingZero: 'never' },
    gCodes: 'padded', mCodes: 'padded', toolDigits: 2,
    numbering: 'every', numberStep: 1,
    millInitLines: ['G642', 'SOFT', 'COMPCAD', 'FFWON'],
    fileHeader: true,
  },
}

/**
 * "Fanuc standard (from public sources)": layout and safety lines of FANUC milling programs only (fanucStd.ts, rules and
 * sources in reference/fanucMill.ts). It does not use the word-by-word restyler: every kind is left as it is there.
 * The PI-1729 shop style above is not touched by it.
 */
export const FANUC_STD_STYLE: PostStyle = { name: 'FANUC_STD', label: 'Fanuc standard (from public sources)', lathe: plain, fanucMill: plain, siemensMill: plain }

export const STYLES: Record<StyleName, PostStyle> = { DEFAULT: DEFAULT_STYLE, SHOP: SHOP_STYLE, FANUC_STD: FANUC_STD_STYLE }

/* ── Tokenizer ─────────────────────────────────────────────────────────────── */

export type Tok =
  | { t: 'ws'; s: string }
  | { t: 'word'; letter: string; num: string }
  | { t: 'comment'; s: string }
  | { t: 'other'; s: string }

const NUM = /[+-]?(?:\d+\.?\d*|\.\d+)/y

/** Splits one line. Joining the tokens (see `join`) with spacing "keep" gives the line back exactly. */
export function tokenize(line: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < line.length) {
    const c = line[i]
    if (c === ' ' || c === '\t') {
      let j = i + 1
      while (j < line.length && (line[j] === ' ' || line[j] === '\t')) j++
      out.push({ t: 'ws', s: line.slice(i, j) }); i = j
    } else if (c === ';') {
      out.push({ t: 'comment', s: line.slice(i) }); i = line.length
    } else if (c === '(') {
      const close = line.indexOf(')', i)
      if (close < 0) { out.push({ t: 'other', s: line.slice(i) }); i = line.length }
      else { out.push({ t: 'comment', s: line.slice(i, close + 1) }); i = close + 1 }
    } else if (/[A-Za-z]/.test(c)) {
      NUM.lastIndex = i + 1
      const m = NUM.exec(line)
      // A word is a letter and a number, not followed by something that would make it part of a longer name or number
      if (m && !/[._=]/.test(line[i + 1 + m[0].length] ?? '')) {
        out.push({ t: 'word', letter: c, num: m[0] }); i += 1 + m[0].length
      } else {
        // An identifier, a cycle call with its brackets, CR=.5 ...: kept whole
        let j = i, depth = 0, quoted = false
        for (; j < line.length; j++) {
          const d = line[j]
          if (d === '"') quoted = !quoted
          else if (!quoted) {
            if (d === '(') depth++
            else if (d === ')') depth = Math.max(0, depth - 1)
            else if (depth === 0 && (d === ' ' || d === '\t' || d === ';')) break
          }
        }
        out.push({ t: 'other', s: line.slice(i, j) }); i = j
      }
    } else {
      out.push({ t: 'other', s: c }); i++
    }
  }
  return out
}

const wordText = (t: Tok) => (t.t === 'word' ? t.letter + t.num : t.t === 'ws' || t.t === 'comment' || t.t === 'other' ? t.s : '')

/** Puts a line together again, with the chosen spacing between words that are next to each other */
export function join(toks: Tok[], spacing: ProgramStyle['spacing']): string {
  if (spacing === 'keep') return toks.map(wordText).join('')
  const parts = toks.filter((t, k) => !(t.t === 'ws' && (k === toks.length - 1)))
  let s = ''
  for (let k = 0; k < parts.length; k++) {
    const t = parts[k]
    if (t.t === 'ws') {
      const before = parts[k - 1], after = parts[k + 1]
      if (before?.t === 'word' && after?.t === 'word') s += spacing === 'spaced' ? ' ' : ''
      else s += t.s
    } else {
      const before = parts[k - 1]
      if (spacing === 'spaced' && t.t === 'word' && before?.t === 'word') s += ' '
      s += wordText(t)
    }
  }
  return s
}

/* ── Numbers ───────────────────────────────────────────────────────────────── */

/** Letters whose whole numbers may get a decimal point (a K may be a repeat count, so it is not one of them) */
const ADD_DOT = new Set(['X', 'Y', 'Z', 'U', 'W', 'I', 'J', 'A', 'B', 'C', 'F'])
/** Letters whose number is rewritten only if it already has a decimal point */
const IF_DOT = new Set(['R', 'Q', 'E', 'K', 'V'])

/** Writes a number in the chosen notation. The digits are kept; no arithmetic is done on them. */
export function formatNumber(raw: string, n: NumberStyle): string {
  const m = /^([+-]?)(\d*)(\.?)(\d*)$/.exec(raw)
  if (!m || (m[2] === '' && m[4] === '')) return raw
  const [, sign, int, , frac] = m
  const integral = /^0*$/.test(frac)
  if (integral) {
    const zero = /^0*$/.test(int)
    const form = zero && n.zero !== 'sameAsInteger' ? n.zero : n.integer
    if (form === 'keep') return raw
    return `${sign}${int || '0'}${form === 'dot' ? '.' : '.0'}`
  }
  let lead = int
  if (n.leadingZero === 'never' && /^0*$/.test(int)) lead = ''
  else if (n.leadingZero === 'always' && int === '') lead = '0'
  return `${sign}${lead}.${frac}`
}

const reformatCode = (digits: string, mode: 'keep' | 'padded' | 'short') => {
  if (mode === 'keep' || digits.includes('.') || !/^\d{1,2}$/.test(digits)) return digits
  if (mode === 'padded') return digits.padStart(2, '0')
  return digits.length === 2 && digits[0] === '0' ? digits.slice(1) : digits
}

/* ── Whole programs ────────────────────────────────────────────────────────── */

export interface PostContext {
  /** The item's drawing number, for the O number and the file name */
  drawingNo?: string
  /** Which program of its list this is (end A = 0, end B = 1 ...) */
  index?: number
  /** Overrides the kind found by looking at the text */
  kind?: ProgramKind
  /** The file name the Siemens header gives the program (without extension) */
  fileName?: string
}

/** A line without its block number */
const bare = (l: string | undefined) => (l ?? '').replace(/^\s*N\d+\s*/, '').trim()
const wordsOf = (toks: Tok[]) => toks.filter((t): t is Extract<Tok, { t: 'word' }> => t.t === 'word')
const hasWord = (toks: Tok[], letter: string, value: number) => wordsOf(toks).some(w => w.letter === letter && Number(w.num) === value)
const lineWords = (line: string) => wordsOf(tokenize(line))

export function detectKind(lines: string[]): ProgramKind {
  const words = lines.flatMap(lineWords)
  if (words.some(w => w.letter === 'G' && [96, 97, 99].includes(Number(w.num)))) return 'LATHE'
  if (lines.find(l => l.trim() !== '')?.trim() === '%' || words.some(w => w.letter === 'G' && [43, 98].includes(Number(w.num)))) return 'FANUC_MILL'
  return 'SIEMENS_MILL'
}

/** The block numbers the cycles G70-G73 jump to: they must stay where they are */
function referencedBlocks(lines: string[]): Set<number> {
  const keep = new Set<number>()
  for (const l of lines) {
    const w = lineWords(l)
    if (w.some(x => x.letter === 'G' && Number(x.num) >= 70 && Number(x.num) <= 73)) {
      for (const x of w) if ((x.letter === 'P' || x.letter === 'Q') && /^\d+$/.test(x.num)) keep.add(Number(x.num))
    }
  }
  return keep
}

const programNumberOf = (drawingNo: string | undefined): number | null => {
  const groups = drawingNo?.match(/\d+/g)
  if (!groups) return null
  const g = groups.find(x => x.length >= 3 && x.length <= 4) ?? groups[0]
  const n = Number(g.slice(-4))
  return n >= 1 ? n : null
}

/** Restyles one program. Pure: same text, style and context always give the same text. */
export function restyle(code: string, style: ProgramStyle, ctx: PostContext = {}): string {
  const eol = code.includes('\r\n') ? '\r\n' : '\n'
  let lines = code.split(/\r?\n/)
  const kind = ctx.kind ?? detectKind(lines)
  const fixed = referencedBlocks(lines)

  /* 1. Word by word */
  const toks = lines.map(tokenize)
  const isOLine = (k: number) => k < 4 && toks[k].find(t => t.t !== 'ws')?.t === 'word' && (toks[k].find(t => t.t !== 'ws') as { letter: string }).letter === 'O'
  const restyled = toks.map((line, k) => {
    for (const t of line) {
      if (t.t === 'ws' || t.t === 'comment') continue
      if (t.t === 'word') {
        const raw = t.num
        if (t.letter === 'G') t.num = reformatCode(raw, style.gCodes)
        else if (t.letter === 'M') {
          t.num = reformatCode(raw, style.mCodes)
          const v = Number(raw)
          if (style.coolantWord && (v === 7 || v === 8) && /^\d+$/.test(raw)) { t.num = style.coolantWord.slice(1) }
          if (style.spindleWord && (v === 3 || v === 4) && /^\d+$/.test(raw) && line.some(x => x.t === 'word' && x.letter === 'S')) t.num = style.spindleWord.slice(1)
        } else if (t.letter === 'T' && style.toolDigits && /^\d+$/.test(raw)) t.num = raw.padStart(style.toolDigits, '0')
        else if (ADD_DOT.has(t.letter) || (IF_DOT.has(t.letter) && raw.includes('.'))) t.num = formatNumber(raw, style.numbers)
        else if (t.letter === 'O' && isOLine(k) && style.programNoFromDrawing && kind === 'LATHE') {
          const base = programNumberOf(ctx.drawingNo)
          const n = base === null ? null : base + (ctx.index ?? 0)
          if (n !== null && n <= 9999) t.num = String(n).padStart(4, '0')
        }
      }
    }
    return line
  })
  if (style.commentCase === 'upper') {
    for (const line of restyled) for (const t of line) if (t.t === 'comment') t.s = t.s.toUpperCase()
  }
  lines = restyled.map((line, k) => {
    let text = join(line, style.spacing)
    // The program number line: the name follows without a space when the words are packed
    if (style.spacing === 'compact' && isOLine(k)) text = text.replace(/^(O\d+)\s+(?=[(;])/, '$1')
    return text
  })

  /* 2. A tool's title becomes N1(TITLE) */
  if (style.titleBlockNumbers && kind === 'LATHE') {
    let n = 0
    const nextFree = () => { do n++; while (fixed.has(n)); return n }
    for (let k = 0; k < lines.length - 1; k++) {
      const t = tokenize(lines[k]).filter(x => x.t !== 'ws')
      const next = tokenize(lines[k + 1]).filter(x => x.t !== 'ws')
      if (t.length === 1 && t[0].t === 'comment' && t[0].s.startsWith('(') && next[0]?.t === 'word' && next[0].letter === 'G' && Number(next[0].num) === 21) {
        lines[k] = `N${nextFree()}${t[0].s}`
      }
    }
  }

  /* 3. The last stop before the end of the program */
  if (style.dropLastStop && kind === 'LATHE') {
    const ends = lines.map(l => tokenize(l).filter(x => x.t === 'word'))
    const m30 = ends.findIndex(w => w.length === 1 && w[0].letter === 'M' && Number(w[0].num) === 30)
    if (m30 > 0 && ends[m30 - 1].length === 1 && ends[m30 - 1][0].letter === 'M' && Number(ends[m30 - 1][0].num) === 1) lines.splice(m30 - 1, 1)
  }

  /* 4. Siemens: file header, extra start-up lines, closing lines */
  if (kind === 'SIEMENS_MILL') {
    const words = lines.flatMap(lineWords)
    const milling = words.some(w => w.letter === 'G' && [1, 2, 3].includes(Number(w.num)))
    if (style.millInitLines.length && milling) {
      const at = lines.findIndex(l => hasWord(tokenize(l), 'G', 17))
      if (at >= 0 && bare(lines[at + 1]) !== style.millInitLines[0]) lines.splice(at + 1, 0, ...style.millInitLines)
    }
    if (style.endLines.length) {
      const m30 = lines.map(bare).lastIndexOf('M30')
      if (m30 >= 0 && bare(lines[m30 - 1]) !== style.endLines.at(-1)) lines.splice(m30, 0, ...style.endLines)
    }
    if (style.fileHeader && ctx.fileName && !lines.some(l => l.startsWith(';%_N_'))) {
      lines.unshift(`;%_N_${ctx.fileName.replace(/[^A-Za-z0-9_-]/g, '_')}_MPF`, ';$ PATH=/_N_MPF_DIR')
    }
  }

  /* 5. Block numbers */
  if (style.numbering === 'strip') {
    lines = lines.map(l => {
      const t = tokenize(l)
      const first = t.findIndex(x => x.t !== 'ws')
      const w = t[first]
      if (w?.t === 'word' && w.letter === 'N' && /^\d+$/.test(w.num) && !fixed.has(Number(w.num))) {
        t.splice(first, 1)
        if (t[first]?.t === 'ws') t.splice(first, 1)
        return join(t, 'keep')
      }
      return l
    })
  } else if (style.numbering === 'every') {
    const used = new Set<number>(fixed)
    for (const l of lines) for (const w of lineWords(l)) if (w.letter === 'N' && /^\d+$/.test(w.num)) used.add(Number(w.num))
    let n = 0
    const step = Math.max(1, style.numberStep)
    lines = lines.map(l => {
      const t = tokenize(l).filter(x => x.t !== 'ws')
      if (!t.length || t.every(x => x.t === 'comment')) return l
      const w = t[0]
      if (w.t === 'other' && (w.s === '%' || w.s.startsWith('%'))) return l
      if (w.t === 'word' && (w.letter === 'N' || w.letter === 'O')) return l
      do n += step; while (used.has(n))
      used.add(n)
      return `N${n} ${l.replace(/^\s+/, '')}`
    })
  }

  return lines.join(eol)
}

/** Which style and kind of program apply */
export function styleFor(post: PostStyle, kind: ProgramKind): ProgramStyle {
  return kind === 'LATHE' ? post.lathe : kind === 'FANUC_MILL' ? post.fanucMill : post.siemensMill
}

/** Restyles a program with a whole style (the kind of program is read from its text) */
export function restyleProgram(code: string, post: PostStyle, ctx: PostContext = {}): string {
  if (post.name === 'DEFAULT') return code
  const kind = ctx.kind ?? detectKind(code.split(/\r?\n/))
  return restyle(code, styleFor(post, kind), { ...ctx, kind })
}

/**
 * THE HOOK. Call it on the programs a request makes, with the style the person chose (undefined = default).
 * Returns copies with the `code` restyled; with the default style the very same array comes back.
 * Everything else about a program (notes, minutes, tools, tool path) is untouched.
 */
export function styledPrograms<T extends { code: string }>(programs: T[], style: StyleName | undefined, ctx: { drawingNo?: string; dialect?: MillDialect; lathe?: LatheController; fanucStd?: Partial<FanucStdOptions> } = {}): T[] {
  const post = STYLES[style ?? 'DEFAULT']
  const targets = { mill: ctx.dialect, lathe: ctx.lathe }
  const translate = needsTranslation(targets)
  if (post.name === 'DEFAULT' && !translate) return programs
  const base = (ctx.drawingNo ?? 'PROGRAM').replace(/[^A-Za-z0-9_-]/g, '_')
  // Lathe setups and milling sides are numbered separately, so a list of both would count end A and side A alike
  const seen: Record<string, number> = {}
  return programs.map(p => {
    const kind = detectKind(p.code.split(/\r?\n/))
    const index = seen[kind] ?? 0
    seen[kind] = index + 1
    // First the control's own forms (Haas, Mitsubishi, Heidenhain); the shop style then only restyles the words (Heidenhain ISO keeps its own layout)
    const code = translate ? translateProgram(p.code, kind, targets) : p.code
    if (post.name === 'FANUC_STD') {
      // Only Fanuc milling text of a Fanuc-dialect request; the other controls' own forms and every lathe program stay as they are
      return kind === 'FANUC_MILL' && (ctx.dialect === undefined || ctx.dialect === 'FANUC') ? { ...p, code: applyFanucStandard(code, ctx.fanucStd).code } : { ...p, code }
    }
    if (post.name === 'DEFAULT' || (ctx.dialect === 'HEIDENHAIN_ISO' && kind !== 'LATHE')) return { ...p, code }
    return { ...p, code: restyleProgram(code, post, { drawingNo: ctx.drawingNo, index, kind, fileName: `${base}-${index + 1}` }) }
  })
}

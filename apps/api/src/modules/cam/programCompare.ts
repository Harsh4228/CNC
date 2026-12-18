// Compares two NC programs — ours and the shop's own — block by block. It ignores line numbers, comments, the program
// number line and spacing, lines the blocks up (longest common run of equal blocks), and for blocks that differ it names
// which words differ and of what kind (tool, speed, feed, offsets, cycle, depth, position, M-code). It does NOT say
// which program is right. The summary lists tool order, cycles used, cutting moves and the estimated time of both.
import { readCodeTime } from './codeTime'
import { readLatheTime } from './codeTimeLathe'

export type DiffKind = 'tool' | 'speed' | 'feed' | 'offset' | 'cycle' | 'depth' | 'position' | 'mcode' | 'motion' | 'other'
export interface DiffNote { kind: DiffKind; text: string }
export interface Side { n: number; text: string }
export interface DiffRow { type: 'same' | 'changed' | 'only_ours' | 'only_theirs'; ours: Side | null; theirs: Side | null; notes: DiffNote[] }
export interface Estimate { minutes: number | null; unreadLines: number; note: string | null }
export interface CompareSummary {
  blocks: { ours: number; theirs: number; same: number; changed: number; onlyOurs: number; onlyTheirs: number }
  toolOrder: { ours: string[]; theirs: string[]; same: boolean; sameTools: boolean }
  cycles: { ours: Record<string, number>; theirs: Record<string, number> }
  cutMoves: { ours: number; theirs: number }
  movedBlocks: number
  time: { ours: Estimate; theirs: Estimate }
  byKind: Partial<Record<DiffKind, number>>
  lines: string[]
}
export interface CompareResult { rows: DiffRow[]; summary: CompareSummary }

export const MAX_LINES = 6000
const MAX_CELLS = 16_000_000

const CYCLES: Record<string, string> = {
  G71: 'rough turning cycle', G72: 'rough facing cycle', G70: 'finishing cycle', G73: 'chip-breaking peck cycle', G74: 'peck / left-hand tap cycle',
  G75: 'grooving cycle', G76: 'fine bore / thread cycle', G32: 'thread cut', G92: 'thread cycle', G81: 'drill cycle', G82: 'drill with dwell',
  G83: 'deep-hole peck drill', G84: 'tap cycle', G85: 'bore, feed out', G86: 'bore, spindle stop', G87: 'back bore', G88: 'bore, manual', G89: 'bore with dwell',
}
const OFFSET_G = new Set([54, 55, 56, 57, 58, 59, 43, 44, 49, 40, 41, 42, 10, 92.1])

/** Words of one block, in order, upper case, numbers in one form (10. = 10.0 = 10). Comments and spacing are gone. */
export function readBlock(raw: string): string[] {
  const text = raw.replace(/\([^)]*\)/g, ' ').replace(/;.*$/, '').replace(/^\s*N\s*\d+/i, ' ').toUpperCase()
  const out: string[] = []
  const re = /([A-Z])\s*([-+]?\s*(?:\d+\.?\d*|\.\d+))|(\S+)/g
  for (const m of text.matchAll(re)) {
    if (m[1]) { const n = Number(m[2].replace(/\s/g, '')); out.push(`${m[1]}${Number.isFinite(n) ? String(n) : m[2]}`) } else if (m[3] && m[3] !== '%') out.push(m[3])
  }
  return out
}
const isProgramNo = (words: string[]) => words.length === 1 && /^O\d+$/.test(words[0])

interface Line { n: number; text: string; words: string[]; key: string }
const prepare = (code: string): Line[] => {
  const out: Line[] = []
  code.replace(/\r/g, '').split('\n').forEach((text, i) => {
    const words = readBlock(text)
    if (!words.length || isProgramNo(words)) return
    out.push({ n: i + 1, text: text.trim(), words, key: words.join(' ') })
  })
  return out
}

const letterOf = (w: string) => w[0]
const valueOf = (w: string) => w.slice(1)

function kindOfLetter(l: string): DiffKind {
  if (l === 'T') return 'tool'
  if (l === 'S') return 'speed'
  if (l === 'F') return 'feed'
  if (l === 'D' || l === 'H') return 'offset'
  if (l === 'Z') return 'depth'
  if (l === 'X' || l === 'Y' || l === 'A' || l === 'B' || l === 'C') return 'position'
  if (l === 'M') return 'mcode'
  if (l === 'I' || l === 'J' || l === 'K' || l === 'R' || l === 'Q' || l === 'P') return 'cycle'
  return 'other'
}
const LABEL: Record<DiffKind, string> = {
  tool: 'Tool', speed: 'Spindle speed', feed: 'Feed', offset: 'Offset', cycle: 'Cycle value', depth: 'Depth / Z', position: 'Position',
  mcode: 'M-code', motion: 'Move type', other: 'Word',
}

/** Plain-words notes for two blocks that are not equal */
export function noteWords(a: string[], b: string[]): DiffNote[] {
  const notes: DiffNote[] = []
  const gs = (w: string[]) => w.filter(x => letterOf(x) === 'G').map(x => Number(valueOf(x)))
  const ga = gs(a), gb = gs(b)
  const onlyA = ga.filter(g => !gb.includes(g)), onlyB = gb.filter(g => !ga.includes(g))
  const g = (n: number) => `G${n}`
  const cycleA = onlyA.filter(n => CYCLES[g(n)]), cycleB = onlyB.filter(n => CYCLES[g(n)])
  if (cycleA.length || cycleB.length) {
    const d = (l: number[]) => (l.length ? l.map(n => `${g(n)} (${CYCLES[g(n)]})`).join(', ') : 'no cycle')
    notes.push({ kind: 'cycle', text: `Cycle: ours ${d(cycleA)}, theirs ${d(cycleB)}.` })
  }
  const offA = onlyA.filter(n => OFFSET_G.has(n) && !CYCLES[g(n)]), offB = onlyB.filter(n => OFFSET_G.has(n) && !CYCLES[g(n)])
  if (offA.length || offB.length) notes.push({ kind: 'offset', text: `Offset / compensation word: ours ${offA.map(g).join(', ') || 'none'}, theirs ${offB.map(g).join(', ') || 'none'}.` })
  const restA = onlyA.filter(n => !CYCLES[g(n)] && !OFFSET_G.has(n)), restB = onlyB.filter(n => !CYCLES[g(n)] && !OFFSET_G.has(n))
  if (restA.length || restB.length) notes.push({ kind: 'motion', text: `G-word: ours ${restA.map(g).join(', ') || 'none'}, theirs ${restB.map(g).join(', ') || 'none'}.` })

  const letters = [...new Set([...a, ...b].map(letterOf))].filter(l => /[A-Z]/.test(l) && l !== 'G' && l !== 'N')
  for (const l of letters) {
    const va = a.filter(x => letterOf(x) === l).map(valueOf), vb = b.filter(x => letterOf(x) === l).map(valueOf)
    if (va.join(',') === vb.join(',')) continue
    let kind = kindOfLetter(l)
    // a Q, R, P, I, J, K value only is a "cycle value" when the block has a cycle; with G2 / G3 it is the arc centre or radius
    if (kind === 'cycle' && ![...ga, ...gb].some(n => CYCLES[g(n)])) kind = 'position'
    notes.push({ kind, text: `${LABEL[kind]} ${l}: ours ${va.length ? va.join(' / ') : 'not written'}, theirs ${vb.length ? vb.join(' / ') : 'not written'}.` })
  }
  const textA = a.filter(x => !/^[A-Z]-?[\d.]+$/.test(x)).join(' '), textB = b.filter(x => !/^[A-Z]-?[\d.]+$/.test(x)).join(' ')
  if (textA !== textB) notes.push({ kind: 'other', text: `Other text: ours "${textA || 'none'}", theirs "${textB || 'none'}".` })
  return notes
}

/** Equal-block alignment: matching pairs [indexInA, indexInB]. Common start and end are cut off first so long programs stay fast. */
function align(a: string[], b: string[]): [number, number][] {
  const pairs: [number, number][] = []
  let s = 0
  while (s < a.length && s < b.length && a[s] === b[s]) { pairs.push([s, s]); s++ }
  let ea = a.length, eb = b.length
  const tail: [number, number][] = []
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; tail.push([ea, eb]) }
  const n = ea - s, m = eb - s
  if (n > 0 && m > 0) {
    if (n * m > MAX_CELLS) throw new Error('These programs differ too much in too many lines to line up. Compare a shorter part of each.')
    const w = m + 1
    const t = new Uint16Array((n + 1) * w)
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      t[i * w + j] = a[s + i] === b[s + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
    }
    let i = 0, j = 0
    while (i < n && j < m) {
      if (a[s + i] === b[s + j]) { pairs.push([s + i, s + j]); i++; j++ } else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++
      else j++
    }
  }
  return [...pairs, ...tail.reverse()]
}

const toolList = (lines: Line[]): string[] => {
  const out: string[] = []
  for (const l of lines) {
    for (const w of l.words) {
      if (letterOf(w) !== 'T' || !/^T[\d.]+$/.test(w)) continue
      const t = `T${valueOf(w)}`
      if (out[out.length - 1] !== t) out.push(t)
    }
  }
  return out
}

const cycleCount = (lines: Line[]): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const l of lines) for (const w of l.words) if (letterOf(w) === 'G' && CYCLES[`G${valueOf(w)}`]) out[`G${valueOf(w)}`] = (out[`G${valueOf(w)}`] ?? 0) + 1
  return out
}

/** Blocks that cut: a G1 / G2 / G3 move (modal) that has an axis word. Blocks of a canned cycle are counted as cycles, not moves. */
const MODAL_CYCLES = new Set([73, 74, 76, 81, 82, 83, 84, 85, 86, 87, 88, 89])
const cutMoves = (lines: Line[]): number => {
  let mode = 0, n = 0, cycle = false
  for (const l of lines) {
    let hasCycle = false
    for (const w of l.words) {
      if (letterOf(w) !== 'G') continue
      const v = Number(valueOf(w))
      if (v === 0 || v === 1 || v === 2 || v === 3) { mode = v; cycle = false } else if (v === 80) cycle = false
      else if (MODAL_CYCLES.has(v)) { cycle = true; hasCycle = true }
    }
    if (mode >= 1 && !cycle && !hasCycle && l.words.some(w => /^[XYZABC]/.test(w))) n++
  }
  return n
}

const estimate = (code: string, lathe: boolean): Estimate => {
  try {
    const t = lathe ? readLatheTime(code) : readCodeTime(code, 50)
    return { minutes: Math.round(t.cutMin * 100) / 100, unreadLines: t.unread, note: 'Cutting time at the programmed feeds only (no rapids, no tool changes).' }
  } catch { return { minutes: null, unreadLines: 0, note: 'The time reader could not read this program.' } }
}

const names = (l: string[]) => (l.length ? l.join(' → ') : 'no tool words')
const cycleText = (c: Record<string, number>) => (Object.keys(c).length ? Object.entries(c).map(([k, v]) => `${k} ×${v}`).join(', ') : 'none')

export function compareProgramText(ours: string, theirs: string, opts: { lathe?: boolean } = {}): CompareResult {
  const A = prepare(ours), B = prepare(theirs)
  if (A.length > MAX_LINES || B.length > MAX_LINES) throw new Error(`A program can have at most ${MAX_LINES} blocks to compare.`)
  const pairs = align(A.map(l => l.key), B.map(l => l.key))
  const rows: DiffRow[] = []
  const side = (l: Line): Side => ({ n: l.n, text: l.text })
  let ia = 0, ib = 0
  const flush = (ea: number, eb: number) => {
    const da = A.slice(ia, ea), db = B.slice(ib, eb)
    const paired = Math.min(da.length, db.length)
    for (let k = 0; k < paired; k++) rows.push({ type: 'changed', ours: side(da[k]), theirs: side(db[k]), notes: noteWords(da[k].words, db[k].words) })
    for (const l of da.slice(paired)) rows.push({ type: 'only_ours', ours: side(l), theirs: null, notes: [{ kind: 'other', text: 'This block is only in our program.' }] })
    for (const l of db.slice(paired)) rows.push({ type: 'only_theirs', ours: null, theirs: side(l), notes: [{ kind: 'other', text: 'This block is only in the shop program.' }] })
  }
  for (const [pa, pb] of pairs) {
    flush(pa, pb)
    rows.push({ type: 'same', ours: side(A[pa]), theirs: side(B[pb]), notes: [] })
    ia = pa + 1; ib = pb + 1
  }
  flush(A.length, B.length)

  const count = (t: DiffRow['type']) => rows.filter(r => r.type === t).length
  const byKind: Partial<Record<DiffKind, number>> = {}
  for (const r of rows) for (const n of r.notes) if (r.type === 'changed') byKind[n.kind] = (byKind[n.kind] ?? 0) + 1
  const lonelyOurs = new Map<string, number>()
  for (const r of rows) if (r.type === 'only_ours') { const k = readBlock(r.ours!.text).join(' '); lonelyOurs.set(k, (lonelyOurs.get(k) ?? 0) + 1) }
  let moved = 0
  for (const r of rows) if (r.type === 'only_theirs') { const k = readBlock(r.theirs!.text).join(' '); const c = lonelyOurs.get(k) ?? 0; if (c > 0) { moved++; lonelyOurs.set(k, c - 1) } }

  const lathe = opts.lathe ?? (/\bG9[6-9]\b|\bG7[0126]\b/.test(ours) || /\bG9[6-9]\b|\bG7[0126]\b/.test(theirs))
  const tOurs = toolList(A), tTheirs = toolList(B)
  const cOurs = cycleCount(A), cTheirs = cycleCount(B)
  const mOurs = cutMoves(A), mTheirs = cutMoves(B)
  const time = { ours: estimate(ours, lathe), theirs: estimate(theirs, lathe) }
  const sameTools = [...new Set(tOurs)].sort().join() === [...new Set(tTheirs)].sort().join()
  const summary: CompareSummary = {
    blocks: { ours: A.length, theirs: B.length, same: count('same'), changed: count('changed'), onlyOurs: count('only_ours'), onlyTheirs: count('only_theirs') },
    toolOrder: { ours: tOurs, theirs: tTheirs, same: tOurs.join() === tTheirs.join(), sameTools },
    cycles: { ours: cOurs, theirs: cTheirs }, cutMoves: { ours: mOurs, theirs: mTheirs }, movedBlocks: moved, time, byKind, lines: [],
  }
  const L = summary.lines
  L.push(`Tool order: ${summary.toolOrder.same ? `the same (${names(tOurs)}).` : `ours ${names(tOurs)}; theirs ${names(tTheirs)}${sameTools ? ' (same tools, different order)' : ''}.`}`)
  L.push(`Cycles: ours ${cycleText(cOurs)}; theirs ${cycleText(cTheirs)}.`)
  L.push(`Cutting moves: ours ${mOurs}; theirs ${mTheirs}.`)
  const tm = (e: Estimate) => (e.minutes === null ? 'not read' : `${e.minutes} min${e.unreadLines ? ` (${e.unreadLines} line(s) not read)` : ''}`)
  L.push(`Estimated cutting time: ours ${tm(time.ours)}; theirs ${tm(time.theirs)}.`)
  L.push(`${summary.blocks.same} blocks are the same, ${summary.blocks.changed} differ in some words, ${summary.blocks.onlyOurs} are only in ours, ${summary.blocks.onlyTheirs} only in the shop program.`)
  if (moved) L.push(`${moved} block(s) appear in both programs but in a different place (the order of operations differs there).`)
  return { rows, summary }
}

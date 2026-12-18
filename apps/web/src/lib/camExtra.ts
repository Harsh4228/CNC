// The form values of the extra by-hand operations (thread milling, deep-hole drilling, rest milling, engraving) turned
// into an operation for the server, or a plain message saying what is missing. The server checks everything again.
import type { CamExtraKind, CamManualOperation } from './api'

export const EXTRA_LABELS: Record<CamExtraKind, string> = {
  THREAD_MILL: 'Thread milling (hole or boss)',
  DEEP_DRILL: 'Deep-hole drilling (peck)',
  REST: 'Rest milling (corners left by a bigger cutter)',
  ENGRAVE: 'Engraving (single-stroke text)',
  BACK_BORE: 'Back boring (Fanuc G87, through holes)',
  GUN_DRILL: 'Gun drilling (deep, long pecks)',
}

export interface ExtraForm {
  toolNo: string; toolDia: string; rpm: string; feed: string
  // thread mill
  majorDia: string; pitch: string; external: boolean; leftHand: boolean; conventionalThread: boolean; threadDepth: string; cutLength: string; centres: string; side: 'A' | 'B'
  // deep drill
  peck: string; chipBreak: boolean; retract: string; coolantThrough: boolean
  // rest
  bigDia: string
  // back boring: the hole already there; the shift (blank = worked out)
  preDia: string; shift: string
  // engrave
  text: string; height: string; depth: string; x: string; y: string; angle: string
}

export const EMPTY_EXTRA: ExtraForm = {
  toolNo: '', toolDia: '', rpm: '', feed: '',
  majorDia: '', pitch: '', external: false, leftHand: false, conventionalThread: false, threadDepth: '', cutLength: '', centres: '', side: 'A',
  peck: '', chipBreak: false, retract: '', coolantThrough: false,
  bigDia: '',
  preDia: '', shift: '',
  text: '', height: '5', depth: '0.3', x: '0', y: '0', angle: '0',
}

const num = (v: string) => (v.trim() === '' ? undefined : Number(v))
const positive = (v: string) => { const n = num(v); return n !== undefined && Number.isFinite(n) && n > 0 ? n : undefined }

/** "10 5; 20 5" or "10,5 20,5" -> [[10,5],[20,5]] */
export function parseCentres(text: string): [number, number][] | null {
  const parts = text.split(/[;\n]/).map(s => s.trim()).filter(Boolean)
  const out = parts.map(p => p.split(/[\s,]+/).map(Number))
  return out.length && out.every(c => c.length === 2 && c.every(Number.isFinite)) ? out.map(c => [c[0], c[1]] as [number, number]) : null
}

export function buildExtraOp(kind: CamExtraKind, f: ExtraForm, chosen: string[], nextTool: number): { op: CamManualOperation } | { error: string } {
  const toolNo = num(f.toolNo) ?? nextTool
  const base = { kind, toolNo, features: chosen, toolDia: positive(f.toolDia), rpm: num(f.rpm), feed: num(f.feed) }
  const holes = chosen.filter(id => id.startsWith('H')), pockets = chosen.filter(id => id.startsWith('P'))
  if (kind === 'THREAD_MILL') {
    if (!positive(f.toolDia)) return { error: 'Give the thread mill diameter' }
    if (!positive(f.majorDia) || !positive(f.pitch)) return { error: 'Give the thread diameter and pitch' }
    const common = {
      ...base, majorDia: Number(f.majorDia), thread: { name: `M${Number(f.majorDia)}x${Number(f.pitch)}`, pitch: Number(f.pitch) },
      threadDepth: positive(f.threadDepth), cutLength: positive(f.cutLength),
      ...(f.leftHand ? { leftHand: true } : {}), ...(f.conventionalThread ? { conventionalThread: true } : {}),
    }
    if (f.external) {
      const at = parseCentres(f.centres)
      if (!at) return { error: 'Type the boss centres as X Y, one pair per line' }
      if (!positive(f.threadDepth)) return { error: 'Give the thread length from the outer face' }
      return { op: { ...common, features: [], external: true, at, side: f.side } }
    }
    if (!holes.length || pockets.length) return { error: 'Click the holes to thread on the model' }
    return { op: { ...common, features: holes } }
  }
  if (kind === 'DEEP_DRILL') {
    if (!holes.length || pockets.length) return { error: 'Click the holes to drill on the model' }
    return { op: { ...base, features: holes, peck: positive(f.peck), ...(f.chipBreak ? { chipBreak: true, retract: positive(f.retract) } : {}), ...(f.coolantThrough ? { coolantThrough: true } : {}) } }
  }
  if (kind === 'BACK_BORE') {
    if (!positive(f.toolDia)) return { error: 'Give the boring bar diameter' }
    if (!positive(f.preDia)) return { error: 'Give the diameter of the hole already there' }
    if (!holes.length || pockets.length) return { error: 'Click the through holes to back bore' }
    return { op: { ...base, features: holes, preDia: positive(f.preDia), shift: positive(f.shift) } }
  }
  if (kind === 'GUN_DRILL') {
    if (!holes.length || pockets.length) return { error: 'Click the holes to gun drill on the model' }
    return { op: { ...base, features: holes, peck: positive(f.peck) } }
  }
  if (kind === 'REST') {
    if (!positive(f.toolDia)) return { error: 'Give the diameter of the smaller cutter' }
    if (!pockets.length || holes.length) return { error: 'Click the pocket to clean' }
    return { op: { ...base, features: pockets, bigDia: positive(f.bigDia) } }
  }
  if (!f.text.trim()) return { error: 'Type the text' }
  if (!/^[A-Za-z0-9 ./:-]+$/.test(f.text.trim())) return { error: 'The stroke font has letters, digits, space and - . / : only' }
  if (!positive(f.toolDia)) return { error: 'Give the tool tip diameter' }
  if (!positive(f.height) || !positive(f.depth)) return { error: 'Give the letter height and depth' }
  if (holes.length || pockets.length > 1) return { error: 'Choose one pocket (its floor), or nothing for the outer face' }
  return { op: { ...base, features: pockets, text: f.text.trim(), height: Number(f.height), depth: Number(f.depth), x: num(f.x) ?? 0, y: num(f.y) ?? 0, angle: num(f.angle) ?? 0, ...(pockets.length ? {} : { side: f.side }) } }
}

/** One line for the operation list */
export function extraSummary(o: CamManualOperation): string {
  switch (o.kind) {
    case 'THREAD_MILL': return `${o.thread?.name ?? ''}${o.leftHand ? ' left hand' : ''}${o.external ? ` external at ${o.at?.length ?? 0} centre(s), side ${o.side}` : ' internal'}${o.cutLength ? ' · multi-tooth' : ''}${o.conventionalThread ? ' · conventional' : ' · climb'}`
    case 'DEEP_DRILL': return `${o.chipBreak ? 'chip-breaking (G73)' : 'full retract (G83)'}${o.peck ? ` · peck ${o.peck}` : ''}${o.coolantThrough ? ' · coolant through' : ''}`
    case 'BACK_BORE': return `bar Ø${o.toolDia} through Ø${o.preDia}${o.shift ? ` · shift ${o.shift}` : ' · shift worked out'}`
    case 'GUN_DRILL': return `long pecks${o.peck ? ` of ${o.peck}` : ' (3 diameters)'}`
    case 'REST': return `after Ø${o.bigDia ?? 'the earlier cutter'}`
    case 'ENGRAVE': return `"${o.text}" ${o.height} mm high, ${o.depth} mm deep`
    default: return ''
  }
}

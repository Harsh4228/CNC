// The form values of the T-slot / dovetail operations and of the 4th-axis wrapping operations turned into an
// operation for the server, or a plain message saying what is missing. The server checks everything again against the
// model, the cutter and the machine.
import type { CamLibraryTool, CamManualOperation, CamUndercutKind, CamWrapKind } from './api'

export const UNDERCUT_LABELS: Record<CamUndercutKind, string> = { T_SLOT: 'T-slot (typed slot, T-slot cutter)', DOVETAIL: 'Dovetail slot (typed, dovetail cutter)' }
export const WRAP_LABELS: Record<CamWrapKind, string> = { WRAP_TEXT: 'Wrapped engraving (4th axis)', WRAP_PATH: 'Wrapped slot or contour (4th axis)' }
export const UNDERCUT_HELP: Record<CamUndercutKind | CamWrapKind, string> = {
  T_SLOT: 'A slot with a wider head under a narrower throat. The model does not hold the undercut, so you type it. The throat must already be milled by an operation placed before this one.',
  DOVETAIL: 'A slot whose walls lean outward to a wider floor. You type the opening, the depth and the wall angle. The throat must already be milled by an operation placed before this one.',
  WRAP_TEXT: 'Text drawn flat and wrapped round a cylinder, written as moves of the rotary axis and the axis along the part. Needs a machine with that rotary axis and a Fanuc control.',
  WRAP_PATH: 'A slot or contour drawn flat as points (mm round the part, mm along it from the face of end A) and wrapped round a cylinder. The cutter centre follows the line. Fanuc and a machine with that rotary axis only.',
}

export interface UndercutForm {
  toolNo: string; toolDia: string; rpm: string; feed: string
  // slot
  side: 'A' | 'B'; axis: 'X' | 'Y'; across: string; from: string; to: string; entry: 'OPEN_END' | 'RELIEF'
  throatWidth: string; depth: string; headWidth: string; throatDepth: string; angle: string
  neckDia: string; headThick: string; neckLength: string; flankAngle: string
  // wrap
  rotaryAxis: 'A' | 'B'; diameter: string; wrapDepth: string; startAngle: string; startAlong: string
  text: string; height: string; textAngle: string; path: string; closed: boolean
}
export const EMPTY_UNDERCUT: UndercutForm = {
  toolNo: '', toolDia: '', rpm: '', feed: '',
  side: 'A', axis: 'X', across: '0', from: '', to: '', entry: 'RELIEF',
  throatWidth: '', depth: '', headWidth: '', throatDepth: '', angle: '',
  neckDia: '', headThick: '', neckLength: '', flankAngle: '',
  rotaryAxis: 'A', diameter: '', wrapDepth: '0.2', startAngle: '0', startAlong: '0',
  text: '', height: '4', textAngle: '0', path: '', closed: false,
}

const num = (v: string) => (v.trim() === '' ? undefined : Number(v))
const positive = (v: string) => { const n = num(v); return n !== undefined && Number.isFinite(n) && n > 0 ? n : undefined }
const finite = (v: string) => { const n = num(v); return n !== undefined && Number.isFinite(n) ? n : undefined }

/** "0 0" per line: mm round the part and mm along it */
export function parsePath(text: string): [number, number][] | null {
  const rows = text.split(/[;\n]/).map(s => s.trim()).filter(Boolean).map(p => p.split(/[\s,]+/).map(Number))
  return rows.length && rows.every(c => c.length === 2 && c.every(Number.isFinite)) ? rows.map(c => [c[0], c[1]] as [number, number]) : null
}

/** The cutter's sizes filled from a library tool (T-slot cutter or dovetail cutter) */
export function fromLibrary(t: CamLibraryTool): Partial<UndercutForm> {
  const s = (v: string | null) => (v === null ? '' : String(Number(v)))
  return { toolDia: s(t.diameterMm), neckDia: s(t.neckDiameterMm), headThick: s(t.headThicknessMm), neckLength: s(t.neckLengthMm), flankAngle: s(t.flankAngleDeg) }
}

export function buildUndercutOp(kind: CamUndercutKind | CamWrapKind, f: UndercutForm, chosen: string[], nextTool: number): { op: CamManualOperation } | { error: string } {
  const toolNo = num(f.toolNo) ?? nextTool
  const base = { kind, toolNo, toolDia: positive(f.toolDia), rpm: num(f.rpm), feed: num(f.feed) }
  if (chosen.length) return { error: 'No hole or pocket is picked for this operation. Clear the chosen features' }
  if (kind === 'WRAP_TEXT' || kind === 'WRAP_PATH') {
    if (!positive(f.toolDia)) return { error: kind === 'WRAP_TEXT' ? 'Give the engraving tool tip diameter' : 'Give the cutter diameter' }
    if (!positive(f.diameter)) return { error: 'Give the diameter of the cylinder' }
    if (!positive(f.wrapDepth)) return { error: 'Give the depth' }
    if (finite(f.startAngle) === undefined || finite(f.startAlong) === undefined) return { error: 'Give where the work starts: the angle and the position along the part' }
    const wrap = { axis: f.rotaryAxis, diameter: Number(f.diameter), depth: Number(f.wrapDepth), startAngle: Number(f.startAngle), startAlong: Number(f.startAlong) }
    if (kind === 'WRAP_TEXT') {
      if (!f.text.trim()) return { error: 'Type the text' }
      if (!/^[A-Za-z0-9 ./:-]+$/.test(f.text.trim())) return { error: 'The stroke font has letters, digits, space and - . / : only' }
      if (!positive(f.height)) return { error: 'Give the letter height' }
      return { op: { ...base, features: [], wrap: { ...wrap, text: f.text.trim(), height: Number(f.height), textAngle: finite(f.textAngle) ?? 0 } } }
    }
    const path = parsePath(f.path)
    if (!path || path.length < 2) return { error: 'Type at least two points as "round along", one pair per line (mm round the part, mm along it)' }
    return { op: { ...base, features: [], wrap: { ...wrap, path, ...(f.closed ? { closed: true } : {}) } } }
  }
  if (!positive(f.toolDia)) return { error: 'Give the cutter head diameter' }
  const need = [['throat width', f.throatWidth], ['depth', f.depth], ['neck diameter', f.neckDia], ['head thickness (cutting height)', f.headThick], ['neck length', f.neckLength]] as const
  const miss = need.find(([, v]) => !positive(v))
  if (miss) return { error: `Give the ${miss[0]}` }
  if (finite(f.across) === undefined || finite(f.from) === undefined || finite(f.to) === undefined) return { error: 'Give the position of the slot and where the cutter starts and stops along it' }
  if (kind === 'T_SLOT' && (!positive(f.headWidth) || !positive(f.throatDepth))) return { error: 'Give the width of the slot head and the depth of the throat above it' }
  if (kind === 'DOVETAIL' && (!positive(f.angle) || !positive(f.flankAngle))) return { error: 'Give the dovetail wall angle and the cutter flank angle' }
  return {
    op: {
      ...base, features: [], side: f.side,
      undercut: {
        axis: f.axis, across: Number(f.across), from: Number(f.from), to: Number(f.to), entry: f.entry,
        throatWidth: Number(f.throatWidth), depth: Number(f.depth), neckDia: Number(f.neckDia), headThick: Number(f.headThick), neckLength: Number(f.neckLength),
        ...(kind === 'T_SLOT' ? { headWidth: Number(f.headWidth), throatDepth: Number(f.throatDepth) } : { angle: Number(f.angle), flankAngle: Number(f.flankAngle) }),
      },
    },
  }
}

/** One line for the operation list */
export function undercutSummary(o: CamManualOperation): string {
  const u = o.undercut, w = o.wrap
  if (u) {
    const shape = o.kind === 'T_SLOT' ? `throat ${u.throatWidth}, head ${u.headWidth}` : `opening ${u.throatWidth}, wall ${u.angle}°`
    return `${shape}, ${u.depth} deep · ${u.axis} ${u.from} to ${u.to} at ${u.axis === 'X' ? 'Y' : 'X'}${u.across} · ${u.entry === 'OPEN_END' ? 'open end' : 'relief'}`
  }
  if (w) return `${w.axis} axis, Ø${w.diameter}, ${w.depth} deep${w.text ? `, "${w.text}"` : `, ${w.path?.length ?? 0} points${w.closed ? ' closed' : ''}`}`
  return ''
}

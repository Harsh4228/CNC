// The pure rules behind the CAM job screen: the steps a programmer goes through, which fields each operation shows,
// what is missing before it can be added, how a saved lathe plan is put back on the steps, and how notes are ordered.
import type { CamManualKind, CamManualOperation, CamStepPlan } from './api'
import { EXTRA_LABELS, extraSummary } from './camExtra'
import { PLANAR_LABELS, planarSummary } from './camPlanar'
import { UNDERCUT_LABELS, WRAP_LABELS, undercutSummary } from './camUndercut'

/** model -> setup -> operations -> code -> check, as a programmer works */
export const CAM_STEPS = [
  { key: 'model', label: 'Model', help: 'Look at the part and check its size.' },
  { key: 'setup', label: 'Setup', help: 'Stock, where zero is, the machine and its control.' },
  { key: 'operations', label: 'Operations', help: 'Choose what to cut, with which tool, in which order.' },
  { key: 'code', label: 'Code', help: 'The machine program, ready to copy or save.' },
  { key: 'check', label: 'Check', help: 'Tool path pictures, tolerances and the route.' },
] as const
export type CamStep = (typeof CAM_STEPS)[number]['key']

export const KIND_LABELS: Record<CamManualKind, string> = {
  FACE: 'Face milling', MILL: 'Milling (pocket / bore)', SPOT: 'Spot drill', DRILL: 'Drill', TAP: 'Tap', REAM: 'Ream',
  BORE: 'Fine bore (Fanuc)', CSINK: 'Countersink', CHAMFER: 'Chamfer (edge of pocket / hole)',
}
/** One line of plain help for every kind, shown under the chooser */
export const KIND_HELP: Record<CamManualKind, string> = {
  FACE: 'Skims the top of the block flat with a face mill.',
  MILL: 'Cuts a pocket, slot or a hole too big to drill with an end mill.',
  SPOT: 'A short centre drill that starts a hole straight.',
  DRILL: 'Drills the chosen holes. Deep holes are pecked.',
  TAP: 'Cuts a thread in a drilled hole with a tap.',
  REAM: 'Finishes a drilled hole to size and a smooth wall.',
  BORE: 'Finishes a hole with a single-point boring bar.',
  CSINK: 'Cuts a cone at the mouth of a hole for a flat-head screw.',
  CHAMFER: 'Breaks the sharp edge of a hole or pocket.',
}
export const COMMON_KINDS = Object.keys(KIND_LABELS) as CamManualKind[]

export type FieldKey = 'toolNo' | 'toolDia' | 'thread' | 'csDia' | 'side' | 'stock' | 'chamfer' | 'walls' | 'rpm' | 'feed' | 'peck' | 'shift' | 'dwell' | 'leftHand'
export interface FieldGroups { tool: FieldKey[]; cutting: FieldKey[]; advanced: FieldKey[] }

/** Only the fields that mean something for this kind: Tool, Cutting values, Advanced (collapsed on screen) */
export function fieldsFor(kind: CamManualKind): FieldGroups {
  const tool: FieldKey[] = ['toolNo']
  if (kind === 'MILL' || kind === 'FACE' || kind === 'CHAMFER') tool.push('toolDia')
  if (kind === 'TAP') tool.push('thread')
  if (kind === 'CSINK') tool.push('csDia')
  const cutting: FieldKey[] = []
  if (kind === 'FACE') cutting.push('side', 'stock')
  if (kind === 'CHAMFER') cutting.push('chamfer')
  if (kind === 'MILL') cutting.push('walls')
  cutting.push('rpm')
  if (kind !== 'TAP') cutting.push('feed')
  const advanced: FieldKey[] = []
  if (kind === 'DRILL') advanced.push('peck')
  if (kind === 'BORE') advanced.push('shift')
  if (kind === 'BORE' || kind === 'CSINK' || kind === 'REAM') advanced.push('dwell')
  if (kind === 'TAP') advanced.push('leftHand')
  return { tool, cutting, advanced }
}

export interface OperationForm {
  kind: CamManualKind; toolNo: string; toolDia: string; rpm: string; feed: string; thread: string; side: 'A' | 'B'; stock: string
  peck: string; dwell: string; shift: string; csDia: string; left: boolean; chamfer: string; walls: boolean
  /** Milling options (advanced): helical entry, lead-in / lead-out, cutter compensation, trochoidal slots */
  entry: 'RAMP' | 'HELIX'; helixDia: string; lead: 'NONE' | 'ARC' | 'LINE'; leadSize: string; comp: boolean; compNo: string; compArc: boolean; compArcAngle: string; compClear: string; trochoidal: boolean
}
export const EMPTY_OPERATION: OperationForm = {
  kind: 'DRILL', toolNo: '', toolDia: '', rpm: '', feed: '', thread: '', side: 'A', stock: '1', peck: '', dwell: '', shift: '0.5', csDia: '', left: false, chamfer: '1', walls: false,
  entry: 'RAMP', helixDia: '', lead: 'NONE', leadSize: '', comp: false, compNo: '', compArc: false, compArcAngle: '', compClear: '', trochoidal: false,
}

/** What stops the operation being added, in plain words; null when it can be added */
export function missingFor(f: OperationForm, chosen: number, hasThread: boolean): string | null {
  if (f.kind !== 'FACE' && !chosen) return 'Click a hole or pocket on the model first'
  if ((f.kind === 'MILL' || f.kind === 'FACE' || f.kind === 'CHAMFER') && !Number(f.toolDia)) return 'Give the cutter diameter'
  if (f.kind === 'CSINK' && !Number(f.csDia)) return 'Give the countersink diameter'
  if (f.kind === 'TAP' && !hasThread) return 'Choose the thread'
  return null
}

const optional = (v: string) => (v.trim() === '' ? undefined : Number(v))

/** The milling options that are on; nothing at all when they are all off (the program stays exactly as before) */
export function millOptionsOf(f: OperationForm): Partial<CamManualOperation> {
  // Compensation starts on a straight move, so a lead of arcs becomes a line when it is on
  const arcApproach = f.comp && f.compArc && f.lead === 'ARC'
  const lead = f.comp && f.lead === 'ARC' && !arcApproach ? 'LINE' : f.lead
  return {
    ...(f.entry === 'HELIX' ? { entry: 'HELIX' as const, helixDia: optional(f.helixDia) } : {}),
    ...(lead !== 'NONE' && !f.comp ? { lead, leadSize: optional(f.leadSize) } : {}),
    ...(f.comp && !arcApproach ? { comp: true, compNo: optional(f.compNo), lead: 'LINE' as const, leadSize: optional(f.leadSize) } : {}),
    ...(arcApproach ? { comp: true, compNo: optional(f.compNo), lead: 'ARC' as const, leadSize: optional(f.leadSize), compArc: true, compArcAngle: optional(f.compArcAngle), compClear: optional(f.compClear) } : {}),
    ...(f.trochoidal ? { trochoidal: true } : {}),
  }
}

/** The operation the server takes, from the form. Only the values this kind uses are sent. */
export function buildOperation(f: OperationForm, chosen: string[], nextTool: number, thread?: { name: string; pitch: number }): CamManualOperation {
  const needsDia = f.kind === 'MILL' || f.kind === 'FACE' || f.kind === 'CHAMFER'
  return {
    kind: f.kind, features: f.kind === 'FACE' ? [] : chosen, toolNo: optional(f.toolNo) ?? nextTool,
    toolDia: needsDia ? Number(f.toolDia) : undefined, rpm: optional(f.rpm), feed: optional(f.feed),
    ...(f.kind === 'TAP' && thread ? { thread: { name: thread.name, pitch: thread.pitch } } : {}),
    ...(f.kind === 'FACE' ? { side: f.side, stock: Number(f.stock) || 0 } : {}),
    ...(f.kind === 'CHAMFER' ? { chamfer: Number(f.chamfer) || 1 } : {}),
    ...(f.kind === 'MILL' && f.walls ? { walls: true } : {}),
    ...(f.kind === 'MILL' ? millOptionsOf(f) : {}),
    ...(f.kind === 'DRILL' ? { peck: optional(f.peck) } : {}),
    ...(f.kind === 'BORE' ? { shift: optional(f.shift), dwell: optional(f.dwell) } : {}),
    ...(f.kind === 'CSINK' ? { csDia: Number(f.csDia), dwell: optional(f.dwell) } : {}),
    ...(f.kind === 'REAM' ? { dwell: optional(f.dwell) } : {}),
    ...(f.kind === 'TAP' && f.left ? { leftHand: true } : {}),
  }
}

export const kindName = (k: CamManualOperation['kind']): string =>
  k in KIND_LABELS ? KIND_LABELS[k as CamManualKind] : k in PLANAR_LABELS ? PLANAR_LABELS[k as keyof typeof PLANAR_LABELS]
    : k in UNDERCUT_LABELS ? UNDERCUT_LABELS[k as keyof typeof UNDERCUT_LABELS] : k in WRAP_LABELS ? WRAP_LABELS[k as keyof typeof WRAP_LABELS] : EXTRA_LABELS[k as keyof typeof EXTRA_LABELS]

/** One short line for an operation card: the values that were set */
export function operationSummary(o: CamManualOperation): string {
  const bits = [
    o.toolDia ? `Ø${o.toolDia}` : '', o.walls ? 'contour only' : '', o.chamfer ? `chamfer ${o.chamfer}` : '',
    o.thread ? `${o.thread.name}${o.leftHand ? ' (left hand)' : ''}` : '', o.csDia ? `Ø${o.csDia} countersink` : '',
    o.peck ? `peck ${o.peck}` : '', o.shift ? `shift ${o.shift}` : '', o.dwell ? `dwell ${o.dwell}s` : '',
    o.entry === 'HELIX' ? 'helical entry' : '', o.lead && o.lead !== 'NONE' ? `${o.lead === 'ARC' ? 'arc' : 'line'} lead` : '', o.comp ? 'G41/G42' : '', o.trochoidal ? 'trochoidal' : '',
    o.rpm ? `${o.rpm} rpm` : '', o.feed ? `F${o.feed}` : '', extraSummary(o), planarSummary(o), undercutSummary(o),
  ]
  return bits.filter(Boolean).join(' · ')
}

/** Where the operation cuts: its holes and pockets, or the face it works on */
export function operationTarget(o: CamManualOperation, nameOf: (id: string) => string): string {
  if (o.kind === 'FACE') return `Side ${o.side}, ${o.stock} mm stock`
  return o.features.map(nameOf).join('; ') || (o.kind === 'ENGRAVE' || o.kind === 'T_SLOT' || o.kind === 'DOVETAIL' ? `outer face of side ${o.side}` : o.kind === 'WRAP_TEXT' || o.kind === 'WRAP_PATH' ? `cylinder on the ${o.wrap?.axis ?? ''} axis` : '')
}

type PlanRow = { key: string; on: boolean; tool: string; speed: string }
/**
 * Put a saved lathe plan back on the steps the model offers: the steps of the plan come first in the plan's order with
 * its tool and speed, every other step stays in the list switched off. A step the model no longer has is dropped.
 */
export function applyPlan<R extends PlanRow>(rows: R[], plan: { key: string; tool?: string; speed?: number }[] | undefined): R[] {
  if (!plan) return rows
  const byKey = new Map(rows.map(r => [r.key, r]))
  const used = new Set<string>()
  const first: R[] = []
  for (const p of plan) {
    const r = byKey.get(p.key)
    if (!r || used.has(p.key)) continue
    used.add(p.key)
    first.push({ ...r, on: true, tool: p.tool ?? r.tool, speed: p.speed ? String(p.speed) : '' })
  }
  return [...first, ...rows.filter(r => !used.has(r.key)).map(r => ({ ...r, on: false }))]
}

/** The plan to send: the switched-on steps in order */
export function planOf<R extends PlanRow>(rows: Record<'A' | 'B', R[]>): CamStepPlan {
  const plan: CamStepPlan = {}
  for (const end of ['A', 'B'] as const) plan[end] = rows[end].filter(r => r.on).map(r => ({ key: r.key, tool: r.tool || undefined, speed: r.speed ? Number(r.speed) : undefined }))
  return plan
}

export interface RankedNote { text: string; level: 'problem' | 'info' }
const PROBLEM = /refus|cannot|can't|could not|not made|too (small|big|deep|long|large)|does not fit|crash|collid|gouge|unsafe|must not|left uncut|skipp|missing|no tool/i
/** Notes with the ones that need action first; the order inside each group is kept */
export function rankNotes(notes: string[]): RankedNote[] {
  const ranked = notes.map(text => ({ text, level: (PROBLEM.test(text) ? 'problem' : 'info') as RankedNote['level'] }))
  return [...ranked.filter(n => n.level === 'problem'), ...ranked.filter(n => n.level === 'info')]
}

// The form values of the planar milling operations (contour along an edge, face milling inside a boundary, flat-floor
// cleanup) turned into an operation for the server, or a plain message saying what is missing. The server checks
// everything again against the model.
import type { CamFeature, CamManualOperation, CamPlanarKind, CamPlanarParams } from './api'
import { parseCentres } from './camExtra'

export const PLANAR_LABELS: Record<CamPlanarKind, string> = {
  PLAN_CONTOUR: 'Contour along an edge (step, boss, outline)',
  PLAN_FACE: 'Face milling inside a boundary',
  FLOOR_CLEAN: 'Flat-floor cleanup (finish the floor)',
}
export const PLANAR_HELP: Record<CamPlanarKind, string> = {
  PLAN_CONTOUR: 'Cuts along a step wall, round a boss or round the part outline, on the open side. Tick the edge in the list below the model. The cutter never goes on the finished side.',
  PLAN_FACE: 'Faces the top inside a boundary: a boss edge from the list, or corners you type. The cutter may run past the boundary only where there is air.',
  FLOOR_CLEAN: 'Cuts the thin layer a roughing pass left on the floor of a pocket. Mill the pocket earlier in the list, then click it here.',
}

export interface PlanarForm {
  toolNo: string; toolDia: string; rpm: string; feed: string; stepDown: string
  // contour
  edgeSide: '' | 'INSIDE' | 'OUTSIDE'; wallStock: string; floorStock: string; finishPass: boolean; cutDepth: string; margin: string; cornerRound: string
  lead: 'NONE' | 'ARC' | 'LINE'; leadSize: string
  // face
  side: 'A' | 'B'; stock: string; pattern: 'ZIG' | 'ZIGZAG' | 'OFFSET'; boundary: string; overrun: string
  // non-cutting moves
  engage: string; retract: string; clearance: string
}

export const EMPTY_PLANAR: PlanarForm = {
  toolNo: '', toolDia: '', rpm: '', feed: '', stepDown: '',
  edgeSide: '', wallStock: '', floorStock: '', finishPass: true, cutDepth: '', margin: '', cornerRound: '', lead: 'NONE', leadSize: '',
  side: 'A', stock: '', pattern: 'ZIGZAG', boundary: '', overrun: '',
  engage: '', retract: '', clearance: '',
}

const num = (v: string) => (v.trim() === '' ? undefined : Number(v))
const positive = (v: string) => { const n = num(v); return n !== undefined && Number.isFinite(n) && n > 0 ? n : undefined }
const notNegative = (v: string) => { const n = num(v); return n !== undefined && Number.isFinite(n) && n >= 0 ? n : undefined }

export function buildPlanarOp(kind: CamPlanarKind, f: PlanarForm, chosen: string[], features: CamFeature[], nextTool: number): { op: CamManualOperation } | { error: string } {
  const toolNo = num(f.toolNo) ?? nextTool
  if (!positive(f.toolDia)) return { error: 'Give the cutter diameter' }
  const bad = [['Wall stock', f.wallStock], ['Floor stock', f.floorStock], ['Overrun', f.overrun]].find(([, v]) => v.trim() !== '' && notNegative(v) === undefined)
  if (bad) return { error: `${bad[0]} must be 0 or more` }
  const heights = { engage: positive(f.engage), retract: positive(f.retract), clearance: positive(f.clearance) }
  const planar: CamPlanarParams = { ...Object.fromEntries(Object.entries(heights).filter(([, v]) => v !== undefined)) }
  const base = { kind, toolNo, toolDia: positive(f.toolDia), rpm: num(f.rpm), feed: num(f.feed) }
  const stepDown = positive(f.stepDown)
  const edges = chosen.filter(id => id.startsWith('E')), others = chosen.filter(id => !id.startsWith('E'))
  const sideOf = (id: string) => features.find(x => x.id === id)?.side
  if (kind === 'PLAN_CONTOUR') {
    if (!edges.length || others.length) return { error: 'Tick the edges to cut in the list (step wall, boss edge or part outline)' }
    const sides = new Set(edges.map(sideOf))
    if (sides.size !== 1) return { error: 'Choose edges of one side only; make another operation for the other side' }
    const outline = edges.some(id => features.find(x => x.id === id)?.label.startsWith('Part outline'))
    if (outline && (!positive(f.cutDepth) || !positive(f.margin))) return { error: 'The part outline needs the cutting depth and how much bigger the blank is' }
    return { op: { ...base, stepDown, features: edges, side: sideOf(edges[0]), planar: {
      ...planar, ...(f.edgeSide ? { edgeSide: f.edgeSide } : {}), wallStock: notNegative(f.wallStock) ?? 0, floorStock: notNegative(f.floorStock) ?? 0, finishPass: f.finishPass,
      ...(positive(f.cutDepth) ? { cutDepth: positive(f.cutDepth) } : {}), ...(positive(f.margin) ? { margin: positive(f.margin) } : {}),
      ...(positive(f.cornerRound) ? { cornerRound: positive(f.cornerRound) } : {}), ...(f.lead !== 'NONE' ? { lead: f.lead, leadSize: positive(f.leadSize) } : {}),
    } } }
  }
  if (kind === 'PLAN_FACE') {
    if (!positive(f.stock)) return { error: 'Give how much to take off the face (mm)' }
    if (others.length || edges.length > 1) return { error: 'Tick one boss edge as the boundary, or none and type the boundary' }
    const face = { ...base, stepDown, stock: positive(f.stock) }
    const common = { ...planar, pattern: f.pattern, overrun: notNegative(f.overrun) ?? 0 }
    if (edges.length) return { op: { ...face, features: edges, side: sideOf(edges[0]), planar: common } }
    const boundary = parseCentres(f.boundary)
    if (!boundary || boundary.length < 3) return { error: 'Type at least three corners of the boundary as X Y, one pair per line' }
    return { op: { ...face, features: [], side: f.side, planar: { ...common, boundary } } }
  }
  if (!positive(f.floorStock)) return { error: 'Give the floor stock the roughing left (mm)' }
  const pockets = chosen.filter(id => id.startsWith('P'))
  if (!pockets.length || pockets.length !== chosen.length) return { error: 'Click the pockets whose floor is to be cleaned' }
  return { op: { ...base, stepDown, features: pockets, planar: { ...planar, floorStock: positive(f.floorStock), wallStock: notNegative(f.wallStock), ...(positive(f.cornerRound) ? { cornerRound: positive(f.cornerRound) } : {}) } } }
}

/** One line for the operation list */
export function planarSummary(o: CamManualOperation): string {
  const p = o.planar
  if (!p) return ''
  const bits: string[] = []
  if (o.kind === 'PLAN_CONTOUR') {
    bits.push(`wall stock ${p.wallStock ?? 0}`, `floor stock ${p.floorStock ?? 0}`, p.finishPass ? 'finish pass' : 'no finish pass')
    if (p.lead && p.lead !== 'NONE') bits.push(`${p.lead === 'ARC' ? 'arc' : 'line'} lead`)
  } else if (o.kind === 'PLAN_FACE') {
    bits.push(p.pattern === 'OFFSET' ? 'offset inward' : p.pattern === 'ZIG' ? 'zig' : 'zig-zag', `${o.stock} mm off`, `overrun ${p.overrun ?? 0}`)
  } else if (o.kind === 'FLOOR_CLEAN') bits.push(`floor stock ${p.floorStock}`, `wall stock ${p.wallStock ?? 'setup allowance'}`)
  if (p.cornerRound) bits.push(`corners R${p.cornerRound}`)
  if (p.engage || p.retract || p.clearance) bits.push(`engage ${p.engage ?? 1}, retract ${p.retract ?? 2}${p.clearance ? `, clearance Z${p.clearance}` : ''}`)
  return bits.join(' · ')
}

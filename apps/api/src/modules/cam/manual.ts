// Programming by hand, on the model: the person picks holes and pockets, gives each operation its tool and values and
// puts them in order. Each operation is cut by the same code as the automatic programs (mill.ts), then they are
// joined into one program per side.
import type { PartFeatures } from './features'
import { round3 } from './features'
import { type ByHandOp, type DrillProgram, type MillSettings, drillPrograms } from './mill'
import { type MillOptionInput, millOptionsOf } from './millOptions'
import { type ExtraKind, type ExtraParams, EXTRA_NAMES, extraOperation, isExtraKind, sideHeader } from './extra'
import { type P2, type Pocket, along as alongSeg, circleLoop, inside, polygonOf } from './pockets'
import { type PlanarParams, edgeList } from './planar'
import { type Solid, type V, dot, sub } from './step'
import { type TransformSpec, prepareOperations, sidesUsed } from './transform'
import { checkSides, forSide } from './sideSetup'
import { type WrapKind, type WrapParams, isWrapKind, WRAP_NAMES } from './undercutKinds'
import { type WrapProgram, wrapProgram } from './wrap'
import { type ZeroChoice, type Side, checkZero, describeZero, isAxisZero, resolveZero, shiftPart, sideExtent, unshift } from './zero'

export interface ManualOperation extends ExtraParams, MillOptionInput {
  kind: ByHandOp['kind'] | ExtraKind | WrapKind
  /** H0, H1 … holes and P0, P1 … pockets, as modelFeatures names them */
  features: string[]
  toolNo: number
  toolDia?: number
  rpm?: number
  feed?: number
  stepDown?: number
  peck?: number
  dwell?: number
  shift?: number
  csDia?: number
  leftHand?: boolean
  chamfer?: number
  walls?: boolean
  thread?: { name: string; pitch: number }
  side?: 'A' | 'B'
  stock?: number
  /** Pattern and / or mirror of the chosen features (transform.ts), and the order they are cut in */
  transform?: TransformSpec
  order?: 'PICKED' | 'NEAREST'
  /** Switched off: stays in the saved list but is left out of the program */
  suppressed?: boolean
  /** Planar contour, boundary face milling and flat-floor cleanup (planar.ts) */
  planar?: PlanarParams
  /** 4th-axis wrapping of text or a path round a cylinder (wrap.ts) */
  wrap?: WrapParams
}

export interface ModelFeature { id: string; kind: 'HOLE' | 'POCKET' | 'EDGE'; side: 'A' | 'B'; label: string; dia: number | null; faces: number[]; /** Added in the model editor, not in the model file */ added?: true }

const segmentDistance = (p: P2, a: P2, b: P2) => {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
}

/** What can be picked, with the model's faces that belong to each, so a click on the model selects it */
export function modelFeatures(part: PartFeatures, solid: Solid): ModelFeature[] {
  const { o, d, u, v } = part.frame
  // A point as seen from one end: across (x, y) and height from that end's outermost face
  const seen = (p: V, side: 'A' | 'B') => {
    const w = sub(p, o), z = dot(w, d)
    return { at: [dot(w, u), side === 'A' ? dot(w, v) : -dot(w, v)] as P2, h: side === 'A' ? z - part.zMax : part.zMin - z }
  }
  const facesWhere = (test: (i: number) => boolean) => solid.faces.map((_, i) => i).filter(test)

  const holes = part.holes.flatMap((hole, i): ModelFeature[] => {
    const side = hole.side
    if (side === 'R') return []
    const faces = facesWhere((n) => {
      const f = solid.faces[n]
      if ((f.kind !== 'CYL' && f.kind !== 'CONE') || f.same || Math.abs(dot(f.d, d)) < 0.99999) return false
      if (f.kind === 'CYL' && Math.abs(f.R - hole.dia / 2) > 0.01) return false
      const c = seen(f.o, side).at
      return Math.hypot(c[0] - hole.x, c[1] - hole.y) < 0.02 && f.pts.every((p) => { const { h } = seen(p, side); return h <= hole.top + 0.05 && h >= hole.bottom - 0.05 })
    })
    return [{ id: `H${i}`, kind: 'HOLE', side, dia: hole.dia, faces, label: `Hole Ø${hole.dia} at X${hole.x} Y${hole.y}, ${round3(hole.top - hole.bottom)} deep${hole.through ? ' (through)' : ''}` }]
  })

  const pockets = part.pockets.map((pocket, i): ModelFeature => {
    const loops = pocket.loops.map(polygonOf)
    const edges = loops.flatMap(loop => loop.map((a, k) => [a, loop[(k + 1) % loop.length]] as const))
    const faces = facesWhere((n) => {
      const f = solid.faces[n]
      if (!f.pts.length) return false
      const pts = f.pts.map(p => seen(p, pocket.side))
      if (pts.some(p => p.h > pocket.top + 0.05 || p.h < pocket.floor - 0.05)) return false
      // The floor lies inside the outline; a wall lies on it
      if (f.kind === 'PLANE' && Math.abs(dot(f.d, d)) > 0.99999 && pts.every(p => Math.abs(p.h - pocket.floor) < 0.05)) {
        const mid: P2 = [pts.reduce((s, p) => s + p.at[0], 0) / pts.length, pts.reduce((s, p) => s + p.at[1], 0) / pts.length]
        if (inside(mid, loops)) return true
      }
      return pts.every(p => edges.some(([a, b]) => segmentDistance(p.at, a, b) < 0.05))
    })
    return { id: `P${i}`, kind: 'POCKET', side: pocket.side, dia: null, faces, label: `${pocket.open ? 'Step / open slot' : 'Pocket'} ${i + 1}, ${round3((pocket.open ? 0 : pocket.top) - pocket.floor)} deep` }
  })
  // Free edges (step walls, bosses, the block outline) for planar contouring. A wall, a boss side or a boss top whose every
  // point lies on the edge and between its foot and top is clicked to pick the edge; the block outline has no face of its own.
  const edges = edgeList(part.pockets, part.turned ? null : { A: part.extent, B: sideExtent(part.extent, 'B') })
    .map((e): ModelFeature => {
      let faces: number[] = []
      if (e.floor !== null && e.top !== null) {
        const path = e.segs.flatMap(sg => { const pts = alongSeg(sg, 0.5); return pts.slice(1).map((p, k) => [pts[k], p] as const) })
        faces = facesWhere((n) => {
          const f = solid.faces[n]
          if (!f.pts.length) return false
          const pts = f.pts.map(p => seen(p, e.side))
          if (pts.some(p => p.h > e.top! + 0.05 || p.h < e.floor! - 0.05)) return false
          return pts.every(p => path.some(([a, b]) => segmentDistance(p.at, a, b) < 0.05))
        })
      }
      return { id: e.id, kind: 'EDGE', side: e.side, label: e.label, dia: null, faces }
    })
  return [...holes, ...pockets, ...edges]
}

/** Side R is a 4th-axis program: the part lies on the rotary axis (wrapping) */
export type ManualProgram = Omit<DrillProgram, 'milled' | 'holes' | 'side'> & { side: 'A' | 'B' | 'R' }

const NAMES = { FACE: 'face milling', MILL: 'milling', SPOT: 'spot drilling', DRILL: 'drilling', TAP: 'tapping', CHAMFER: 'chamfering', REAM: 'reaming', BORE: 'fine boring', CSINK: 'countersinking' }

/** `zero`: where X0 Y0 Z0 is, per side; left out it is the part axis and the outermost face (zero.ts) */
export function manualPrograms(model: PartFeatures, all: ManualOperation[], base: MillSettings, name: string, zero: Partial<Record<Side, ZeroChoice>> = {}): ManualProgram[] {
  const listed = all.filter(o => !o.suppressed)
  const zeros = { A: resolveZero(model, 'A', zero.A), B: resolveZero(model, 'B', zero.B) }
  const zeroNotes = { A: [] as string[], B: [] as string[] }
  for (const side of ['A', 'B'] as const) zeroNotes[side] = checkZero(model, side, zeros[side], forSide(base, side), listed.some(o => o.kind === 'FACE' && o.side === side)).notes
  // The whole part is moved to the chosen zero before any code is made
  const shifted = shiftPart(model, zeros)
  // Copies for patterns and mirrors, and the order of each operation's features, before any code is made
  const prepared = prepareOperations(shifted, listed, (o, n) => `Operation ${n + 1} (${isExtraKind(o.kind) ? EXTRA_NAMES[o.kind] : isWrapKind(o.kind) ? WRAP_NAMES[o.kind] : NAMES[o.kind]})`)
  const part = prepared.part, operations = prepared.operations
  const sideNotes = checkSides(base, sidesUsed(part, operations))
  const tools = new Map<number, string>()
  const done: Record<'A' | 'B', { header: string[]; body: string[]; program: ManualProgram; cut: Pocket[]; drilled: Set<string>; ops: number }> = {} as never

  // Pockets, and counterbores as round pockets: what can cover a lower face
  const above: Pocket[] = [...shifted.pockets, ...shifted.holes.flatMap(h => h.side !== 'R' && h.note?.startsWith('Counterbore')
    ? [{ side: h.side, top: h.top, floor: h.bottom, through: false, loops: [circleLoop([h.x, h.y], h.dia / 2)] }] : [])]

  /** The cutter that milled each pocket (last one wins): rest milling needs to know what was left */
  const cutBy = new Map<Pocket, number>()
  const drawn = (side: Side) => done[side]
  const wraps: WrapProgram[] = []

  for (const [n, raw] of operations.entries()) {
    if (isWrapKind(raw.kind)) {
      const at = `Operation ${n + 1} (${WRAP_NAMES[raw.kind]})`
      const key = `${raw.kind === 'WRAP_TEXT' ? 'ENGRAVE' : 'MILL'} ${raw.toolDia ?? ''}`
      if (tools.has(raw.toolNo) && tools.get(raw.toolNo) !== key) throw new Error(`${at}: T${raw.toolNo} is already a different tool. Give this one another tool number.`)
      tools.set(raw.toolNo, key)
      wraps.push(wrapProgram({ at, op: { ...raw, kind: raw.kind }, base, part, name }))
      continue
    }
    if (isExtraKind(raw.kind)) {
      const at = `Operation ${n + 1} (${EXTRA_NAMES[raw.kind]})`
      const key = raw.kind === 'T_SLOT' || raw.kind === 'DOVETAIL' ? `${raw.kind} ${raw.toolDia ?? ''} ${raw.undercut?.neckDia ?? ''}` : raw.kind === 'BACK_BORE' ? `BACK_BORE ${raw.toolDia ?? ''}` : raw.kind === 'GUN_DRILL' ? `GUN ${part.holes[Number(raw.features[0]?.slice(1))]?.dia}` : raw.kind === 'REST' ? `MILL ${raw.toolDia ?? ''}  ` : raw.kind === 'DEEP_DRILL' ? `DRILL ${part.holes[Number(raw.features[0]?.slice(1))]?.dia}` : `${raw.kind} ${raw.toolDia ?? ''} ${raw.thread?.name ?? ''}`
      if (tools.has(raw.toolNo) && tools.get(raw.toolNo) !== key) throw new Error(`${at}: T${raw.toolNo} is already a different tool. Give this one another tool number.`)
      tools.set(raw.toolNo, key)
      if (raw.kind === 'ENGRAVE' || raw.kind === 'PLAN_FACE' || raw.kind === 'T_SLOT' || raw.kind === 'DOVETAIL' ? false : !raw.features.length && !(raw.kind === 'THREAD_MILL' && raw.external)) throw new Error(`${at}: nothing is chosen.`)
      const made = extraOperation({
        at, op: { ...raw, kind: raw.kind }, part, base, tops: { A: -zeros.A.z, B: -zeros.B.z },
        cut: side => drawn(side)?.cut ?? [], cutBy,
      })
      for (const m of made) {
        const next = done[m.side] ?? (done[m.side] = { header: sideHeader({ ...forSide(base, m.side), topZ: -zeros[m.side].z }, name, m.side, isAxisZero(zeros[m.side]) ? undefined : describeZero(m.side, zeros[m.side])), body: [], cut: [], drilled: new Set(), ops: 0, program: { side: m.side, code: '', minutes: 0, tools: [], notes: [...zeroNotes[m.side]], outlines: [], paths: [] } })
        if (m.lines.length) { next.body.push(...m.lines); next.ops++ }
        next.program.minutes = round3(next.program.minutes + m.minutes)
        next.program.tools.push(...m.tools)
        next.program.notes.push(...m.notes.filter(x => !next.program.notes.includes(x)), ...prepared.notes[n].filter(x => !next.program.notes.includes(x)))
        next.program.outlines.push(...m.outlines.map(o => o.map(p => unshift(p, zeros[m.side]))))
        next.program.paths.push(...m.paths.map(o => o.map(p => unshift(p, zeros[m.side]))))
      }
      continue
    }
    const op = raw as ManualOperation & { kind: ByHandOp['kind'] }
    const at = `Operation ${n + 1} (${NAMES[op.kind]})`

    const tool = `${op.kind} ${op.toolDia ?? ''} ${op.thread?.name ?? ''} ${op.csDia ?? ''}`
    if (base.dialect === 'SIEMENS' && op.kind === 'BORE') throw new Error(`${at}: fine boring with a shift is made for Fanuc only. Choose reaming, or the Fanuc dialect.`)
    if (base.dialect === 'SIEMENS' && op.kind === 'TAP' && op.leftHand) throw new Error(`${at}: left-hand tapping is made for Fanuc only.`)
    // Drills take their size from the hole, so two sizes may not share a tool number
    if (op.features.length && op.features.every(id => id.startsWith('E'))) throw new Error(`${at}: an edge can only be machined by a planar contour, or be the boundary of boundary face milling.`)
    const holes = op.features.filter(id => id.startsWith('H')).map((id) => {
      const hole = part.holes[Number(id.slice(1))]
      if (!hole || hole.side === 'R') throw new Error(`${at}: a chosen hole is not on this model any more. Choose it again.`)
      return { id, hole }
    })
    const pockets = op.features.filter(id => id.startsWith('P')).map((id) => {
      const pocket = part.pockets[Number(id.slice(1))]
      if (!pocket) throw new Error(`${at}: a chosen pocket is not on this model any more. Choose it again.`)
      return pocket
    })
    if ((op.kind === 'DRILL' || op.kind === 'REAM' || op.kind === 'BORE') && new Set(holes.map(h => h.hole.dia)).size > 1) throw new Error(`${at}: one tool makes one size. Make one operation for each hole size.`)
    const key = op.kind === 'DRILL' || op.kind === 'REAM' || op.kind === 'BORE' ? `${op.kind} ${holes[0]?.hole.dia}` : tool
    if (tools.has(op.toolNo) && tools.get(op.toolNo) !== key) throw new Error(`${at}: T${op.toolNo} is already a different tool. Give this one another tool number.`)
    tools.set(op.toolNo, key)
    if (op.kind === 'FACE' && part.turned) throw new Error(`${at}: this is a turned part; the lathe makes its end faces.`)
    if (op.kind === 'FACE' && done[op.side!]?.ops) throw new Error(`${at}: face milling must be the first operation of side ${op.side}.`)
    if (op.kind === 'CHAMFER' && (!op.chamfer || !op.toolDia)) throw new Error(`${at}: give the chamfer width and the tool tip diameter.`)
    if (op.kind === 'CSINK' && !op.csDia) throw new Error(`${at}: give the countersink diameter.`)
    if (op.kind !== 'FACE' && !op.features.length) throw new Error(`${at}: nothing is chosen.`)
    const opts = millOptionsOf(op, at)
    if (op.kind !== 'MILL' && op.kind !== 'FACE' && op.kind !== 'CHAMFER' && pockets.length) throw new Error(`${at}: a pocket can only be milled.`)

    const sides = op.kind === 'FACE' ? [op.side!] : (['A', 'B'] as const).filter(s => holes.some(h => h.hole.side === s) || pockets.some(p => p.side === s))
    for (const side of sides) {
      const mine = holes.filter(h => h.hole.side === side)
      const settings: MillSettings = {
        ...forSide(base, side),
        topZ: -zeros[side].z,
        ...(!isAxisZero(zeros[side]) && { zeroNote: describeZero(side, zeros[side]) }),
        spot: op.kind === 'SPOT',
        taps: op.kind === 'TAP' ? [...new Set(mine.map(h => h.hole.dia))].map(dia => ({ holeDia: dia, drillDia: dia, ...op.thread! })) : [],
        endMills: op.kind === 'MILL' ? [op.toolDia!] : base.endMills,
        stepDown: op.stepDown ?? base.stepDown,
        face: { on: op.kind === 'FACE', dia: op.toolDia ?? base.face.dia, stock: op.stock ?? 0 },
      }
      const state = done[side]
      const made = drillPrograms(
        mine.map(h => h.hole), settings, name, pockets.filter(p => p.side === side), part.turned ? undefined : part.extentBy[side], 0,
        { kind: op.kind, toolNo: op.toolNo, rpm: op.rpm, feed: op.feed, peck: op.peck, dwell: op.dwell, shift: op.shift, csDia: op.csDia, leftHand: op.leftHand, chamfer: op.chamfer, tip: op.toolDia, walls: op.walls, opts, cut: state?.cut ?? [], above, faceSide: op.side },
      ).find(p => p.side === side)
      if (!made) continue

      const lines = made.code.split('\n')
      const first = lines.findIndex(l => /^(\(|; )T\d+ = /.test(l))
      const end = lines.lastIndexOf('M30')
      const next = state ?? (done[side] = { header: lines.slice(0, first < 0 ? end : first), body: [], cut: [], drilled: new Set(), ops: 0, program: { side, code: '', minutes: 0, tools: [], notes: [...zeroNotes[side]], outlines: [], paths: [] } })
      if (first >= 0) { next.body.push(...lines.slice(first, end)); next.ops++ }
      else next.program.notes.push(`${at} cuts nothing on side ${side}. See the notes.`)
      if (op.kind === 'TAP' && mine.some(h => !next.drilled.has(h.id))) next.program.notes.push(`${at}: some holes are tapped with no drilling operation before it. Make sure they are already drilled.`)
      if (op.kind === 'DRILL') for (const h of mine) next.drilled.add(h.id)
      next.cut.push(...made.milled)
      if (op.kind === 'MILL') for (const p of made.milled) cutBy.set(p, op.toolDia!)
      next.program.minutes = round3(next.program.minutes + made.minutes)
      next.program.tools.push(...made.tools)
      next.program.notes.push(...made.notes.filter(x => !next.program.notes.includes(x)), ...prepared.notes[n].filter(x => !next.program.notes.includes(x)))
      // Drawn on the model, so back in part-axis coordinates
      next.program.outlines.push(...made.outlines.map(o => o.map(p => unshift(p, zeros[side]))))
      next.program.paths.push(...made.paths.map(o => o.map(p => unshift(p, zeros[side]))))
    }
  }

  const sidePrograms = (['A', 'B'] as const).flatMap((side): ManualProgram[] => {
    const state = done[side]
    if (!state) return []
    const code = [...state.header, ...state.body, 'M30', ...(base.dialect === 'FANUC' ? ['%'] : [])].join('\n')
    return [{ ...state.program, notes: [...state.program.notes, ...sideNotes.filter(x => !state.program.notes.includes(x))], code }]
  })
  // Each wrapped operation is a program of its own: the part lies on the rotary axis, not flat on a side
  return [...sidePrograms, ...wraps]
}

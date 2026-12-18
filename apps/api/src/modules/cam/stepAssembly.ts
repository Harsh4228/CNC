// STEP product structure (ISO 10303-21 with the AP203 / AP214 / AP242 assembly entities) → the bodies of a file, each with its
// name, the path of occurrences that lead to it and the exact placement of that occurrence in the top assembly's frame.
//
// What is followed:
//   PRODUCT / PRODUCT_DEFINITION_FORMATION / PRODUCT_DEFINITION      the parts and assemblies
//   NEXT_ASSEMBLY_USAGE_OCCURRENCE (and SPECIFIED_HIGHER_USAGE_OCCURRENCE)   "this assembly holds that part"
//   SHAPE_DEFINITION_REPRESENTATION → SHAPE_REPRESENTATION           which solids belong to which product
//   CONTEXT_DEPENDENT_SHAPE_REPRESENTATION with REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION (plain or as a complex
//   instance) and ITEM_DEFINED_TRANSFORMATION between two AXIS2_PLACEMENT_3D   the placement of an occurrence
// What is refused (never guessed): placements given by anything but two axis placements, mirrored placements, a
// transformation whose direction cannot be tied to the parent and the child, and assemblies built from MAPPED_ITEM.
import { Ref, type Entity, type Val } from './stepParse'

type V = [number, number, number]
/** A rigid placement: p' = r p + t, r row-major 3 x 3 */
export interface Xf { r: number[]; t: V }
export const IDENTITY: Xf = { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }

const applyR = (r: number[], p: V): V => [r[0] * p[0] + r[1] * p[1] + r[2] * p[2], r[3] * p[0] + r[4] * p[1] + r[5] * p[2], r[6] * p[0] + r[7] * p[1] + r[8] * p[2]]
export const applyXf = (x: Xf, p: V): V => { const q = applyR(x.r, p); return [q[0] + x.t[0], q[1] + x.t[1], q[2] + x.t[2]] }
/** Rotation only, for directions */
export const applyDir = (x: Xf, d: V): V => applyR(x.r, d)
/** a after b: apply b first */
export function compose(a: Xf, b: Xf): Xf {
  const r = new Array<number>(9)
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a.r[i * 3] * b.r[j] + a.r[i * 3 + 1] * b.r[3 + j] + a.r[i * 3 + 2] * b.r[6 + j]
  return { r, t: applyXf(a, b.t) }
}
export function invert(x: Xf): Xf {
  const r = [x.r[0], x.r[3], x.r[6], x.r[1], x.r[4], x.r[7], x.r[2], x.r[5], x.r[8]]
  const t = applyR(r, x.t)
  return { r, t: [-t[0], -t[1], -t[2]] }
}
export const isIdentity = (x: Xf) => x.r.every((v, i) => Math.abs(v - IDENTITY.r[i]) < 1e-12) && x.t.every(v => Math.abs(v) < 1e-12)
/** 12 numbers, row-major rotation then translation, for the API */
export const flatten = (x: Xf): number[] => [...x.r, ...x.t].map(v => Math.round(v * 1e6) / 1e6)

export type BodyKind = 'SOLID' | 'SURFACE'
export interface Body {
  /** Stable within the file: the path of occurrences and the solid entity, like "p12/n40@77" */
  id: string
  name: string
  /** Product names from the top assembly down to this part */
  path: string[]
  kind: BodyKind
  solidId: number
  /** ADVANCED_FACE / FACE_SURFACE entity ids */
  faceIds: number[]
  xf: Xf
  node: string
}
export interface Node { id: string; name: string; parent: string | null; xf: Xf | null }
export interface Structure { bodies: Body[]; nodes: Node[] }

const SOLID_TYPES = new Set(['MANIFOLD_SOLID_BREP', 'BREP_WITH_VOIDS'])

export function readStructure(ents: Map<number, Entity>, factor: number): Structure {
  const get = (v: Val | undefined): Entity | undefined => (v instanceof Ref ? ents.get(v.id) : undefined)
  const idOf = (v: Val | undefined) => (v instanceof Ref ? v.id : -1)
  const str = (v: Val | undefined) => (typeof v === 'string' ? v.trim() : '')
  const fail = (msg: string): never => { throw new Error(msg) }

  // ---- Solids and their faces
  const facesOfShell = (shell: Entity | undefined, out: number[], depth = 0) => {
    if (!shell || depth > 3) return
    if (shell.type === 'ORIENTED_CLOSED_SHELL' || shell.type === 'ORIENTED_OPEN_SHELL') return facesOfShell(get(shell.args[2]), out, depth + 1)
    for (const f of Array.isArray(shell.args[1]) ? shell.args[1] : []) {
      const e = get(f)
      if (e && (e.type === 'ADVANCED_FACE' || e.type === 'FACE_SURFACE')) out.push(idOf(f))
    }
  }
  const solids = new Map<number, { kind: BodyKind; name: string; faceIds: number[] }>()
  for (const [id, e] of ents) {
    const faceIds: number[] = []
    if (SOLID_TYPES.has(e.type)) {
      facesOfShell(get(e.args[1]), faceIds)
      if (e.type === 'BREP_WITH_VOIDS') for (const v of Array.isArray(e.args[2]) ? e.args[2] : []) facesOfShell(get(v), faceIds)
      solids.set(id, { kind: 'SOLID', name: str(e.args[0]), faceIds })
    } else if (e.type === 'SHELL_BASED_SURFACE_MODEL') {
      for (const s of Array.isArray(e.args[1]) ? e.args[1] : []) facesOfShell(get(s), faceIds)
      solids.set(id, { kind: 'SURFACE', name: str(e.args[0]), faceIds })
    }
  }

  // ---- Representations (which bodies they hold), and which of them mean the same frame
  const parent = new Map<number, number>()
  const find = (x: number): number => { let r = x; while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!; parent.set(x, r); return r }
  const union = (a: number, b: number) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); else if (!parent.has(ra)) parent.set(ra, ra) }
  const solidsOfRep = new Map<number, number[]>()
  for (const [id, e] of ents) {
    if (!e.type.endsWith('REPRESENTATION') || !Array.isArray(e.args[1])) continue
    for (const item of e.args[1]) {
      const it = get(item)
      if (it?.type === 'MAPPED_ITEM') fail('This STEP assembly repeats parts through mapped items (MAPPED_ITEM), which are not followed. Export the part you want as its own STEP file, or export the assembly with every instance written out.')
      if (item instanceof Ref && solids.has(item.id)) solidsOfRep.set(id, [...(solidsOfRep.get(id) ?? []), item.id])
    }
    find(id)
  }
  // Plain relationships between two representations mean the same frame (identity)
  for (const e of ents.values()) {
    const rel = e.type === 'COMPLEX' ? e.parts?.REPRESENTATION_RELATIONSHIP && !e.parts.REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION ? e.parts.REPRESENTATION_RELATIONSHIP : null
      : e.type === 'REPRESENTATION_RELATIONSHIP' || e.type === 'SHAPE_REPRESENTATION_RELATIONSHIP' ? e.args : null
    if (rel && rel[2] instanceof Ref && rel[3] instanceof Ref) union(rel[2].id, rel[3].id)
  }

  // ---- Products, product definitions, which representation belongs to which
  const pdName = (pd: Entity): string => {
    const product = get(get(pd.args[2])?.args[2])
    return str(product?.args[1]) || str(product?.args[0]) || str(pd.args[0])
  }
  const pds = new Map<number, Entity>()
  for (const [id, e] of ents) if (e.type === 'PRODUCT_DEFINITION' || e.type === 'PRODUCT_DEFINITION_WITH_ASSOCIATED_DOCUMENTS') pds.set(id, e)
  const repsOfPd = new Map<number, Set<number>>()
  for (const e of ents.values()) {
    if (e.type !== 'SHAPE_DEFINITION_REPRESENTATION' && e.type !== 'PRODUCT_DEFINITION_SHAPE_REPRESENTATION') continue
    const pds0 = get(e.args[0])
    const target = idOf(pds0?.args[2])
    if (!pds.has(target) || !(e.args[1] instanceof Ref)) continue
    find(e.args[1].id)
    const set = repsOfPd.get(target) ?? new Set<number>()
    set.add(find(e.args[1].id))
    repsOfPd.set(target, set)
  }
  const rootsOfPd = (pd: number) => new Set([...(repsOfPd.get(pd) ?? [])].map(find))

  // ---- Usage occurrences: relating = the assembly, related = the part placed in it
  interface Usage { id: number; name: string; parent: number; child: number }
  const usages: Usage[] = []
  for (const [id, e] of ents) {
    let args: Val[] | undefined
    if (e.type === 'NEXT_ASSEMBLY_USAGE_OCCURRENCE' || e.type === 'SPECIFIED_HIGHER_USAGE_OCCURRENCE') args = e.args
    if (!args) continue
    const p = idOf(args[3]), c = idOf(args[4])
    if (pds.has(p) && pds.has(c)) usages.push({ id, name: str(args[1]), parent: p, child: c })
  }

  // ---- Placements
  const placement = (ref: Val | undefined): Xf => {
    const p = get(ref)
    if (p?.type !== 'AXIS2_PLACEMENT_3D') return fail('A part is placed by something other than an AXIS2_PLACEMENT_3D. This placement is not followed.')
    const triple = (v: Val | undefined): V | null => {
      const list = get(v)?.args[1]
      return Array.isArray(list) && list.length >= 3 ? [Number(list[0]) || 0, Number(list[1]) || 0, Number(list[2]) || 0] : null
    }
    const o = triple(p.args[1]) ?? [0, 0, 0]
    const norm = (a: V): V => { const l = Math.hypot(a[0], a[1], a[2]); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : a }
    const z = norm(triple(p.args[2]) ?? [0, 0, 1])
    let x = triple(p.args[3])
    if (!x) x = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
    const d = x[0] * z[0] + x[1] * z[1] + x[2] * z[2]
    x = norm([x[0] - d * z[0], x[1] - d * z[1], x[2] - d * z[2]])
    const y: V = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]]
    // Columns are the placement's axes
    return { r: [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]], t: [o[0] * factor, o[1] * factor, o[2] * factor] }
  }

  const usageXf = new Map<number, Xf>()
  for (const e of ents.values()) {
    if (e.type !== 'CONTEXT_DEPENDENT_SHAPE_REPRESENTATION') continue
    const rel = get(e.args[0])
    const usageId = idOf(get(e.args[1])?.args[2])
    const usage = usages.find(u => u.id === usageId)
    if (!rel || !usage) continue
    let rep1: Val | undefined, rep2: Val | undefined, transform: Val | undefined
    if (rel.type === 'COMPLEX') {
      const base = rel.parts?.REPRESENTATION_RELATIONSHIP
      rep1 = base?.[2]; rep2 = base?.[3]; transform = rel.parts?.REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION?.[0]
    } else if (rel.type.startsWith('REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION')) {
      rep1 = rel.args[2]; rep2 = rel.args[3]; transform = rel.args[4]
    } else continue
    const tr = get(transform)
    if (tr?.type !== 'ITEM_DEFINED_TRANSFORMATION') fail(`The placement of "${pdName(pds.get(usage.child)!)}" is not an ITEM_DEFINED_TRANSFORMATION between two axis placements. It is not followed.`)
    const f = compose(placement(tr!.args[3]), invert(placement(tr!.args[2])))
    if (f.r[0] * (f.r[4] * f.r[8] - f.r[5] * f.r[7]) - f.r[1] * (f.r[3] * f.r[8] - f.r[5] * f.r[6]) + f.r[2] * (f.r[3] * f.r[7] - f.r[4] * f.r[6]) < 0) {
      fail(`The placement of "${pdName(pds.get(usage.child)!)}" is mirrored. Mirrored parts are not followed.`)
    }
    // Which way the transformation runs is told by which product each representation belongs to
    const r1 = idOf(rep1), r2 = idOf(rep2)
    if (r1 < 0 || r2 < 0) continue
    const a = find(r1), b = find(r2)
    const child = rootsOfPd(usage.child), par = rootsOfPd(usage.parent)
    if (child.has(a) && par.has(b)) usageXf.set(usage.id, f)
    else if (child.has(b) && par.has(a)) usageXf.set(usage.id, invert(f))
    else fail(`Cannot tell which way the placement of "${pdName(pds.get(usage.child)!)}" runs (its representations are not those of the part and its assembly). Not followed.`)
  }

  // ---- Walk from the top assemblies down
  const bodies: Body[] = []
  const nodes: Node[] = []
  const used = new Set<number>()
  const solidsOfPd = (pd: number) => {
    const roots = rootsOfPd(pd)
    const out: number[] = []
    for (const [rep, list] of solidsOfRep) if (roots.has(find(rep))) out.push(...list)
    return [...new Set(out)]
  }
  const childOf = new Set(usages.map(u => u.child))
  const walk = (pd: number, nodeId: string, up: string | null, names: string[], xf: Xf, via: Usage | null, stack: number[]): void => {
    if (stack.includes(pd) || stack.length > 16) fail('The assembly contains itself. It cannot be read.')
    const entity = pds.get(pd)!
    const name = pdName(entity) || via?.name || `Part ${pd}`
    const path = [...names, name]
    const own = solidsOfPd(pd)
    nodes.push({ id: nodeId, name, parent: up, xf: via ? xf : null })
    for (const s of own) {
      used.add(s)
      const info = solids.get(s)!
      bodies.push({ id: `${nodeId}@${s}`, name: own.length > 1 ? (info.name || `${name} body`) : name, path, kind: info.kind, solidId: s, faceIds: info.faceIds, xf, node: nodeId })
    }
    for (const u of usages.filter(x => x.parent === pd)) {
      walk(u.child, `${nodeId}/n${u.id}`, nodeId, path, compose(xf, usageXf.get(u.id) ?? IDENTITY), u, [...stack, pd])
    }
  }
  for (const pd of pds.keys()) if (!childOf.has(pd)) walk(pd, `p${pd}`, null, [], IDENTITY, null, [])
  // A part can only be reached through a cycle: nothing walked it
  if (usages.length && [...pds.keys()].every(pd => childOf.has(pd))) fail('The assembly has no top level. It cannot be read.')

  // Bodies no product points to (a bare file with solids only)
  const loose = [...solids].filter(([id]) => !used.has(id))
  let n = 0
  for (const [id, info] of loose) {
    n++
    bodies.push({ id: `@${id}`, name: info.name || `Body ${n}`, path: [info.name || `Body ${n}`], kind: info.kind, solidId: id, faceIds: info.faceIds, xf: IDENTITY, node: '' })
  }
  // Drop nodes with nothing below them
  const keep = new Set<string>()
  for (const b of bodies) {
    const parts = b.node.split('/').filter(Boolean)
    for (let i = 1; i <= parts.length; i++) keep.add(parts.slice(0, i).join('/'))
  }
  return { bodies, nodes: nodes.filter(x => keep.has(x.id)) }
}

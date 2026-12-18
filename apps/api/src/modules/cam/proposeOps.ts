// Feature-based machining: from the holes and pockets found on the model, propose an ordered operation list for the
// By hand screen, choosing the tools from the CAM tool library by size and work material (NX "feature based
// machining"). Pure functions, no database: the service loads the library and the model, this decides.
//
// A proposal only FILLS the by-hand list. The person edits it, and the code is made only when they press Make code.
// Where the library has no tool that fits, the feature is left out and the reason is given in plain words.
//
// Limits that come from how the by-hand list works today (said in the notes, not hidden):
//  - A DRILL operation cuts the hole at the size the model shows. A hole that must be tapped or reamed from a smaller
//    drill therefore cannot be made by this list, and is refused in words (tap: the model must show the tap drill size).
//  - Library data have no spot / centre drill kind: a DRILL tool whose name or notes say "spot" or "centre" is used.
//  - A pocket's width is the narrower side of its outline box; inside corner radii are not checked.
import type { Hole, PartFeatures } from './features'
import { round3 } from './features'
import { polygonOf, type Pocket } from './pockets'
import { suggest, type LibraryTool, type MaterialGroup, type Suggestion } from './toolLibrary'

/** Threads that can be named in a hole note: pitch and tapping drill (mm). Same table as the By hand screen. */
export const THREAD_TABLE = [
  { name: 'M5x0.8', major: 5, pitch: 0.8, drill: 4.2 },
  { name: 'M6x1', major: 6, pitch: 1, drill: 5 },
  { name: 'M8x1.25', major: 8, pitch: 1.25, drill: 6.8 },
  { name: 'M10x1.5', major: 10, pitch: 1.5, drill: 8.5 },
  { name: 'M12x1.75', major: 12, pitch: 1.75, drill: 10.2 },
  { name: 'M14x2', major: 14, pitch: 2, drill: 12 },
  { name: 'M16x2', major: 16, pitch: 2, drill: 14 },
  { name: 'M20x2.5', major: 20, pitch: 2.5, drill: 17.5 },
  { name: '1/4-20 UNC', major: 6.35, pitch: 1.27, drill: 5.1 },
  { name: '5/16-18 UNC', major: 7.938, pitch: 1.411, drill: 6.5 },
  { name: '3/8-16 UNC', major: 9.525, pitch: 1.5875, drill: 8 },
  { name: '1/2-13 UNC', major: 12.7, pitch: 1.954, drill: 10.8 },
]
type Thread = (typeof THREAD_TABLE)[number]

export interface LibraryEntry {
  id: string
  code: string
  name: string
  toolNumber: number | null
  lifeMinutes: number | null
  notes: string | null
  tool: LibraryTool
}

export interface ProposeInput {
  part: PartFeatures
  /** H0, H1 ... and P0 ... to propose for; left out or empty means every hole and pocket of the model */
  featureIds?: string[]
  /** A drawing note per hole, e.g. "M8x1.25", "H7 ream", "C0.5", "countersink" */
  callouts?: Record<string, string>
  materialGroup: MaterialGroup
  library: LibraryEntry[]
  /** Tool numbers the existing list already uses: they are never given to a proposed tool */
  reservedToolNos?: number[]
  /** Edge break on pocket edges, mm; 0 leaves the chamfer out */
  edgeBreakMm?: number
  machineMaxRpm?: number | null
}

export interface ProposedOperation {
  kind: 'SPOT' | 'DRILL' | 'MILL' | 'TAP' | 'CSINK' | 'CHAMFER'
  features: string[]
  toolNo: number
  toolDia?: number
  rpm?: number
  feed?: number
  thread?: { name: string; pitch: number }
  leftHand?: boolean
  chamfer?: number
  csDia?: number
  walls?: boolean
}
export interface Proposed {
  op: ProposedOperation
  /** Why this operation, in the shop's words */
  why: string
  tool: { id: string; code: string; name: string }
  /** Warnings of the library check (no cutting data for this material, holder limits ...) */
  warnings: string[]
}
export interface ProposeNote { feature?: string; level: 'refused' | 'info'; text: string }
export interface Proposal { operations: Proposed[]; notes: ProposeNote[] }

export interface Callout { thread?: Thread; unknownThread?: string; ream: boolean; leftHand: boolean; chamfer?: number; countersink: boolean }

/** Read a hole note. Unknown words are ignored; a thread that is not in the table is reported. */
export function readCallout(text: string | undefined): Callout {
  const out: Callout = { ream: false, leftHand: false, countersink: false }
  if (!text) return out
  const t = text.trim()
  const inch = THREAD_TABLE.find(x => !x.name.startsWith('M') && t.replace(/\s/g, '').toLowerCase().includes(x.name.split(' ')[0].toLowerCase()))
  const metric = /\bM\s?(\d+(?:\.\d+)?)(?:\s*[x×]\s*(\d+(?:\.\d+)?))?/i.exec(t)
  if (inch) out.thread = inch
  else if (metric) {
    const major = Number(metric[1]), pitch = metric[2] ? Number(metric[2]) : null
    const found = THREAD_TABLE.find(x => x.name.startsWith('M') && x.major === major && (pitch === null || x.pitch === pitch))
    if (found) out.thread = found
    else out.unknownThread = metric[0].replace(/\s+/g, '')
  }
  out.ream = /\bream|\bH\s?(?:[5-9]|1[01])\b/i.test(t)
  out.leftHand = /\bLH\b|left/i.test(t)
  out.countersink = /count?ersink|\bcsink\b|\bcsk\b/i.test(t)
  const c = /\b(?:C|chamfer)\s?(\d+(?:\.\d+)?)?/i.exec(t.replace(/count?ersink/i, ''))
  if (c) out.chamfer = c[1] ? Number(c[1]) : 0.5
  return out
}

const near = (a: number | null, b: number, tol: number) => a !== null && Math.abs(a - b) <= tol
const isSpot = (e: LibraryEntry) => /spot|cent(?:er|re)/i.test(`${e.name} ${e.notes ?? ''}`)

/** Width of a pocket as the narrower side of its outline box (mm) */
export function pocketWidth(p: Pocket): number {
  const pts = polygonOf(p.loops[0] ?? [])
  if (!pts.length) return 0
  const xs = pts.map(q => q[0]), ys = pts.map(q => q[1])
  return round3(Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)))
}

export function proposeOperations(input: ProposeInput): Proposal {
  const { part, materialGroup } = input
  const notes: ProposeNote[] = []
  const out: Proposed[] = []
  const wanted = (id: string) => !input.featureIds?.length || input.featureIds.includes(id)
  const edge = input.edgeBreakMm ?? 0.5
  const lib = input.library.map(e => ({ ...e, tool: { ...e.tool, machineMaxRpm: input.machineMaxRpm ?? e.tool.machineMaxRpm ?? null } }))
  const of = (kind: LibraryTool['kind']) => lib.filter(e => e.tool.kind === kind)

  // Tool numbers: the library's own number when it is free, else the next free one
  const taken = new Set(input.reservedToolNos ?? [])
  const numbers = new Map<string, number>()
  let nextFree = 1
  const toolNoOf = (e: LibraryEntry): number | null => {
    const had = numbers.get(e.id)
    if (had) return had
    let no = e.toolNumber && e.toolNumber >= 1 && e.toolNumber <= 99 && !taken.has(e.toolNumber) ? e.toolNumber : 0
    if (!no) {
      while (taken.has(nextFree) && nextFree <= 99) nextFree++
      if (nextFree > 99) return null
      no = nextFree
      if (e.toolNumber && e.toolNumber !== no) notes.push({ level: 'info', text: `${e.code} is T${e.toolNumber} in the library but that number is already used here, so it was given T${no}. Change it if the machine holds it in another pocket.` })
    }
    taken.add(no); numbers.set(e.id, no)
    return no
  }

  const holes = part.holes.map((h, i) => ({ id: `H${i}`, h })).filter(x => wanted(x.id))
  const pockets = part.pockets.map((p, i) => ({ id: `P${i}`, p })).filter(x => wanted(x.id))
  if (!holes.length && !pockets.length) {
    return { operations: [], notes: [{ level: 'refused', text: 'No hole or pocket was found to propose operations for.' }] }
  }

  const speeds = (e: LibraryEntry, job: Parameters<typeof suggest>[1]): { s: Suggestion; ok: boolean } => {
    const s = suggest(e.tool, job)
    return { s, ok: !s.checks.some(c => c.level === 'error') }
  }
  /** The first library tool of these (already in order of preference) whose own checks find no error */
  const pick = (list: LibraryEntry[], job: Parameters<typeof suggest>[1]) => {
    for (const e of list) { const r = speeds(e, job); if (r.ok) return { e, s: r.s } }
    return null
  }
  const warnOf = (s: Suggestion) => s.checks.filter(c => c.level === 'warn').map(c => c.text)
  const push = (e: LibraryEntry, s: Suggestion, op: Omit<ProposedOperation, 'toolNo'>, why: string): boolean => {
    const toolNo = toolNoOf(e)
    if (!toolNo) { notes.push({ level: 'refused', text: 'All 99 tool numbers are taken. Remove an operation first.' }); return false }
    const warnings = warnOf(s)
    out.push({
      op: { ...op, toolNo, ...(s.rpm ? { rpm: s.rpm } : {}), ...(s.feedMmPerMin && op.kind !== 'TAP' ? { feed: Math.max(1, Math.round(s.feedMmPerMin)) } : {}) },
      why, tool: { id: e.id, code: e.code, name: e.name }, warnings,
    })
    return true
  }
  const byDia = (list: LibraryEntry[], dia: number) => [...list].sort((a, b) => Math.abs((a.tool.diameterMm ?? 0) - dia) - Math.abs((b.tool.diameterMm ?? 0) - dia))

  // ---- Work out what each hole needs
  interface Need { id: string; h: Hole; spot: boolean; drill: boolean; tap?: Thread; leftHand: boolean; chamfer?: number; csink?: number; mill: boolean; ream?: boolean }
  const needs: Need[] = []
  for (const { id, h } of holes) {
    if (h.side === 'R') { notes.push({ feature: id, level: 'refused', text: `Hole Ø${h.dia} is radial or angled. It needs a rotary or second set-up and is not proposed here.` }); continue }
    if (h.note && !h.note.startsWith('Counterbore')) { notes.push({ feature: id, level: 'refused', text: `Hole Ø${h.dia}: ${h.note}. Not proposed.` }); continue }
    const call = readCallout(input.callouts?.[id])
    if (call.unknownThread) { notes.push({ feature: id, level: 'refused', text: `Hole Ø${h.dia}: the thread ${call.unknownThread} is not in the thread table (M5 to M20, and some UNC). Programme it by hand.` }); continue }
    const n: Need = { id, h, spot: true, drill: true, leftHand: call.leftHand, mill: false }
    if (h.note?.startsWith('Counterbore')) { n.spot = false; n.drill = false; n.mill = true }
    if (call.thread) {
      if (!near(h.dia, call.thread.drill, 0.25)) {
        notes.push({ feature: id, level: 'refused', text: `Hole Ø${h.dia} has the note ${call.thread.name}, but the model shows it at ${near(h.dia, call.thread.major, 0.1) ? 'the full thread size' : 'another size'}, not the tap drill size Ø${call.thread.drill}. Drilling here cuts the size shown on the model, so the tap would have nothing to cut. Draw the hole at Ø${call.thread.drill}, or drill and tap it by hand.` })
        n.drill = false; n.spot = false
      } else n.tap = call.thread
    } else if (call.ream) {
      notes.push({ feature: id, level: 'refused', text: `Hole Ø${h.dia} is to be reamed. A drill in this list cuts the size shown on the model, which would leave nothing to ream. Add the undersize drilling and the reamer by hand. Only the spot drill is proposed.` })
      n.drill = false; n.ream = true
    }
    if (call.countersink) n.csink = round3(h.dia + 2 * (call.chamfer ?? 0.5))
    else if (call.chamfer) n.chamfer = call.chamfer
    needs.push(n)
  }
  const depthOf = (h: Hole) => round3(h.top - h.bottom + (h.through ? 0.3 * h.dia : 0))

  // ---- 1. Decide how each hole size is made (before anything is written, so a hole that cannot be drilled is not spotted)
  type Made = { group: Need[]; dia: number; deepest: number; how: 'DRILL' | 'MILL'; found: { e: LibraryEntry; s: Suggestion } }
  const made: Made[] = []
  for (const dia of [...new Set(needs.filter(n => n.drill).map(n => n.h.dia))].sort((x, y) => x - y)) {
    const group = needs.filter(n => n.drill && n.h.dia === dia)
    const deepest = Math.max(...group.map(n => depthOf(n.h)))
    const drills = byDia(of('DRILL').filter(e => !isSpot(e) && near(e.tool.diameterMm, dia, 0.05)), dia)
    const found = pick(drills, { materialGroup, deepestCutMm: deepest, featureMm: dia, featureKind: 'HOLE' })
    if (found) { made.push({ group, dia, deepest, how: 'DRILL', found }); continue }
    const drop = (why: string) => { for (const n of group) { notes.push({ feature: n.id, level: 'refused', text: why }); n.drill = false; n.spot = false; n.tap = undefined; n.chamfer = undefined; n.csink = undefined } }
    if (drills.length) { drop(`Hole Ø${dia}: the Ø${dia} drill in the library sticks out too short for ${deepest} mm. Pull it out further or add a longer drill.`); continue }
    // No drill of that size: a big hole can be circled with an end mill
    const mills = of('END_MILL').filter(e => e.tool.diameterMm !== null && e.tool.diameterMm >= 3 && e.tool.diameterMm <= 0.75 * dia).sort((x, y) => y.tool.diameterMm! - x.tool.diameterMm!)
    const m = dia >= 8 ? pick(mills, { materialGroup, deepestCutMm: deepest, featureMm: dia, featureKind: 'HOLE' }) : null
    if (m) { made.push({ group, dia, deepest, how: 'MILL', found: m }); for (const n of group) { n.spot = false; n.tap = undefined } continue }
    drop(`Hole Ø${dia}: no drill of that size in the tool library${dia >= 8 ? ' and no end mill that fits inside it' : ''}. Add one under CAM tool library.`)
  }

  // ---- 2. Spot drill: one tool for every hole that is drilled
  const spotted = needs.filter(n => n.spot && (n.drill || n.ream))
  if (spotted.length) {
    const found = pick(of('DRILL').filter(isSpot), { materialGroup })
    if (!found) notes.push({ level: 'info', text: `No spot or centre drill in the tool library (a DRILL whose name says "spot" or "centre"), so no spotting is proposed for ${spotted.length} hole${spotted.length > 1 ? 's' : ''}.` })
    else push(found.e, found.s, { kind: 'SPOT', features: spotted.map(n => n.id) }, 'Starts each hole straight before drilling.')
  }

  // ---- 3. Drill: one operation for each hole size
  for (const m of made) {
    const ids = m.group.map(n => n.id), many = m.group.length > 1
    if (m.how === 'DRILL') push(m.found.e, m.found.s, { kind: 'DRILL', features: ids }, `Drills ${many ? `${m.group.length} holes` : 'the hole'} of Ø${m.dia}, ${m.deepest} mm deep.`)
    else push(m.found.e, m.found.s, { kind: 'MILL', features: ids, toolDia: m.found.e.tool.diameterMm! }, `No Ø${m.dia} drill in the library, so ${many ? `${m.group.length} holes are` : 'the hole is'} circled with a Ø${m.found.e.tool.diameterMm} cutter.`)
  }
  // ---- 3b. Counterbores are milled
  const bores = needs.filter(n => n.mill)
  for (const n of bores) {
    const dia = n.h.dia
    const mills = of('END_MILL').filter(e => e.tool.diameterMm !== null && e.tool.diameterMm <= 0.75 * dia).sort((a, b) => b.tool.diameterMm! - a.tool.diameterMm!)
    const m = pick(mills, { materialGroup, deepestCutMm: depthOf(n.h), featureMm: dia, featureKind: 'HOLE' })
    if (!m) { notes.push({ feature: n.id, level: 'refused', text: `Counterbore Ø${dia}: no end mill in the tool library that fits inside it.` }); continue }
    push(m.e, m.s, { kind: 'MILL', features: [n.id], toolDia: m.e.tool.diameterMm! }, `Mills the counterbore Ø${dia} with a Ø${m.e.tool.diameterMm} cutter.`)
  }

  // ---- 4. Pockets: clear, then finish the walls, with the largest end mill that fits
  const pocketTool = new Map<string, { e: LibraryEntry; s: Suggestion }>()
  for (const { id, p } of pockets) {
    const width = pocketWidth(p)
    const depth = round3((p.open ? 0 : p.top) - p.floor)
    const cutters = of('END_MILL').filter(e => e.tool.diameterMm !== null && e.tool.diameterMm >= 1 && e.tool.diameterMm <= 0.6 * width).sort((a, b) => b.tool.diameterMm! - a.tool.diameterMm!)
    const all = of('END_MILL')
    const found = pick(cutters, { materialGroup, deepestCutMm: depth, featureMm: width, featureKind: 'POCKET' })
    if (found) pocketTool.set(id, found)
    else if (!all.length) notes.push({ feature: id, level: 'refused', text: `Pocket ${id.slice(1)}: there are no end mills in the tool library. Add some under CAM tool library.` })
    else if (!cutters.length) notes.push({ feature: id, level: 'refused', text: `Pocket ${id.slice(1)} is about ${width} mm wide. No end mill of ${round3(0.6 * width)} mm or less is in the library (the cutter is kept to 60 % of the width).` })
    else notes.push({ feature: id, level: 'refused', text: `Pocket ${id.slice(1)} is ${depth} mm deep and no suitable end mill reaches it. Pull a cutter out further or add a longer one.` })
  }
  const byMill = new Map<string, { e: LibraryEntry; s: Suggestion; ids: string[] }>()
  for (const [id, t] of pocketTool) {
    const g = byMill.get(t.e.id) ?? { ...t, ids: [] }
    g.ids.push(id); byMill.set(t.e.id, g)
  }
  for (const g of byMill.values()) push(g.e, g.s, { kind: 'MILL', features: g.ids, toolDia: g.e.tool.diameterMm! }, `Clears ${g.ids.length > 1 ? `${g.ids.length} pockets` : 'the pocket'} with a Ø${g.e.tool.diameterMm} cutter (60 % of the narrowest width or less).`)
  for (const g of byMill.values()) push(g.e, g.s, { kind: 'MILL', features: g.ids, toolDia: g.e.tool.diameterMm!, walls: true }, `Second pass round the walls with the same Ø${g.e.tool.diameterMm} cutter (the same tool, no tool change).`)

  // ---- 5. Taps
  const threads = [...new Set(needs.filter(n => n.tap && n.drill).map(n => `${n.tap!.name}|${n.leftHand}`))]
  for (const key of threads) {
    const [name, lh] = key.split('|')
    const th = THREAD_TABLE.find(x => x.name === name)!
    const group = needs.filter(n => n.tap?.name === name && n.drill && String(n.leftHand) === lh)
    const taps = byDia(of('TAP').filter(e => near(e.tool.diameterMm, th.major, 0.1)), th.major)
    const found = pick(taps, { materialGroup, deepestCutMm: Math.max(...group.map(n => depthOf(n.h))), featureMm: th.major, featureKind: 'HOLE' })
    if (!found) { for (const n of group) notes.push({ feature: n.id, level: 'refused', text: `Hole Ø${n.h.dia}: no ${th.name} tap in the tool library (a TAP of Ø${th.major}). The hole is drilled but not tapped.` }); continue }
    push(found.e, found.s, { kind: 'TAP', features: group.map(n => n.id), thread: { name: th.name, pitch: th.pitch }, ...(lh === 'true' ? { leftHand: true } : {}) }, `Taps ${group.length} hole${group.length > 1 ? 's' : ''} ${th.name}${lh === 'true' ? ' left hand' : ''}.`)
  }

  // ---- 6. Edges: countersinks and chamfers named in hole notes, then the edge break on pockets
  const chamfers = of('CHAMFER_MILL').filter(e => e.tool.tipDiameterMm !== null).sort((a, b) => a.tool.tipDiameterMm! - b.tool.tipDiameterMm!)
  for (const n of needs.filter(x => x.drill && x.csink)) {
    const found = pick(chamfers.filter(e => (e.tool.tipDiameterMm ?? 99) < n.h.dia), { materialGroup })
    if (!found) { notes.push({ feature: n.id, level: 'info', text: `Hole Ø${n.h.dia}: countersink asked for, but no chamfer or countersink tool with a tip smaller than the hole is in the library.` }); continue }
    push(found.e, found.s, { kind: 'CSINK', features: [n.id], csDia: n.csink }, `Countersink Ø${n.csink} at the mouth of the hole (the tool is taken to be 90 degrees: check it).`)
  }
  for (const n of needs.filter(x => x.drill && x.chamfer && !x.csink)) {
    const found = pick(chamfers.filter(e => (e.tool.tipDiameterMm ?? 99) < n.h.dia), { materialGroup })
    if (!found) { notes.push({ feature: n.id, level: 'info', text: `Hole Ø${n.h.dia}: chamfer asked for, but no chamfer tool with a tip smaller than the hole is in the library.` }); continue }
    push(found.e, found.s, { kind: 'CHAMFER', features: [n.id], toolDia: found.e.tool.tipDiameterMm!, chamfer: n.chamfer }, `Breaks the edge of the hole ${n.chamfer} mm.`)
  }
  if (edge > 0 && byMill.size) {
    const ids = [...pocketTool.keys()]
    const found = pick(chamfers, { materialGroup })
    if (!found) notes.push({ level: 'info', text: `No chamfer tool (CHAMFER_MILL with a tip size) in the library, so no edge break is proposed on the pocket edges.` })
    else push(found.e, found.s, { kind: 'CHAMFER', features: ids, toolDia: found.e.tool.tipDiameterMm!, chamfer: edge }, `Breaks the pocket edges ${edge} mm. This is an assumed edge break, not read from a drawing: delete it if the drawing does not ask for one.`)
  }
  return { operations: out, notes }
}

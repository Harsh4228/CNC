import { describe, expect, test } from 'bun:test'
import { readStepSolid } from '@/modules/cam/step'
import { findFeatures } from '@/modules/cam/features'
import type { MillSettings } from '@/modules/cam/mill'
import { manualPrograms, modelFeatures, type ManualOperation } from '@/modules/cam/manual'
import { manualSchema, proposeSchema } from '@/modules/cam/cam.validation'
import { pocketWidth, proposeOperations, readCallout, type LibraryEntry, type Proposal } from '@/modules/cam/proposeOps'
import type { ToolKind } from '@/modules/cam/toolLibrary'
import { block, rect, type Corner } from './helpers/stepWriter'

const mill: MillSettings = {
  dialect: 'FANUC', programNo: 2000, spot: true, drillSpeed: 60, tapSpeed: 8, safeZ: 50, taps: [],
  endMills: [16, 12, 10, 8, 6, 4], stepDown: 2, stepOver: 0.5, millSpeed: 80, feedPerTooth: 0.04, flutes: 4, allowance: 0.3, maxDrill: 25, face: { on: false, dia: 63, stock: 1 }, rotary: { offset: 0, reverse: false },
}
const circle = (cx: number, cy: number, r: number): Corner[] => [{ at: [cx + r, cy], arc: { c: [cx, cy], ccw: true } }, { at: [cx - r, cy], arc: { c: [cx, cy], ccw: true } }]

// Same block as cam-hand-more: 100 x 60 x 20, Ø8.5 through, Ø3 through, Ø8 blind, one 40 x 40 pocket
const solid = readStepSolid(block([{ outline: rect(50, 10, 90, 50), floor: 10 }, { outline: circle(25, 45, 4), floor: 2 }], [circle(25, 30, 4.25), circle(45, 30, 1.5)]))
const P = findFeatures(solid)
const F = modelFeatures(P, solid)
const id = (pred: (f: (typeof F)[number]) => boolean) => F.find(pred)!.id
const H85 = id(f => f.dia === 8.5), H3 = id(f => f.dia === 3), H8 = id(f => f.dia === 8), POCKET = id(f => f.kind === 'POCKET')

let n = 0
const tool = (kind: ToolKind, dia: number | null, over: Partial<LibraryEntry> & { stick?: number; tip?: number; data?: boolean } = {}): LibraryEntry => ({
  id: `t${++n}`, code: `${kind}-${dia ?? 'x'}-${n}`, name: over.name ?? `${kind} ${dia}`, toolNumber: over.toolNumber ?? null, lifeMinutes: null, notes: over.notes ?? null,
  tool: {
    kind, diameterMm: dia, flutes: kind === 'END_MILL' ? 4 : 2, cornerRadiusMm: null, tipDiameterMm: over.tip ?? null, stickOutMm: over.stick ?? 80, holder: null,
    cuttingData: over.data === false ? [] : [{ group: 'P', vcMPerMin: 90, feedPerToothMm: 0.05, feedPerRevMm: kind === 'END_MILL' ? undefined : 0.12 }],
  },
})
const LIB = [
  tool('DRILL', 10, { name: 'Spot drill 90' }), tool('DRILL', 3), tool('DRILL', 8), tool('DRILL', 8.5), tool('DRILL', 6.8),
  tool('TAP', 10), tool('END_MILL', 6), tool('END_MILL', 12), tool('END_MILL', 20), tool('END_MILL', 25),
  tool('CHAMFER_MILL', 12, { tip: 1 }),
]
const propose = (over: Partial<Parameters<typeof proposeOperations>[0]> = {}): Proposal => proposeOperations({ part: P, materialGroup: 'P', library: LIB, ...over })
const kinds = (p: Proposal) => p.operations.map(o => `${o.op.kind}${o.op.walls ? '-walls' : ''}`)
const noteText = (p: Proposal) => p.notes.map(x => x.text).join(' | ')

describe('reading a hole note', () => {
  test('metric and inch threads, reaming, left hand, chamfer and countersink', () => {
    expect(readCallout('M10x1.5').thread?.name).toBe('M10x1.5')
    expect(readCallout('M8').thread?.name).toBe('M8x1.25')
    expect(readCallout('tap 1/4-20 UNC LH')).toMatchObject({ leftHand: true, thread: { name: '1/4-20 UNC' } })
    expect(readCallout('M7').unknownThread).toBe('M7')
    expect(readCallout('Ø10 H7').ream).toBe(true)
    expect(readCallout('C0.5')).toMatchObject({ chamfer: 0.5, countersink: false })
    expect(readCallout('chamfer').chamfer).toBe(0.5)
    expect(readCallout('countersink 90')).toMatchObject({ countersink: true })
    expect(readCallout(undefined)).toEqual({ ream: false, leftHand: false, countersink: false })
  })
})

describe('proposing operations', () => {
  test('holes: spot, drill by size smallest first, tap from the note; pocket: clear, walls, edge break', () => {
    const p = propose({ callouts: { [H85]: 'M10x1.5' } })
    expect(kinds(p)).toEqual(['SPOT', 'DRILL', 'DRILL', 'DRILL', 'MILL', 'MILL-walls', 'TAP', 'CHAMFER'])
    const [spot, d3, d8, d85, rough, walls, tap, edge] = p.operations
    expect(spot.op.features.sort()).toEqual([H3, H85, H8].sort())
    expect([d3, d8, d85].map(o => o.tool.name)).toEqual(['DRILL 3', 'DRILL 8', 'DRILL 8.5'])
    expect(d85.op.features).toEqual([H85])
    // the 40 mm pocket takes the biggest cutter within 60 % of its width: 24 mm, so the 20, not the 25
    expect(pocketWidth(P.pockets[0])).toBe(40)
    expect(rough.op.toolDia).toBe(20)
    expect(walls.op.toolNo).toBe(rough.op.toolNo)
    expect(tap.op.thread).toEqual({ name: 'M10x1.5', pitch: 1.5 })
    expect(tap.op.features).toEqual([H85])
    expect(edge.op).toMatchObject({ features: [POCKET], toolDia: 1, chamfer: 0.5 })
    expect(edge.why).toContain('assumed')
    // speed and feed come from the library's cutting data: 90 m/min on a Ø8.5 drill
    expect(d85.op.rpm).toBe(Math.round((90 * 1000) / (Math.PI * 8.5)))
    expect(d85.op.feed).toBeGreaterThan(0)
    expect(tap.op.feed).toBeUndefined()
    // every tool has its own number
    const nos = p.operations.filter(o => o.op.kind !== 'MILL' || !o.op.walls).map(o => o.op.toolNo)
    expect(new Set(nos).size).toBe(nos.length)
  })

  test('what is proposed is a valid list and makes code', () => {
    const p = propose({ callouts: { [H85]: 'M10x1.5' } })
    const ops = p.operations.map(o => o.op as unknown as ManualOperation)
    expect(manualSchema.shape.operations.safeParse(ops).success).toBe(true)
    const programs = manualPrograms(P, ops, mill, 'Block')
    expect(programs.length).toBeGreaterThan(0)
    expect(programs[0].code).toContain('G84')
  })

  test('only the picked features are proposed for', () => {
    const p = propose({ featureIds: [H3] })
    expect(kinds(p)).toEqual(['SPOT', 'DRILL'])
    expect(p.operations[1].op.features).toEqual([H3])
  })

  test('a hole size with no drill is refused in words and is not spotted', () => {
    const p = propose({ library: LIB.filter(t => t.tool.diameterMm !== 3) })
    const refused = p.notes.find(x => x.feature === H3)!
    expect(refused.level).toBe('refused')
    expect(refused.text).toContain('no drill of that size')
    expect(p.operations.find(o => o.op.kind === 'SPOT')!.op.features).not.toContain(H3)
    expect(p.operations.some(o => o.op.features.includes(H3))).toBe(false)
  })

  test('a drill that sticks out too short is refused with the reach in the words', () => {
    const p = propose({ library: LIB.map(t => (t.tool.diameterMm === 8.5 && t.tool.kind === 'DRILL' ? { ...t, tool: { ...t.tool, stickOutMm: 15 } } : t)) })
    expect(noteText(p)).toContain('sticks out too short')
    expect(p.operations.some(o => o.op.kind === 'DRILL' && o.op.features.includes(H85))).toBe(false)
  })

  test('a tap note on a hole drawn at the full thread size is refused: the drill would cut the thread size', () => {
    const p = propose({ featureIds: [H8], callouts: { [H8]: 'M8' } })
    expect(p.operations).toEqual([])
    expect(noteText(p)).toContain('full thread size')
  })

  test('a thread that is not in the table, and a tap that is not in the library, are said', () => {
    expect(noteText(propose({ featureIds: [H85], callouts: { [H85]: 'M7' } }))).toContain('not in the thread table')
    const p = propose({ featureIds: [H85], callouts: { [H85]: 'M10' }, library: LIB.filter(t => t.tool.kind !== 'TAP') })
    expect(noteText(p)).toContain('no M10x1.5 tap')
    expect(kinds(p)).toEqual(['SPOT', 'DRILL'])
  })

  test('a reamed hole gets the spot drill only, with the reason', () => {
    const p = propose({ featureIds: [H85], callouts: { [H85]: 'H7' } })
    expect(kinds(p)).toEqual(['SPOT'])
    expect(noteText(p)).toContain('nothing to ream')
  })

  test('a hole note asks for a countersink or a chamfer', () => {
    expect(propose({ featureIds: [H3], callouts: { [H3]: 'countersink' } }).operations.at(-1)!.op).toMatchObject({ kind: 'CSINK', csDia: 4 })
    expect(propose({ featureIds: [H3], callouts: { [H3]: 'C0.3' } }).operations.at(-1)!.op).toMatchObject({ kind: 'CHAMFER', chamfer: 0.3, toolDia: 1 })
    expect(noteText(propose({ featureIds: [H3], callouts: { [H3]: 'C0.3' }, library: LIB.filter(t => t.tool.kind !== 'CHAMFER_MILL') }))).toContain('no chamfer tool')
  })

  test('no spot drill, no chamfer tool and edge break 0 are left out with a note, not an error', () => {
    const p = propose({ library: LIB.filter(t => t.name !== 'Spot drill 90' && t.tool.kind !== 'CHAMFER_MILL') })
    expect(kinds(p)).not.toContain('SPOT')
    expect(noteText(p)).toContain('No spot or centre drill')
    expect(noteText(p)).toContain('No chamfer tool')
    expect(kinds(propose({ edgeBreakMm: 0 }))).not.toContain('CHAMFER')
  })

  test('a pocket with no end mill that fits is refused; one that does not fit is never proposed', () => {
    expect(noteText(propose({ featureIds: [POCKET], library: LIB.filter(t => t.tool.kind !== 'END_MILL') }))).toContain('no end mills in the tool library')
    const only = propose({ featureIds: [POCKET], library: LIB.filter(t => t.tool.kind !== 'END_MILL' || (t.tool.diameterMm ?? 0) > 30).concat(tool('END_MILL', 30)) })
    expect(only.operations).toEqual([])
    expect(noteText(only)).toContain('kept to 60 %')
  })

  test('tool numbers: the library number is kept when free, otherwise the next free one; numbers already in the list are not reused', () => {
    const lib = LIB.map(t => (t.tool.diameterMm === 8 && t.tool.kind === 'DRILL' ? { ...t, toolNumber: 5 } : t.tool.diameterMm === 3 && t.tool.kind === 'DRILL' ? { ...t, toolNumber: 5 } : t))
    const p = propose({ library: lib, reservedToolNos: [1, 2] })
    const d3 = p.operations.find(o => o.tool.name === 'DRILL 3')!, d8 = p.operations.find(o => o.tool.name === 'DRILL 8')!
    expect(d3.op.toolNo).toBe(5)
    expect(d8.op.toolNo).not.toBe(5)
    expect(p.operations.every(o => o.op.toolNo !== 1 && o.op.toolNo !== 2)).toBe(true)
    expect(noteText(p)).toContain('already used here')
  })

  test('missing cutting data for the material still proposes the tool, with the warning and no speed', () => {
    const p = propose({ featureIds: [H3], materialGroup: 'N' })
    const d = p.operations.find(o => o.op.kind === 'DRILL')!
    expect(d.op.rpm).toBeUndefined()
    expect(d.warnings.join(' ')).toContain('No cutting data')
  })

  test('nothing to propose for', () => {
    expect(propose({ featureIds: ['H99'] }).notes[0].text).toContain('No hole or pocket')
  })

  test('the request is checked', () => {
    expect(proposeSchema.safeParse({ materialGroup: 'P', callouts: { H1: 'M8' } }).success).toBe(true)
    expect(proposeSchema.safeParse({ materialGroup: 'Z' }).success).toBe(false)
    expect(proposeSchema.safeParse({ materialGroup: 'P', callouts: { X1: 'M8' } }).success).toBe(false)
  })
})

describe('switching an operation off', () => {
  const ops: ManualOperation[] = [{ kind: 'DRILL', features: [H85], toolNo: 1 }, { kind: 'DRILL', features: [H3], toolNo: 2, suppressed: true }]
  test('the flag survives the request check and the saved-list check', () => {
    const parsed = manualSchema.shape.operations.parse(ops)
    expect(parsed[1].suppressed).toBe(true)
  })
  test('a switched-off operation is kept in the list but is not cut', () => {
    const [prog] = manualPrograms(P, ops, mill, 'Block')
    expect(prog.tools.join(' ')).toContain('8.5')
    expect(prog.tools.join(' ')).not.toContain('DRILL 3')
    expect(prog.code).not.toContain('T2')
  })
  test('with every operation off nothing is made', () => {
    expect(manualPrograms(P, ops.map(o => ({ ...o, suppressed: true })), mill, 'Block')).toEqual([])
  })
})

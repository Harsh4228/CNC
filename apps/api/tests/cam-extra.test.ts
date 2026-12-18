import { describe, expect, test } from 'bun:test'
import { readStepSolid } from '@/modules/cam/step'
import { findFeatures } from '@/modules/cam/features'
import type { MillSettings } from '@/modules/cam/mill'
import { manualPrograms, modelFeatures, type ManualOperation } from '@/modules/cam/manual'
import { clearance, inside, along, polygonOf } from '@/modules/cam/pockets'
import { ENGRAVE_FONT, engraveText } from '@/modules/cam/font'
import { peckLevels, threadDirection } from '@/modules/cam/extra'
import { block, rect, roundRect, stepped, type Corner } from './helpers/stepWriter'

const mill: MillSettings = {
  dialect: 'FANUC', programNo: 2000, spot: true, drillSpeed: 60, tapSpeed: 8, safeZ: 50, taps: [],
  endMills: [16, 12, 10, 8, 6, 4], stepDown: 2, stepOver: 0.5, millSpeed: 80, feedPerTooth: 0.04, flutes: 4, allowance: 0.3, maxDrill: 25, face: { on: false, dia: 63, stock: 1 }, rotary: { offset: 0, reverse: false },
}
const circle = (cx: number, cy: number, r: number): Corner[] => [{ at: [cx + r, cy], arc: { c: [cx, cy], ccw: true } }, { at: [cx - r, cy], arc: { c: [cx, cy], ccw: true } }]

// A 100 x 60 x 20 block, centred on the axis: Ø8.5 through at X-25, Ø3 through at X-5, Ø8 blind (floor 2) at X-25 Y15,
// and a 40 x 40 pocket with sharp corners, 10 deep (X 0..40 / Y -20..20 about the axis)
const part = () => {
  const solid = readStepSolid(block([{ outline: rect(50, 10, 90, 50), floor: 10 }, { outline: circle(25, 45, 4), floor: 2 }], [circle(25, 30, 4.25), circle(45, 30, 1.5)]))
  const p = findFeatures(solid)
  return { part: p, features: modelFeatures(p, solid) }
}
const { part: P, features: F } = part()
const idOf = (pred: (f: (typeof F)[number]) => boolean) => F.find(pred)!.id
const THROUGH = idOf(f => f.dia === 8.5), DEEP = idOf(f => f.dia === 3), BLIND = idOf(f => f.dia === 8), POCKET = idOf(f => f.kind === 'POCKET')
const make = (ops: ManualOperation[], over: Partial<MillSettings> = {}) => manualPrograms(P, ops, { ...mill, ...over }, 'Block')

interface Pt { x: number; y: number; z: number }
/** Follows the code (G00 G01 G02 G03 with X Y Z I J) and gives every point the tool centre passes, arcs and helices sampled */
function trace(code: string): { pts: Pt[]; arcs: { from: Pt; to: Pt; c: [number, number]; ccw: boolean }[]; feeds: number[] } {
  const pts: Pt[] = [], arcs: { from: Pt; to: Pt; c: [number, number]; ccw: boolean }[] = [], feeds: number[] = []
  let cur: Pt = { x: 0, y: 0, z: 50 }
  const word = (l: string, k: string) => { const m = l.match(new RegExp(`(?:^| )${k}(-?\\d*\\.?\\d+|-?\\d+\\.)`)); return m ? Number(m[1]) : undefined }
  for (const l of code.split('\n')) {
    const g = l.match(/^(?:G98 )?G0?([0-3])\b/)?.[1]
    if (!g || /^G\d+ G\d/.test(l) && !/^G0?[0-3] /.test(l)) continue
    const to: Pt = { x: word(l, 'X') ?? cur.x, y: word(l, 'Y') ?? cur.y, z: word(l, 'Z') ?? cur.z }
    if (g === '2' || g === '3') {
      const c: [number, number] = [cur.x + (word(l, 'I') ?? 0), cur.y + (word(l, 'J') ?? 0)]
      const ccw = g === '3', r = Math.hypot(cur.x - c[0], cur.y - c[1])
      let turn = Math.atan2(to.y - c[1], to.x - c[0]) - Math.atan2(cur.y - c[1], cur.x - c[0])
      turn = ccw ? ((turn % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) : -(((-turn % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI))
      if (Math.abs(turn) < 1e-9) turn = ccw ? 2 * Math.PI : -2 * Math.PI
      const a0 = Math.atan2(cur.y - c[1], cur.x - c[0])
      for (let i = 1; i <= 24; i++) pts.push({ x: c[0] + r * Math.cos(a0 + turn * i / 24), y: c[1] + r * Math.sin(a0 + turn * i / 24), z: cur.z + (to.z - cur.z) * i / 24 })
      arcs.push({ from: cur, to, c, ccw })
      feeds.push(word(l, 'F') ?? 0)
    } else if (g === '1') {
      const n = Math.max(1, Math.ceil(Math.hypot(to.x - cur.x, to.y - cur.y) / 0.25))
      for (let i = 1; i <= n; i++) pts.push({ x: cur.x + (to.x - cur.x) * i / n, y: cur.y + (to.y - cur.y) * i / n, z: cur.z + (to.z - cur.z) * i / n })
      feeds.push(word(l, 'F') ?? 0)
    }
    cur = to
  }
  return { pts, arcs, feeds }
}
const thread = { name: 'M10x1.5', pitch: 1.5 }
const tm = (o: Partial<ManualOperation> = {}): ManualOperation => ({ kind: 'THREAD_MILL', features: [THROUGH], toolNo: 5, toolDia: 6, majorDia: 10, thread, ...o })

describe('thread milling', () => {
  test('direction rules: climb inside is G03, outside G02; right hand rises with G03; conventional is the other way', () => {
    expect(threadDirection(true, false, false)).toEqual({ ccw: true, rise: true })
    expect(threadDirection(true, true, false)).toEqual({ ccw: true, rise: false })
    expect(threadDirection(false, false, false)).toEqual({ ccw: false, rise: false })
    expect(threadDirection(false, true, false)).toEqual({ ccw: false, rise: true })
    expect(threadDirection(true, false, true)).toEqual({ ccw: false, rise: false })
  })

  test('internal M10x1.5: the helix is on radius 2 about the hole, one pitch a turn, the cutting edge never beyond the major diameter', () => {
    const [prog] = make([tm()])
    const hole = P.holes[Number(THROUGH.slice(1))]
    const { pts, arcs } = trace(prog.code)
    const helix = arcs.filter(a => Math.abs(a.to.z - a.from.z) > 1e-6)
    expect(helix.length).toBe(4 * Math.ceil((20 + 1.5) / 1.5))
    for (const a of helix) {
      expect(a.ccw).toBe(true)
      expect(Math.hypot(a.to.x - hole.x, a.to.y - hole.y)).toBeCloseTo(2, 3)
      expect(Math.hypot(a.from.x - hole.x, a.from.y - hole.y)).toBeCloseTo(2, 3)
      expect(a.c[0]).toBeCloseTo(hole.x, 3); expect(a.c[1]).toBeCloseTo(hole.y, 3)
      expect(a.to.z - a.from.z).toBeCloseTo(1.5 / 4, 3)
    }
    // The bottom: one pitch below the through hole's bottom face, so the last thread is full
    expect(helix[0].from.z).toBeCloseTo(-20 - 1.5, 3)
    // Every point of the path (lead-in, helix, lead-out) is within radius 2 of the hole's axis, so the edge (r 3) is within the major radius 5
    const cut = pts.filter(p => p.z < 0)
    expect(cut.length).toBeGreaterThan(50)
    for (const p of cut) expect(Math.hypot(p.x - hole.x, p.y - hole.y) + 3).toBeLessThanOrEqual(5 + 1e-6)
    // and the tool body stays in the Ø8.5 hole while going in: it enters on the axis
    const entry = pts.find(p => p.z < 0)!
    expect(Math.hypot(entry.x - hole.x, entry.y - hole.y)).toBeLessThanOrEqual(2 + 1e-6)
    // Feed on the edge F, programmed on the centre: smaller by 2/5
    const edge = Math.round(Math.round(80000 / (Math.PI * 6)) * 4 * 0.04)
    expect(prog.code).toContain(`F${Math.round(edge * 2 / 5)}`)
    expect(prog.tools[0]).toContain('THREAD MILL 6')
  })

  test('left hand falls with G03; conventional goes G02; external is on the boss at the given centres', () => {
    const lh = trace(make([tm({ leftHand: true })])[0].code).arcs.filter(a => Math.abs(a.to.z - a.from.z) > 1e-6)
    expect(lh.every(a => a.ccw && a.to.z < a.from.z)).toBe(true)
    const conv = trace(make([tm({ conventionalThread: true })])[0].code).arcs.filter(a => Math.abs(a.to.z - a.from.z) > 1e-6)
    expect(conv.every(a => !a.ccw && a.to.z < a.from.z)).toBe(true)
    const ext = make([{ kind: 'THREAD_MILL', features: [], toolNo: 5, toolDia: 6, majorDia: 10, thread, external: true, at: [[30, 10]], threadDepth: 8, side: 'A' }])[0]
    const helix = trace(ext.code).arcs.filter(a => Math.abs(a.to.z - a.from.z) > 1e-6)
    // minor radius of an external M10x1.5 thread = (10 - 1.2269 * 1.5) / 2 = 4.0798; the cutter centre is 3 further out
    const R = (10 - 1.2269 * 1.5) / 2 + 3
    expect(helix.length).toBe(4 * Math.ceil(8 / 1.5))
    for (const a of helix) { expect(a.ccw).toBe(false); expect(a.to.z).toBeLessThan(a.from.z); expect(Math.hypot(a.to.x - 30, a.to.y - 10)).toBeCloseTo(R, 3) }
    // The cutter's inner edge never goes inside the thread's minor radius
    for (const p of trace(ext.code).pts.filter(q => q.z < 0)) expect(Math.hypot(p.x - 30, p.y - 10) - 3).toBeGreaterThanOrEqual((10 - 1.2269 * 1.5) / 2 - 1e-6)
  })

  test('a multi-tooth cutter makes the thread in one turn and must be as long as the thread', () => {
    const [prog] = make([tm({ cutLength: 25 })])
    expect(trace(prog.code).arcs.filter(a => Math.abs(a.to.z - a.from.z) > 1e-6).length).toBe(4)
    expect(() => make([tm({ cutLength: 15 })])).toThrow('shorter than the thread')
  })

  test('refused: hole too small, cutter too big or not inside, thread longer than the hole, blind hole with no room', () => {
    expect(() => make([tm({ features: [DEEP] })])).toThrow('smaller than the thread\'s minor')
    expect(() => make([tm({ toolDia: 8.2 })])).toThrow('does not go into')
    expect(() => make([tm({ toolDia: 11 })])).toThrow('not smaller than the thread')
    expect(() => make([tm({ threadDepth: 30 })])).toThrow('only 20 mm deep')
    expect(() => make([tm({ majorDia: 8 })])).toThrow('nothing to cut')
    expect(() => make([tm({ threadDepth: 0.5 })])).toThrow('shorter than one pitch')
    expect(() => make([tm({ features: [BLIND], threadDepth: 17.5, toolDia: 5, majorDia: 9, thread: { name: 'M9', pitch: 1 } })])).toThrow('less than one pitch of room')
    expect(() => make([{ ...tm(), thread: undefined }])).toThrow('give the thread size')
    expect(() => make([tm({ features: [POCKET] })])).toThrow('choose holes')
  })

  test('Siemens gets the same moves', () => {
    const [prog] = make([tm()], { dialect: 'SIEMENS' })
    expect(prog.code).toContain('G03')
    expect(trace(prog.code).arcs.length).toBeGreaterThan(10)
  })
})

describe('deep-hole drilling', () => {
  const dd = (o: Partial<ManualOperation> = {}): ManualOperation => ({ kind: 'DEEP_DRILL', features: [DEEP], toolNo: 7, ...o })
  test('Fanuc: G83 full retract with the peck as Q, G73 for chip breaking', () => {
    const [a] = make([dd({ peck: 1.5 })])
    expect(a.code).toMatch(/G98 G83 X-5\. Y0\. Z-?[\d.]+ R2\. Q1\.5 F\d+/)
    expect(a.code).toContain('G80')
    const [b] = make([dd({ peck: 1.5, chipBreak: true })])
    expect(b.code).toMatch(/G98 G73 X-5\. Y0\./)
    // Z goes past the bottom face of the through hole: 20 + 0.3 x 3 + 1
    expect(a.code).toMatch(/Z-21\.9 R2\./)
  })
  test('Siemens: pecks are written out; every peck goes up to the reference plane (full retract), none deeper than Q, the last at the bottom', () => {
    const [prog] = make([dd({ peck: 4 })], { dialect: 'SIEMENS' })
    expect(prog.code).not.toContain('CYCLE')
    const feeds = prog.code.split('\n').filter(l => /^G01 Z/.test(l)).map(l => Number(l.match(/Z(-?[\d.]+)/)![1]))
    expect(feeds[0]).toBeCloseTo(-4, 3)
    expect(feeds.at(-1)).toBeCloseTo(-21.9, 3)
    feeds.forEach((z, i) => expect((i ? feeds[i - 1] : 0) - z).toBeLessThanOrEqual(4 + 1e-6))
    const lines = prog.code.split('\n'), first = lines.findIndex(l => l.startsWith('G01 Z'))
    // between two pecks the tool rises to Z2. (R plane) before it goes back down
    expect(lines.slice(first, lines.findIndex((l, i) => i > first && l.startsWith('G01 Z') && l !== lines[first]) ).some(l => l === 'G00 Z2.')).toBe(true)
    const [cb] = make([dd({ peck: 4, chipBreak: true, retract: 1 })], { dialect: 'SIEMENS' })
    expect(cb.code.split('\n').filter(l => l === 'G00 Z2.').length).toBe(2) // only at the start and the end
  })
  test('peck levels', () => {
    expect(peckLevels(0, -10, 4)).toEqual([-4, -8, -10])
    expect(peckLevels(0, -8, 4)).toEqual([-4, -8])
  })
  test('refused beyond the depth/diameter the settings allow; a coolant-through drill is allowed deeper; mixed sizes; wrong drill', () => {
    // Ø3 x 20 = 6.67 diameters
    expect(() => make([dd()], { deepDrill: { maxRatio: 5, maxRatioCoolant: 30 } })).toThrow('6.667 diameters deep')
    expect(make([dd({ coolantThrough: true })], { deepDrill: { maxRatio: 5, maxRatioCoolant: 30 } })[0].notes.join(' ')).toContain('Coolant-through')
    expect(() => make([dd({ coolantThrough: true })], { deepDrill: { maxRatio: 5, maxRatioCoolant: 6 } })).toThrow('coolant-through drill')
    expect(() => make([dd({ features: [DEEP, THROUGH] })])).toThrow('one tool makes one size')
    expect(() => make([dd({ toolDia: 5 })])).toThrow('not the size of the hole')
    expect(make([dd()])[0].notes.join(' ')).toContain('Deeper than 5 diameters')
  })
})

describe('rest milling', () => {
  const rough: ManualOperation = { kind: 'MILL', features: [POCKET], toolNo: 3, toolDia: 10 }
  const rest = (o: Partial<ManualOperation> = {}): ManualOperation => ({ kind: 'REST', features: [POCKET], toolNo: 4, toolDia: 4, ...o })
  const pocket = () => P.pockets[Number(POCKET.slice(1))]
  const rings = () => pocket().loops.map(l => l.flatMap(s => along(s, 0.25).slice(0, -1)))

  test('only the corners the 10 mm cutter left (fillets of its own radius) are cleaned, by a 4 mm cutter that never leaves the pocket', () => {
    const [prog] = make([rough, rest()])
    expect(prog.tools.some(t => t.includes('END MILL 4'))).toBe(true)
    const code = prog.code.slice(prog.code.indexOf('END MILL 4'))
    const { pts } = trace(code)
    const cut = pts.filter(p => p.z < 0 && p.z > -10.5)
    expect(cut.length).toBeGreaterThan(100)
    for (const p of cut) {
      expect(inside([p.x, p.y], rings())).toBe(true)
      expect(clearance([p.x, p.y], rings())).toBeGreaterThanOrEqual(2 - 0.02)
    }
    // Each of the four sharp corners: the small cutter's centre goes into it as far as it can (2 mm from both walls)
    for (const [qx, qy] of [[2, -18], [38, -18], [38, 18], [2, 18]]) expect(Math.min(...cut.map(p => Math.hypot(p.x - qx, p.y - qy)))).toBeLessThanOrEqual(0.05)
    // The middle of a long wall was reached by the big cutter: the small one does not go there
    for (const [mx, my] of [[20, -18], [20, 18], [2, 0], [38, 0]]) expect(Math.min(...cut.map(p => Math.hypot(p.x - mx, p.y - my)))).toBeGreaterThan(5)
    expect(prog.notes.join(' ')).toContain('rest milling after Ø10')
  })
  test('nothing left to clean when the corners are bigger than the cutter', () => {
    const solid = readStepSolid(block([{ outline: roundRect(50, 10, 90, 50, 8), floor: 10 }]))
    const p2 = findFeatures(solid)
    const id = modelFeatures(p2, solid).find(f => f.kind === 'POCKET')!.id
    const [prog] = manualPrograms(p2, [{ kind: 'MILL', features: [id], toolNo: 3, toolDia: 10 }, { kind: 'REST', features: [id], toolNo: 4, toolDia: 4 }], mill, 'B')
    expect(prog.notes.join(' ')).toContain('left nothing')
    expect(prog.code).not.toContain('END MILL 4')
  })
  test('refused: no bigger cutter first, the cutter is not smaller, wrong big diameter, a step, a hole', () => {
    expect(() => make([rest()])).toThrow('has not been milled by a bigger cutter')
    expect(() => make([rough, rest({ toolDia: 10 })])).toThrow('not smaller')
    expect(() => make([rough, rest({ bigDia: 8 })])).toThrow('was milled with Ø10')
    expect(() => make([rough, rest({ features: [THROUGH] })])).toThrow('choose pockets')
    const solid = readStepSolid(stepped()), sp = findFeatures(solid)
    const open = modelFeatures(sp, solid).find(f => f.kind === 'POCKET')!.id
    expect(() => manualPrograms(sp, [{ kind: 'MILL', features: [open], toolNo: 3, toolDia: 10 }, { kind: 'REST', features: [open], toolNo: 4, toolDia: 4 }], mill, 'S')).toThrow(/step or open slot|not milled|nothing/)
  })
})

describe('engraving', () => {
  const eg = (o: Partial<ManualOperation> = {}): ManualOperation => ({ kind: 'ENGRAVE', features: [], toolNo: 9, toolDia: 0.5, text: 'AB-12', height: 6, depth: 0.3, x: -45, y: -25, side: 'A', ...o })
  test('the font has every letter and digit, and a letter is 4/6 as wide as it is high', () => {
    for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-./:') expect(ENGRAVE_FONT[ch]?.length).toBeGreaterThan(0)
    const s = engraveText('H', 12, 10, 20, 0)
    const xs = s.flat().map(p => p[0]), ys = s.flat().map(p => p[1])
    expect(Math.min(...xs)).toBeCloseTo(10); expect(Math.max(...xs)).toBeCloseTo(18); expect(Math.min(...ys)).toBeCloseTo(20); expect(Math.max(...ys)).toBeCloseTo(32)
    const turned = engraveText('H', 12, 10, 20, 90).flat()
    expect(Math.max(...turned.map(p => p[0]))).toBeCloseTo(10); expect(Math.max(...turned.map(p => p[1]))).toBeCloseTo(28)
  })
  test('on the outer face: the cut points are the text strokes, at the depth, inside the face', () => {
    const [prog] = make([eg()])
    const want = engraveText('AB-12', 6, -45, -25, 0)
    const { pts } = trace(prog.code)
    const cut = pts.filter(p => p.z < 0)
    expect(Math.min(...cut.map(p => p.z))).toBeCloseTo(-0.3, 3)
    for (const stroke of want) for (const q of stroke) expect(cut.some(p => Math.hypot(p.x - q[0], p.y - q[1]) < 1e-3 && Math.abs(p.z + 0.3) < 1e-3)).toBe(true)
    for (const p of cut) { expect(p.x).toBeGreaterThan(-50); expect(p.x).toBeLessThan(50); expect(p.y).toBeGreaterThan(-30) }
    // moves between strokes are above the face
    expect(prog.code).toContain('G00 Z2.')
    expect(prog.notes.join(' ')).toContain('Engraved "AB-12"')
  })
  test('on a pocket floor it must be inside the pocket, and the pocket must be milled first', () => {
    const rough: ManualOperation = { kind: 'MILL', features: [POCKET], toolNo: 3, toolDia: 10 }
    const [prog] = make([rough, eg({ features: [POCKET], x: 8, y: -3, height: 5, text: 'A1' })])
    const cut = trace(prog.code.slice(prog.code.indexOf('ENGRAVING'))).pts.filter(p => p.z < -9)
    expect(Math.min(...cut.map(p => p.z))).toBeCloseTo(-10.3, 3)
    expect(() => make([eg({ features: [POCKET] })])).toThrow('has not been milled')
    expect(() => make([rough, eg({ features: [POCKET], x: 30, y: -3 })])).toThrow('does not fit on the floor')
  })
  test('refused: a letter not in the font, text off the face, over a hole or pocket opening, tool too wide, no side', () => {
    expect(() => make([eg({ text: 'A@B' })])).toThrow('"@" is not in the built-in')
    expect(() => make([eg({ x: 40 })])).toThrow('runs off the part')
    expect(() => make([eg({ x: -30, y: -12, height: 8, text: 'OK' })])).toThrow(/runs over (the hole|a pocket)/)
    expect(() => make([eg({ x: 8, y: -3 })])).toThrow('runs over a pocket opening')
    expect(() => make([eg({ toolDia: 2 })])).toThrow('too wide')
    expect(() => make([eg({ side: undefined })])).toThrow('choose the side')
    expect(() => make([eg({ depth: 5 })])).toThrow('depth')
  })
})

describe('climb and conventional milling', () => {
  const solid = readStepSolid(block([{ outline: roundRect(50, 10, 90, 50, 6), floor: 10 }]))
  const R = findFeatures(solid)
  const RP = modelFeatures(R, solid).find(f => f.kind === 'POCKET')!.id
  const ops: ManualOperation[] = [{ kind: 'MILL', features: [RP], toolNo: 3, toolDia: 8 }]
  const make = (o: ManualOperation[], over: Partial<MillSettings> = {}) => manualPrograms(R, o, { ...mill, ...over }, 'Block')
  /** Signed area (positive: counter clockwise) of the longest closed loop of the drawn paths */
  const area = (ring: [number, number][]) => ring.reduce((s, [x, y], i) => { const [x2, y2] = ring[(i + 1) % ring.length]; return s + x * y2 - x2 * y }, 0) / 2
  test('without the option the program is what it always was; climb goes counter clockwise round a pocket, conventional the other way', () => {
    const [a] = make(ops), [b] = make(ops, { conventional: false }), [c] = make(ops, { conventional: true })
    expect(b.code).toBe(a.code)
    const loop = (p: typeof a) => p.paths.filter(x => x.length > 40 && x[0].every((v, i) => Math.abs(v - x[x.length - 1][i]) < 1.5)).sort((m, n) => n.length - m.length)[0] as [number, number][]
    expect(area(loop(a))).toBeGreaterThan(0)
    expect(area(loop(c))).toBeLessThan(0)
    expect(a.code).toMatch(/G03 X/)
    expect(c.code).toMatch(/G02 X/)
    // Same metal removed: every point of the conventional program is inside the pocket the same distance from the walls
    const rings = R.pockets[0].loops.map(l => l.flatMap(s => along(s, 0.25).slice(0, -1)))
    for (const p of trace(c.code).pts.filter(q => q.z < 0)) { expect(inside([p.x, p.y], rings)).toBe(true); expect(clearance([p.x, p.y], rings)).toBeGreaterThanOrEqual(4 - 0.05) }
    expect(polygonOf(R.pockets[0].loops[0]).length).toBeGreaterThan(0)
  })
})

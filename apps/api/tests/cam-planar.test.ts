import { describe, expect, test } from 'bun:test'
import { readStepSolid } from '@/modules/cam/step'
import { findFeatures } from '@/modules/cam/features'
import type { MillSettings } from '@/modules/cam/mill'
import { manualPrograms, modelFeatures, type ManualOperation } from '@/modules/cam/manual'
import { manualSchema } from '@/modules/cam/cam.validation'
import { edgeList, planFace, roundCorners } from '@/modules/cam/planar'
import type { P2, Seg2 } from '@/modules/cam/pockets'
import { block, bossPlate, rect, stepped } from './helpers/stepWriter'

const mill: MillSettings = {
  dialect: 'FANUC', programNo: 2000, spot: true, drillSpeed: 60, tapSpeed: 8, safeZ: 50, taps: [],
  endMills: [16, 12, 10, 8, 6, 4], stepDown: 2, stepOver: 0.5, millSpeed: 80, feedPerTooth: 0.04, flutes: 4, allowance: 0.3, maxDrill: 25, face: { on: false, dia: 63, stock: 1 }, rotary: { offset: 0, reverse: false },
}

interface Move { g: number; from: [number, number, number]; to: [number, number, number]; pts: [number, number, number][] }
/** Follows the code (G00 G01 G02 G03 with X Y Z I J) and gives every move with the points the tool centre passes */
function moves(code: string): Move[] {
  const out: Move[] = []
  let cur: [number, number, number] = [0, 0, 50]
  const word = (l: string, k: string) => { const m = l.match(new RegExp(`(?:^| )${k}(-?\\d*\\.?\\d+|-?\\d+\\.)`)); return m ? Number(m[1]) : undefined }
  for (const l of code.split('\n')) {
    const g = l.match(/^G0?([0-3])\b/)?.[1]
    if (g === undefined || /^G\d+ G\d/.test(l)) continue
    const to: [number, number, number] = [word(l, 'X') ?? cur[0], word(l, 'Y') ?? cur[1], word(l, 'Z') ?? cur[2]]
    const pts: [number, number, number][] = []
    if (g === '2' || g === '3') {
      const c = [cur[0] + (word(l, 'I') ?? 0), cur[1] + (word(l, 'J') ?? 0)], r = Math.hypot(cur[0] - c[0], cur[1] - c[1])
      let turn = Math.atan2(to[1] - c[1], to[0] - c[0]) - Math.atan2(cur[1] - c[1], cur[0] - c[0])
      if (g === '3') while (turn <= 1e-9) turn += 2 * Math.PI
      else while (turn >= -1e-9) turn -= 2 * Math.PI
      const a0 = Math.atan2(cur[1] - c[1], cur[0] - c[0])
      for (let i = 0; i <= 36; i++) pts.push([c[0] + r * Math.cos(a0 + turn * i / 36), c[1] + r * Math.sin(a0 + turn * i / 36), cur[2] + (to[2] - cur[2]) * i / 36])
    } else {
      const n = Math.max(1, Math.ceil(Math.hypot(to[0] - cur[0], to[1] - cur[1]) / 0.25))
      for (let i = 0; i <= n; i++) pts.push([cur[0] + (to[0] - cur[0]) * i / n, cur[1] + (to[1] - cur[1]) * i / n, cur[2] + (to[2] - cur[2]) * i / n])
    }
    out.push({ g: Number(g), from: cur, to, pts })
    cur = to
  }
  return out
}
/** Moves of the cutting kind (G01 / G02 / G03) below the outer face */
const cuts = (code: string) => moves(code).filter(m => m.g > 0 && (m.to[0] !== m.from[0] || m.to[1] !== m.from[1])).flatMap(m => m.pts).filter(p => p[2] < -0.001)
/** The distance from a point to a rectangle (0 inside) */
const rectDist = (x: number, y: number, x1: number, x2: number, y1: number, y2: number) => Math.hypot(Math.max(x1 - x, x - x2, 0), Math.max(y1 - y, y - y2, 0))

const stepSolid = readStepSolid(stepped())
const STEP = findFeatures(stepSolid)
const stepIds = modelFeatures(STEP, stepSolid)
const STEP_WALL = stepIds.find(f => f.kind === 'EDGE' && f.label.startsWith('Step wall'))!.id
const OUTLINE_A = stepIds.find(f => f.kind === 'EDGE' && f.label.startsWith('Part outline, side A'))!.id
const bossSolid = readStepSolid(bossPlate())
const BOSS = findFeatures(bossSolid)
const BOSS_EDGE = modelFeatures(BOSS, bossSolid).find(f => f.kind === 'EDGE' && f.label.startsWith('Boss edge'))!.id
const make = (part: typeof STEP, ops: ManualOperation[], over: Partial<MillSettings> = {}) => manualPrograms(part, ops, { ...mill, ...over }, 'Block')
const contour = (o: Partial<ManualOperation> & { planar?: ManualOperation['planar'] } = {}): ManualOperation => ({ kind: 'PLAN_CONTOUR', features: [STEP_WALL], toolNo: 3, toolDia: 10, side: 'A', ...o })
const refusal = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }

describe('planar contour: the edges that can be picked', () => {
  test('a step wall, a boss and the block outline are listed with the open side', () => {
    const steps = edgeList(STEP.pockets, { A: STEP.extent, B: { x: STEP.extent.x, y: [-30, 30] } })
    expect(steps.map(e => [e.kind, e.cutterSide])).toEqual([['OUTLINE', 'OUTSIDE'], ['OUTLINE', 'OUTSIDE'], ['STEP', 'OUTSIDE']])
    const boss = edgeList(BOSS.pockets, { A: BOSS.extent, B: { x: BOSS.extent.x, y: [-30, 30] } })
    expect(boss.map(e => [e.kind, e.cutterSide])).toEqual([['OUTLINE', 'OUTSIDE'], ['OUTLINE', 'OUTSIDE'], ['BOSS', 'OUTSIDE']])
    expect(stepIds.filter(f => f.kind === 'EDGE')).toHaveLength(3)
  })
})

describe('planar contour of a step wall', () => {
  // The wall is X10 (the block's right part is stepped down to 10 high from X10 to X50); the floor is Z-10; the open side is X > 10
  const op = contour({ stepDown: 2, planar: { wallStock: 0.3, floorStock: 0.5, finishPass: true } })
  const [p] = make(STEP, [op])
  const points = cuts(p.code)

  test('rough passes leave the wall stock, the finish pass is on size, the cutter never touches the wall', () => {
    const close = Math.min(...points.map(q => q[0] - 10 - 5))
    expect(close).toBeGreaterThan(-0.001)
    expect(close).toBeLessThan(0.001)
    // The rough pass stays 0.3 further out
    const roughOnly = cuts(make(STEP, [contour({ planar: { wallStock: 0.3 } })])[0].code)
    expect(Math.min(...roughOnly.map(q => q[0] - 10 - 5))).toBeCloseTo(0.3, 3)
  })

  test('cuts down to the floor stock and no further, in steps no deeper than the step-down', () => {
    expect(Math.min(...points.map(q => q[2]))).toBeCloseTo(-9.5, 3)
    const levels = [...new Set(moves(p.code).filter(m => m.g === 1 && m.to[2] !== m.from[2] && m.to[0] === m.from[0] && m.to[1] === m.from[1]).map(m => m.to[2]))]
    // 9.5 mm in steps of at most 2: five levels, each pass of both offsets
    expect(levels).toEqual([-1.9, -3.8, -5.7, -7.6, -9.5])
    expect(p.notes.join(' ')).toContain('0.5 mm left on the floor')
  })

  test('every move across the part is made above the retract plane', () => {
    const across = moves(p.code).filter(m => m.g === 0 && (m.to[0] !== m.from[0] || m.to[1] !== m.from[1]))
    expect(across.length).toBeGreaterThan(0)
    expect(Math.min(...across.map(m => m.to[2]))).toBeGreaterThanOrEqual(2)
  })

  test('the climb direction is the chain direction, conventional is the other way', () => {
    const climb = moves(p.code).find(m => m.g === 1 && Math.abs(m.to[0] - m.from[0]) < 1e-9 && m.to[1] !== m.from[1])!
    const conv = moves(make(STEP, [op], { conventional: true })[0].code).find(m => m.g === 1 && Math.abs(m.to[0] - m.from[0]) < 1e-9 && m.to[1] !== m.from[1])!
    expect(Math.sign(climb.to[1] - climb.from[1])).toBe(-Math.sign(conv.to[1] - conv.from[1]))
  })

  test('the cutter cannot be put on the finished side', () => {
    expect(refusal(() => make(STEP, [contour({ planar: { edgeSide: 'INSIDE' } })]))).toContain('can only be cut on its outside')
  })

  test('a wall with nothing above the floor stock is refused', () => {
    expect(refusal(() => make(STEP, [contour({ planar: { floorStock: 10 } })]))).toContain('nothing to cut')
  })

  test('lead-in and lead-out stay clear of the wall', () => {
    const lead = make(STEP, [contour({ planar: { wallStock: 0, lead: 'ARC', leadSize: 4 } })])[0]
    expect(Math.min(...cuts(lead.code).map(q => q[0] - 10 - 5))).toBeGreaterThan(-0.001)
    expect(lead.notes.join(' ')).toContain('tangent arc of radius 4')
  })
})

describe('planar contour round a boss, with corner rounding', () => {
  // The boss is X-15..15, Y-10..10, standing from the plate at Z-10 to the top at Z0
  const [p] = make(BOSS, [{ kind: 'PLAN_CONTOUR', features: [BOSS_EDGE], toolNo: 2, toolDia: 8, side: 'A', stepDown: 3, planar: { wallStock: 0.4, finishPass: true, lead: 'LINE', leadSize: 5, floorStock: 0.2 } }])
  const points = cuts(p.code)
  test('the cutter edge stays outside the boss point by point and the finish pass is on size', () => {
    const gap = points.map(q => rectDist(q[0], q[1], -15, 15, -10, 10) - 4)
    expect(Math.min(...gap)).toBeGreaterThan(-0.002)
    expect(Math.min(...gap)).toBeLessThan(0.002)
    expect(Math.min(...points.map(q => q[2]))).toBeCloseTo(-9.8, 3)
  })
})

describe('planar contour of the part outline', () => {
  const outline = (planar: ManualOperation['planar']): ManualOperation => ({ kind: 'PLAN_CONTOUR', features: [OUTLINE_A], toolNo: 4, toolDia: 10, side: 'A', planar })
  test('cuts the blank margin and stays outside the part', () => {
    const [p] = make(STEP, [outline({ cutDepth: 6, margin: 3, wallStock: 0.5, finishPass: true })])
    const gap = cuts(p.code).map(q => rectDist(q[0], q[1], -50, 50, -30, 30) - 5)
    expect(Math.min(...gap)).toBeGreaterThan(-0.002)
    expect(Math.min(...gap)).toBeLessThan(0.002)
    expect(Math.min(...cuts(p.code).map(q => q[2]))).toBeCloseTo(-6, 3)
  })
  test('refuses inside, a missing depth, a blank that is not bigger, and a margin the cutter cannot reach', () => {
    expect(refusal(() => make(STEP, [outline({ edgeSide: 'INSIDE', cutDepth: 6, margin: 3 })]))).toContain('can only be cut on its outside')
    expect(refusal(() => make(STEP, [outline({ margin: 3 })]))).toContain('how deep')
    expect(refusal(() => make(STEP, [outline({ cutDepth: 6, margin: 0.4, wallStock: 0.5 })]))).toContain('nothing to cut')
    expect(refusal(() => make(STEP, [outline({ cutDepth: 6, margin: 20 })]))).toContain('reaches only')
  })
})

describe('corner rounding', () => {
  // The cutter-centre path round a 40 x 40 pocket: four sharp internal corners
  const sq: Seg2[] = [[[0, 0], [40, 0]], [[40, 0], [40, 40]], [[40, 40], [0, 40]], [[0, 40], [0, 0]]].map(([a, b]) => ({ from: a as P2, to: b as P2 }))
  test('each corner becomes an arc of the radius, tangent 3 mm from the corner', () => {
    const r = roundCorners(sq, 3, true)
    expect(r.rounded).toBe(4)
    expect(r.skipped).toBe(0)
    const arcs = r.path.filter(s => s.arc)
    expect(arcs).toHaveLength(4)
    for (const a of arcs) expect(a.arc!.r).toBe(3)
    // The first corner (40, 0): the arc starts at (37, 0), ends at (40, 3), centre (37, 3)
    const first = arcs.find(a => Math.abs(a.from[0] - 37) < 1e-9)!
    expect(first.from).toEqual([37, 0])
    expect(first.to[0]).toBeCloseTo(40, 9)
    expect(first.to[1]).toBeCloseTo(3, 9)
    expect(first.arc!.c[0]).toBeCloseTo(37, 9)
    expect(first.arc!.c[1]).toBeCloseTo(3, 9)
    // The path stays joined end to end and every point is at least as far from the corner as the arc allows
    r.path.forEach((s, i) => { const n = r.path[(i + 1) % r.path.length]; expect(Math.hypot(s.to[0] - n.from[0], s.to[1] - n.from[1])).toBeLessThan(1e-9) })
  })
  test('a corner whose pieces are too short stays sharp and is counted', () => {
    const r = roundCorners(sq, 25, true)
    expect(r.rounded).toBe(0)
    expect(r.skipped).toBeGreaterThan(0)
  })
  test('the rounded path moves away from the walls: the cutter is never closer than before', () => {
    const r = roundCorners(sq, 3, true)
    const room = (x: number, y: number) => Math.min(x, 40 - x, y, 40 - y)
    const pts = r.path.flatMap(s => s.arc ? Array.from({ length: 19 }, (_, k) => { const a0 = Math.atan2(s.from[1] - s.arc!.c[1], s.from[0] - s.arc!.c[0]); const a = a0 + (Math.PI / 2) * k / 18; return [s.arc!.c[0] + 3 * Math.cos(a), s.arc!.c[1] + 3 * Math.sin(a)] as P2 }) : [s.from, s.to])
    expect(Math.min(...pts.map(q => room(q[0], q[1])))).toBeGreaterThan(-1e-9)
  })
})

describe('boundary face milling', () => {
  const outside = (x1: number, x2: number, y1: number, y2: number) => (p: P2) => p[0] < x1 - 0.001 || p[0] > x2 + 0.001 || p[1] < y1 - 0.001 || p[1] > y2 + 0.001
  const base = { tool: 20, stepOver: 0.5, stock: 1, stepDown: 2, overrun: 0, conventional: false, top: 0 }
  const ring: P2[] = [[0, 0], [100, 0], [100, 60], [0, 60]]

  test('with metal all round, the cutter centre stays one radius inside and the corners are reported left', () => {
    const plan = planFace({ ...base, ring, pattern: 'ZIG', air: () => false })
    // Rows along X (the long side): from X10 to X90, Y from 10 to 50 in steps of at most 10
    expect(plan.rows[0][0][0]).toBeCloseTo(10, 6)
    expect(plan.rows[0][1][0]).toBeCloseTo(90, 6)
    expect(plan.rows.map(r => r[0][1].toFixed(3))).toEqual(['10.000', '20.000', '30.000', '40.000', '50.000'])
    // Zig: every row runs the same way
    expect(plan.rows.every(r => r[0][0] < r[1][0])).toBe(true)
    expect(plan.leftArea).toBeGreaterThan(0)
    expect(plan.notes.join(' ')).toContain('out of the cutter')
  })

  test('zig-zag turns every second row round', () => {
    const plan = planFace({ ...base, ring, pattern: 'ZIGZAG', air: () => false })
    expect(plan.rows.map(r => Math.sign(r[1][0] - r[0][0]))).toEqual([1, -1, 1, -1, 1])
    expect(plan.joins).toEqual([false, true, true, true, true])
  })

  test('with air outside, the rows reach the boundary and nothing is left', () => {
    const plan = planFace({ ...base, ring, pattern: 'ZIG', air: outside(0, 100, 0, 60) })
    expect(plan.rows[0][0][1]).toBeCloseTo(0, 6)
    expect(plan.rows[plan.rows.length - 1][0][1]).toBeCloseTo(60, 6)
    expect(plan.leftArea).toBe(0)
  })

  test('an overrun into air is made, into metal it is refused with the safe amount', () => {
    const ok = planFace({ ...base, ring, pattern: 'ZIG', overrun: 5, air: outside(0, 100, 0, 60) })
    expect(ok.rows[0][0][0]).toBeCloseTo(-5, 6)
    expect(ok.rows[0][1][0]).toBeCloseTo(105, 6)
    const hit = refusal(() => planFace({ ...base, ring, pattern: 'ZIG', overrun: 5, air: () => false }))
    expect(hit).toContain('would put the cutter into metal that stays')
    expect(hit).toContain('No overrun is safe there')
  })

  test('only part of the way is air: the overrun is refused where the metal starts', () => {
    // Air only to the right of X100 up to X103
    const air = (p: P2) => p[0] > 100.001 && p[0] < 103
    expect(refusal(() => planFace({ ...base, tool: 10, ring, pattern: 'ZIG', overrun: 6, air }))).toBeTruthy()
  })

  test('the offset pattern makes loops from the outside in, one radius inside the boundary first', () => {
    const plan = planFace({ ...base, tool: 10, ring, pattern: 'OFFSET', air: () => false })
    expect(plan.loops.length).toBeGreaterThan(3)
    const first = plan.loops[0].flatMap(s => [s.from, s.to])
    expect(Math.min(...first.map(q => q[0]))).toBeCloseTo(5, 6)
    expect(Math.max(...first.map(q => q[1]))).toBeCloseTo(55, 6)
    expect(refusal(() => planFace({ ...base, ring, pattern: 'OFFSET', overrun: 2, air: () => false }))).toContain('set the overrun to 0')
  })

  test('a cutter wider than a boundary that has metal beside it is refused', () => {
    expect(refusal(() => planFace({ ...base, tool: 80, ring: [[0, 0], [100, 0], [100, 60], [0, 60]], pattern: 'ZIG', air: () => false }))).toContain('does not fit')
  })

  // In a real program: a 100 x 60 block, boundary X20..55 (past the block's right end at X50)
  const solid = readStepSolid(block([{ outline: rect(50, 10, 90, 50), floor: 10 }]))
  const part = findFeatures(solid)
  const face = (planar: ManualOperation['planar'], extra: Partial<ManualOperation> = {}): ManualOperation => ({ kind: 'PLAN_FACE', features: [], toolNo: 1, toolDia: 20, side: 'A', stock: 1, planar: { boundary: [[-40, -30], [-10, -30], [-10, 30], [-40, 30]], ...planar }, ...extra })
  test('the program stays inside the boundary except where there is air, point by point', () => {
    // Boundary X-40..-10, Y-30..30: it reaches the block's long edges, so the rows overrun into air at their ends along Y
    const [p] = make(part, [face({ pattern: 'ZIGZAG', overrun: 3 })])
    const pts = cuts(p.code)
    expect(pts.length).toBeGreaterThan(50)
    // Every point of the cutter's edge is inside the boundary, or beyond the block (air)
    const inBoundary = (x: number, y: number) => x >= -40 - 0.01 && x <= -10 + 0.01 && y >= -30 - 0.01 && y <= 30 + 0.01
    const inBlock = (x: number, y: number) => x > -50 && x < 50 && y > -30 && y < 30
    let bad = 0
    for (const q of pts) for (let k = 0; k < 24; k++) { const x = q[0] + 10 * Math.cos(k * Math.PI / 12), y = q[1] + 10 * Math.sin(k * Math.PI / 12); if (!inBoundary(x, y) && inBlock(x, y)) bad++ }
    expect(bad).toBe(0)
    expect(Math.min(...pts.map(q => q[2]))).toBeCloseTo(-1, 3)
    // The rows run 3 mm past the block edge in Y (air)
    expect(Math.max(...pts.map(q => q[1]))).toBeCloseTo(33, 2)
  })
  test('an overrun into the metal of the part is refused by the whole program', () => {
    // The boundary ends at Y-20, inside the block: the cutter running past it would cut block metal
    expect(refusal(() => make(part, [face({ pattern: 'ZIG', overrun: 3, boundary: [[-40, -20], [-10, -20], [-10, 20], [-40, 20]] })]))).toContain('would put the cutter into metal')
  })
  test('taking off more than the part is deep is refused', () => {
    expect(refusal(() => make(part, [face({ pattern: 'ZIG' }, { stock: 100 })]))).toBeTruthy()
  })
  test('a boss edge is a boundary: the cutter faces its top and runs out onto the lower plate only where it is air', () => {
    const [p] = make(BOSS, [{ kind: 'PLAN_FACE', features: [BOSS_EDGE], toolNo: 1, toolDia: 20, stock: 1, side: 'A', planar: { pattern: 'ZIG' } }])
    expect(cuts(p.code).length).toBeGreaterThan(10)
    // Cutting 1 mm below the boss top never goes near the plate's floor
    expect(Math.min(...cuts(p.code).map(q => q[2]))).toBeCloseTo(-1, 3)
    // A stock that reaches the plate is refused
    expect(refusal(() => make(BOSS, [{ kind: 'PLAN_FACE', features: [BOSS_EDGE], toolNo: 1, toolDia: 20, stock: 10, side: 'A' }]))).toContain('reaches the floor')
  })
  test('a step wall is not a boundary', () => {
    expect(refusal(() => make(STEP, [{ kind: 'PLAN_FACE', features: [STEP_WALL], toolNo: 1, toolDia: 20, stock: 1, side: 'A' }]))).toContain('not a boss')
  })
})

describe('flat-floor cleanup', () => {
  // A 40 x 40 pocket with sharp corners, 10 deep: X0..40, Y-20..20 about the axis
  const solid = readStepSolid(block([{ outline: rect(50, 10, 90, 50), floor: 10 }]))
  const part = findFeatures(solid)
  const POCKET = modelFeatures(part, solid).find(f => f.kind === 'POCKET')!.id
  const rough: ManualOperation = { kind: 'MILL', features: [POCKET], toolNo: 1, toolDia: 12 }
  const clean = (planar: ManualOperation['planar'] = {}): ManualOperation => ({ kind: 'FLOOR_CLEAN', features: [POCKET], toolNo: 2, toolDia: 8, stepDown: 0.25, planar: { floorStock: 0.5, wallStock: 0.3, ...planar } })
  const [p] = make(part, [rough, clean()])
  const body = p.code.slice(p.code.indexOf('T2 = '))
  const wallRoom = (x: number, y: number) => Math.min(x, 40 - x, y + 20, 20 - y)

  test('only the floor layer is cut, the walls keep their stock and the floor is covered', () => {
    const pts = cuts(body)
    expect(Math.max(...pts.map(q => q[2]))).toBeLessThanOrEqual(-9.75 + 1e-6)
    expect(Math.min(...pts.map(q => q[2]))).toBeCloseTo(-10, 3)
    // The cutter edge stays 0.3 mm off the walls, and reaches it
    const gap = pts.map(q => wallRoom(q[0], q[1]) - 4)
    expect(Math.min(...gap)).toBeGreaterThan(0.3 - 0.01)
    // Every floor point at least a radius plus the stock from the walls is within one radius of the path
    const flat = pts.filter(q => Math.abs(q[2] + 10) < 1e-6)
    let missed = 0
    for (let x = 4.5; x <= 35.5; x += 1) for (let y = -15.5; y <= 15.5; y += 1) if (!flat.some(q => Math.hypot(q[0] - x, q[1] - y) <= 4 + 1e-6)) missed++
    expect(missed).toBe(0)
  })
  test('the cut is split into steps no deeper than the step-down', () => {
    const levels = [...new Set(moves(body).filter(m => m.g === 1 && m.to[2] !== m.from[2] && m.to[0] === m.from[0] && m.to[1] === m.from[1]).map(m => m.to[2]))]
    expect(levels).toEqual([-9.75, -10])
  })
  test('rounding the corners of the outline pass moves it away from the walls', () => {
    const [r] = make(part, [rough, clean({ cornerRound: 3 })])
    expect(r.notes.join(' ')).toContain('4 sharp internal corner(s)')
    const arcs = moves(r.code.slice(r.code.indexOf('T2 = '))).filter(m => m.g === 3 || m.g === 2)
    expect(arcs.length).toBeGreaterThanOrEqual(4)
    const gap = cuts(r.code.slice(r.code.indexOf('T2 = '))).map(q => wallRoom(q[0], q[1]) - 4)
    expect(Math.min(...gap)).toBeGreaterThan(0.3 - 0.01)
  })
  test('refuses what was not roughed, a cutter that does not fit, and a missing floor stock', () => {
    expect(refusal(() => make(part, [clean()]))).toContain('has not been milled earlier')
    expect(refusal(() => make(part, [rough, { ...clean(), toolDia: 60 }]))).toContain('does not fit')
    const parsed = manualSchema.safeParse({ mill: mill, operations: [{ kind: 'FLOOR_CLEAN', features: [POCKET], toolNo: 2, toolDia: 8 }] })
    expect(parsed.success).toBe(false)
  })
})

describe('non-cutting moves', () => {
  const op = (planar: ManualOperation['planar']) => contour({ planar: { wallStock: 0, ...planar } })
  test('engage height, retract plane and clearance plane are used where the program moves', () => {
    const [p] = make(STEP, [op({ engage: 3, retract: 5, clearance: 20 })])
    const rapids = moves(p.code).filter(m => m.g === 0)
    // The first rapid after the tool change goes to the clearance plane
    expect(p.code).toContain('G00 Z20.')
    // Across moves are made at the retract plane (Z5) or higher
    const across = rapids.filter(m => m.to[0] !== m.from[0] || m.to[1] !== m.from[1])
    expect(Math.min(...across.map(m => m.to[2]))).toBeGreaterThanOrEqual(5)
    // The rapid down to the first cut stops 3 mm above the outer face
    expect(rapids.some(m => Math.abs(m.to[2] - 3) < 1e-9)).toBe(true)
    expect(p.notes.join(' ')).toContain('retract plane Z5, clearance plane Z20')
  })
  test('unsafe heights are refused in plain words', () => {
    expect(refusal(() => make(STEP, [op({ retract: 0.5 })]))).toContain('at least 1 mm above the outer face')
    expect(refusal(() => make(STEP, [op({ retract: 10, clearance: 6 })]))).toContain('below the retract plane')
    expect(refusal(() => make(STEP, [op({ clearance: 80 })]))).toContain('above the safe height')
  })
})

describe('plumbing', () => {
  test('an edge cannot be given to an ordinary milling operation', () => {
    expect(refusal(() => make(STEP, [{ kind: 'MILL', features: [STEP_WALL], toolNo: 1, toolDia: 10 }]))).toContain('only be machined by a planar contour')
  })
  test('the schema takes the new kinds and refuses pattern and mirror on them', () => {
    const ok = manualSchema.safeParse({ mill, operations: [{ kind: 'PLAN_CONTOUR', features: ['E2'], toolNo: 1, toolDia: 10, side: 'A', planar: { wallStock: 0.3 } }] })
    expect(ok.success).toBe(true)
    const bad = manualSchema.safeParse({ mill, operations: [{ kind: 'PLAN_CONTOUR', features: ['E2'], toolNo: 1, toolDia: 10, side: 'A', transform: { mirror: 'X' } }] })
    expect(bad.success).toBe(false)
    const drill = manualSchema.safeParse({ mill, operations: [{ kind: 'DRILL', features: ['E2'], toolNo: 1 }] })
    expect(drill.success).toBe(false)
  })
})

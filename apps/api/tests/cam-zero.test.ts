import { describe, expect, test } from 'bun:test'
import { readStepSolid } from '@/modules/cam/step'
import { findFeatures, type PartFeatures } from '@/modules/cam/features'
import type { MillSettings } from '@/modules/cam/mill'
import { manualPrograms, modelFeatures, type ManualOperation } from '@/modules/cam/manual'
import { AXIS_ZERO, resolveZero, shiftPart } from '@/modules/cam/zero'
import { flange, block as blockPart, stepped, bossPlate, rect, roundRect, obround } from './helpers/stepWriter'

const mill: MillSettings = {
  dialect: 'FANUC', programNo: 2000, spot: true, drillSpeed: 60, tapSpeed: 8, safeZ: 50, taps: [],
  endMills: [16, 12, 10, 8, 6, 4], stepDown: 2, stepOver: 0.5, millSpeed: 80, feedPerTooth: 0.04, flutes: 4, allowance: 0.3, maxDrill: 25, face: { on: false, dia: 63, stock: 1 }, rotary: { offset: 0, reverse: false },
}

const load = (text: string) => { const solid = readStepSolid(text); const part = findFeatures(solid); return { part, features: modelFeatures(part, solid) } }
const opsFor = (features: { id: string; kind: string; dia: number | null }[]): ManualOperation[] => [
  ...(features.some(f => f.kind === 'POCKET') ? [{ kind: 'MILL', features: features.filter(f => f.kind === 'POCKET').map(f => f.id), toolNo: 3, toolDia: 8 } as ManualOperation] : []),
  ...(features.some(f => f.kind === 'HOLE') ? [
    { kind: 'SPOT', features: features.filter(f => f.kind === 'HOLE').map(f => f.id), toolNo: 1 } as ManualOperation,
    ...[...new Set(features.filter(f => f.kind === 'HOLE').map(f => f.dia))].map((dia, i) => ({ kind: 'DRILL', features: features.filter(f => f.dia === dia).map(f => f.id), toolNo: 10 + i }) as ManualOperation),
  ] : []),
]

/** The words of a program line: X, Y, Z, R (positions), I, J (arc centre relative to the start: never change) */
const words = (line: string) => [...line.matchAll(/([XYZRIJ])(-?\d*\.?\d+|-?\d+\.)/g)].map(m => [m[1], Number(m[2])] as const)
const SAFE = 50

/** Every number in a shifted program is the unshifted one moved by (dx, dy, dz): the code is the same code */
/**
 * `air`: the end of a clearing row beyond the edge of the part is found by scanning in 0.2 steps until the cutter is 5 mm
 * clear of the floor, which on these models is an exact tie, so floating point can end it one step (0.2 mm) short.
 * That is cutter in air; every other number must match to 0.005.
 */
function expectShifted(a: string, b: string, dx: number, dy: number, up: number, air = 0) {
  const x = a.split('\n'), y = b.split('\n')
  expect(y.length).toBe(x.length)
  let compared = 0
  x.forEach((line, i) => {
    // Comments (the header names the zero) are not code
    // The tool-change start point is the zero itself, not a part coordinate
    if (line.startsWith('(') || /^G5\d G0?0 X0\. Y0\./.test(line)) return
    const w = words(line), v = words(y[i])
    expect(v.length).toBe(w.length)
    const heightless = /G28|^\(/.test(line)
    w.forEach(([k, n], j) => {
      expect(v[j][0]).toBe(k)
      const want = k === 'X' ? n - dx : k === 'Y' ? n - dy : (k === 'Z' || k === 'R') && !heightless && n !== SAFE ? n + up : n
      if (air && (k === 'X' || k === 'Y')) expect(Math.abs(v[j][1] - want)).toBeLessThan(air + 0.005)
      else expect(v[j][1]).toBeCloseTo(want, 2)
      compared++
    })
  })
  expect(compared).toBeGreaterThan(10)
}

describe('work zero chosen on the model', () => {
  const fixtures: Record<string, string> = {
    'holes (flange)': flange(),
    'pocket with round corners and a through slot': blockPart([{ outline: roundRect(10, 10, 40, 40, 6), floor: 12 }], [obround(60, 80, 20, 5)]),
    'pocket with an island': blockPart([{ outline: rect(10, 5, 60, 55), floor: 14, islands: [rect(30, 25, 40, 35)] }]),
    'open step': stepped(),
    'boss with open sides': bossPlate(),
  }

  for (const [name, text] of Object.entries(fixtures)) {
    test(`${name}: moving the zero moves every coordinate exactly`, () => {
      const { part, features } = load(text)
      const ops = opsFor(features)
      const [base] = manualPrograms(part, ops, mill, 'Part')
      const dz = 0
      for (const [dx, dy] of [[12.5, -7.25], [-30, 20], [0, 5]]) {
        const [moved] = manualPrograms(part, ops, mill, 'Part', { A: { xy: { from: 'POINT', x: dx, y: dy }, z: dz } })
        expectShifted(base.code, moved.code, dx, dy, 0, name.startsWith('open') ? 0.2 : 0)
        expect(moved.code).toContain(`PART AXIS PLUS X${dx} Y${dy}`)
      }
    })
  }

  test('Z0 on a lower flat face lifts every height and the rapids go over the metal', () => {
    const { part, features } = load(fixtures['pocket with round corners and a through slot'])
    const ops = opsFor(features)
    const [base] = manualPrograms(part, ops, mill, 'Part')
    const [moved] = manualPrograms(part, ops, mill, 'Part', { A: { xy: { from: 'POINT', x: 3, y: 4 }, z: -8 } })
    expectShifted(base.code, moved.code, 3, 4, 8)
    expect(moved.code).toContain('Z0 = 8 MM BELOW THE OUTER FACE')
    // Rapids across the part at the top face (Z8) plus 2, never lower
    expect(moved.code).toContain('G00 Z10.')
    expect(moved.notes.join(' ')).toContain('metal above Z0 is still there')
    // No sideways rapid below the top face plus 2 (Z10)
    let z = 50, low = 0
    for (const l of moved.code.split('\n')) {
      if (l.startsWith('(') || /G28/.test(l)) continue
      const zw = /Z(-?[\d.]+)/.exec(l)
      if (/G00 .*[XY]/.test(l) && !/^G5\d/.test(l) && z < 10 - 1e-6) low++
      if (zw) z = Number(zw[1])
    }
    expect(low).toBe(0)
  })

  test('holes: drilling starts over the real top face, with the chosen zero below it', () => {
    const { part, features } = load(fixtures['holes (flange)'])
    const ops = opsFor(features)
    const [base] = manualPrograms(part, ops, mill, 'Part')
    const [moved] = manualPrograms(part, ops, mill, 'Part', { A: { z: -5 } })
    expectShifted(base.code, moved.code, 0, 0, 5)
  })

  test('side B uses the same arithmetic in the side\'s own coordinates', () => {
    const { part, features } = load(fixtures['holes (flange)'])
    const asB: PartFeatures = { ...part, holes: part.holes.map(h => ({ ...h, side: 'B' as const })) }
    const ops = opsFor(features)
    const [base] = manualPrograms(asB, ops, mill, 'Part')
    const [moved] = manualPrograms(asB, ops, mill, 'Part', { B: { xy: { from: 'POINT', x: 10, y: -6 } } })
    expect(base.side).toBe('B')
    expectShifted(base.code, moved.code, 10, -6, 0)
  })

  test('shiftPart moves holes, arc centres, islands, open chains and metal lines; radial holes stay', () => {
    const { part } = load(fixtures['boss with open sides'])
    const z = { x: 7, y: -3, z: -4 }
    const moved = shiftPart(part, { A: z })
    const p0 = part.pockets[0], p1 = moved.pockets[0]
    expect(p1.top).toBeCloseTo(p0.top + 4, 6)
    expect(p1.floor).toBeCloseTo(p0.floor + 4, 6)
    p0.open!.chains.forEach((c, i) => c.segs.forEach((s, j) => {
      const m = moved.pockets[0].open!.chains[i].segs[j]
      expect(m.from[0]).toBeCloseTo(s.from[0] - 7, 9)
      expect(m.to[1]).toBeCloseTo(s.to[1] + 3, 9)
    }))
    p0.open!.metal.lines.forEach((l, i) => l.forEach((p, j) => expect(moved.pockets[0].open!.metal.lines[i][j][0]).toBeCloseTo(p[0] - 7, 9)))
    expect(moved.extentBy.A.x[0]).toBeCloseTo(part.extent.x[0] - 7, 6)
    // Side B's extent is kept as seen from end A: it moves the other way
    const b = shiftPart(part, { B: z })
    expect(b.extentBy.B.y[0]).toBeCloseTo(part.extent.y[0] - 3, 6)
    expect(shiftPart(part, {}).pockets).toEqual(part.pockets)
    const round = load(fixtures['holes (flange)']).part
    const withR = { ...round, holes: [...round.holes, { ...round.holes[0], side: 'R' as const }] }
    expect(shiftPart(withR, { A: z, B: z }).holes.at(-1)).toEqual(withR.holes.at(-1))
  })

  test('an arc keeps its centre relative to its ends', () => {
    const { part } = load(fixtures['pocket with round corners and a through slot'])
    const moved = shiftPart(part, { A: { x: 11, y: 13, z: 0 } })
    part.pockets.forEach((p, i) => p.loops.forEach((loop, l) => loop.forEach((s, k) => {
      const m = moved.pockets[i].loops[l][k]
      if (!s.arc) return
      expect(m.arc!.c[0] - m.from[0]).toBeCloseTo(s.arc.c[0] - s.from[0], 9)
      expect(m.arc!.c[1] - m.from[1]).toBeCloseTo(s.arc.c[1] - s.from[1], 9)
      expect(m.arc!.r).toBe(s.arc.r)
    })))
  })

  /** Reads a program back like the control: how near the cutter's edge comes to a wall, and whether anything is rapided low */
  function cutCheck(code: string, top: number, room: (x: number, y: number) => number, floorOf: (x: number, y: number) => number) {
    let x = 0, y = 0, z = SAFE, radius = 0, closest = Infinity, deepest = 0, rapidsLow = 0, tooDeep = 0
    for (const line of code.split('\n')) {
      const tool = /^\(T\d+ = END MILL ([\d.]+)\)/.exec(line)
      if (tool) radius = Number(tool[1]) / 2
      if (/^\(T\d+ = (SPOT|DRILL|TAP)/.test(line)) break
      const g = /^G0([0-3])/.exec(line)?.[1]
      if (!g || !radius || line.startsWith(`G00 Z${SAFE}`)) { if (line.startsWith(`G00 Z${SAFE}`)) z = SAFE; continue }
      const word = (l: string) => { const m = new RegExp(` ${l}(-?[\\d.]+)`).exec(line); return m ? Number(m[1]) : undefined }
      const nx = word('X') ?? x, ny = word('Y') ?? y, nz = word('Z') ?? z
      if (g === '0') { if ((nx !== x || ny !== y) && z - top < 2) rapidsLow++ }
      else {
        const points: [number, number, number][] = []
        if (g === '1') for (let i = 0; i <= 40; i++) points.push([x + (nx - x) * i / 40, y + (ny - y) * i / 40, z + (nz - z) * i / 40])
        else {
          const cx = x + word('I')!, cy = y + word('J')!, r = Math.hypot(x - cx, y - cy)
          let turn = Math.atan2(ny - cy, nx - cx) - Math.atan2(y - cy, x - cx)
          if (g === '3') while (turn <= 1e-9) turn += 2 * Math.PI
          else while (turn >= -1e-9) turn -= 2 * Math.PI
          for (let i = 0; i <= 40; i++) { const a = Math.atan2(y - cy, x - cx) + turn * i / 40; points.push([cx + r * Math.cos(a), cy + r * Math.sin(a), nz]) }
        }
        for (const [px, py, pz] of points) {
          if (pz - top >= -0.001) continue
          closest = Math.min(closest, room(px, py) - radius)
          deepest = Math.min(deepest, pz - top)
          if (pz - top < floorOf(px, py) - 0.001) tooDeep++
        }
      }
      x = nx; y = ny; z = nz
    }
    return { closest, deepest, rapidsLow, tooDeep }
  }

  test('the cutter still stays inside the walls and above the floor with the zero moved', () => {
    const { part, features } = load(fixtures['pocket with round corners and a through slot'])
    const pocketRoom = (x: number, y: number) => {
      const qx = Math.abs(x + 25) - (15 - 6), qy = Math.abs(y + 5) - (15 - 6)
      return 6 - (Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0))
    }
    const slotRoom = (x: number, y: number) => 5 - Math.hypot(x - Math.max(10, Math.min(30, x)), y + 10)
    for (const [dx, dy, dz] of [[0, 0, 0], [14, -9, 0], [-20, 11, -8]]) {
      // The model's own coordinates are those of the part axis: the program's point (x, y) is the model's (x + dx, y + dy)
      const room = (x: number, y: number) => Math.max(pocketRoom(x + dx, y + dy), slotRoom(x + dx, y + dy))
      const [p] = manualPrograms(part, [{ kind: 'MILL', features: features.map(f => f.id), toolNo: 3, toolDia: 8 }], mill, 'Block', { A: { xy: { from: 'POINT', x: dx, y: dy }, z: dz } })
      const check = cutCheck(p.code, -dz, room, (x, y) => pocketRoom(x + dx, y + dy) > slotRoom(x + dx, y + dy) ? -8 : -21)
      expect(check.closest).toBeGreaterThan(-0.02)
      expect(check.closest).toBeLessThan(0.01)
      expect(check.tooDeep).toBe(0)
      expect(check.rapidsLow).toBe(0)
      expect(check.deepest).toBeLessThan(-7)
    }
  })

  test('a step and the island pocket keep their walls with the zero moved', () => {
    const { part, features } = load(fixtures['open step'])
    const [p] = manualPrograms(part, [{ kind: 'MILL', features: features.map(f => f.id), toolNo: 2, toolDia: 8 }], mill, 'Step', { A: { xy: { from: 'POINT', x: -15, y: 6 } } })
    // The wall stands at X10 on the model, so at X25 from the moved zero
    const check = cutCheck(p.code, 0, x => x - 25, () => -10)
    expect(check.closest).toBeGreaterThan(-0.02)
    expect(check.closest).toBeLessThan(0.01)
    expect(check.tooDeep + check.rapidsLow).toBe(0)
  })

  test('the zero can be a corner of the block, or the centre of a picked hole', () => {
    const { part } = load(fixtures['pocket with an island'])
    const e = part.extent
    expect(resolveZero(part, 'A', { xy: { from: 'CORNER', corner: 'XMIN_YMIN' } })).toEqual({ x: e.x[0], y: e.y[0], z: 0 })
    expect(resolveZero(part, 'A', { xy: { from: 'CORNER', corner: 'XMAX_YMAX' }, z: -3 })).toEqual({ x: e.x[1], y: e.y[1], z: -3 })
    // Seen from side B the block's Y is turned over
    expect(resolveZero(part, 'B', { xy: { from: 'CORNER', corner: 'XMIN_YMIN' } }).y).toBeCloseTo(-e.y[1], 3)
    const f = load(fixtures['holes (flange)'])
    const h = f.part.holes[0]
    expect(resolveZero(f.part, h.side as 'A', { xy: { from: 'HOLE', hole: 'H0' } })).toMatchObject({ x: h.x, y: h.y })
    // A hole at the zero is programmed at X0 Y0
    const small = f.features.filter(x => x.dia === h.dia).map(x => x.id)
    const [p] = manualPrograms(f.part, [{ kind: 'DRILL', features: [f.features[0].id], toolNo: 1 }], mill, 'F', { A: { xy: { from: 'HOLE', hole: 'H0' } } })
    expect(small.length).toBeGreaterThan(0)
    expect(p.code).toMatch(/G81 X0\. Y0\./)
    expect(AXIS_ZERO).toEqual({ x: 0, y: 0, z: 0 })
  })

  test('unsafe or wrong zeros are refused in plain words', () => {
    const { part, features } = load(fixtures['pocket with round corners and a through slot'])
    const ops = opsFor(features)
    // Safe height under the metal that the zero leaves above it
    expect(() => manualPrograms(part, ops, { ...mill, safeZ: 10 }, 'P', { A: { z: -8 } })).toThrow('safe height')
    // Face milling cuts down to Z0
    expect(() => manualPrograms(part, [{ kind: 'FACE', features: [], toolNo: 1, toolDia: 63, side: 'A', stock: 1 }, ...ops], { ...mill, face: { on: true, dia: 63, stock: 1 } }, 'P', { A: { z: -8 } })).toThrow('cut away 8 mm')
    expect(() => manualPrograms(part, ops, mill, 'P', { A: { z: 4 } })).toThrow('above the outer face')
    expect(() => manualPrograms(part, ops, mill, 'P', { A: { z: -500 } })).toThrow('part is only')
    expect(() => manualPrograms(part, ops, mill, 'P', { A: { xy: { from: 'HOLE', hole: 'H0' } } })).toThrow('not on this side')
    // The zero off the part and not at a flat face are allowed, with a note
    const [p] = manualPrograms(part, ops, mill, 'P', { A: { xy: { from: 'POINT', x: 500, y: 0 }, z: -3 } })
    expect(p.notes.join(' ')).toContain('outside the part')
    expect(p.notes.join(' ')).toContain('no flat face')
  })

  test('the drawn outlines stay on the model, whatever the zero', () => {
    const { part, features } = load(fixtures['pocket with an island'])
    const ops = opsFor(features)
    const [a] = manualPrograms(part, ops, mill, 'P')
    const [b] = manualPrograms(part, ops, mill, 'P', { A: { xy: { from: 'POINT', x: 9, y: -4 } } })
    expect(b.outlines[0][0][0]).toBeCloseTo(a.outlines[0][0][0], 6)
    expect(b.outlines[0][0][1]).toBeCloseTo(a.outlines[0][0][1], 6)
  })

  test('without a zero the program is exactly what it was', () => {
    const { part, features } = load(fixtures['holes (flange)'])
    const ops = opsFor(features)
    const [a] = manualPrograms(part, ops, mill, 'P')
    const [b] = manualPrograms(part, ops, mill, 'P', {})
    expect(b.code).toBe(a.code)
    expect(a.code).toContain('X0 Y0 = PART AXIS, Z0 = OUTER FACE OF SIDE A')
  })
})

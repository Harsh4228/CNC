import { describe, expect, test } from 'bun:test'
import { readParasolidSolid } from '@/modules/cam/parasolid'
import { rotaryProgram, aAngle } from '@/modules/cam/rotary'
import { latheTools, millTools } from '@/modules/cam/cam.plan'
import { xtTube } from './helpers/xtWriter'
import { readStepSolid } from '@/modules/cam/step'
import { findFeatures, type Hole } from '@/modules/cam/features'
import { lathePrograms, diaKey, type LatheSettings } from '@/modules/cam/lathe'
import { drillPrograms, type MillSettings } from '@/modules/cam/mill'
import { manualPrograms, modelFeatures } from '@/modules/cam/manual'
import { flange, radiusShaft, chamferDisc, groovedShaft, spool, counterbored, sunkHoles, screw, blindFromB, chamferedBore, block as blockPart, stepped, bossPlate, rect, roundRect, obround, stepWriter } from './helpers/stepWriter'

const lathe: LatheSettings = {
  stockDia: null, stockPerSide: 2, preHoleDia: null, depthOfCut: 1, retract: 0.5, finishX: 0.5, finishZ: 0.15,
  roughFeed: 0.25, finishFeed: 0.12, cuttingSpeed: 150, maxRpm: 800, maxSpeedCode: 'G92', home: 'G30', noseComp: true, programNo: 1000,
  tools: { roughOd: 'T0101', finishOd: 'T0505', roughBore: 'T0303', finishBore: 'T0707', grooveOd: 'T0909', grooveBore: 'T1010', threadOd: 'T1111', threadBore: 'T1212' },
  groove: { cut: true, width: 3, feed: 0.06, peck: 2, reach: 10 }, threads: [], threadSpeed: 80,
}
const mill: MillSettings = {
  dialect: 'FANUC', programNo: 2000, spot: true, drillSpeed: 60, tapSpeed: 8, safeZ: 50, taps: [],
  endMills: [16, 12, 10, 8, 6, 4], stepDown: 2, stepOver: 0.5, millSpeed: 80, feedPerTooth: 0.04, flutes: 4, allowance: 0.3, maxDrill: 25, face: { on: false, dia: 63, stock: 1 }, rotary: { offset: 0, reverse: false },
}
const none = { outer: new Map<number, number>(), inner: new Map<number, number>() }
const block = (code: string, p: number, q: number) => code.split('\n').slice(code.split('\n').findIndex(l => l.startsWith(`N${p} `)), code.split('\n').findIndex(l => l.startsWith(`N${q} `)) + 1)

describe('reading a STEP model', () => {
  const part = findFeatures(readStepSolid(flange()))

  test('finds the turned part and its size', () => {
    expect(part.turned).toBe(true)
    expect(part.maxDia).toBeCloseTo(100, 3)
    expect(part.length).toBeCloseTo(60, 3)
    expect(part.warnings).toEqual([])
  })

  test('finds every hole with its place and depth', () => {
    expect(part.holes.map(h => [h.dia, h.side, h.through])).toEqual([[6.5, 'A', false], [8, 'A', true], [8, 'A', true], [8, 'A', true], [8, 'A', true]])
    expect(part.holes[0]).toMatchObject({ x: 28.284, y: 28.284, top: -25, bottom: -35, flat: false })
    expect(part.holes.filter(h => h.dia === 8).map(h => [h.x, h.y])).toContainEqual([40, 0])
    expect(part.holes[1]).toMatchObject({ top: -25, bottom: -40 })
  })

  test('refuses a file that is not STEP', () => {
    expect(() => readStepSolid('hello')).toThrow('not a STEP file')
  })
})

describe('lathe programs', () => {
  const [a, b] = lathePrograms(findFeatures(readStepSolid(flange())), lathe, none, 'Flange')

  test('end A: the profile blocks carry the exact sizes of the model', () => {
    expect(block(a.code, 100, 199)).toEqual([
      'N100 G00 X46.', 'G01 Z0.', 'G01 X50. Z-2.', 'G01 Z-25.', 'G01 X100.', 'G01 Z-40.', 'N199 G01 X104.',
    ])
    expect(block(a.code, 200, 299)).toEqual(['N200 G00 X36.', 'G01 Z0.', 'G01 Z-30.', 'G01 X24.', 'G01 Z-60.', 'N299 G01 X20.'])
  })

  test('end B stops where the flange starts and does not bore twice', () => {
    expect(block(b.code, 100, 199)).toEqual(['N100 G00 X60.', 'G01 Z0.', 'G01 Z-20.', 'N199 G01 X104.'])
    expect(b.code).not.toContain('N200')
  })

  test('uses the control cycles and the shop words', () => {
    for (const word of ['G72 W1. R0.5', 'G71 U1. R0.5', 'G71 P100 Q199 U0.5 W0.15 F0.25', 'G71 P200 Q299 U-0.5 W0.15 F0.25', 'G70 P100 Q199', 'G92 S800', 'G30 U0. W0.', 'G42', 'G41']) {
      expect(a.code).toContain(word)
    }
    expect(a.code).not.toContain('G50')
  })

  test('the program matches the model, and roughing never passes the finished diameter', () => {
    expect(a.deviation).toBeLessThan(0.002)
    expect(b.deviation).toBeLessThan(0.002)
    // Outside passes on end A, over the hub (z 0 to -25): never below Ø50 + the finishing allowance
    for (const [, r, z2] of a.rough.filter(p => p[0] === 2 && p[1] > 20)) if (z2 < -25) expect(r).toBeGreaterThanOrEqual(50.25 - 0.001)
    expect(a.minutes).toBeGreaterThan(1)
  })

  test('radii: G03 on an outside corner, G02 into a shoulder', () => {
    const [ea, eb] = lathePrograms(findFeatures(readStepSolid(radiusShaft())), lathe, none, 'Shaft')
    expect(block(ea.code, 100, 199)).toContain('G03 X60. Z-3. R3.')
    expect(block(eb.code, 100, 199)).toContain('G02 X44. Z-30. R2.')
    expect(ea.deviation).toBeLessThan(0.005)
    expect(eb.deviation).toBeLessThan(0.005)
    expect(ea.code).not.toContain('G71 P200')
  })

  test('aims at the middle of the drawing tolerance when given', () => {
    const [first] = lathePrograms(findFeatures(readStepSolid(flange())), lathe, { outer: new Map([[diaKey(50), 49.98]]), inner: new Map([[diaKey(24), 24.02]]) }, 'Flange')
    expect(first.code).toContain('G01 X49.98 Z-2.')
    expect(first.code).toContain('G01 X24.02')
  })

  test('refuses stock smaller than the part', () => {
    expect(() => lathePrograms(findFeatures(readStepSolid(flange())), { ...lathe, stockDia: 90 }, none, 'x')).toThrow('smaller than the part')
  })
})

describe('drilling programs', () => {
  const holes = findFeatures(readStepSolid(flange())).holes

  test('Fanuc: spot, drill by size, at the model positions', () => {
    const [p] = drillPrograms(holes, mill, 'Flange')
    expect(p.tools).toEqual(['T1 SPOT DRILL 90 DEG', 'T2 DRILL 6.5', 'T3 DRILL 8'])
    expect(p.code).toContain('G98 G81 X28.284 Y28.284 Z-36.95 R-23.')
    // 8 mm through hole in a 15 mm flange: past the far face by the drill point and 1 mm
    expect(p.code).toContain('X40. Y0. Z-43.4 R-23.')
  })

  test('tapping only where a thread is chosen, with the tap drill', () => {
    const [p] = drillPrograms(holes, { ...mill, dialect: 'SIEMENS', taps: [{ holeDia: 6.5, name: '5/16-18 UNC', pitch: 1.411, drillDia: 6.5 }] }, 'Flange')
    expect(p.code).toContain('CYCLE81(50.,-25.,2,')
    expect(p.code).toContain('CYCLE84(50.,-25.,3,-32.883,,0,3,,1.411,0,')
    expect(p.notes.join(' ')).toContain('blind hole')
  })
})

describe('cases that could scrap a part', () => {
  const read = (text: string) => findFeatures(readStepSolid(text))

  test('a chamfer on the largest diameter and in the bore is cut from its own end', () => {
    const [a, b] = lathePrograms(read(chamferDisc()), lathe, none, 'Disc')
    expect(block(a.code, 100, 199)).toEqual(['N100 G00 X96.', 'G01 Z0.', 'G01 X100. Z-2.', 'G01 Z-18.', 'N199 G01 X104.'])
    expect(block(b.code, 100, 199)).toEqual(['N100 G00 X96.', 'G01 Z0.', 'G01 X100. Z-2.', 'N199 G01 X104.'])
    expect(block(a.code, 200, 299)).toEqual(['N200 G00 X32.', 'G01 Z0.', 'G01 X30. Z-1.', 'G01 Z-19.', 'N299 G01 X26.'])
    // Bored already from end A: end B only takes the chamfer, starting just inside the finished bore
    expect(block(b.code, 200, 299)).toEqual(['N200 G00 X32.', 'G01 Z0.', 'G01 X30. Z-1.', 'N299 G01 X28.'])
    expect(a.notes.join(' ')).not.toContain('NOT cut')
    expect(a.deviation + b.deviation).toBeLessThan(0.005)
  })

  test('a groove is left and reported, and the tool never goes below a finished surface', () => {
    const [, b] = lathePrograms(read(groovedShaft()), lathe, none, 'Shaft')
    expect(block(b.code, 100, 199)).toEqual(['N100 G00 X40.', 'G01 Z0.', 'G01 Z-22.416', 'G02 X46. Z-23. R8.', 'N199 G01 X54.'])
    expect(b.notes.join(' ')).toContain('NOT cut')
    expect(b.deviation).toBeLessThan(0.005)
  })

  test('a hole under another flange is drilled from the open end', () => {
    expect(read(spool()).holes).toMatchObject([{ dia: 6, side: 'B', through: true, top: 0, bottom: -5, note: null }])
  })

  test('no spot drill inside a counterbore; the counterbore is reported', () => {
    const part = read(counterbored())
    const [p] = drillPrograms(part.holes, mill, 'CB')
    // Milled open first, then drilled
    expect(p.tools).toEqual(['T1 END MILL 10', 'T2 DRILL 6.5'])
    expect(p.notes.join(' ')).toContain('Counterbore over Ø6.5')
  })

  test('countersunk and bottom-counterbored holes are drilled from the right end, to the right depth', () => {
    const holes = read(sunkHoles()).holes
    expect(holes.map(h => [h.dia, h.side, h.x, h.top, h.through])).toEqual([
      [6, 'A', 30, 0, true], [6.5, 'B', -30, -6, true], [11, 'B', -30, 0, false],
    ])
    expect(holes[2].note).toContain('Counterbore over Ø6.5')
  })

  test('a part near the line between turned and milled is read, and the doubt is said', () => {
    // A Ø60 × 40 round with a lug reaching 40 from the axis: the round is 75% of the part's size across
    const s = stepWriter()
    s.cylinder(0, 40, 30, true)
    s.cylinder(0, 10, 5, true, [35, 0])
    s.disc(0, [[0, 0, 30], [35, 0, 5]], false)
    s.disc(40, [[0, 0, 30]])
    s.disc(10, [[35, 0, 5]])
    const part = read(s.text())
    expect(part.turned).toBe(true)
    expect(part.warnings.join(' ')).toContain('Read as a turned part, but its largest outside diameter (Ø60) reaches only 75%')
    // A plain round part says nothing of the kind
    expect(read(flange()).warnings.join(' ')).not.toContain('Read as')
  })

  test('a 90° countersink at the drilled end is cut to the model\'s size, after drilling', () => {
    const part = read(sunkHoles())
    expect(part.holes[0].csink).toEqual({ dia: 10, angle: 90 })
    expect(part.holes.slice(1).some(h => h.csink)).toBe(false)
    expect(part.warnings.join(' ')).not.toContain('countersink')
    const a = drillPrograms(part.holes, mill, 'Sunk').find(p => p.side === 'A')!
    expect(a.tools).toEqual(['T1 SPOT DRILL 90 DEG', 'T2 DRILL 6', 'T3 COUNTERSINK 90 DEG'])
    // Ø10 at the face, 90°, on a Ø6 hole: 2 deep
    expect(a.code).toContain('G98 G82 X30. Y0. Z-2. R2. P0 F')
    expect(a.notes.join(' ')).toContain('90° countersink bigger than Ø10')
  })

  test('a bore too small to rough bore is left to the drill', () => {
    const [a] = lathePrograms(read(counterbored()), lathe, none, 'CB')
    expect(a.code).not.toContain('N200')
    expect(a.notes.join(' ')).toContain('drill / ream')
  })
})

describe('grooves and threads', () => {
  const part = findFeatures(readStepSolid(screw()))
  const m24 = { dia: 24, major: 24, pitch: 2, internal: false }
  const [a, b] = lathePrograms(part, { ...lathe, threads: [m24] }, none, 'Screw')
  const after = (code: string, title: string) => code.slice(code.indexOf(`(${title}`)).split('\nM01')[0]

  test('end A turns to the thread size, relieves and threads', () => {
    expect(block(a.code, 100, 199)).toEqual(['N100 G00 X20.', 'G01 Z0.', 'G01 X23.8 Z-2.', 'G01 Z-40.', 'G01 X50.', 'G01 Z-48.', 'N199 G01 X54.'])
    const thread = after(a.code, 'OUTSIDE THREAD 24 X 2')
    expect(thread).toContain('T1111')
    expect(thread).toContain('G76 P010060 Q50 R0.05\nG76 X21.546 Z-37. P1227 Q409 F2.')
    // Starts two pitches clear of the face, at constant rpm
    expect(thread).toContain('G00 Z4. M08'.replace('4.', '2.'))
    expect(thread).toMatch(/G97 S\d+ M03/)
  })

  test('the groove tool stays between the walls and stops at the floor', () => {
    const relief = after(a.code, 'GROOVE OUTSIDE')
    const zs = [...relief.matchAll(/Z(-[\d.]+)/g)].map(m => Number(m[1]))
    // 5 wide from Z-35 to Z-40 with a 3 mm tool: its chuck side corner is between -40 and -38
    expect(Math.min(...zs)).toBe(-40)
    expect(Math.max(...zs)).toBe(-38)
    const depths = [...relief.matchAll(/G01 X([\d.]+) F/g)].map(m => Number(m[1]))
    expect(Math.min(...depths)).toBe(20)
    expect(a.grooves).toEqual([[-35, -40, 10, 11.9]])
    // Rapids never travel along the part while the tool is down in the groove
    const lines = relief.split('\n')
    const rapidZ = lines.filter(l => /^G00 Z-/.test(l))
    expect(rapidZ).toEqual(['G00 Z-39.'])
  })

  test('the groove in the largest diameter is cut from end B, which turns what end A left', () => {
    expect(block(b.code, 100, 199)).toEqual(['N100 G00 X50.', 'G01 Z0.', 'G01 Z-12.', 'N199 G01 X54.'])
    expect(b.grooves).toEqual([[-8, -12, 22, 25]])
    expect(b.code).not.toContain('G76')
  })

  test('a groove the tool cannot cut is said, not cut', () => {
    const [wide] = lathePrograms(part, { ...lathe, groove: { ...lathe.groove, width: 6 } }, none, 'Screw')
    expect(wide.code).not.toContain('GROOVE OUTSIDE')
    expect(wide.notes.join(' ')).toContain('narrower than the 6 mm')
    const [, neck] = lathePrograms(findFeatures(readStepSolid(spool())), lathe, none, 'Spool')
    expect(neck.notes.join(' ')).toContain('deeper than the tool reaches')
    expect(neck.code).not.toContain('GROOVE')
    // The second flange is turned too
    expect(block(neck.code, 100, 199)).toContain('G01 Z-25.')
  })

  test('a thread that fits no diameter is refused', () => {
    const [first] = lathePrograms(part, { ...lathe, threads: [{ dia: 24, major: 30, pitch: 2, internal: false }] }, none, 'Screw')
    expect(first.code).not.toContain('G76')
    expect(first.notes.join(' ')).toContain('does not fit')
    expect(block(first.code, 100, 199)).toContain('G01 X24. Z-2.')
  })

  test('a blind bore on end B only is bored', () => {
    const [a2, b2] = lathePrograms(findFeatures(readStepSolid(blindFromB())), lathe, none, 'Cup')
    expect(a2.code).not.toContain('N200')
    expect(block(b2.code, 200, 299)).toEqual(['N200 G00 X30.', 'G01 Z0.', 'G01 Z-20.', 'N299 G01 X26.'])
  })
})

/**
 * Reads a milling program back as the control would, and says how close the cutter's edge ever comes to a wall.
 * `room(x, y)` is the distance from a point to the nearest wall of the opening it is in (negative outside).
 */
function cutCheck(code: string, room: (x: number, y: number) => number, floorOf: (x: number, y: number) => number) {
  let x = 0, y = 0, z = 50, radius = 0, closest = Infinity, deepest = 0, rapidsLow = 0, tooDeep = 0
  for (const line of code.split('\n')) {
    const tool = /^\(T\d+ = END MILL ([\d.]+)\)/.exec(line)
    if (tool) radius = Number(tool[1]) / 2
    if (/^\(T\d+ = (SPOT|DRILL|TAP)/.test(line)) break
    const g = /^G0([0-3])/.exec(line)?.[1]
    if (!g || !radius || line.startsWith('G00 Z50')) { if (line.startsWith('G00 Z50')) z = 50; continue }
    const word = (l: string) => { const m = new RegExp(` ${l}(-?[\\d.]+)`).exec(line); return m ? Number(m[1]) : undefined }
    const nx = word('X') ?? x, ny = word('Y') ?? y, nz = word('Z') ?? z
    if (g === '0') { if ((nx !== x || ny !== y) && z < 2) rapidsLow++ }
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
        if (pz >= -0.001) continue
        closest = Math.min(closest, room(px, py) - radius)
        deepest = Math.min(deepest, pz)
        if (pz < floorOf(px, py) - 0.001) tooDeep++
      }
    }
    x = nx; y = ny; z = nz
  }
  return { closest, deepest, rapidsLow, tooDeep }
}

describe('pockets and slots', () => {
  // Part centre is X0 Y0: the block 0..100 x 0..60 becomes -50..50 x -30..30
  const pocketRoom = (x: number, y: number) => {
    const qx = Math.abs(x + 25) - (15 - 6), qy = Math.abs(y + 5) - (15 - 6)
    return 6 - (Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0))
  }
  const slotRoom = (x: number, y: number) => 5 - Math.hypot(x - Math.max(10, Math.min(30, x)), y + 10)
  const model = blockPart([{ outline: roundRect(10, 10, 40, 40, 6), floor: 12 }], [obround(60, 80, 20, 5)])
  const part = findFeatures(readStepSolid(model))

  test('finds the pocket and the through slot, and nothing else', () => {
    expect(part.turned).toBe(false)
    expect(part.holes).toEqual([])
    expect(part.warnings).toEqual([])
    expect(part.pockets.map(p => [p.top, p.floor, p.through])).toEqual([[0, -20, true], [0, -8, false]].sort((a, b) => Number(a[2]) - Number(b[2])))
  })

  test('the cutter stays inside the walls, cuts them on size, and never goes below the floor', () => {
    const [p] = drillPrograms(part.holes, mill, 'Block', part.pockets, part.extent)
    const room = (x: number, y: number) => Math.max(pocketRoom(x, y), slotRoom(x, y))
    const check = cutCheck(p.code, room, (x, y) => pocketRoom(x, y) > slotRoom(x, y) ? -8 : -21)
    expect(check.closest).toBeGreaterThan(-0.02)
    expect(check.closest).toBeLessThan(0.01)
    expect(check.deepest).toBeCloseTo(-21, 3)
    expect(check.tooDeep).toBe(0)
    expect(check.rapidsLow).toBe(0)
    // The corners are R6: the biggest cutter that leaves play is 10, the 10 wide slot needs 8
    expect(p.tools).toEqual(['T1 END MILL 10', 'T2 END MILL 8'])
    expect(p.notes.join(' ')).toContain('centre cutting')
  })

  test('sharp corners and an island: the cutter goes round the island', () => {
    const f = findFeatures(readStepSolid(blockPart([{ outline: rect(10, 5, 60, 55), floor: 14, islands: [rect(30, 25, 40, 35)] }])))
    expect(f.pockets).toHaveLength(1)
    const [p] = drillPrograms(f.holes, mill, 'Island', f.pockets, f.extent)
    const room = (x: number, y: number) => {
      const wall = Math.min(x + 40, 10 - x, y + 25, 25 - y)
      const dx = Math.max(-20 - x, x + 10, 0), dy = Math.max(-5 - y, y - 5, 0)
      const island = x > -20 && x < -10 && y > -5 && y < 5 ? -1 : Math.hypot(dx, dy)
      return Math.min(wall, island)
    }
    const check = cutCheck(p.code, room, () => -6)
    expect(check.closest).toBeGreaterThan(-0.02)
    expect(check.closest).toBeLessThan(0.01)
    expect(check.tooDeep + check.rapidsLow).toBe(0)
  })

  /** Every point of the floor the cutter should clean is within its radius of a path */
  const uncut = (paths: [number, number][][], radius: number, x1: number, x2: number, y1: number, y2: number, keep: (x: number, y: number) => boolean) => {
    const cuts = paths.flatMap(path => path.slice(1).map((b, i) => [path[i], b] as const))
    let missed = 0
    for (let x = x1; x <= x2; x += 1) {
      for (let y = y1; y <= y2; y += 1) {
        if (!keep(x, y)) continue
        const near = cuts.some(([a, b]) => {
          const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy
          const t = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l)) : 0
          return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) <= radius + 0.05
        })
        if (!near) missed++
      }
    }
    return missed
  }

  test('a step is milled: the wall on size, the whole floor, and nothing below it', () => {
    const f = findFeatures(readStepSolid(stepped()))
    expect(f.warnings).toEqual([])
    expect(f.pockets.map(p => [p.floor, !!p.open])).toEqual([[-10, true]])
    const [p] = drillPrograms(f.holes, mill, 'Step', f.pockets, f.extent)
    // The wall stands at X10 (60 along a part centred on X0); the floor runs to X50
    const check = cutCheck(p.code, x => x - 10, () => -10)
    expect(check.closest).toBeGreaterThan(-0.02)
    expect(check.closest).toBeLessThan(0.01)
    expect(check.deepest).toBeCloseTo(-10, 3)
    expect(check.tooDeep + check.rapidsLow).toBe(0)
    expect(uncut(p.paths, 8, 10.5, 49.5, -29.5, 29.5, () => true)).toBe(0)
    expect(p.notes.join(' ')).not.toContain('out of this cutter')
    expect(p.notes.join(' ')).toContain('run off the edge')
  })

  test('round a boss: the cutter never touches it and clears the plate', () => {
    const f = findFeatures(readStepSolid(bossPlate()))
    expect(f.pockets.map(p => [p.floor, !!p.open])).toEqual([[-10, true]])
    const [p] = drillPrograms(f.holes, mill, 'Boss', f.pockets, f.extent)
    const room = (x: number, y: number) => Math.abs(x) < 15 && Math.abs(y) < 10 ? -1 : Math.hypot(Math.max(Math.abs(x) - 15, 0), Math.max(Math.abs(y) - 10, 0))
    const check = cutCheck(p.code, room, () => -10)
    expect(check.closest).toBeGreaterThan(-0.02)
    expect(check.closest).toBeLessThan(0.01)
    expect(check.tooDeep + check.rapidsLow).toBe(0)
    const radius = Number(/END MILL (\d+)/.exec(p.code)![1]) / 2
    expect(uncut(p.paths, radius, -49.5, 49.5, -29.5, 29.5, (x, y) => room(x, y) > 0.5)).toBe(0)
  })

  test('a pocket no end mill fits is said, and faces can be milled', () => {
    const [p] = drillPrograms(part.holes, { ...mill, endMills: [20], face: { on: true, dia: 63, stock: 2 } }, 'Block', part.pockets, part.extent)
    expect(p.tools).toEqual(['T1 FACE MILL 63'])
    expect(p.notes.join(' ')).toContain('NOT milled')
    expect(p.code).toContain('Z0. F')
    const [none] = drillPrograms(part.holes, { ...mill, endMills: [20] }, 'Block', part.pockets, part.extent)
    expect(none.tools).toEqual([])
    expect(none.notes.join(' ')).toContain('NOT milled')
  })
})

describe('Parasolid (.x_t) models', () => {
  const solid = readParasolidSolid(xtTube(30, 12, 50))

  test('metres become mm, and a schema that added a field is followed', () => {
    expect(solid.faces.map(f => [f.kind, Math.round(f.R * 1000) / 1000, f.same])).toEqual([['CYL', 30, true], ['CYL', 12, false], ['PLANE', 0, true], ['PLANE', 0, true]])
  })

  test('the same features come out as from STEP', () => {
    const part = findFeatures(solid)
    expect(part.turned).toBe(true)
    expect([part.length, part.maxDia].map(n => Math.round(n * 1000) / 1000)).toEqual([50, 60])
    expect(part.holes).toEqual([])
    expect(part.warnings).toEqual([])
  })

  test('anything else is refused in plain words', () => {
    expect(() => readParasolidSolid('ISO-10303-21;')).toThrow('not a Parasolid text')
    expect(() => readParasolidSolid(xtTube(30, 12, 50).replace('51 255', '51 99 Q'))).toThrow('could not be read')
  })
})

describe('inside threads', () => {
  // A 50 long ring, bored Ø40 for 20 deep with a lead-in chamfer, then Ø30 through
  const part = findFeatures(readStepSolid(chamferedBore()))

  test('a chamfer at the mouth does not stop the thread from being cut', () => {
    const threaded = { ...lathe, threads: [{ dia: 40, major: 42, pitch: 2, internal: true }] }
    const setups = lathePrograms(part, threaded, { outer: new Map(), inner: new Map() }, 'Ring')
    expect(setups.flatMap(s => s.notes).join(' ')).not.toContain('NOT cut')
    const code = setups.map(s => s.code).join('\n')
    expect(code).toContain('(INSIDE THREAD 42 X 2)')
    expect(code).toMatch(/G76 X42\. Z-/)
  })
})

describe('4th axis holes', () => {
  const side = (angle: number, x: number, dia = 6.35): Hole => ({ dia, x, y: 85.7, top: 0, bottom: -28.9, through: true, flat: false, side: 'R', angle, note: null })
  const holes = [side(0, -46.2), side(180, -46.2), side(270, -89.1, 6.5)]

  test('turns A to each hole, drills from the outside through the wall', () => {
    const p = rotaryProgram(holes, { ...mill, taps: [{ holeDia: 6.5, name: '5/16-18 UNC', pitch: 1.411, drillDia: 6.5 }] }, 'Ring', 88.9, 2002)!
    expect(p.side).toBe('R')
    expect(p.tools).toEqual(['T1 SPOT DRILL 90 DEG', 'T2 DRILL 6.35', 'T3 DRILL 6.5', 'T4 TAP 5/16-18 UNC'])
    expect(p.code).toContain('G00 A180.\nG00 X-46.2 Y0.')
    expect(p.code).toContain('G00 A270.\nG00 X-89.1 Y0.')
    // Drill: from R85.7 to the bore (56.8), plus the point and 1 mm
    expect(p.code).toContain('G98 G83 X-46.2 Y0. Z53.895 R87.7 Q6.35')
    expect(p.code).toContain('G00 Z108.9')
    expect(p.holes).toBe(3)
  })

  test('A can be offset and reversed, and an angled hole is only listed', () => {
    expect(aAngle(90, { ...mill, rotary: { offset: 10, reverse: false } })).toBe(100)
    expect(aAngle(90, { ...mill, rotary: { offset: 0, reverse: true } })).toBe(270)
    const p = rotaryProgram([...holes, { ...side(45, -20), note: 'Angled hole: not drilled by this program' }], mill, 'Ring', 88.9, 2002)!
    expect(p.holes).toBe(3)
    expect(p.notes.join(' ')).toContain('Angled hole')
  })

  test('no radial holes, no program', () => {
    expect(rotaryProgram([], mill, 'Ring', 88.9, 2002)).toBeNull()
  })
})

describe('tools handed to the routing', () => {
  test('a lathe program names each tool by the block that calls it', () => {
    const part = findFeatures(readStepSolid(screw()))
    const tools = lathePrograms(part, { ...lathe, threads: [{ dia: 24, major: 24, pitch: 2, internal: false }] }, { outer: new Map(), inner: new Map() }, 'Shaft').flatMap(s => latheTools(s.code))
    expect(tools.map(t => t.position)).toContain('T0101')
    expect(tools.find(t => t.name.includes('Rough outside'))?.toolType).toBe('TURNING_INSERT')
    expect(tools.some(t => t.toolType === 'THREADING')).toBe(true)
    expect(tools.some(t => t.toolType === 'GROOVING')).toBe(true)
    expect(tools.every(t => t.existingToolCode === null)).toBe(true)
  })

  test('a mill program lists its tools with their kind', () => {
    expect(millTools(['T1 SPOT DRILL 90 DEG', 'T2 DRILL 6.35', 'T3 TAP 3/8-16 UNC', 'T4 END MILL 10']).map(t => [t.position, t.toolType]))
      .toEqual([['T1', 'CENTER_DRILL'], ['T2', 'DRILL'], ['T3', 'TAP'], ['T4', 'END_MILL']])
  })
})

describe('programming by hand', () => {
  const solid = readStepSolid(flange())
  const part = findFeatures(solid)
  const features = modelFeatures(part, solid)
  const small = features.filter(f => f.dia === 6.5).map(f => f.id)

  test('every hole can be clicked on the model', () => {
    expect(features.length).toBeGreaterThan(0)
    expect(features.every(f => f.faces.length > 0)).toBe(true)
  })

  test('one program in the chosen order, with the chosen tools, speed and feed', () => {
    const [p, ...rest] = manualPrograms(part, [
      { kind: 'DRILL', features: small, toolNo: 7, rpm: 900, feed: 90 },
      { kind: 'SPOT', features: small, toolNo: 2 },
    ], mill, 'Flange')
    expect(rest).toHaveLength(0)
    expect(p.tools).toEqual(['T7 DRILL 6.5', 'T2 SPOT DRILL 90 DEG'])
    expect(p.code).toContain('S900 M03')
    expect(p.code).toContain('F90')
    expect(p.code).toContain('H7 M08')
    expect(p.code.match(/^M30$/gm)).toHaveLength(1)
    expect(p.code.indexOf('T7 M06')).toBeLessThan(p.code.indexOf('T2 M06'))
  })

  test('what would be wrong on the machine is refused', () => {
    expect(() => manualPrograms(part, [{ kind: 'DRILL', features: features.map(f => f.id), toolNo: 1 }], mill, 'F')).toThrow('one tool makes one size')
    expect(() => manualPrograms(part, [{ kind: 'DRILL', features: small, toolNo: 1 }, { kind: 'SPOT', features: small, toolNo: 1 }], mill, 'F')).toThrow('different tool')
  })

  test('a pocket is found by its faces and milled with the chosen cutter only', () => {
    const block = readStepSolid(blockPart([{ outline: rect(10, 5, 60, 55), floor: 14 }]))
    const shape = findFeatures(block)
    const pockets = modelFeatures(shape, block).filter(f => f.kind === 'POCKET')
    expect(pockets.length).toBeGreaterThan(0)
    expect(pockets.every(f => f.faces.length > 0)).toBe(true)
    const [p] = manualPrograms(shape, [{ kind: 'MILL', features: pockets.map(f => f.id), toolNo: 3, toolDia: 8 }], mill, 'Block')
    expect(p.tools).toEqual(['T3 END MILL 8'])
  })

  test('ream, countersink, fine bore, left-hand tap and own peck depth', () => {
    const one = (op: Record<string, unknown>, dialect: 'FANUC' | 'SIEMENS' = 'FANUC') =>
      manualPrograms(part, [{ kind: 'DRILL', features: small, toolNo: 1 }, { features: small, toolNo: 5, ...op } as never], { ...mill, dialect }, 'Flange')[0].code
    expect(one({ kind: 'REAM' })).toMatch(/G85 X[\d.-]+ Y[\d.-]+ Z-[\d.]+ R-?[\d.]+ F/)
    expect(one({ kind: 'BORE', shift: 0.3, dwell: 1 })).toContain('G76')
    expect(one({ kind: 'BORE', shift: 0.3, dwell: 1 })).toContain('Q0.3 P1000')
    // 90 degree countersink to Ø9 in a Ø6.5 hole: 1.25 mm below the face
    expect(one({ kind: 'CSINK', csDia: 9, dwell: 0.5 })).toMatch(/G82 .*Z-26\.25 .*P500/)
    expect(one({ kind: 'TAP', thread: { name: 'M8', pitch: 1.25 }, leftHand: true })).toContain('G74')
    expect(one({ kind: 'REAM' }, 'SIEMENS')).toContain('CYCLE85(')
    expect(() => one({ kind: 'BORE' }, 'SIEMENS')).toThrow('Fanuc only')
    expect(() => one({ kind: 'TAP', thread: { name: 'M8', pitch: 1.25 }, leftHand: true }, 'SIEMENS')).toThrow('Fanuc only')
    expect(() => one({ kind: 'CSINK' })).toThrow('countersink diameter')
  })

  test('chamfer, contour only, and the work offset', () => {
    const block = readStepSolid(blockPart([{ outline: rect(10, 5, 60, 55), floor: 14 }]))
    const shape = findFeatures(block)
    const id = modelFeatures(shape, block).find(f => f.kind === 'POCKET')!.id
    const run = (ops: never[], extra = {}) => manualPrograms(shape, ops, { ...mill, ...extra }, 'Block')[0]
    const cham = run([{ kind: 'CHAMFER', features: [id], toolNo: 4, toolDia: 4, chamfer: 1 }] as never)
    expect(cham.tools).toEqual(['T4 CHAMFER MILL 4'])
    // The tip goes 1 mm below the face
    expect(cham.code).toMatch(/G01 .*Z-1\. F/)
    expect(cham.notes.join(' ')).toContain('tip at 1 mm below the face')
    const tooDeep = run([{ kind: 'CHAMFER', features: [id], toolNo: 4, toolDia: 4, chamfer: 14 }] as never)
    expect(tooDeep.notes.join(' ')).toContain('not deeper than the chamfer')
    // Contour only has no clearing rows: fewer cutting moves than the full pocket
    const full = run([{ kind: 'MILL', features: [id], toolNo: 1, toolDia: 8 }] as never)
    const walls = run([{ kind: 'MILL', features: [id], toolNo: 1, toolDia: 8, walls: true }] as never)
    expect(walls.code.split('\n').length).toBeLessThan(full.code.split('\n').length)
    expect(walls.notes.join(' ')).toContain('Rough the pocket first')
    expect(run([{ kind: 'MILL', features: [id], toolNo: 1, toolDia: 8 }] as never, { workOffset: 56 }).code).toContain('G56 G00')
  })
})

describe('lathe by hand', () => {
  const part = findFeatures(readStepSolid(flange()))
  const auto = lathePrograms(part, lathe, { outer: new Map(), inner: new Map() }, 'Flange')
  const make = (plan: Parameters<typeof lathePrograms>[4]) => lathePrograms(part, lathe, { outer: new Map(), inner: new Map() }, 'Flange', plan)

  test('lists the steps of each end, in the automatic order, with their time', () => {
    const keys = auto[0].steps.map(x => x.key)
    expect(keys.slice(0, 2)).toEqual(['ROUGH_FACE', 'ROUGH_OD'])
    expect(keys.indexOf('FINISH_OD')).toBeGreaterThan(keys.indexOf('ROUGH_OD'))
    expect(auto[0].steps.every(x => x.minutes > 0 && /^T\d{4}$/.test(x.tool))).toBe(true)
    // The times of the steps add up to the program's time
    expect(Math.abs(auto[0].steps.reduce((n, x) => n + x.minutes, 0) - auto[0].minutes)).toBeLessThan(0.02)
  })

  test('the same steps in the same order give the same program', () => {
    const same = make({ A: auto[0].steps.map(x => ({ key: x.key })), B: auto[1].steps.map(x => ({ key: x.key })) })
    expect(same[0].code).toBe(auto[0].code)
    expect(same[1].code).toBe(auto[1].code)
  })

  test('a step can be left out, and takes its time with it; its tool and speed can change', () => {
    const [first] = make({ A: [{ key: 'ROUGH_OD', tool: 'T0909', speed: 120 }, { key: 'FINISH_OD' }] })
    expect(first.code).toContain('T0909')
    expect(first.code).toContain('G96 S120 M03')
    expect(first.code).not.toContain('ROUGH FACE')
    expect(first.code.match(/^M30$/gm)).toHaveLength(1)
    expect(first.minutes).toBeLessThan(auto[0].minutes)
    expect(first.notes.join(' ')).toContain('Left out by hand')
  })

  test('an order that would crash is refused', () => {
    expect(() => make({ A: [{ key: 'FINISH_OD' }, { key: 'ROUGH_OD' }] })).toThrow('must come after rough outside')
    expect(() => make({ A: [{ key: 'FINISH_OD' }] })).toThrow('must come after rough outside')
    expect(() => make({ A: [{ key: 'ROUGH_OD' }, { key: 'ROUGH_OD' }] })).toThrow('twice')
    expect(() => make({ A: [{ key: 'NOPE' }] })).toThrow('not a step')
  })
})

describe('parting off and live tooling', () => {
  const part = findFeatures(readStepSolid(flange()))
  const po = { on: true, end: 'B' as const, tool: 'T1010', width: 3, reach: 60, allowance: 0, feed: 0.08, slowFeed: 0.04, slowRadius: 4, peck: 0, retract: 0.5, chamfer: 0, catcherOut: '', catcherIn: '' }
  const live = { on: true, tool: 'T1414', drillDia: null, driveOn: 'M154', driveOff: 'M155', spindleOn: 'M13', spindleOff: 'M15', cClamp: 'M10', cUnclamp: 'M11', rpm: 2000, feedRev: 0.05, peck: 4, cOffset: 0, cReverse: false }
  const run = (over: Partial<LatheSettings>, p = part, plan?: Parameters<typeof lathePrograms>[4]) => lathePrograms(p, { ...lathe, ...over }, none, 'Flange', plan)
  const auto = run({})

  test('switched off (or not given), the programs are byte for byte the same', () => {
    expect(run({ partOff: { ...po, on: false }, live: { ...live, on: false } }).map(s => s.code)).toEqual(auto.map(s => s.code))
    expect(auto.every(s => !s.code.includes('PART OFF') && !s.code.includes('LIVE TOOL'))).toBe(true)
  })

  test('parting off is the last step of end B, cut at the finished length, and takes its time', () => {
    const [a, b] = run({ partOff: po })
    expect(a.code).toBe(auto[0].code)
    expect(b.steps.at(-1)!.key).toBe('PART_OFF')
    expect(b.steps.at(-1)!.minutes).toBeGreaterThan(0)
    const lines = b.code.split('\n')
    const at = lines.findIndex(l => l === '(PART OFF)')
    expect(lines.slice(at, at + 4)).toEqual(['(PART OFF)', 'G21 G40 G99', 'G30 U0. W0.', 'T1010'])
    // Stock Ø104, finished length 60: the part side corner goes to Z-60
    expect(b.code).toContain('G00 Z-60. M08')
    // The flange is bored Ø24: the cut stops 2 mm (diameter) inside the bore at X22, so there is no slow zone near the centre
    expect(b.code).toContain('G00 X106.\nG01 X22. F0.08\nG00 X108.\nG00 Z10.')
    expect(b.code.indexOf('(PART OFF)')).toBeGreaterThan(b.code.lastIndexOf('(GROOVE OUTSIDE)'))
    expect(b.code.trimEnd().endsWith('M30\n%')).toBe(true)
    expect(b.notes.join(' ')).toContain('PART SIDE corner')
  })

  test('pecking in a deep cut, an allowance, and the part catcher words', () => {
    const [, b] = run({ partOff: { ...po, peck: 10, retract: 1, allowance: 0.5, catcherOut: 'M64', catcherIn: 'M65' } })
    expect(b.code).toContain('G00 Z-60.5 M08')
    expect(b.code).toMatch(/G01 X84\. F0\.08\nG00 X86\./)
    expect(b.code.indexOf('M64')).toBeLessThan(b.code.indexOf('G00 Z-60.5 M08'))
    expect(b.code.indexOf('M65')).toBeGreaterThan(b.code.lastIndexOf('G01 X-1.6'))
    // Without catcher words it says the part drops
    expect(run({ partOff: po })[1].notes.join(' ')).toContain('the part drops')
  })

  test('it can be asked for at end A, and chamfers the back corner when the outside there is turned', () => {
    const [a] = run({ partOff: { ...po, end: 'A' } })
    expect(a.steps.at(-1)!.key).toBe('PART_OFF')
    // A grooved Ø50 shaft, 33 long: its back end is not turned at end A, so a chamfer there is refused; at end B it is made
    const shaft = findFeatures(readStepSolid(groovedShaft()))
    expect(() => run({ partOff: { ...po, end: 'A', chamfer: 1 } }, shaft)).toThrow('turned already')
    const [, b] = run({ partOff: { ...po, chamfer: 1, reach: 90 } }, shaft)
    expect(b.code).toContain('G00 Z-32. M08\nG00 X52.\nG01 X50. F0.08\nG01 X48. Z-33. F0.08')
    // A step in the outside within the chamfer: refused
    expect(() => run({ partOff: { ...po, chamfer: 1 } })).toThrow('not level over the 1 mm')
    // A solid part is cut through the centre, slower inside R4
    expect(b.code).toContain('G01 X8. F0.08\nG01 X0. F0.04')
  })

  test('refused: a cut deeper than the blade reaches, a bad catcher word, a chamfer with an allowance', () => {
    expect(() => run({ partOff: { ...po, reach: 30 } })).toThrow('reaches 30 mm but this cut is')
    expect(() => run({ partOff: { ...po, catcherOut: 'G04' } })).toThrow('part catcher')
    expect(() => run({ partOff: { ...po, chamfer: 1, allowance: 1 } })).toThrow('allowance to be 0')
    expect(() => run({ partOff: { ...po, slowFeed: 0.2 } })).toThrow('near the centre')
  })

  test('parting off must be the last step, and may be left out', () => {
    const keys = auto[1].steps.map(x => x.key)
    expect(() => run({ partOff: po }, part, { B: ['PART_OFF', ...keys].map(key => ({ key })) })).toThrow('parting off must be the last step')
    const without = run({ partOff: po }, part, { B: keys.map(key => ({ key })) })[1]
    expect(without.code).not.toContain('PART OFF')
  })

  test('live tool axial holes: C angles from the face, only the live drill diameter', () => {
    const [a] = run({ live })
    // Most common diameter is Ø8: four through holes at 40 mm
    expect(a.steps.map(x => x.key)).toContain('LIVE_AXIAL')
    const code = a.code
    expect(code).toContain('(LIVE TOOL AXIAL HOLES)')
    expect(code).toContain('T1414\nM05\nM154\nG98\nG97 S2000 M13')
    for (const c of [0, 90, 180, 270]) expect(code).toContain(`G00 C${c}.\nG00 X80.`)
    expect(code).toContain('M11\nG00 C0.')
    // Through hole mouth at Z-25, drill tip 0.3 × 8 + 1 past the bottom at Z-40
    expect(code).toContain('G00 Z-23.\nG01 Z-43.4 F100\nG00 Z-23.')
    expect(a.notes.join(' ')).toContain('Ø6.5 axial hole is NOT made')
    expect(code.indexOf('(LIVE TOOL AXIAL HOLES)')).toBeGreaterThan(code.indexOf('(FINISH FACE AND OUTSIDE)'))
    // The same program with another drill diameter makes the other hole
    expect(run({ live: { ...live, drillDia: 6.5 } })[0].code).toContain('G00 C45.\nG00 X79.999')
    expect(Math.abs(a.steps.reduce((n, x) => n + x.minutes, 0) - a.minutes)).toBeLessThan(0.02)
  })

  test('live tool radial holes at end A: C angle, Z from the face, pecked from the stock diameter', () => {
    const radial = (angle: number, y = 50, bottom = -30): Hole => ({ dia: 6, x: -20, y, top: 0, bottom, through: true, flat: false, side: 'R', angle, note: null })
    const turned = { ...part, holes: [radial(0), radial(180), { ...radial(90), note: 'Angled hole' }] }
    const [a, b] = run({ live: { ...live, peck: 5, cOffset: 10 } }, turned)
    expect(a.code).toContain('(LIVE TOOL RADIAL HOLES)')
    expect(a.code).toContain('G00 C10.\nG00 Z-20.\nM10\nG00 X108.')
    expect(b.code).not.toContain('LIVE TOOL')
    expect(a.code).toContain('G00 C190.')
    expect(a.code).not.toContain('G00 C100.')
    expect(a.code).toContain('G00 Z-20.')
    // Tip: 50 − 30 − 0.3 × 6 − 1 = 17.2 → Ø34.4; fed in from the stock radius 52 + 2, 5 mm pecks backing out 1 mm
    expect(a.code).toContain('G00 X108.\nG01 X98. F100\nG00 X100.\nG01 X88. F100')
    expect(a.code).toContain('G01 X34.4 F100\nG00 X114.')
    // A hole deeper than 3 × its diameter on the face is pecked the same way
    const deep: Hole = { dia: 3, x: 20, y: 0, top: 0, bottom: -30, through: false, flat: true, side: 'A', angle: null, note: null }
    const [d] = run({ live: { ...live, peck: 4 } }, { ...part, holes: [deep] })
    expect(d.code).toContain('G00 Z2.\nG01 Z-2. F100\nG00 Z-1.\nG01 Z-6. F100')
    expect(d.code).toContain('G01 Z-30. F100')
  })

  test('live tooling is refused without the machine\'s M-codes, and holes past the axis are not made', () => {
    const turned = { ...part, holes: [{ dia: 6, x: -20, y: 5, top: 0, bottom: -4, through: true, flat: false, side: 'R' as const, angle: 0, note: null }] }
    expect(() => run({ live: { ...live, driveOn: '' } }, turned)).toThrow('M-code to engage the live tool')
    expect(() => run({ live: { ...live, spindleOn: 'M3 X' } }, turned)).toThrow('M-code to turn the live tool on')
    // 5 − 4 − 1.8 − 1 < 0.5: the tip would pass the axis
    const [a] = run({ live }, turned)
    expect(a.code).not.toContain('LIVE TOOL')
    expect(a.notes.join(' ')).toContain('would pass the axis')
    // No holes to make: no words needed
    expect(() => run({ live: { ...live, driveOn: '' } }, { ...part, holes: [] })).not.toThrow()
  })

  test('live tool steps must follow the finished outside and come before parting off', () => {
    const keys = auto[0].steps.map(x => x.key)
    const a = run({ live, partOff: { ...po, end: 'A' } })[0].steps.map(x => x.key)
    expect(a.slice(-2)).toEqual(['LIVE_AXIAL', 'PART_OFF'])
    expect(() => run({ live }, part, { A: ['LIVE_AXIAL', ...keys].map(key => ({ key })) })).toThrow('must come after finish outside')
    expect(() => run({ live, partOff: { ...po, end: 'A' } }, part, { A: [...a.filter(k => k !== 'LIVE_AXIAL'), 'LIVE_AXIAL'].map(key => ({ key })) })).toThrow('parting off must be the last step')
  })
})

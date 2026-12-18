import { describe, expect, test } from 'bun:test'
import { readStepSolid } from '@/modules/cam/step'
import { findFeatures, rAt, type PartFeatures } from '@/modules/cam/features'
import { lathePrograms, type DrillSettings, type FaceGrooveSettings, type LatheSettings } from '@/modules/cam/lathe'
import { flange, stepWriter } from './helpers/stepWriter'

const lathe: LatheSettings = {
  stockDia: null, stockPerSide: 2, preHoleDia: null, depthOfCut: 1, retract: 0.5, finishX: 0.5, finishZ: 0.15,
  roughFeed: 0.25, finishFeed: 0.12, cuttingSpeed: 150, maxRpm: 800, maxSpeedCode: 'G92', home: 'G30', noseComp: true, programNo: 1000,
  tools: { roughOd: 'T0101', finishOd: 'T0505', roughBore: 'T0303', finishBore: 'T0707', grooveOd: 'T0909', grooveBore: 'T1010', threadOd: 'T1111', threadBore: 'T1212' },
  groove: { cut: true, width: 3, feed: 0.06, peck: 2, reach: 10 }, threads: [], threadSpeed: 80,
}
const none = { outer: new Map<number, number>(), inner: new Map<number, number>() }
const flangePart = findFeatures(readStepSolid(flange()))

/** Ø40 shaft with a trapezoid groove: 45° walls down by `depth`, floor `floor` wide, centred at z 20, then a Ø50 collar to z 40 */
function vGroove(depth: number, floor: number) {
  const s = stepWriter()
  const a = 20 - floor / 2 - depth, b = 20 - floor / 2, c = 20 + floor / 2, d = 20 + floor / 2 + depth
  s.cylinder(0, a, 20, true)
  s.cone(a, 20, b, 20 - depth, true)
  s.cylinder(b, c, 20 - depth, true)
  s.cone(c, 20 - depth, d, 20, true)
  s.disc(d, [[0, 0, 25], [0, 0, 20]], false)
  s.cylinder(d, 40, 25, true)
  s.disc(0, [[0, 0, 20]], false)
  s.disc(40, [[0, 0, 25]])
  return findFeatures(readStepSolid(s.text()))
}
const run = (over: Partial<LatheSettings>, p: PartFeatures = flangePart, plan?: Parameters<typeof lathePrograms>[4]) => lathePrograms(p, { ...lathe, ...over }, none, 'Part', plan)
const pg = { on: true, cornerR: 0, tolerance: 0.1 }
const drill: DrillSettings = { centre: true, drill: true, tool: 'T1111', centreTool: 'T1212', dia: null, centreDia: 4, centreDepth: 3, speed: 40, feed: 0.12, centreFeed: 0.05, cycle: 'G74', peck: 5, retract: 0.5 }
const face: FaceGrooveSettings = { on: true, tool: 'T1313', width: 3, minDia: 30, maxDia: 120, reach: 10, feed: 0.05, peck: 2, grooves: [{ end: 'B', dia: 44, width: 6, depth: 6 }] }
const zeroOff = { A: { from: 'FACE' as const, depth: 0, word: 'NONE' as const }, B: { from: 'FACE' as const, depth: 0, word: 'NONE' as const } }
const code = (r: ReturnType<typeof run>) => r.map(s => s.code)
const lines = (c: string, from: string) => { const l = c.split('\n'); return l.slice(l.indexOf(from)) }

describe('lathe: new options off leave the programs byte for byte as they were', () => {
  test('flange and grooved shaft', () => {
    const off = {
      drill: { ...drill, centre: false, drill: false }, faceGroove: { ...face, on: false }, profileGroove: { ...pg, on: false }, zero: zeroOff,
    }
    for (const part of [flangePart, vGroove(4, 6)]) expect(code(run(off, part))).toEqual(code(run({}, part)))
    expect(code(run({ zero: { A: zeroOff.A } }))).toEqual(code(run({})))
  })
})

describe('lathe: recesses with angled walls (profile grooves)', () => {
  const part = vGroove(4, 6)
  const [, b] = run({ profileGroove: pg }, part)

  test('are only cut when asked for; otherwise reported as before', () => {
    expect(run({}, part)[1].notes.join(' ')).toContain('has walls a plain grooving tool cannot cut')
    expect(run({}, part)[1].steps.map(s => s.key)).not.toContain('PROFILE_OD')
    expect(b.steps.map(s => s.key)).toContain('PROFILE_OD')
    expect(b.steps.find(s => s.key === 'PROFILE_OD')!.minutes).toBeGreaterThan(0)
  })

  test('the finishing pass, read back from the code, never cuts the model and leaves almost nothing', () => {
    const l = lines(b.code, '(PROFILE GROOVE OUTSIDE)')
    const at = l.findIndex(x => x === 'G01 X40. F0.06')
    expect(at).toBeGreaterThan(0)
    const path: [number, number][] = []
    let z = -27, x = 42
    path.push([z, x / 2])
    for (const w of l.slice(at, l.indexOf('G00 X58.'))) {
      if (!w.startsWith('G01')) continue
      const zm = /Z(-?[\d.]+)/.exec(w), xm = /X(-?[\d.]+)/.exec(w)
      if (zm) z = Number(zm[1])
      if (xm) x = Number(xm[1])
      path.push([z, x / 2])
    }
    // Model radius at program Z (end B: z = -Z), from the part's own pieces
    const model = (Z: number) => {
      const p = part.outer.find(q => -Z >= q.z1 - 1e-9 && -Z <= q.z2 + 1e-9)
      return p ? rAt(p.seg, -Z) : 0
    }
    // Tool: 3 mm wide blade, program Z is its chuck side corner; positions along every segment
    let worstGouge = 0
    const reachable = new Map<number, number>()
    for (let i = 1; i < path.length; i++) {
      for (let k = 0; k <= 20; k++) {
        const zc = path[i - 1][0] + (path[i][0] - path[i - 1][0]) * k / 20, r = path[i - 1][1] + (path[i][1] - path[i - 1][1]) * k / 20
        for (let d = 0; d <= 3.0001; d += 0.05) {
          worstGouge = Math.max(worstGouge, model(zc + d) - r)
          const key = Math.round((zc + d) * 20)
          reachable.set(key, Math.min(reachable.get(key) ?? 99, r))
        }
      }
    }
    expect(worstGouge).toBeLessThan(0.001)
    // What is left in the recess (13 to 27 mm from the face) against the model
    let left = 0
    for (let Z = -26.9; Z < -13.1; Z += 0.1) left = Math.max(left, Math.min(20, reachable.get(Math.round(Z * 20)) ?? 20) - model(Z))
    expect(left).toBeLessThan(0.11)
    expect(left).toBeGreaterThanOrEqual(0)
  })

  test('rough plunges stay 0.15 mm above what the finishing pass makes', () => {
    const l = lines(b.code, '(PROFILE GROOVE OUTSIDE)')
    // The deepest plunge goes to the floor (Ø32) plus 0.15 on the radius
    expect(l).toContain('G01 X32.3 F0.06')
    expect(l.some(x => /^G01 X3[01]\./.test(x) && x.includes('F0.06'))).toBe(false)
  })

  test('a recess narrower than the blade is refused (not cut), with the reason', () => {
    const [, narrow] = run({ profileGroove: pg }, vGroove(2, 1))
    expect(narrow.steps.map(s => s.key)).not.toContain('PROFILE_OD')
    expect(narrow.notes.join(' ')).toContain('is NOT cut: the tool would leave')
  })

  test('the insert corner radius limits what is cut; a deeper recess than the reach, or grooving off, is refused', () => {
    expect(run({ profileGroove: { ...pg, cornerR: 1.4 } }, part)[1].notes.join(' ')).toContain('is NOT cut: the tool would leave')
    expect(run({ profileGroove: { ...pg, cornerR: 1.4, tolerance: 1 } }, part)[1].steps.map(s => s.key)).toContain('PROFILE_OD')
    expect(run({ profileGroove: pg, groove: { ...lathe.groove, reach: 2 } }, part)[1].notes.join(' ')).toContain('the tool reaches 2 mm')
    expect(run({ profileGroove: pg, groove: { ...lathe.groove, cut: false } }, part)[1].notes.join(' ')).toContain('grooving is switched off')
    expect(() => run({ profileGroove: { ...pg, cornerR: 2 } }, part)).toThrow('corner radius')
  })

  test('must come after finish outside', () => {
    const keys = b.steps.map(s => s.key)
    expect(() => run({ profileGroove: pg }, part, { B: ['PROFILE_OD', ...keys.filter(k => k !== 'PROFILE_OD')].map(key => ({ key })) })).toThrow('must come after')
  })
})

describe('lathe: face grooves', () => {
  const [a, b] = run({ faceGroove: face })

  test('made at the end chosen, in the finished face, after the finishing', () => {
    expect(a.steps.map(s => s.key)).not.toContain('FACE_GROOVE')
    expect(b.steps.at(-1)!.key).toBe('FACE_GROOVE')
    expect(b.steps.at(-1)!.minutes).toBeGreaterThan(0)
    const l = lines(b.code, '(FACE GROOVE)')
    expect(l.slice(0, 4)).toEqual(['(FACE GROOVE)', 'G21 G40 G99', 'G30 U0. W0.', 'T1313'])
    // Ø44 outer wall, 6 wide, 3 mm blade whose offset is its outer corner: the inner wall is cut with the corner at Ø38
    expect(l).toContain('G00 X44.')
    expect(l).toContain('G00 X38.')
    expect(l).toContain('G01 Z-6. F0.05')
    expect(l).toContain('G01 X44. F0.05')
    // Pecks of 2 mm with a 1 mm back-off; nothing ever goes below the groove depth
    expect(l).toContain('G01 Z-4. F0.05')
    expect(l).toContain('G00 Z-3.')
    const z = l.filter(x => x.startsWith('G01 Z')).map(x => Number(/Z(-?[\d.]+)/.exec(x)![1]))
    expect(Math.min(...z)).toBe(-6)
    expect(b.notes.join(' ')).toContain('OUTER diameter corner')
  })

  test('refused: too narrow, too deep, wrong curve, through the back, too near the outside or the bore, wrong order', () => {
    const g = (o: Partial<FaceGrooveSettings['grooves'][number]>, f: Partial<FaceGrooveSettings> = {}) => run({ faceGroove: { ...face, ...f, grooves: [{ ...face.grooves[0], ...o }] } })
    expect(() => g({ width: 2 })).toThrow('narrower than the 3 mm blade')
    expect(() => g({ depth: 12 })).toThrow('deeper than the blade reaches')
    expect(() => g({ dia: 140 })).toThrow("outside the diameters this blade's curve fits")
    expect(() => g({ dia: 40, width: 16 })).toThrow("outside the diameters this blade's curve fits")
    expect(() => g({ depth: 10 }, { reach: 20 })).not.toThrow()
    expect(() => g({ depth: 59.5 }, { reach: 60 })).toThrow('break through')
    expect(() => g({ dia: 60, width: 6 })).toThrow('less than 0.5 mm from the groove')
    expect(() => g({ dia: 36, width: 6 }, { minDia: 20 })).toThrow('the bore is less than 0.5 mm')
    const keys = b.steps.map(s => s.key)
    expect(() => run({ faceGroove: face }, flangePart, { B: ['FACE_GROOVE', ...keys.filter(k => k !== 'FACE_GROOVE')].map(key => ({ key })) })).toThrow('must come after finish face and outside')
  })

  test('a groove as wide as the blade is one plunge; wider ones leave 0.1 on the walls and floor first', () => {
    const one = run({ faceGroove: { ...face, grooves: [{ end: 'B', dia: 44, width: 3, depth: 4 }] } })[1]
    const l = lines(one.code, '(FACE GROOVE)').filter(x => x.startsWith('G00 X') && !x.includes('X108.'))
    expect(l).toEqual(['G00 X44.'])
    expect(lines(b.code, '(FACE GROOVE)')).toContain('G01 Z-5.9 F0.05')
  })
})

describe('lathe: centre drill and drill', () => {
  const [a, b] = run({ drill })

  test('on the centre line, before the boring that starts from the hole, G74 along Z', () => {
    expect(a.steps.map(s => s.key).slice(0, 4)).toEqual(['ROUGH_FACE', 'CENTRE_DRILL', 'DRILL', 'ROUGH_OD'])
    expect(a.steps.map(s => s.key).indexOf('DRILL')).toBeLessThan(a.steps.map(s => s.key).indexOf('ROUGH_BORE'))
    const l = lines(a.code, '(DRILL)')
    // Pre-hole of the settings: smallest bore Ø24 minus 2 mm of stock per side = Ø20; 40 m/min gives 637 rpm
    expect(l.slice(0, 9)).toEqual(['(DRILL)', 'G21 G40 G99', 'G30 U0. W0.', 'T1111', 'G97 S637 M03', 'G00 X0. Z10.', 'G00 Z2. M08', 'G74 R0.5', 'G74 Z-67. Q5000 F0.12'])
    expect(lines(a.code, '(CENTRE DRILL)').slice(3, 8)).toEqual(['T1212', 'G97 S800 M03', 'G00 X0. Z10.', 'G00 Z2. M08', 'G01 Z-3. F0.05'])
    expect(a.steps.find(s => s.key === 'DRILL')!.minutes).toBeGreaterThan(0)
    // Hole drilled through from A: end B has nothing to drill
    expect(b.steps.map(s => s.key)).not.toContain('DRILL')
    expect(b.notes.join(' ')).toContain('no drilling')
  })

  test('the drill diameter is the pre-hole of the settings unless chosen; chosen sizes are checked against the boring', () => {
    expect(run({ drill, preHoleDia: 18 })[0].notes.join(' ')).toContain('Drill Ø18')
    expect(run({ drill: { ...drill, dia: 21 } })[0].notes.join(' ')).toContain('Drill Ø21')
    expect(() => run({ drill: { ...drill, dia: 16 } })).toThrow('smaller than the Ø20 hole the boring starts from')
    expect(() => run({ drill: { ...drill, dia: 24 } })).toThrow('too big for the Ø24 bore')
    expect(() => run({ drill: { ...drill, centreDia: 25 } })).toThrow('bigger than the Ø20 hole')
  })

  test('plain pecks, no peck, G83 refused, a part without a bore gets no drilling', () => {
    const moves = run({ drill: { ...drill, centre: false, cycle: 'MOVES', peck: 10, retract: 1 } })[0].code
    expect(moves).not.toContain('G74')
    expect(moves).toContain('G01 Z-10. F0.12\nG00 Z-9.\nG01 Z-20. F0.12')
    expect(run({ drill: { ...drill, centre: false, peck: 0 } })[0].code).toContain('G00 Z2. M08\nG01 Z-67. F0.12')
    expect(() => run({ drill: { ...drill, cycle: 'G83' } })).toThrow('G83 on a lathe')
    const solid = run({ drill }, vGroove(4, 6))
    expect(solid[0].code).not.toContain('(DRILL)')
    expect(solid[0].notes.join(' ')).toContain('has no bore open at this face')
  })

  test('order: centre drill first, after the face, before the boring; speed and tool can be changed', () => {
    const keys = a.steps.map(s => s.key)
    const swap = (x: string, y: string) => keys.map(k => (k === x ? y : k === y ? x : k)).map(key => ({ key }))
    expect(() => run({ drill }, flangePart, { A: swap('CENTRE_DRILL', 'DRILL') })).toThrow('centre drill must come before the drill')
    expect(() => run({ drill }, flangePart, { A: swap('ROUGH_FACE', 'DRILL') })).toThrow('after rough face')
    expect(() => run({ drill }, flangePart, { A: swap('DRILL', 'ROUGH_BORE') })).toThrow('before rough bore')
    const custom = run({ drill }, flangePart, { A: keys.map(key => (key === 'DRILL' ? { key, tool: 'T0909', speed: 500 } : { key })) })[0].code
    expect(custom).toContain('T0909\nG97 S500 M03\nG00 X0. Z10.')
    expect(() => run({ drill }, flangePart, { A: keys.filter(k => k !== 'DRILL').map(key => ({ key })) })).not.toThrow()
  })
})

describe('lathe: work zero', () => {
  const live = { on: true, tool: 'T1414', drillDia: null, driveOn: 'M154', driveOff: 'M155', spindleOn: 'M13', spindleOff: 'M15', cClamp: 'M10', cUnclamp: 'M11', rpm: 2000, feedRev: 0.05, peck: 4, cOffset: 0, cReverse: false }
  const po = { on: true, end: 'B' as const, tool: 'T1010', width: 3, reach: 60, allowance: 0, feed: 0.08, slowFeed: 0.04, slowRadius: 4, peck: 10, retract: 0.5, chamfer: 0, catcherOut: 'M64', catcherIn: 'M65' }
  // Everything switched on, so every Z word of the generator is in the comparison
  const all: Partial<LatheSettings> = { live, partOff: po, drill, faceGroove: face }
  const base = run(all)
  const num = (v: number) => { const s = (Math.round(v * 1000) / 1000).toFixed(3).replace(/0+$/, ''); return s === '-0.' ? '0.' : s }
  const shift = (text: string, by: number) => text.replace(/Z(-?\d*\.\d*)/g, (_, n) => `Z${num(Number(n) + by)}`)
  const body = (c: string) => c.split('\n').filter(l => !l.startsWith('(Z0 =') && !/^G5\d$/.test(l)).join('\n')

  test('the stock face as zero moves every Z word by the stock, and nothing else', () => {
    const z = run({ ...all, zero: { A: { from: 'STOCK', depth: 0, word: 'G54' }, B: { from: 'STOCK', depth: 0, word: 'G55' } } })
    for (const i of [0, 1]) {
      expect(body(z[i].code)).toBe(shift(body(base[i].code), -2))
      expect(z[i].deviation).toBe(base[i].deviation)
      expect(z[i].minutes).toBe(base[i].minutes)
    }
    expect(base[1].code).toContain('(PART OFF)')
    expect(base[0].code).toContain('(LIVE TOOL AXIAL HOLES)')
    expect(z[0].code).toContain('(Z0 = STOCK FACE ON END A)\nG54\n')
    expect(z[1].code).toContain('G55\n')
    expect(z[0].notes.join(' ')).toContain('finished face is at Z-2')
    expect(z[0].notes.join(' ')).toContain('Work offset G54')
  })

  test('a shoulder inside the part as zero moves the face out by its depth; the end it is not set on is unchanged', () => {
    const z = run({ ...all, zero: { B: { from: 'SHOULDER', depth: 20, word: 'G57' } } })
    expect(z[0].code).toBe(base[0].code)
    expect(body(z[1].code)).toBe(shift(body(base[1].code), 20))
    expect(z[1].code).toContain('(Z0 = PLANE 20 MM IN FROM THE FINISHED FACE ON END B)\nG57\n')
    // There is a step at 20 mm in the flange: no warning; at 21 there is none, so it is said
    expect(z[1].notes.join(' ')).not.toContain('no step at that depth')
    expect(run({ zero: { B: { from: 'SHOULDER', depth: 21, word: 'NONE' } } })[1].notes.join(' ')).toContain('no step at that depth')
  })

  test('refused: G50, a shoulder outside the part', () => {
    expect(() => run({ zero: { A: { from: 'FACE', depth: 0, word: 'G50' } } })).toThrow('G50 coordinate shift is not made')
    expect(() => run({ zero: { A: { from: 'SHOULDER', depth: 0, word: 'NONE' } } })).toThrow('between 0 and the part length')
    expect(() => run({ zero: { A: { from: 'SHOULDER', depth: 61, word: 'NONE' } } })).toThrow('between 0 and the part length')
  })

  test('profile grooves move with the zero too', () => {
    const part = vGroove(4, 6)
    const a = run({ profileGroove: pg }, part)[1], z = run({ profileGroove: pg, zero: { B: { from: 'STOCK', depth: 0, word: 'NONE' } } }, part)[1]
    expect(body(z.code)).toBe(shift(body(a.code), -2))
  })

  test('the finished face is where the zero puts it', () => {
    const z = run({ zero: { A: { from: 'SHOULDER', depth: 10, word: 'NONE' } } })[0].code
    expect(z).toContain('N10 G00 Z10.')
  })
})

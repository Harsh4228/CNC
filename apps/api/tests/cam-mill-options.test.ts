// Helical entry, lead-in / lead-out, cutter compensation and trochoidal slots (millOptions.ts), checked the way
// cam.test.ts checks pockets: the program is read back as the control would, and the cutter's edge must never cross
// a wall, never go below the floor, and never travel at rapid low over the part.
import { describe, expect, test } from 'bun:test'
import { readStepSolid } from '@/modules/cam/step'
import { findFeatures } from '@/modules/cam/features'
import type { MillSettings } from '@/modules/cam/mill'
import { manualPrograms, modelFeatures, type ManualOperation } from '@/modules/cam/manual'
import { manualSchema } from '@/modules/cam/cam.validation'
import { finishPlan, helixMoves, helixSpot, millOptionsOf, trochoidal } from '@/modules/cam/millOptions'
import { circleLoop } from '@/modules/cam/pockets'
import { block as blockPart, roundRect, obround } from './helpers/stepWriter'

const mill: MillSettings = {
  dialect: 'FANUC', programNo: 2000, spot: true, drillSpeed: 60, tapSpeed: 8, safeZ: 50, taps: [],
  endMills: [16, 12, 10, 8, 6, 4], stepDown: 2, stepOver: 0.5, millSpeed: 80, feedPerTooth: 0.04, flutes: 4, allowance: 0.3, maxDrill: 25, face: { on: false, dia: 63, stock: 1 }, rotary: { offset: 0, reverse: false },
}

// Part centre is X0 Y0: the block 0..100 x 0..60 is -50..50 x -30..30
const pocketRoom = (x: number, y: number) => {
  const qx = Math.abs(x + 25) - (15 - 6), qy = Math.abs(y + 5) - (15 - 6)
  return 6 - (Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0))
}
const slotRoom = (x: number, y: number) => 5 - Math.hypot(x - Math.max(10, Math.min(30, x)), y + 10)
const model = blockPart([{ outline: roundRect(10, 10, 40, 40, 6), floor: 12 }], [obround(60, 80, 20, 5)])
const solid = readStepSolid(model)
const part = findFeatures(solid)
const features = modelFeatures(part, solid)
const slotId = `P${part.pockets.findIndex(p => p.through)}`, pocketId = `P${part.pockets.findIndex(p => !p.through)}`

const cut = (extra: Partial<ManualOperation>, id = pocketId, settings: Partial<MillSettings> = {}) => {
  const [p] = manualPrograms(part, [{ kind: 'MILL', features: [id], toolNo: 3, toolDia: 8, ...extra } as ManualOperation], { ...mill, ...settings }, 'Block')
  return p
}

interface Walk { closest: number; deepest: number; rapidsLow: number; tooDeep: number; plungeRoom: number; points: [number, number, number][]; comp: string[]; maxXyZ: number }
/**
 * Reads a program back: lines, arcs with their height changing along them (a helix), cutter compensation as the control
 * does it (the cutter one radius to the left of G41 or the right of G42 of the moving direction, the start-up and cancel
 * moves going to and from the plain position).
 */
function walk(code: string, room: (x: number, y: number) => number, floorOf: (x: number, y: number) => number): Walk {
  const moves: { g: number; from: [number, number, number]; to: [number, number, number]; c?: [number, number]; comp?: string; radius: number; line: string }[] = []
  let x = 0, y = 0, z = 50, radius = 0, comp = ''
  for (const line of code.split('\n')) {
    const tool = /^\(T\d+ = END MILL ([\d.]+)\)/.exec(line)
    if (tool) radius = Number(tool[1]) / 2
    if (/^\(T\d+ = (SPOT|DRILL|TAP)/.test(line)) break
    const g = /^G0([0-3])/.exec(line)?.[1]
    if (!g || !radius) continue
    const word = (l: string) => { const m = new RegExp(` ${l}(-?[\\d.]+)`).exec(line); return m ? Number(m[1]) : undefined }
    const w = /G4([012])/.exec(line)?.[1]
    if (w) comp = w === '0' ? '' : `G4${w}`
    const to: [number, number, number] = [word('X') ?? x, word('Y') ?? y, word('Z') ?? z]
    moves.push({ g: Number(g), from: [x, y, z], to, c: word('I') !== undefined ? [x + word('I')!, y + word('J')!] : undefined, comp: w ? `G4${w}` : comp, radius, line })
    x = to[0]; y = to[1]; z = to[2]
  }
  const out: Walk = { closest: Infinity, deepest: 0, rapidsLow: 0, tooDeep: 0, plungeRoom: Infinity, points: [], comp: [], maxXyZ: 0 }
  const left = (a: [number, number], b: [number, number]): [number, number] => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l] }
  moves.forEach((m, i) => {
    if (m.g === 0) { if ((m.to[0] !== m.from[0] || m.to[1] !== m.from[1]) && m.from[2] < 2) out.rapidsLow++; return }
    const N = 40
    const pts: [number, number, number][] = []
    for (let k = 0; k <= N; k++) {
      const t = k / N
      let px: number, py: number
      if (m.g === 1) { px = m.from[0] + (m.to[0] - m.from[0]) * t; py = m.from[1] + (m.to[1] - m.from[1]) * t }
      else {
        const [cx, cy] = m.c!, r = Math.hypot(m.from[0] - cx, m.from[1] - cy)
        let turn = Math.atan2(m.to[1] - cy, m.to[0] - cx) - Math.atan2(m.from[1] - cy, m.from[0] - cx)
        if (m.g === 3) while (turn <= 1e-9) turn += 2 * Math.PI
        else while (turn >= -1e-9) turn -= 2 * Math.PI
        const a = Math.atan2(m.from[1] - cy, m.from[0] - cx) + turn * t
        px = cx + r * Math.cos(a); py = cy + r * Math.sin(a)
      }
      pts.push([px, py, m.from[2] + (m.to[2] - m.from[2]) * t])
    }
    // Compensation: where the cutter centre really is
    const side = m.comp === 'G41' ? 1 : m.comp === 'G42' ? -1 : 0
    const startUp = /G4[12]/.test(m.line), cancel = /G40/.test(m.line)
    const centre = pts.map(([px, py, pz], k): [number, number, number] => {
      if (!side && !cancel) return [px, py, pz]
      if (startUp) {
        // Goes from the plain position to the compensated end of the move
        const nx = moves[i + 1], n = left([nx.from[0], nx.from[1]], [nx.to[0], nx.to[1]])
        const ex = m.to[0] + side * n[0] * m.radius, ey = m.to[1] + side * n[1] * m.radius
        return [m.from[0] + (ex - m.from[0]) * k / N, m.from[1] + (ey - m.from[1]) * k / N, pz]
      }
      if (cancel) {
        const pv = moves[i - 1], n = left([pv.from[0], pv.from[1]], [pv.to[0], pv.to[1]]), s = pv.comp === 'G42' ? -1 : 1
        const sx = m.from[0] + s * n[0] * m.radius, sy = m.from[1] + s * n[1] * m.radius
        return [sx + (m.to[0] - sx) * k / N, sy + (m.to[1] - sy) * k / N, pz]
      }
      const a = pts[Math.max(0, k - 1)], b = pts[Math.min(N, k + 1)], n = left([a[0], a[1]], [b[0], b[1]])
      return [px + side * n[0] * m.radius, py + side * n[1] * m.radius, pz]
    })
    if (m.g === 1 && m.to[2] < m.from[2] - 1e-6 && Math.hypot(m.to[0] - m.from[0], m.to[1] - m.from[1]) < 1e-6) out.plungeRoom = Math.min(out.plungeRoom, room(m.to[0], m.to[1]) - m.radius)
    if (m.g === 1 && m.to[2] !== m.from[2] && Math.hypot(m.to[0] - m.from[0], m.to[1] - m.from[1]) > 1e-6) out.maxXyZ++
    for (const [px, py, pz] of centre) {
      out.points.push([px, py, pz])
      if (pz >= -0.001) continue
      out.closest = Math.min(out.closest, room(px, py) - m.radius)
      out.deepest = Math.min(out.deepest, pz)
      if (pz < floorOf(px, py) - 0.001) out.tooDeep++
    }
    if (side || cancel) out.comp.push(m.line)
  })
  return out
}

const pocketFloor = () => -8
const bothRoom = (x: number, y: number) => Math.max(pocketRoom(x, y), slotRoom(x, y))
const bothFloor = (x: number, y: number) => (pocketRoom(x, y) > slotRoom(x, y) ? -8 : -21)

describe('the model for these tests', () => {
  test('has a blind pocket and a through slot', () => {
    expect(features.filter(f => f.kind === 'POCKET')).toHaveLength(2)
    expect(part.pockets.find(p => p.through)).toBeDefined()
    expect(mill.stepDown).toBe(2)
  })
})

describe('helical entry', () => {
  const plain = cut({})
  const helical = cut({ entry: 'HELIX' })

  test('replaces the ramp: no straight move goes down and across at once, and arcs carry the descent', () => {
    expect(walk(plain.code, pocketRoom, pocketFloor).maxXyZ).toBeGreaterThan(0)
    expect(walk(helical.code, pocketRoom, pocketFloor).maxXyZ).toBe(0)
    expect(helical.code.split('\n').filter(l => /^G0[23] .* Z-?[\d.]+ I/.test(l)).length).toBeGreaterThan(8)
  })

  test('the cutter stays inside the walls and above the floor, the walls are still cut on size, nothing rapids low', () => {
    const w = walk(helical.code, pocketRoom, pocketFloor)
    expect(w.closest).toBeGreaterThan(-0.02)
    expect(w.closest).toBeLessThan(0.01)
    expect(w.deepest).toBeCloseTo(-8, 3)
    expect(w.tooDeep).toBe(0)
    expect(w.rapidsLow).toBe(0)
    expect(helical.notes.join(' ')).not.toContain('no room for a helical entry')
  })

  test('every helix keeps its whole ring clear of the walls by the finishing allowance, and the whole floor is cleared', () => {
    let x = 0, y = 0, rings = 0
    for (const line of helical.code.split('\n')) {
      const m = /^G0([23]) X([\d.-]+) Y([\d.-]+) Z([\d.-]+) I([\d.-]+) J([\d.-]+)/.exec(line)
      if (m) {
        const cx = x + Number(m[5]), cy = y + Number(m[6]), r = Math.hypot(x - cx, y - cy)
        for (let i = 0; i < 36; i++) expect(pocketRoom(cx + r * Math.cos(i * Math.PI / 18), cy + r * Math.sin(i * Math.PI / 18)) - 4).toBeGreaterThan(0.3 - 0.03)
        rings++
      }
      const t = /^G0[0-3] (?:X([\d.-]+) )?(?:Y([\d.-]+))?/.exec(line)
      if (t) { x = t[1] === undefined ? x : Number(t[1]); y = t[2] === undefined ? y : Number(t[2]) }
    }
    expect(rings).toBeGreaterThan(8)
    const floor = walk(helical.code, pocketRoom, pocketFloor).points.filter(([, , z]) => z <= -7.99)
    let missed = 0
    for (let px = -39; px <= -11; px += 1) for (let py = -19; py <= 9; py += 1) {
      if (pocketRoom(px, py) < 0.6) continue
      if (!floor.some(([qx, qy]) => Math.hypot(qx - px, qy - py) <= 4.05)) missed++
    }
    expect(missed).toBe(0)
  })

  test('a slot narrower than the ring is ramped in as before, and the note says so', () => {
    const slot = cut({ entry: 'HELIX' }, slotId)
    const w = walk(slot.code, slotRoom, () => -21)
    expect(slot.notes.join(' ')).toContain('no room for a helical entry')
    expect(slot.code.split('\n').filter(l => /^G0[23] .* Z-?[\d.]+ I/.test(l))).toHaveLength(0)
    expect(w.closest).toBeGreaterThan(-0.02)
    expect(w.tooDeep + w.rapidsLow).toBe(0)
  })

  test('works the conventional way, round the other way', () => {
    const c = cut({ entry: 'HELIX' }, pocketId, { conventional: true })
    const w = walk(c.code, pocketRoom, pocketFloor)
    expect(w.closest).toBeGreaterThan(-0.02)
    expect(w.tooDeep + w.rapidsLow + w.maxXyZ).toBe(0)
    expect(c.code).toMatch(/^G02 .* Z-?[\d.]+ I/m)
  })

  test('the smaller ring asked for is used; too small a ring is refused by the pure function', () => {
    const [pocket] = part.pockets.filter(p => !p.through)
    const row: [[number, number], [number, number]] = [[-35, -5], [-15, -5]]
    const spot = helixSpot(pocket, row, 8, 0.3, 6)
    expect(spot).not.toBeNull()
    expect(spot!.rho).toBeCloseTo(3, 3)
    const huge = helixSpot(pocket, row, 8, 0.3, 200)
    expect(huge!.rho).toBeLessThan(11)
    expect(helixSpot(pocket, [[-40, 10], [-40, 10]], 8, 0.3)).toBeNull()
    // Very small ring, very deep: over 40 turns is refused
    expect(helixMoves({ c: [0, 0], rho: 1.2 }, 400, 0, true, 1)).toBeNull()
  })
})

describe('lead-in and lead-out', () => {
  for (const kind of ['ARC', 'LINE'] as const) {
    for (const conventional of [false, true]) {
      test(`${kind} lead, ${conventional ? 'conventional' : 'climb'}: walls on size, nothing cut into the allowance first, floor kept`, () => {
        const p = cut({ lead: kind, leadSize: 3 }, pocketId, { conventional })
        const w = walk(p.code, pocketRoom, pocketFloor)
        expect(w.closest).toBeGreaterThan(-0.02)
        expect(w.closest).toBeLessThan(0.01)
        expect(w.deepest).toBeCloseTo(-8, 3)
        expect(w.tooDeep + w.rapidsLow).toBe(0)
        // Every straight plunge (roughing included) leaves the walls their finishing allowance
        expect(w.plungeRoom).toBeGreaterThan(0.25)
        expect(p.notes.join(' ')).toContain(kind === 'ARC' ? 'arc of radius' : 'mm line')
        if (kind === 'ARC') expect(p.code).toMatch(/^G0[23] X[\d.-]+ Y[\d.-]+ I[\d.-]+ J[\d.-]+ F\d+$/m)
      })
    }
  }

  test('without the option the program is exactly what it was', () => {
    expect(cut({ lead: 'NONE' }).code).toBe(cut({}).code)
    expect(cut({ entry: 'RAMP', comp: false, trochoidal: false }).code).toBe(cut({}).code)
  })

  test('too big a lead is made smaller until it fits, or left out with a note', () => {
    const p = cut({ lead: 'ARC', leadSize: 40 })
    const w = walk(p.code, pocketRoom, pocketFloor)
    expect(w.closest).toBeGreaterThan(-0.02)
    expect(w.tooDeep).toBe(0)
    expect(p.notes.join(' ')).toMatch(/arc of radius (10|5|2\.5)\b|not used on one wall/)
  })
})

describe('cutter compensation G41 / G42', () => {
  const comp = (extra: Partial<ManualOperation> = {}, settings: Partial<MillSettings> = {}) => cut({ comp: true, compNo: 5, ...extra }, pocketId, settings)

  test('Fanuc, climb: G41 D5 on the start-up line, G40 on the way out, walls on size', () => {
    const p = comp()
    const w = walk(p.code, pocketRoom, pocketFloor)
    expect(p.code).toMatch(/^G01 G41 D5 X[\d.-]+ Y[\d.-]+ F\d+$/m)
    expect(p.code).toMatch(/^G01 G40 X[\d.-]+ Y[\d.-]+ F\d+$/m)
    expect(w.closest).toBeGreaterThan(-0.03)
    expect(w.closest).toBeLessThan(0.02)
    expect(w.tooDeep + w.rapidsLow).toBe(0)
    expect(w.deepest).toBeCloseTo(-8, 3)
    expect(w.plungeRoom).toBeGreaterThan(0.25)
    expect(p.notes.join(' ')).toContain('Fanuc: offset register D')
    expect(p.notes.join(' ')).toContain('cutter radius 4')
  })

  test('every G41 is cancelled by G40 before the cutter leaves the pocket, and no arc starts it', () => {
    const lines = comp().code.split('\n')
    let on = false, starts = 0, ends = 0
    for (const l of lines) {
      if (/G4[12]/.test(l)) { expect(on).toBe(false); expect(l.startsWith('G01')).toBe(true); on = true; starts++ }
      else if (/G40 [XY]/.test(l)) { expect(on).toBe(true); on = false; ends++ }
      else if (on) expect(/^G00/.test(l)).toBe(false)
      if (/^M0[56]/.test(l) || /^T\d+ M06/.test(l)) expect(on).toBe(false)
    }
    expect(starts).toBeGreaterThan(0)
    expect(starts).toBe(ends)
  })

  test('conventional milling uses G42', () => {
    const p = comp({}, { conventional: true })
    const w = walk(p.code, pocketRoom, pocketFloor)
    expect(p.code).toMatch(/^G01 G42 D5 /m)
    expect(p.code).not.toMatch(/G41/)
    expect(w.closest).toBeGreaterThan(-0.03)
    expect(w.closest).toBeLessThan(0.02)
    expect(w.tooDeep + w.rapidsLow).toBe(0)
  })

  test('Siemens: the same words, D is the cutting edge', () => {
    const p = comp({}, { dialect: 'SIEMENS' })
    expect(p.code).toMatch(/^G01 G41 D5 X/m)
    expect(p.code).toMatch(/^G01 G40 X/m)
    expect(p.notes.join(' ')).toContain('Siemens: cutting edge D')
  })

  test('the offset number defaults to the tool number', () => {
    expect(comp({ compNo: undefined }).code).toMatch(/G41 D3 /)
  })

  test('refused: an arc lead-in, a start-up line shorter than the cutter radius allows, any option on a drill', () => {
    const at = 'Operation 1'
    expect(() => millOptionsOf({ kind: 'MILL', toolNo: 3, toolDia: 8, comp: true, lead: 'ARC' }, at)).toThrow('straight move')
    expect(() => millOptionsOf({ kind: 'MILL', toolNo: 3, toolDia: 8, comp: true, leadSize: 3 }, at)).toThrow('at least')
    expect(() => millOptionsOf({ kind: 'DRILL', toolNo: 3, comp: true }, at)).toThrow('milling only')
    expect(() => manualPrograms(part, [{ kind: 'MILL', features: [pocketId], toolNo: 3, toolDia: 8, comp: true, lead: 'ARC' } as ManualOperation], mill, 'Block')).toThrow('straight move')
    const base = { kind: 'MILL', features: ['P0'], toolNo: 1, toolDia: 8 }
    expect(manualSchema.safeParse({ mill: {}, operations: [{ ...base, comp: true, lead: 'ARC' }] }).success).toBe(false)
    expect(manualSchema.safeParse({ mill: {}, operations: [{ kind: 'DRILL', features: ['H0'], toolNo: 1, trochoidal: true }] }).success).toBe(false)
  })

  test('a lead that has no room leaves the compensation out for that wall, with a note, instead of gouging', () => {
    // A 9 mm round hole with a 8 mm cutter: no room for any lead-in line
    const plan = finishPlan({
      loop: circleLoop([0, 0], 0.5), wall: circleLoop([0, 0], 4.5), pocket: { side: 'A', top: 0, floor: -5, through: false, loops: [circleLoop([0, 0], 4.5)] },
      tool: 8, allowance: 0.3, sg: 1, lead: { kind: 'LINE' }, comp: { dNo: 1 }, dialect: 'FANUC',
    })
    expect('why' in plan).toBe(true)
  })
})

describe('cutter compensation with a safe arc approach', () => {
  const arcComp = (extra: Partial<ManualOperation> = {}, settings: Partial<MillSettings> = {}) => cut({ comp: true, compNo: 5, lead: 'ARC', compArc: true, ...extra }, pocketId, settings)

  test('order: arc with G40 off, G01 G41 straight, wall, G01 G40 straight, arc; no G41 / G40 in an arc block', () => {
    const p = arcComp()
    const lines = p.code.split('\n')
    const i = lines.findIndex(l => /^G01 G41 D5 /.test(l))
    expect(i).toBeGreaterThan(1)
    expect(lines[i - 1]).toMatch(/^G0[23] X[\d.-]+ Y[\d.-]+ I[\d.-]+ J[\d.-]+/)
    const j = lines.findIndex((l, k) => k > i && /^G01 G40 /.test(l))
    expect(j).toBeGreaterThan(i)
    expect(lines[j + 1]).toMatch(/^G0[23] /)
    expect(lines.filter(l => /^G0[23]/.test(l) && /G4[012]/.test(l))).toEqual([])
    expect(p.notes.join(' ')).toContain('arc approach')
    const w = walk(p.code, pocketRoom, pocketFloor)
    expect(w.closest).toBeGreaterThan(-0.03)
    expect(w.closest).toBeLessThan(0.02)
    expect(w.tooDeep + w.rapidsLow).toBe(0)
  })

  test('the start-up and cancel moves are at least cutter radius + clearance long', () => {
    const lines = arcComp({ compClear: 1.5 }).code.split('\n')
    const xy = (l: string): [number, number] => [Number(/ X([\d.-]+)/.exec(l)![1]), Number(/ Y([\d.-]+)/.exec(l)![1])]
    const i = lines.findIndex(l => /^G01 G41/.test(l)), j = lines.findIndex((l, k) => k > i && /^G01 G40/.test(l))
    const prev = (k: number) => xy(lines[k - 1])
    expect(Math.hypot(xy(lines[i])[0] - prev(i)[0], xy(lines[i])[1] - prev(i)[1])).toBeGreaterThanOrEqual(5.5 - 0.01)
    const before = (() => { for (let k = j - 1; k >= 0; k--) if (/ X/.test(lines[k])) return xy(lines[k]); throw new Error('x') })()
    expect(Math.hypot(xy(lines[j])[0] - before[0], xy(lines[j])[1] - before[1])).toBeGreaterThanOrEqual(5.5 - 0.01)
  })

  test('conventional uses G42; Siemens writes the same words', () => {
    expect(arcComp({}, { conventional: true }).code).toMatch(/^G01 G42 D5 /m)
    const s = arcComp({}, { dialect: 'SIEMENS' })
    expect(s.code).toMatch(/^G01 G41 D5 X/m)
    expect(s.code).toMatch(/^G01 G40 X/m)
  })

  test('off by default: a plain program is byte for byte the same, and arc + compensation still needs the switch', () => {
    expect(cut({ compArc: undefined }).code).toBe(cut({}).code)
    expect(cut({ comp: true, compNo: 5 }).code).toBe(cut({ comp: true, compNo: 5, compArc: false }).code)
    const at = 'Operation 1'
    expect(() => millOptionsOf({ kind: 'MILL', toolNo: 3, toolDia: 8, comp: true, lead: 'ARC' }, at)).toThrow('arc approach')
    expect(() => millOptionsOf({ kind: 'MILL', toolNo: 3, toolDia: 8, comp: true, compArc: true, lead: 'LINE' }, at)).toThrow('Tangent arc')
    expect(() => millOptionsOf({ kind: 'MILL', toolNo: 3, toolDia: 8, compArc: true }, at)).toThrow('compensation')
    const base = { kind: 'MILL', features: ['P0'], toolNo: 1, toolDia: 8 }
    expect(manualSchema.safeParse({ mill, operations: [{ ...base, comp: true, lead: 'ARC', compArc: true, compArcAngle: 60, compClear: 1 }] }).success).toBe(true)
    expect(manualSchema.safeParse({ mill, operations: [{ ...base, comp: true, lead: 'ARC', compArc: true, compArcAngle: 500 }] }).success).toBe(false)
    expect(manualSchema.safeParse({ mill, operations: [{ ...base, compArc: true }] }).success).toBe(false)
  })

  test('no room: refused in words with the numbers, the wall is cut plain', () => {
    const plan = finishPlan({
      loop: circleLoop([0, 0], 0.5), wall: circleLoop([0, 0], 4.5), pocket: { side: 'A', top: 0, floor: -5, through: false, loops: [circleLoop([0, 0], 4.5)] },
      tool: 8, allowance: 0.3, sg: 1, lead: { kind: 'ARC' }, comp: { dNo: 1, arc: { angle: 90, clear: 1 } }, dialect: 'FANUC',
    })
    expect('why' in plan).toBe(true)
    if ('why' in plan) expect(plan.why).toMatch(/5 mm|radius 4/)
    const p = arcComp({ compClear: 12 })
    expect(p.notes.join(' ')).toContain('16 mm')
    expect(p.code).not.toMatch(/G41/)
  })
})

describe('trochoidal clearing of a slot', () => {
  const slot = cut({ trochoidal: true }, slotId)

  test('loops along the slot: the cutter stays inside, walls on size, down to the through depth and no deeper', () => {
    const w = walk(slot.code, slotRoom, () => -21)
    expect(w.closest).toBeGreaterThan(-0.02)
    expect(w.closest).toBeLessThan(0.01)
    expect(w.deepest).toBeCloseTo(-21, 3)
    expect(w.tooDeep).toBe(0)
    expect(w.rapidsLow).toBe(0)
    expect(w.maxXyZ).toBe(0)
    expect(slot.notes.join(' ')).toContain('trochoidal clearing')
    // Full circles: many more arcs than the plain slot has
    expect(slot.code.split('\n').filter(l => /^G03/.test(l)).length).toBeGreaterThan(cut({}, slotId).code.split('\n').filter(l => /^G03/.test(l)).length + 20)
  })

  test('the loops clear the whole slot up to the finishing allowance', () => {
    const radius = 4
    const w = walk(slot.code, slotRoom, () => -21)
    // Mid-height points of the rough pass: everything in the slot more than 0.6 from the wall is within a cutter radius of a path point
    const pts = w.points.filter(([, , z]) => z <= -20.9)
    let missed = 0
    for (let x = 10; x <= 30; x += 1) for (let y = -13; y <= -7; y += 0.5) {
      if (slotRoom(x, y) < 0.6) continue
      if (!pts.some(([px, py]) => Math.hypot(px - x, py - y) <= radius + 0.05)) missed++
    }
    expect(missed).toBe(0)
  })

  test('the loops overlap: the step along the slot is small against the cutter', () => {
    const [info] = [trochoidal(part.pockets.find(p => p.through)!, 8, 0.3, false, 3, 2)]
    expect('why' in info).toBe(false)
    if ('why' in info) return
    expect(info.count).toBeGreaterThan(10)
    expect(info.rho).toBeGreaterThan(0.5)
    expect(info.rho).toBeLessThan(0.9 * 4)
  })

  test('conventional: the loops turn the other way', () => {
    const c = cut({ trochoidal: true }, slotId, { conventional: true })
    const w = walk(c.code, slotRoom, () => -21)
    expect(w.closest).toBeGreaterThan(-0.02)
    expect(w.tooDeep + w.rapidsLow + w.maxXyZ).toBe(0)
    expect(c.code.split('\n').filter(l => /^G02/.test(l)).length).toBeGreaterThan(30)
  })

  test('a wide pocket, a slot too wide or too narrow for the loops: the normal passes are cut, and the note says why', () => {
    const wide = cut({ trochoidal: true }, pocketId)
    expect(wide.notes.join(' ')).toContain('trochoidal path not used')
    expect(wide.code).toBe(cut({}, pocketId).code)
    const tight = cut({ trochoidal: true, toolDia: 9 }, slotId)
    expect(tight.notes.join(' ')).toContain('trochoidal path not used')
    const loose = cut({ trochoidal: true, toolDia: 4 }, slotId)
    expect(loose.notes.join(' ')).toContain('too wide')
    const w = walk(loose.code, slotRoom, () => -21)
    expect(w.closest).toBeGreaterThan(-0.02)
    expect(w.tooDeep + w.rapidsLow).toBe(0)
  })

  test('a contour-only operation is left alone', () => {
    const c = cut({ trochoidal: true, walls: true }, slotId)
    expect(c.code).toBe(cut({ walls: true }, slotId).code)
  })
})

describe('all of it together', () => {
  test('helical entry, arc lead and the pocket and slot cut in one program', () => {
    const [p] = manualPrograms(part, [{ kind: 'MILL', features: [pocketId, slotId], toolNo: 3, toolDia: 8, entry: 'HELIX', lead: 'ARC', leadSize: 2, trochoidal: true } as ManualOperation], mill, 'Block')
    const w = walk(p.code, bothRoom, bothFloor)
    expect(w.closest).toBeGreaterThan(-0.02)
    expect(w.tooDeep + w.rapidsLow).toBe(0)
  })
})

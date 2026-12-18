// Programs written by OUR generators (apps/api/src/modules/cam, run through the API tests' helpers and copied here as text in
// ./fixtures) are read by the simulator: path ends where the generator put them, no word left unread, the stock is cut, and the
// finished model agrees. The fixtures are plain text; no API code is imported.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parseNc, type Seg, type V3 } from './ncSim'
import { StockGrid, StockRun, compareStock, fillModel, type ToolDims } from './ncSimStock'
import { toWorld, zeroedFrame, type Frame } from './ncSimWorld'

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}.nc`, import.meta.url), 'utf8')
const rot = { offset: 0, reverse: false }
const texts = (r: ReturnType<typeof parseNc>) => r.notes.map(n => n.text)
const cuts = (segs: Seg[]) => segs.filter(s => !s.rapid)

describe('fixtures are read without a word left over', () => {
  test('every generated lathe and mill program: only the expected notes', () => {
    const allowed = [/Cutter \/ nose compensation/, /Live tool \(C axis\)/, /Heidenhain ISO: only G200/]
    for (const n of ['lathe_plain_A', 'lathe_all_A', 'lathe_all_B', 'lathe_haas_A', 'lathe_shaft_A', 'lathe_sub_A', 'lathe_sub_B', 'mill_thread', 'mill_g83', 'mill_g73', 'mill_siemens_peck', 'mill_engrave', 'mill_haas', 'mill_heidenhain']) {
      const r = parseNc(fx(n))
      const odd = texts(r).filter(t => !allowed.some(a => a.test(t)))
      expect({ n, odd }).toEqual({ n, odd: [] })
      expect(r.segs.length).toBeGreaterThan(5)
    }
  })
})

describe('thread milling (helical G03 with Z)', () => {
  const r = parseNc(fx('mill_thread'))
  test('the helix is on radius 2 round the hole at X-25, one pitch (1.5) of rise a turn, ending at Z-0.', () => {
    const helix = r.segs.filter(s => !s.rapid && Math.abs(s.b[2] - s.a[2]) > 1e-6 && Math.hypot(s.a[0] + 25, s.a[1]) > 1.9)
    expect(helix.length).toBeGreaterThan(100)
    for (const s of helix) {
      expect(Math.hypot(s.a[0] + 25, s.a[1])).toBeCloseTo(2, 2)
      expect(Math.hypot(s.b[0] + 25, s.b[1])).toBeCloseTo(2, 2)
      expect(s.b[2]).toBeGreaterThan(s.a[2])
    }
    // The first full turn rises by 1.5: every point of the arc from Z-21.125 to Z-19.625 is one turn apart
    const at = (z: number) => helix.find(s => Math.abs(s.b[2] - z) < 1e-6)!
    expect(at(-19.625).b[2] - at(-21.125).b[2]).toBeCloseTo(1.5, 6)
    expect(at(-19.625).b[0]).toBeCloseTo(at(-21.125).b[0], 6)
    expect(Math.max(...helix.map(s => s.b[2]))).toBeGreaterThan(-1)
  })
  test('cut volume: a Ø6 cutter on that path widens a pre-drilled Ø8.5 hole to the Ø10 thread', () => {
    const g = new StockGrid([-32, -7, -21], [-18, 7, 0], 0.5, false, 0)
    g.cut([-25, 0, -21], [0, 0, 1], 4.25, 21, false)           // the core hole
    const before = g.count()
    const sim = new StockRun({ segs: r.segs, toLocalPoint: q => q, mode: 'MILL_A', rot, grid: g, fixtures: [], toolFor: () => ({ cutDia: 6, cutLen: 25, shankDia: 6, shankLen: 20, holderDia: 30, holderLen: 30 } as ToolDims) })
    sim.advance(1e9, 20000)
    const removed = (before - g.count()) * g.cellVolume
    const ideal = Math.PI * (25 - 4.25 * 4.25) * 19.5      // Ø10 minus Ø8.5, about the cut length (rough)
    expect(removed).toBeGreaterThan(ideal * 0.7)
    expect(removed).toBeLessThan(ideal * 1.3)
    // Finished model: block with a Ø10 hole
    const model = new Uint8Array(g.data.length)
    fillModel(g, model, l => Math.hypot(l[0] + 25, l[1]) >= 5, 0, g.data.length)
    const c = compareStock(g, model)
    expect(c.overCells).toBeLessThan(40)
    expect(c.leftVolume).toBeLessThan(40)
  }, 60000)
})

describe('deep drilling and engraving', () => {
  test('G83 full retract: 16 pecks of Q1.5 from R2 to Z-21.9, each one back to R', () => {
    const r = parseNc(fx('mill_g83'))
    const drill = r.segs.filter(s => s.cycle === 'drill')
    const down = drill.filter(s => !s.rapid)
    expect(down.length).toBe(Math.ceil(23.9 / 1.5))
    expect(Math.min(...down.map(s => s.b[2]))).toBeCloseTo(-21.9, 6)
    expect(down.at(-1)!.b.slice(0, 2)).toEqual([-5, 0])
    // Full retract: the move after a peck goes up to R2 (not just a little)
    const i = drill.indexOf(down[1])
    expect(drill[i + 1].b[2]).toBe(2)
  })
  test('G73 retracts a little: the tool never returns to R between pecks', () => {
    const r = parseNc(fx('mill_g73'))
    const drill = r.segs.filter(s => s.cycle === 'drill')
    const downs = drill.filter(s => !s.rapid)
    const i = drill.indexOf(downs[1])
    expect(drill[i + 1].b[2]).toBeLessThan(2)
    expect(Math.min(...downs.map(s => s.b[2]))).toBeCloseTo(-21.9, 6)
  })
  test('Siemens written-out pecks end at the same depth', () => {
    const r = parseNc(fx('mill_siemens_peck'))
    expect(cuts(r.segs).map(s => s.b[2])).toEqual([-4, -8, -12, -16, -20, -21.9])
  })
  test('engraving: many short cutting moves at depth -0.3 inside the face, first stroke from (-45,-25) to (-43,-19) to (-41,-25)', () => {
    const r = parseNc(fx('mill_engrave'))
    const c = cuts(r.segs).filter(s => s.a[2] === -0.3 && s.b[2] === -0.3)
    expect(c.length).toBeGreaterThan(20)
    expect(c[0].a.slice(0, 2)).toEqual([-45, -25]); expect(c[0].b.slice(0, 2)).toEqual([-43, -19])
    expect(c[1].b.slice(0, 2)).toEqual([-41, -25])
    for (const s of c) { expect(s.b[0]).toBeGreaterThan(-50); expect(s.b[0]).toBeLessThan(50); expect(s.b[1]).toBeGreaterThan(-30) }
  })
})

describe('lathe with every new operation on', () => {
  const A = parseNc(fx('lathe_all_A')), B = parseNc(fx('lathe_all_B'))
  test('modes, work offset words are not drawn, zero is the stock face', () => {
    expect(A.mode).toBe('LATHE_A'); expect(B.mode).toBe('LATHE_B')
    expect(A.zero).toEqual({ from: 'STOCK', depth: 0 })
    expect(A.stockLength).toBe(64)
  })
  test('G74 peck drilling: Z only, 5 mm pecks (Q5000 = 5 mm), backing off 0.5, down to Z-69, on the axis', () => {
    const d = A.segs.filter(s => s.cycle === 'drill' && s.a[0] === 0 && s.b[0] === 0)
    const down = d.filter(s => !s.rapid)
    expect(down.length).toBe(14)
    expect(down[0].b).toEqual([0, 0, -5])
    expect(down.at(-1)!.b).toEqual([0, 0, -69])
    expect(d[1].b[2]).toBeCloseTo(-4.5, 6)       // backs off 0.5 in the Z direction it came from (towards Z+)
  })
  test('face groove (end B): plunges at X with Z shifts, down to Z-8 at the diameters 38..44', () => {
    const g = B.segs.filter(s => !s.rapid && s.a[0] > 18 && s.a[0] < 23 && s.b[2] <= -7.9 && s.a[2] > -9)
    expect(g.length).toBeGreaterThan(3)
    expect(Math.min(...B.segs.map(s => s.b[2]))).toBeLessThan(-8)
    expect(B.segs.some(s => !s.rapid && s.a[0] === 22 && s.b[0] === 22 && s.b[2] === -8)).toBe(true)
  })
  test('live tool axial holes: C 0 / 90 / 180 / 270 on radius 40, the C angle is carried by each move', () => {
    const holes = A.segs.filter(s => s.tool === 1414 && !s.rapid && s.b[2] < -40)
    expect(holes.map(s => s.angle)).toEqual([0, 90, 180, 270])
    for (const s of holes) expect(s.b[0]).toBe(40)
    expect(A.live).toBe(true)
    expect(texts(A).join(' ')).toContain('C angle')
    const frame: Frame = { turned: true, o: [0, 0, 0], d: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], zMin: -60, zMax: 0 }
    const f = zeroedFrame(frame, A)
    const w = holes.map(s => toWorld('LATHE_A', s.b, s.angle, f, rot))
    // Z0 is the stock face 2 mm above the finished face: the hole bottom is at 2 - 45.4
    expect(w[0][2]).toBeCloseTo(-43.4, 6)
    expect(w[1][0]).toBeCloseTo(0, 6); expect(w[1][1]).toBeCloseTo(40, 6)
    expect(w[2][0]).toBeCloseTo(-40, 6); expect(w[3][1]).toBeCloseTo(-40, 6)
  })
  test('part off at end B: cuts at the part-off Z, X steps down to 22', () => {
    const p = B.segs.filter(s => s.tool === 1010 && !s.rapid)
    expect(p.at(-1)!.b[0]).toBe(11)
    expect(new Set(p.map(s => s.b[2]))).toEqual(new Set([-62]))
  })
  test('stock cut: the program cuts a positive volume and the finished flange agrees (nothing cut below the model)', () => {
    const vox = 1
    const g = new StockGrid([-52, -52, -62], [52, 52, 2], vox, true, 52)
    const nose: ToolDims = { cutDia: 1.6, cutLen: 0, shankDia: 0, shankLen: 0, holderDia: 0, holderLen: 0, nose: true }
    const frame: Frame = { turned: true, o: [0, 0, 0], d: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], zMin: -60, zMax: 0 }
    const f = zeroedFrame(frame, A)
    const sim = new StockRun({ segs: A.segs, toLocalPoint: (q, a) => toWorld('LATHE_A', q, a, f, rot), mode: 'LATHE_A', rot, grid: g, fixtures: [], toolFor: () => nose, cutStock: true })
    sim.advance(1e9, 60000)
    expect(sim.removed).toBeGreaterThan(2000)
    // The finished flange, end A half (z 0 to -60 of the part): outside R25 / R50, bore R18 / R12, four Ø8 holes on R40
    const outer = (z: number) => (z > -2 ? 23 + (-z) : z > -25 ? 25 : z > -40 ? 50 : 30)
    const inside = (l: V3) => {
      const z = l[2], r = Math.hypot(l[0], l[1])
      if (z > 0 || z < -60) return false
      if (r > outer(z) || r < (z > -30 ? 18 : 12)) return false
      if (z < -25 && z > -40) for (const a of [0, 90, 180, 270]) if (Math.hypot(l[0] - 40 * Math.cos(a * Math.PI / 180), l[1] - 40 * Math.sin(a * Math.PI / 180)) < 4) return false
      return true
    }
    const model = new Uint8Array(g.data.length)
    fillModel(g, model, inside, 0, g.data.length)
    const c = compareStock(g, model)
    const modelCells = model.reduce((s, v) => s + v, 0)
    // Nothing deeper than a cell into the finished part (cutting the rest, the end B side, is a different program)
    expect(c.overCells).toBeLessThan(modelCells * 0.02)
    // The tool is only its nose, so the bore core (drilled out by a real drill) and everything of end B stay: those are 'left', not errors.
    // What this program does reach was cut: the outside of the flange, the live holes' centre lines; the far end is untouched.
    expect(c.leftCells).toBeGreaterThan(0)
    expect(g.occupied([51.4, 0, -30])).toBe(false)
    expect(g.occupied([51.4, 0, -50])).toBe(true)
    expect(g.occupied([40, 0, -30])).toBe(false)
    expect(g.occupied([40, 8, -30])).toBe(true)
  })
})

describe('G50 / G92 with axes set the position and do not move; G10 is not a move', () => {
  test('G50 X Z and G10 L2 are not drawn', () => {
    const r = parseNc('(X - END A)\nG21 G99\nG50 X300. Z200.\nG50 S1500\nG10 L2 P1 X0. Z-150.\nG00 X100. Z10.\nG01 Z-20. F0.2\nM30', 'LATHE_A')
    // G50 puts the tool at X300 Z200 (no move); the rapid after it starts there
    expect(r.segs.map(s => [s.a, s.b])).toEqual([[[150, 0, 200], [50, 0, 10]], [[50, 0, 10], [50, 0, -20]]])
    expect(texts(r).join(' ')).toContain('coordinate system')
    expect(texts(r).join(' ')).toContain('G10')
  })
  test('a G83 on a lathe (live-tool front drilling) is read as such and said', () => {
    const r = parseNc('(X - END A)\nG00 X80. Z5.\nG00 C90.\nG83 Z-20. R2. Q5. F0.1\nG80\nM30', 'LATHE_A')
    expect(r.segs.filter(s => !s.rapid).map(s => s.b[2])).toEqual([-3, -8, -13, -18, -20])
    expect(r.segs.filter(s => !s.rapid).every(s => s.angle === 90 && s.b[0] === 40)).toBe(true)
    expect(texts(r).join(' ')).toContain('live tool drilling cycle')
  })
  test('Haas G71 with D in one block: depth of cut is D', () => {
    const r = parseNc(fx('lathe_haas_A'))
    const rough = r.segs.filter(s => s.cycle === 'rough' && !s.rapid && s.line > 20)
    expect(rough.length).toBeGreaterThan(3)
    const xs = [...new Set(rough.map(s => s.a[0]))].sort((a, b) => b - a)
    expect(xs[0] - xs[1]).toBeCloseTo(1, 6)       // D1. is the depth on the radius, as Fanuc U
  })
})

describe('Heidenhain ISO', () => {
  test('G200 drilling called with M99 is drawn at both holes; the program is a mill, not a lathe', () => {
    const r = parseNc(fx('mill_heidenhain'))
    expect(r.heidenhain).toBe(true)
    expect(r.mode).toBe('MILL_A')
    const down = r.segs.filter(s => !s.rapid)
    expect(down.length).toBeGreaterThan(2)
    expect(Math.min(...down.map(s => s.b[2]))).toBeCloseTo(-23.55, 6)
    expect(down.some(s => s.b[0] === -25 && s.b[2] === -23.55)).toBe(true)
    expect(down.some(s => s.b[0] === -5 && Math.abs(s.b[2] + 21.9) < 1e-9)).toBe(true)
    expect(texts(r).join(' ')).toContain('Heidenhain ISO')
  })
  test('an arc or tapping block in Heidenhain ISO is said, not drawn', () => {
    const r = parseNc('%X G71 *\nN10 G03 X10 Y10 I0 J10*\nN20 M30*\nN99999999 %X G71 *')
    expect(r.segs).toEqual([])
    expect(texts(r).join(' ')).toContain('not drawn')
  })
})

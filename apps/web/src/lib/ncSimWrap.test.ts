// T-slot, dovetail and wrapped (4th axis) programs written by our generators (apps/api/src/modules/cam/undercut.ts, wrap.ts),
// copied here as text in ./fixtures, read by the simulator: a wrap is drawn as pieces of the helix, the angle moves while the
// tool cuts, the cylinder is checked against the model's surface, and the B-axis form is the same drawing as the A form.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { detectMode, parseNc, startAngle, swapBWrap } from './ncSim'
import { MeshIndex, checkAgainstModel, toWorld, type Frame } from './ncSimWorld'

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}.nc`, import.meta.url), 'utf8')
const rot = { offset: 0, reverse: false }
// A cylinder of radius R along the model's Z, 100 long (z -50..50), 90 sides
const cylinder = (R: number): number[][] => {
  const tris: number[] = []
  const n = 90
  for (let i = 0; i < n; i++) {
    const a = (i * 2 * Math.PI) / n, b = ((i + 1) * 2 * Math.PI) / n
    const p = (t: number, z: number) => [R * Math.cos(t), R * Math.sin(t), z]
    tris.push(...p(a, -50), ...p(b, -50), ...p(b, 50), ...p(a, -50), ...p(b, 50), ...p(a, 50))
  }
  return [tris]
}
const frame: Frame = { turned: true, o: [0, 0, 0], d: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], zMin: -50, zMax: 50 }

describe('wrapped programs', () => {
  const text = parseNc(fx('mill_wrap_text'))
  const path = parseNc(fx('mill_wrap_path'))
  test('the header makes it a rotary program and nothing is left unread', () => {
    expect(detectMode(fx('mill_wrap_text'))).toBe('ROTARY')
    expect(text.notes).toEqual([])
    expect(path.notes).toEqual([])
    expect(text.wrap).toEqual({ dia: 40, depth: 0.2 })
  })
  test('A turns while the tool cuts: pieces of at most 5 degrees, each from its own start angle, all on one radius', () => {
    const cut = text.segs.filter(s => !s.rapid && s.angle0 !== undefined)
    expect(cut.length).toBeGreaterThan(10)
    for (const s of cut) {
      expect(Math.abs(s.angle - startAngle(s))).toBeLessThanOrEqual(5 + 1e-9)
      expect(s.cycle).toBe('wrap')
      expect(s.a[2]).toBeCloseTo(19.8, 6); expect(s.b[2]).toBeCloseTo(19.8, 6)       // R 20 less the 0.2 depth
    }
  })
  test('a line along the circumference turns exactly 90 degrees for a quarter of it, and is drawn on a helix at the surface', () => {
    const turn = path.segs.filter(s => !s.rapid && s.angle0 !== undefined)
    expect(turn.length).toBe(18)                                                  // 90 degrees in 5-degree pieces
    expect(startAngle(turn[0])).toBeCloseTo(0, 6)
    expect(turn[turn.length - 1].angle).toBeCloseTo(90, 3)
    const w = turn.map(s => toWorld('ROTARY', s.b, s.angle, frame, rot))
    for (const p of w) expect(Math.hypot(p[0], p[1])).toBeCloseTo(18, 6)                // R 20 less the 2 mm depth
    // Continuous: the end of one piece is the start of the next
    for (let i = 1; i < turn.length; i++) expect(toWorld('ROTARY', turn[i].a, startAngle(turn[i]), frame, rot)).toEqual(w[i - 1])
  })
  test('the cylinder is checked against the model: right diameter is quiet, a wrong one is an error', () => {
    const good = checkAgainstModel(path, frame, rot, new MeshIndex(cylinder(20)))
    expect(good.issues.filter(i => i.severity === 'error')).toEqual([])
    expect(good.issues.some(i => /lies on the model's surface/.test(i.text))).toBe(true)
    const small = checkAgainstModel(path, frame, rot, new MeshIndex(cylinder(17)))
    expect(small.issues.some(i => i.severity === 'error' && /not on the model's surface/.test(i.text))).toBe(true)
    const big = checkAgainstModel(path, frame, rot, new MeshIndex(cylinder(23)))
    expect(big.issues.some(i => i.severity === 'error' && /not on the model's surface/.test(i.text))).toBe(true)
  })
  test('the B-axis form draws the same as the A form', () => {
    const b = parseNc(fx('mill_wrap_path_B'))
    expect(b.mode).toBe('ROTARY')
    expect(b.notes.map(n => n.text)).toEqual(['B axis wrap: the part lies along Y. It is shown the way an A wrap is, with the part axis drawn as X.'])
    expect(b.segs.length).toBe(path.segs.length)
    b.segs.forEach((s, i) => { expect(s.a).toEqual(path.segs[i].a); expect(s.b).toEqual(path.segs[i].b); expect(s.angle).toBeCloseTo(path.segs[i].angle, 6) })
  })
  test('only the words of a B wrap are swapped, not comments and not other programs', () => {
    expect(swapBWrap('(BLOCK - 4TH AXIS WRAP B)\nG01 Y5. B10. F100 (X Y B)')).toBe('(BLOCK - 4TH AXIS WRAP B)\nG01 X5. A10. F100 (X Y B)')
    expect(swapBWrap('(4TH AXIS HOLES)\nG0 B10.')).toBe('(4TH AXIS HOLES)\nG0 B10.')
  })
})

describe('T-slot program', () => {
  const r = parseNc(fx('mill_tslot'))
  test('read without a word left over; the slot cutter block is tagged and not checked against the finished model', () => {
    expect(r.notes.map(n => n.text)).toEqual(['T-slot / dovetail: the undercut is not in the finished model, so the moves of the slot cutter are drawn but not checked against it. The throat and the way in are checked by the program maker.'])
    const slot = r.segs.filter(s => s.cycle === 'undercut')
    expect(slot.length).toBeGreaterThan(3)
    expect(slot.every(s => s.tool === 7)).toBe(true)
    expect(r.segs.filter(s => s.tool === 1).every(s => s.cycle === undefined)).toBe(true)         // the throat milling before it is checked as usual
    // The cutting moves of the slot run along X at Y0, at the slot floor Z-10 and the band above it (-9), from the relief to X15
    const cuts = slot.filter(s => !s.rapid && s.a[2] === s.b[2])
    expect(cuts.every(s => s.a[1] === 0 && s.b[1] === 0 && [-10, -9].includes(s.b[2]) && s.b[0] === 15)).toBe(true)
  })
})

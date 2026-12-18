// 3D CAM beyond 2.5D, proven on small solids whose sizes are known exactly: the mesher, roughing by Z-level, and 3+2
// axis positioning. These tests prove the maths and the safety checks. They do not prove anything about a machine.
import { describe, expect, test } from 'bun:test'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { findFeatures } from '@/modules/cam/features'
import { DEFAULT_KINEMATICS, type Kinematics, chooseAngles, planeAxes, rotation, solveAngles, tiltedPlanes, toModel, toPlane } from '@/modules/cam/indexed'
import { meshSolid, meshVolume, openEdges, readStlMesh, type Mesh } from '@/modules/cam/mesh'
import type { MillSettings } from '@/modules/cam/mill'
import { type MachFrame, type RoughSettings, checkPath, roughing } from '@/modules/cam/surface'
import { roughingFromStl } from '@/modules/cam/surface.service'
import { roughingSchema, tiltedSchema } from '@/modules/cam/surface.validation'
import { readStepSolid } from '@/modules/cam/step'
import { block, chamferDisc, stepWriter, stepped } from './helpers/stepWriter'
import { dome, moveStep, rotX, wedge } from './helpers/surfaceModels'
import { rect } from './helpers/stepWriter'

const mill: MillSettings = {
  dialect: 'FANUC', programNo: 2000, spot: true, drillSpeed: 60, tapSpeed: 8, safeZ: 50, taps: [],
  endMills: [16, 12, 10, 8, 6, 4], stepDown: 2, stepOver: 0.5, millSpeed: 80, feedPerTooth: 0.04, flutes: 4, allowance: 0.3, maxDrill: 25, face: { on: false, dia: 63, stock: 1 }, rotary: { offset: 0, reverse: false },
}
const rough: RoughSettings = {
  dialect: 'FANUC', programNo: 3000, tool: { toolNo: 5, dia: 8, cornerRadius: 0, stickOut: 60 }, stepDown: 2, stepOver: 0.5,
  radialAllowance: 0.5, axialAllowance: 0.3, stockMargin: 10, safeZ: 10, cuttingSpeed: 100, feedPerTooth: 0.05, flutes: 3, rampAngle: 3, side: 'A',
}
const upright = (zMin: number, zMax: number): MachFrame => ({ o: [0, 0, 0], d: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], zMin, zMax })
const meshOf = (step: string) => meshSolid(readStepSolid(step)).mesh

/** The cutting moves of a program as points (lines every 0.25 mm, circles every 10°), with the Z they are at */
function cutPoints(code: string) {
  const pts: [number, number, number][] = []
  const rapids: { z: number; moved: boolean }[] = []
  let cur: [number, number, number] = [0, 0, 10]
  for (const line of code.split('\n')) {
    const g = /^G0?([0-3])\b/.exec(line)?.[1]
    if (g === undefined) continue
    const w: Record<string, number> = {}
    for (const m of line.matchAll(/([XYZIJ])(-?\d+\.?\d*)/g)) w[m[1]] = Number(m[2])
    const to: [number, number, number] = [w.X ?? cur[0], w.Y ?? cur[1], w.Z ?? cur[2]]
    if (g === '0') rapids.push({ z: Math.min(cur[2], to[2]), moved: w.X !== undefined || w.Y !== undefined })
    if (g === '1') {
      const n = Math.max(1, Math.ceil(Math.hypot(to[0] - cur[0], to[1] - cur[1], to[2] - cur[2]) / 0.25))
      for (let k = 0; k <= n; k++) pts.push([cur[0] + (to[0] - cur[0]) * k / n, cur[1] + (to[1] - cur[1]) * k / n, cur[2] + (to[2] - cur[2]) * k / n])
    }
    if (g === '3') {
      const c = [cur[0] + (w.I ?? 0), cur[1] + (w.J ?? 0)], r = Math.hypot(w.I ?? 0, w.J ?? 0), a0 = Math.atan2(cur[1] - c[1], cur[0] - c[0])
      for (let k = 0; k <= 36; k++) pts.push([c[0] + r * Math.cos(a0 + k * Math.PI / 18), c[1] + r * Math.sin(a0 + k * Math.PI / 18), cur[2] + (to[2] - cur[2]) * k / 36])
    }
    cur = to
  }
  return { pts, rapids }
}

describe('the mesh of a model', () => {
  test('a block with a step: exact volume, no open edges', () => {
    const m = meshOf(stepped())
    expect(meshVolume(m)).toBeCloseTo(96_000, 3)
    expect(openEdges(m)).toBe(0)
  })

  test('a turned disc with chamfers and a bore: within the chord error of the true volume', () => {
    const m = meshOf(chamferDisc())
    const pi = Math.PI
    const exact = pi * 2 / 3 * 7204 * 2 + pi * 2500 * 16 - pi * 225 * 18 - pi / 3 * 721 * 2
    expect(Math.abs(meshVolume(m) / exact - 1)).toBeLessThan(0.005)
    expect(openEdges(m)).toBe(0)
  })

  test('a half ball (sphere face): closed, within 1.5% of (2/3)πR³', () => {
    const m = meshOf(dome(20))
    expect(Math.abs(meshVolume(m) / (2 / 3 * Math.PI * 8000) - 1)).toBeLessThan(0.015)
    expect(openEdges(m)).toBe(0)
  })

  test('a wedge with round holes cut into flat faces: volume agrees with the profile area minus the holes', () => {
    const m = meshOf(wedge())
    const profile = [[0, 0], [100, 0], [100, 30], [60, 50], [0, 50]]
    const area = Math.abs(profile.reduce((sum, p, i) => { const q = profile[(i + 1) % profile.length]; return sum + p[0] * q[1] - q[0] * p[1] }, 0)) / 2
    const exact = area * 60 - 2 * Math.PI * 9 * 15 - Math.PI * 16 * 10
    expect(Math.abs(meshVolume(m) / exact - 1)).toBeLessThan(0.001)
    expect(openEdges(m)).toBe(0)
  })

  test('STL, text and binary, give the same triangles', () => {
    const m = meshOf(stepped())
    const facets = Array.from({ length: m.tris.length / 9 }, (_, i) => m.tris.slice(i * 9, i * 9 + 9))
    const text = `solid t\n${facets.map(f => `facet normal 0 0 0\nouter loop\n${[0, 3, 6].map(k => `vertex ${f[k]} ${f[k + 1]} ${f[k + 2]}`).join('\n')}\nendloop\nendfacet`).join('\n')}\nendsolid t\n`
    const bin = Buffer.alloc(84 + 50 * facets.length)
    bin.writeUInt32LE(facets.length, 80)
    facets.forEach((f, i) => f.forEach((v, j) => bin.writeFloatLE(v, 84 + 50 * i + 12 + 4 * j)))
    expect(readStlMesh(Buffer.from(text)).tris).toEqual(m.tris)
    expect(readStlMesh(bin).tris).toEqual(m.tris)
    expect(() => readStlMesh(Buffer.from('solid empty\nendsolid empty\n'))).toThrow('no triangles')
  })
})

describe('roughing by Z-level keeps the cutter off the model', () => {
  const r = 4

  test('stepped block: every cutting point is at least radius + allowance from metal that is above it, rapids only at safe height', () => {
    const result = roughing(meshOf(stepped()), upright(0, 20), 'Stepped', rough)
    const { pts, rapids } = cutPoints(result.code)
    expect(pts.length).toBeGreaterThan(5000)
    // Left half 0..60 reaches Z0; right half 60..100 reaches Z-10; both 60 wide
    const rectDist = (x: number, y: number, x0: number, x1: number) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(-y, 0, y - 60))
    let worst = Infinity
    for (const [x, y, z] of pts) {
      let d = rectDist(x, y, 0, 60)
      // The right half counts while any of it lies at or above the cutter tip less the axial allowance
      if (z - rough.axialAllowance < -10) d = Math.min(d, rectDist(x, y, 60, 100))
      worst = Math.min(worst, d)
      // Never below the floor allowance of the whole part
      expect(z).toBeGreaterThanOrEqual(-20 + rough.axialAllowance - 1e-6)
    }
    expect(worst).toBeGreaterThanOrEqual(r + rough.radialAllowance - 0.002)
    // Over the lower half the tip stays 0.3 above its top face (Z-10) too
    for (const [x, y, z] of pts) if (x >= 60 && x <= 100 && y >= 0 && y <= 60) expect(z).toBeGreaterThanOrEqual(-10 + rough.axialAllowance - 1e-6)
    // Moves across the part are made at the safe height only
    for (const m of rapids.filter(q => q.moved)) expect(m.z).toBeCloseTo(10, 6)
    // And the program's own measurement against the triangles agrees
    expect(result.checked.minGap).toBeGreaterThanOrEqual(rough.radialAllowance - 0.002)
    expect(result.checked.points).toBeGreaterThan(5000)
    expect(result.floorZ).toBeCloseTo(-19.7, 6)
    // A level of its own over the lower half's top face
    expect(result.paths.map(p => p.z)).toContain(-9.7)
  })

  test('the stock round the part is really cleared: every 1 mm cell the cutter may reach is within a radius of the path', () => {
    const result = roughing(meshOf(stepped()), upright(0, 20), 'Stepped', rough)
    for (const level of result.paths.filter(p => p.z === -2 || p.z === -12)) {
      const path: [number, number][] = []
      for (let i = 1; i < level.pts.length; i++) {
        const [a, b] = [level.pts[i - 1], level.pts[i]]
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5))
        for (let k = 0; k <= n; k++) path.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n])
      }
      const rectDist = (x: number, y: number, x0: number, x1: number) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(-y, 0, y - 60))
      let reachable = 0, left = 0
      for (let x = -10; x <= 110; x++) {
        for (let y = -10; y <= 70; y++) {
          const near = level.z - rough.axialAllowance < -10 ? Math.min(rectDist(x, y, 0, 60), rectDist(x, y, 60, 100)) : rectDist(x, y, 0, 60)
          if (near < r + rough.radialAllowance) continue
          reachable++
          if (!path.some(p => Math.hypot(p[0] - x, p[1] - y) <= r + 0.05)) left++
        }
      }
      expect(reachable).toBeGreaterThan(2000)
      expect(left).toBe(0)
    }
  })

  test('half ball: the cutter stays outside the true sphere (not only the mesh), at every level', () => {
    const result = roughing(meshOf(dome(20)), upright(0, 20), 'Ball', rough)
    const { pts } = cutPoints(result.code)
    expect(pts.length).toBeGreaterThan(3000)
    for (const [x, y, z] of pts) {
      // Height above the ball's base for the tip, and the widest the ball is anywhere from there up
      const h = z + 20 - rough.axialAllowance
      const widest = h <= 0 ? 20 : Math.sqrt(Math.max(0, 400 - h * h))
      expect(Math.hypot(x, y)).toBeGreaterThanOrEqual(widest + r - 1e-6)
    }
    expect(Math.min(...pts.map(p => p[2]))).toBeGreaterThanOrEqual(-20 + rough.axialAllowance - 1e-6)
  })

  test('cone: the same, on a straight slope', () => {
    const s = stepWriter()
    s.cone(0, 15, 25, 0, true)
    s.disc(0, [[0, 0, 15]], false)
    const result = roughing(meshOf(s.text()), upright(0, 25), 'Cone', { ...rough, stepDown: 3 })
    const { pts } = cutPoints(result.code)
    expect(pts.length).toBeGreaterThan(1000)
    for (const [x, y, z] of pts) {
      const h = Math.max(0, z + 25 - rough.axialAllowance)
      expect(Math.hypot(x, y)).toBeGreaterThanOrEqual(15 * (1 - h / 25) + r - 1e-6)
    }
  })

  test('side B works from the other end, and a bull-nose cutter gives the same safe path as a flat one', () => {
    const a = roughing(meshOf(stepped()), upright(0, 20), 'S', rough)
    const b = roughing(meshOf(stepped()), upright(0, 20), 'S', { ...rough, tool: { ...rough.tool, cornerRadius: 1 } })
    expect(b.code.replace(/R1\.?/g, '')).toContain('G01')
    expect(b.passes).toBe(a.passes)
    const flipped = roughing(meshOf(stepped()), upright(0, 20), 'S', { ...rough, side: 'B' })
    // From the other end the lower half's step faces down: no floor of its own, so one level less
    expect(a.levels).toBe(11)
    expect(flipped.levels).toBe(10)
    expect(flipped.code).not.toBe(a.code)
  })

  test('the checker really finds a cutter that is too close, or inside the metal', () => {
    const tris = meshOf(stepped()).tris
    // 2 mm from the left block's side wall with a 4 mm radius cutter at Z-5: 2 mm short
    expect(checkPath(tris, [[-2, 30, -5]], 4).bad).not.toBeNull()
    expect(checkPath(tris, [[30, 30, -5]], 4).bad).not.toBeNull()
    // 4.5 mm away: fine, and the gap is reported
    const ok = checkPath(tris, [[-4.5, 30, -5]], 4)
    expect(ok.bad).toBeNull()
    expect(ok.minGap).toBeCloseTo(0.5, 6)
    // (the model's own coordinates: the lower half's top face is at Z10) Above it the right half is no obstacle, below it is
    expect(checkPath(tris, [[80, 30, 12]], 4, 0).bad).toBeNull()
    expect(checkPath(tris, [[80, 30, 8]], 4, 0).bad).not.toBeNull()
    // With an axial allowance of 3 the tip must stay 3 mm higher: Z12 is then too low, Z13.5 is fine
    expect(checkPath(tris, [[80, 30, 12]], 4, 3).bad).not.toBeNull()
    expect(checkPath(tris, [[80, 30, 13.5]], 4, 3).bad).toBeNull()
  })

  test('a holder that would touch the part makes the program refuse, with a plain reason', () => {
    expect(() => roughing(meshOf(stepped()), upright(0, 20), 'S', { ...rough, tool: { ...rough.tool, stickOut: 6, holderDia: 80 } })).toThrow(/holder/)
  })

  test('an STL upload: read, roughed and the file is deleted afterwards', async () => {
    const m = meshOf(stepped())
    const facets = Array.from({ length: m.tris.length / 9 }, (_, i) => m.tris.slice(i * 9, i * 9 + 9))
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'stl-')), 'part.stl')
    fs.writeFileSync(file, `solid t\n${facets.map(f => `facet normal 0 0 0\nouter loop\n${[0, 3, 6].map(k => `vertex ${f[k]} ${f[k + 1]} ${f[k + 2]}`).join('\n')}\nendloop\nendfacet`).join('\n')}\nendsolid t\n`)
    const result = await roughingFromStl(file, 'part', roughingSchema.parse({ ...rough, tool: { ...rough.tool } }))
    expect(fs.existsSync(file)).toBe(false)
    fs.rmSync(path.dirname(file), { recursive: true, force: true })
    expect(result.levels).toBe(11)
    expect(result.checked.minGap).toBeGreaterThanOrEqual(rough.radialAllowance - 0.002)
    // A bad file is refused in plain words and still deleted
    const bad = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'stl-')), 'bad.stl')
    fs.writeFileSync(bad, 'not an stl')
    await expect(roughingFromStl(bad, 'bad', roughingSchema.parse(rough))).rejects.toThrow('no triangles')
    expect(fs.existsSync(bad)).toBe(false)
    fs.rmSync(path.dirname(bad), { recursive: true, force: true })
  })

  test('settings: the schema refuses a corner radius over half the diameter', () => {
    expect(roughingSchema.safeParse(rough).success).toBe(true)
    expect(roughingSchema.safeParse({ ...rough, tool: { ...rough.tool, cornerRadius: 5 } }).success).toBe(false)
    expect(roughingSchema.safeParse({ ...rough, stepOver: 0.95 }).success).toBe(false)
  })
})

describe('3+2 axis: angles and planes', () => {
  const normals: [number, number, number][] = [
    [0.4472136, 0, 0.8944272], [1, 0, 0], [0, 1, 0], [-1, 0, 0], [0.3, -0.5, 0.8124], [-0.6, 0.2, -0.7746], [0, 0, 1], [0.577, 0.577, 0.577],
  ].map(([x, y, z]) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l] })
  const layouts: Kinematics[] = (['TABLE_TABLE', 'HEAD_TABLE'] as const).flatMap(type => (['A', 'B'] as const).map(tiltAxis => ({ ...DEFAULT_KINEMATICS, type, tiltAxis })))

  test('both solutions of every layout put the plane\'s Z exactly on the direction, with X, Y, Z a right-handed set', () => {
    for (const k of layouts) {
      for (const n of normals) {
        for (const a of solveAngles(k, n)) {
          const f = planeAxes(k, a.tilt, a.turn)
          for (let i = 0; i < 3; i++) expect(f.n[i]).toBeCloseTo(n[i], 9)
          const cross = [f.u[1] * f.v[2] - f.u[2] * f.v[1], f.u[2] * f.v[0] - f.u[0] * f.v[2], f.u[0] * f.v[1] - f.u[1] * f.v[0]]
          for (let i = 0; i < 3; i++) expect(cross[i]).toBeCloseTo(f.n[i], 9)
          expect(f.u[0] * f.v[0] + f.u[1] * f.v[1] + f.u[2] * f.v[2]).toBeCloseTo(0, 9)
        }
      }
    }
  })

  test('table-table: the rotated model has the feature pointing along machine +Z (tilt · turn · n = Z)', () => {
    const mul = (m: number[][], v: number[]) => m.map(row => row[0] * v[0] + row[1] * v[1] + row[2] * v[2])
    for (const tiltAxis of ['A', 'B'] as const) {
      const k: Kinematics = { ...DEFAULT_KINEMATICS, tiltAxis }
      for (const n of normals) {
        for (const a of solveAngles(k, n)) {
          const m = mul(rotation(tiltAxis === 'A' ? 'X' : 'Y', a.tilt), mul(rotation('Z', a.turn), n))
          expect(m[0]).toBeCloseTo(0, 9); expect(m[1]).toBeCloseTo(0, 9); expect(m[2]).toBeCloseTo(1, 9)
        }
      }
    }
  })

  test('head-table: the tilted tool axis, seen from the turned table, is the feature direction', () => {
    const mul = (m: number[][], v: number[]) => m.map(row => row[0] * v[0] + row[1] * v[1] + row[2] * v[2])
    for (const tiltAxis of ['A', 'B'] as const) {
      const k: Kinematics = { ...DEFAULT_KINEMATICS, type: 'HEAD_TABLE', tiltAxis }
      for (const n of normals) {
        for (const a of solveAngles(k, n)) {
          const tool = mul(rotation('Z', -a.turn), mul(rotation(tiltAxis === 'A' ? 'X' : 'Y', a.tilt), [0, 0, 1]))
          for (let i = 0; i < 3; i++) expect(tool[i]).toBeCloseTo(n[i], 9)
        }
      }
    }
  })

  test('signs, offsets and travel: commands follow them, and a direction outside the travel is refused in words', () => {
    const n = normals[0]
    const base = chooseAngles(DEFAULT_KINEMATICS, n)
    if ('error' in base) throw new Error(base.error)
    expect(base.tilt).toBeCloseTo(26.5651, 3)
    expect(base.turn).toBeCloseTo(90, 3)
    const flipped = chooseAngles({ ...DEFAULT_KINEMATICS, tiltSign: -1, turnOffset: 10 }, n)
    if ('error' in flipped) throw new Error(flipped.error)
    expect(flipped.tilt).toBeCloseTo(-26.5651, 3)
    expect(flipped.turn).toBeCloseTo(100, 3)
    const refused = chooseAngles({ ...DEFAULT_KINEMATICS, tiltMin: -10, tiltMax: 20 }, n)
    expect('error' in refused && refused.error).toContain('cannot reach')
    // The other solution is used when it is the one inside the travel
    const other = chooseAngles({ ...DEFAULT_KINEMATICS, tiltMin: -30, tiltMax: 0 }, n)
    if ('error' in other) throw new Error(other.error)
    expect(other.tilt).toBeCloseTo(-26.5651, 3)
    expect(other.turn).toBeCloseTo(270, 3)
  })

  test('points go to the plane and back to the model unchanged', () => {
    const k = DEFAULT_KINEMATICS
    for (const n of normals) {
      const c = chooseAngles(k, n)
      if ('error' in c) continue
      const th = { tilt: c.tilt, turn: c.turn }
      const ax = planeAxes(k, th.tilt, th.turn)
      const frame = { o: [12.5, -7.25, 40] as [number, number, number], ...ax }
      for (const p of [[0, 0, 0], [50, -20, 33.3], [-10, 80, -5]] as [number, number, number][]) {
        const back = toModel(frame, toPlane(frame, p))
        for (let i = 0; i < 3; i++) expect(back[i]).toBeCloseTo(p[i], 9)
      }
    }
  })

  test('the settings schema refuses a reversed travel and control lines with odd characters', () => {
    const good = { kinematics: DEFAULT_KINEMATICS, mill, holderDia: 50, stickOut: 60, firstWorkOffset: 55 }
    expect(tiltedSchema.safeParse(good).success).toBe(true)
    expect(tiltedSchema.safeParse({ ...good, kinematics: { ...DEFAULT_KINEMATICS, tiltMin: 10, tiltMax: -10 } }).success).toBe(false)
    expect(tiltedSchema.safeParse({ ...good, kinematics: { ...DEFAULT_KINEMATICS, planeOn: 'G68.2 ; M30' } }).success).toBe(false)
    expect(tiltedSchema.safeParse({ ...good, kinematics: { ...DEFAULT_KINEMATICS, planeOn: 'G68.2 X0 Y0 Z0 I{C} J{A} K0' } }).success).toBe(true)
  })
})

describe('3+2 axis: the wedge (a Ø8 hole square to a sloping face, two Ø6 holes straight down)', () => {
  const solid = readStepSolid(wedge())
  const part = findFeatures(solid)
  const settings = { kinematics: DEFAULT_KINEMATICS, mill, holderDia: 50, stickOut: 60, firstWorkOffset: 55 }

  test('finds the one tilted plane with the right angles and the hole in it', () => {
    const { planes } = tiltedPlanes(solid, part, settings, 'Wedge')
    expect(planes).toHaveLength(1)
    const p = planes[0]
    expect(p.normal[0]).toBeCloseTo(0.4472, 3)
    expect(p.normal[2]).toBeCloseTo(0.8944, 3)
    expect(p.angles).toMatchObject({ axis: 'A', tilt: 26.5651, turn: 90 })
    expect(p.refused).toEqual([])
    expect(p.holes).toHaveLength(1)
    expect(p.holes[0]).toMatchObject({ dia: 8, top: 0, bottom: -10, through: false, flat: true, side: 'A' })
    // The hole's mouth in the model is (80, 30, 40): the plane's own X Y Z give it back
    const frame = p.frame!
    const mouth = toModel(frame, [p.holes[0].x, p.holes[0].y, p.holes[0].top])
    const end = toModel(frame, [p.holes[0].x, p.holes[0].y, p.holes[0].bottom])
    for (const [got, want] of [[mouth, [80, 30, 40]], [end, [75.5279, 30, 31.0557]]] as const) for (let i = 0; i < 3; i++) expect(got[i]).toBeCloseTo(want[i], 2)
  })

  test('the code: rotary positioning after a Z retract, drill positions that map back to the model, return to zero at the end', () => {
    const { planes } = tiltedPlanes(solid, part, settings, 'Wedge')
    const code = planes[0].program!.code
    const lines = code.split('\n')
    const move = lines.findIndex(l => l === 'G00 A26.5651 C90.')
    expect(move).toBeGreaterThan(0)
    expect(lines.slice(move - 2, move)).toEqual(['G91 G28 Z0.', 'G90'])
    expect(lines.indexOf('M30')).toBeGreaterThan(lines.lastIndexOf('G00 A0. C0.'))
    expect(lines[lines.lastIndexOf('G00 A0. C0.') - 2]).toBe('G91 G28 Z0.')
    expect(code).toContain('G55 G00')
    expect(code).not.toMatch(/G68|CYCLE800|G43\.4/)
    // Every drill position, back in the model: on the hole's axis, at its mouth and bottom depth
    const frame = planes[0].frame!
    const cycles = lines.filter(l => /^G98 G8[13] /.test(l))
    expect(cycles).toHaveLength(2)
    const spot = /X(-?[\d.]+) Y(-?[\d.]+) Z(-?[\d.]+)/.exec(cycles[1])!
    const drilled = toModel(frame, [Number(spot[1]), Number(spot[2]), Number(spot[3])])
    // Z-10 = the hole's flat bottom at (75.5279, 30, 31.0557)
    for (const [i, want] of [75.5279, 30, 31.0557].entries()) expect(drilled[i]).toBeCloseTo(want, 2)
    expect(planes[0].program!.notes.join(' ')).toContain('plain positioning moves')
  })

  test('the straight-down holes are not in a tilted plane (they are the main axis\'s own)', () => {
    const { planes } = tiltedPlanes(solid, part, settings, 'Wedge')
    expect(planes.flatMap(p => p.holes).map(h => h.dia)).toEqual([8])
  })

  test('a machine that cannot tilt that far is told so, and no program is made', () => {
    const { planes } = tiltedPlanes(solid, part, { ...settings, kinematics: { ...DEFAULT_KINEMATICS, tiltMin: -10, tiltMax: 10 } }, 'Wedge')
    expect(planes[0].program).toBeNull()
    expect(planes[0].refused[0]).toContain('cannot reach it')
  })

  test('a holder that would hit the part is refused, hole by hole', () => {
    const { planes } = tiltedPlanes(solid, part, { ...settings, holderDia: 50, stickOut: 5 }, 'Wedge')
    expect(planes[0].holes).toEqual([])
    expect(planes[0].program).toBeNull()
    expect(planes[0].refused.join(' ')).toMatch(/holder would hit the part/)
  })

  test('a head-table machine gets angles but no code until the control\'s own lines are given; they go in word for word', () => {
    const head: Kinematics = { ...DEFAULT_KINEMATICS, type: 'HEAD_TABLE', tiltAxis: 'B' }
    const none = tiltedPlanes(solid, part, { ...settings, kinematics: head }, 'Wedge')
    expect(none.planes[0].program).toBeNull()
    expect(none.planes[0].angles).not.toBeNull()
    expect(none.warnings.join(' ')).toContain('tilted-plane')
    const withLines = tiltedPlanes(solid, part, { ...settings, kinematics: { ...head, planeOn: 'TILT ON B{B} C{C}', planeOff: 'TILT OFF' } }, 'Wedge')
    const code = withLines.planes[0].program!.code
    expect(code).toMatch(/\nTILT ON B[\d.]+ C[\d.]+\n/)
    expect(code).toContain('\nTILT OFF\n')
  })

  test('Siemens is refused (the rotary lines are written for Fanuc), and a model with free-form faces is refused', () => {
    expect(() => tiltedPlanes(solid, part, { ...settings, mill: { ...mill, dialect: 'SIEMENS' } }, 'Wedge')).toThrow('Fanuc')
    expect(() => tiltedPlanes({ ...solid, freeform: 2 }, part, settings, 'Wedge')).toThrow('free-form')
  })
})

describe('3+2 axis: a pocket on a tilted face', () => {
  // A 100 × 60 × 20 block with a 40 × 30 pocket 10 deep, turned 35° about X, as if the shop machines it from its
  // tilted face. The part's own main axis is told to be world Z, so the pocket's face is the tilted plane.
  const tilt = 35
  const solid = readStepSolid(moveStep(block([{ outline: rect(20, 10, 60, 40), floor: 10 }]), rotX(tilt)))
  const part = { ...findFeatures(solid), frame: { o: [50, 0, 0] as [number, number, number], d: [0, 0, 1] as [number, number, number], u: [1, 0, 0] as [number, number, number], v: [0, 1, 0] as [number, number, number] } }
  const settings = { kinematics: { ...DEFAULT_KINEMATICS, tiltMin: -90, tiltMax: 90 }, mill, holderDia: 50, stickOut: 100, firstWorkOffset: 55 }

  test('the pocket\'s tool path, mapped back to the model and un-turned, lies inside the pocket at the right depth', () => {
    const { planes } = tiltedPlanes(solid, part, settings, 'Pocket')
    const plane = planes.find(p => p.pockets > 0)!
    expect(plane).toBeDefined()
    expect(plane.refused).toEqual([])
    const code = plane.program!.code
    // The block's own Z (before the 35° turn) is the pocket's normal: n = Rx(35)·Z
    expect(plane.normal[1]).toBeCloseTo(-Math.sin(tilt * Math.PI / 180), 3)
    expect(plane.normal[2]).toBeCloseTo(Math.cos(tilt * Math.PI / 180), 3)
    const cuts = cutPoints(code).pts.filter(p => p[2] < -0.5)
    expect(cuts.length).toBeGreaterThan(200)
    const inverse = rotation('X', -tilt)
    const frame = plane.frame!
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (const [x, y, z] of cuts) {
      const m = toModel(frame, [x, y, z])
      const b = inverse.map(row => row[0] * m[0] + row[1] * m[1] + row[2] * m[2])
      // z in the plane is the depth below the block's top face (Z20 in the block's own coordinates)
      expect(b[2]).toBeCloseTo(20 + z, 3)
      expect(b[0]).toBeGreaterThanOrEqual(20 - 1e-3); expect(b[0]).toBeLessThanOrEqual(60 + 1e-3)
      expect(b[1]).toBeGreaterThanOrEqual(10 - 1e-3); expect(b[1]).toBeLessThanOrEqual(40 + 1e-3)
      minX = Math.min(minX, b[0]); maxX = Math.max(maxX, b[0]); minY = Math.min(minY, b[1]); maxY = Math.max(maxY, b[1])
    }
    // It reaches within a cutter radius and the finishing allowance of every wall: the pocket was laid in the right place
    expect(minX).toBeLessThan(20 + 8.5); expect(maxX).toBeGreaterThan(60 - 8.5)
    expect(minY).toBeLessThan(10 + 8.5); expect(maxY).toBeGreaterThan(40 - 8.5)
    // Cut down to the floor, 10 deep
    expect(Math.min(...cuts.map(p => p[2]))).toBeCloseTo(-10, 3)
  })
})

// 3D finishing (Z level for steep parts, scallop raster for shallow parts) and rest roughing, proven on small solids whose shape
// is known exactly: the exact drop of the tool against triangles, the tool never gouging the true shape, the cusp height of the
// raster, and a second cutter that removes what the first left. Nothing here is proven on a machine.
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { meshSolid } from '@/modules/cam/mesh'
import { readStepSolid } from '@/modules/cam/step'
import { type FinishSettings, TriDrop, checkFinish, finishing, toolProfile } from '@/modules/cam/surface.finish'
import { StockMap } from '@/modules/cam/surface.rest'
import { type MachFrame, type RoughSettings, checkPath, roughing, toMachining } from '@/modules/cam/surface'
import { block, rect, stepWriter, stepped } from './helpers/stepWriter'
import { finishingSchema, restSchema } from '@/modules/cam/surface.validation'
import { finishingFromStl, restFromStl } from '@/modules/cam/surface.service'
import { dome } from './helpers/surfaceModels'

setDefaultTimeout(120_000)

const upright = (zMin: number, zMax: number): MachFrame => ({ o: [0, 0, 0], d: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], zMin, zMax })
const meshOf = (step: string) => meshSolid(readStepSolid(step)).mesh

const fin: FinishSettings = {
  dialect: 'FANUC', programNo: 4000, tool: { toolNo: 7, dia: 6, cornerRadius: 3, stickOut: 60 }, strategy: 'BOTH', slopeAngle: 45,
  stepDown: 2, scallop: 0.05, rasterAngle: 0, stockToLeave: 0, tolerance: 0.01, safeZ: 10, cuttingSpeed: 100, feedPerTooth: 0.05, flutes: 2, side: 'A',
}

describe('the exact drop of a tool against triangles', () => {
  const tri = (a: number[], b: number[], c: number[]) => [...a, ...b, ...c]
  const ball = toolProfile(6, 3, 0)

  test('ball against a sloped plane: tip height = r (sqrt(1 + s^2) - 1)', () => {
    // z = 0.5 x over a large triangle
    const t = tri([-50, -50, -25], [50, -50, 25], [0, 50, 0])
    const d = new TriDrop(t).drop(0, 0, ball)
    expect(d).toBeCloseTo(3 * (Math.sqrt(1.25) - 1), 6)
  })

  test('ball beside a wall: the wall top edge decides, by the profile of the ball', () => {
    // A vertical wall x = 0 from z -10 to 0, spanning y -20..20; the tool 1.5 mm from it
    const t = [...tri([0, -20, -10], [0, 20, -10], [0, 20, 0]), ...tri([0, -20, -10], [0, 20, 0], [0, -20, 0])]
    const d = new TriDrop(t).drop(1.5, 0, ball)
    expect(d).toBeCloseTo(-(3 - Math.sqrt(9 - 2.25)), 6)
    // Out of reach: nothing
    expect(new TriDrop(t).drop(3.5, 0, ball)).toBe(-Infinity)
  })

  test('bull nose on a flat floor: the flat bottom rests on it; with stock to leave the tip is lifted by that much', () => {
    const t = [...tri([-50, -50, -5], [50, -50, -5], [50, 50, -5]), ...tri([-50, -50, -5], [50, 50, -5], [-50, 50, -5])]
    expect(new TriDrop(t).drop(3, 4, toolProfile(10, 2, 0))).toBeCloseTo(-5, 9)
    expect(new TriDrop(t).drop(3, 4, toolProfile(10, 2, 0.4))).toBeCloseTo(-4.6, 9)
  })

  test('a path that dips into the model is found by the checker', () => {
    const t = [...tri([-50, -50, 0], [50, -50, 0], [50, 50, 0]), ...tri([-50, -50, 0], [50, 50, 0], [-50, 50, 0])]
    const ok = checkFinish(t, [[0, 0, 0], [5, 5, 0.2]], 6, 3)
    expect(ok.bad).toBeNull()
    expect(ok.minGap).toBeCloseTo(0, 9)
    const bad = checkFinish(t, [[0, 0, 0], [5, 5, -0.05]], 6, 3)
    expect(bad.bad).toEqual([5, 5, -0.05])
    expect(bad.minGap).toBeCloseTo(-0.05, 9)
  })
})

describe('finishing a half ball with a ball nose (steep sides by Z level, the top by raster)', () => {
  const R = 20, r = 3
  const result = finishing(meshOf(dome(R)), upright(0, R), 'Dome', fin)
  // The ball's centre is at (x, y, tip + r); the sphere is centred on the base, 20 below the top
  const centreDist = (p: [number, number, number]) => Math.hypot(p[0], p[1], p[2] + r + R)

  test('both kinds of pass are made, and the program was checked against the triangles', () => {
    expect(result.levels).toBeGreaterThan(5)
    expect(result.rasterPasses).toBeGreaterThan(5)
    expect(result.checked.points).toBeGreaterThan(2000)
    expect(result.checked.minGap).toBeGreaterThanOrEqual(-0.01)
    expect(result.code).toContain('G01 X')
    expect(result.steepShare).toBeGreaterThan(5)
  })

  test('every point keeps the ball off the TRUE sphere (not only off the mesh), and rests on it', () => {
    const all = result.paths.flatMap(p => p.pts)
    expect(all.length).toBeGreaterThan(2000)
    let touching = 0
    for (const p of all) {
      // The mesh lies inside the sphere by up to R (1 - cos 5 deg) = 0.08 mm: that much is allowed
      expect(centreDist(p)).toBeGreaterThanOrEqual(R + r - 0.12)
      if (centreDist(p) <= R + r + 0.15) touching++
    }
    expect(touching / all.length).toBeGreaterThan(0.97)
  })

  test('steep and shallow are told apart: Z levels lie on the steep ring, the raster on the top', () => {
    // Slope of the sphere at polar angle t is t: steep from 45 deg, where the ball centre is 23 cos(45) above the base.
    // The mesh is made of 10 degree strips, so the slope the program sees is only right to a few degrees: 1.6 mm of height here
    const split = -R + (R + r) * Math.cos(Math.PI / 4) - r
    for (const p of result.paths.filter(q => q.kind === 'Z').flatMap(q => q.pts)) expect(p[2]).toBeLessThanOrEqual(split + 1.6)
    for (const p of result.paths.filter(q => q.kind === 'R').flatMap(q => q.pts)) expect(p[2]).toBeGreaterThanOrEqual(split - 1.6)
    // Z levels are on the levels asked for
    const zs = [...new Set(result.paths.filter(q => q.kind === 'Z').map(q => q.z))]
    expect(zs.length).toBeGreaterThan(3)
    for (const p of result.paths.filter(q => q.kind === 'Z')) for (const q of p.pts) expect(q[2]).toBeCloseTo(p.z, 6)
  })

  test('scallop: the cusps left between raster passes are about the height asked for, and nothing is cut into', () => {
    const rasters = result.paths.filter(q => q.kind === 'R')
    // Cut surface: lowest of tool tip + ball profile over every point of every pass (points every 0.1 mm along passes)
    const dense: [number, number, number][] = []
    for (const run of rasters) {
      for (let i = 1; i < run.pts.length; i++) {
        const a = run.pts[i - 1], b = run.pts[i]
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1))
        for (let k = 0; k <= n; k++) dense.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, a[2] + (b[2] - a[2]) * k / n])
      }
    }
    let worst = -Infinity, least = Infinity, n = 0
    // Shallow region: up to 30 deg from the top (radius 10), away from the ends of the passes
    for (let x = -9; x <= 9; x += 0.7) {
      for (let y = -9; y <= 9; y += 0.7) {
        if (Math.hypot(x, y) > R * Math.sin(Math.PI / 6)) continue
        let cut = Infinity
        for (const p of dense) {
          const rho = Math.hypot(x - p[0], y - p[1])
          if (rho > r) continue
          cut = Math.min(cut, p[2] + r - Math.sqrt(r * r - rho * rho))
        }
        const surface = Math.sqrt(R * R - x * x - y * y) - R
        if (!Number.isFinite(cut)) continue
        worst = Math.max(worst, cut - surface); least = Math.min(least, cut - surface); n++
      }
    }
    expect(n).toBeGreaterThan(100)
    // No gouge beyond the mesh's own 0.08 mm and the path tolerance
    expect(least).toBeGreaterThanOrEqual(-0.1)
    // Left cusps within a third of the target of what was asked (slopes make it a little taller, the mesh a little lower)
    expect(worst).toBeLessThanOrEqual(fin.scallop * 1.4 + 0.1)
    expect(result.stepOver).toBeGreaterThan(0.3)
  })
})

describe('finishing a stepped block (flat tops, vertical walls)', () => {
  // Left half 0..60 reaches Z0, right half 60..100 reaches Z-10; both 60 wide; everything 20 deep; top is Z0 in the program
  const solid = (c: [number, number, number]) => {
    // Distance from a point to the union of two boxes (outer boxes of the part, down to its bottom)
    const box = (x0: number, x1: number, top: number) => Math.hypot(Math.max(x0 - c[0], 0, c[0] - x1), Math.max(0 - c[1], 0, c[1] - 60), Math.max(c[2] - top, 0, -20 - c[2]))
    return Math.min(box(0, 60, 0), box(60, 100, -10))
  }
  const result = finishing(meshOf(stepped()), upright(0, 20), 'Stepped', { ...fin, scallop: 0.02, stockToLeave: 0.2 })

  test('every point has the ball 0.2 mm off the true part (flat faces: exact), on tops and on walls', () => {
    const all = result.paths.flatMap(p => p.pts)
    expect(all.length).toBeGreaterThan(1000)
    for (const p of all) {
      const d = solid([p[0], p[1], p[2] + 3]) - 3
      expect(d).toBeGreaterThanOrEqual(0.2 - 0.01)
    }
    // Most of the points rest on the grown part
    const touching = all.filter(p => solid([p[0], p[1], p[2] + 3]) - 3 < 0.2 + 0.03).length
    expect(touching / all.length).toBeGreaterThan(0.95)
    expect(result.checked.minGap).toBeGreaterThanOrEqual(-0.01)
  })

  test('the raster is on the flat tops only: at 0.2 above the top, apart from near the wall', () => {
    for (const run of result.paths.filter(q => q.kind === 'R')) {
      for (const p of run.pts) {
        // On the high half top (Z0) or the low half (Z-10): +0.2 allowance, unless the ball is within reach of the wall
        const onHigh = Math.abs(p[2] - 0.2) < 0.01, onLow = Math.abs(p[2] + 9.8) < 0.01
        if (!onHigh && !onLow) expect(Math.abs(p[0] - 60)).toBeLessThan(3.5)
      }
    }
  })

  test('on a flat top the cusp left is the height asked for, no more', () => {
    const rasters = result.paths.filter(q => q.kind === 'R')
    const dense: [number, number, number][] = []
    for (const run of rasters) {
      for (let i = 1; i < run.pts.length; i++) {
        const a = run.pts[i - 1], b = run.pts[i]
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1))
        for (let k = 0; k <= n; k++) dense.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, a[2] + (b[2] - a[2]) * k / n])
      }
    }
    // The part is grown by 0.2: the cut is on the offset of the flat top (0.2 above it) and the cusps stand above that
    let worst = -Infinity, least = Infinity
    for (let x = 10; x <= 50; x += 0.37) {
      for (let y = 8; y <= 52; y += 0.37) {
        let cut = Infinity
        for (const p of dense) {
          const rho = Math.hypot(x - p[0], y - p[1])
          if (rho > 3.3) continue
          // The tool, grown by the stock to leave, rests on the offset surface: its own surface is the profile of radius 3.2
          cut = Math.min(cut, p[2] + 3.2 - Math.sqrt(Math.max(0, 3.2 * 3.2 - rho * rho)))
        }
        if (!Number.isFinite(cut)) continue
        worst = Math.max(worst, cut - 0.2); least = Math.min(least, cut - 0.2)
      }
    }
    expect(least).toBeGreaterThanOrEqual(-0.005)
    expect(worst).toBeLessThanOrEqual(0.02 * 1.1 + 0.005)
  })

  test('only Z levels: no raster passes; only raster: no Z levels', () => {
    const z = finishing(meshOf(stepped()), upright(0, 20), 'S', { ...fin, strategy: 'ZLEVEL' })
    expect(z.rasterPasses).toBe(0)
    expect(z.levels).toBeGreaterThan(3)
    const r = finishing(meshOf(stepped()), upright(0, 20), 'S', { ...fin, strategy: 'SCALLOP' })
    expect(r.levels).toBe(0)
    expect(r.rasterPasses).toBeGreaterThan(10)
  })

  test('a holder that would touch the part is refused with the place', () => {
    expect(() => finishing(meshOf(stepped()), upright(0, 20), 'S', { ...fin, tool: { ...fin.tool, stickOut: 4, holderDia: 30 } })).toThrow(/holder/)
  })

  test('a flat end mill (no corner radius) is refused: this is ball or bull-nose work', () => {
    expect(() => finishing(meshOf(stepped()), upright(0, 20), 'S', { ...fin, tool: { ...fin.tool, cornerRadius: 0 } })).toThrow(/ball-nose or bull-nose/)
  })
})

describe('rest roughing: a second, smaller cutter works only where stock remains', () => {
  const rough: RoughSettings = {
    dialect: 'FANUC', programNo: 3000, tool: { toolNo: 5, dia: 16, cornerRadius: 0, stickOut: 60 }, stepDown: 4, stepOver: 0.5,
    radialAllowance: 0.5, axialAllowance: 0.3, stockMargin: 10, safeZ: 10, cuttingSpeed: 100, feedPerTooth: 0.05, flutes: 3, rampAngle: 3, side: 'A',
  }
  const small: RoughSettings = { ...rough, programNo: 3001, tool: { toolNo: 6, dia: 6, cornerRadius: 0, stickOut: 60 }, stepDown: 4 }

  /** Run a big cutter, then the small one on what it left; also the small one alone for comparison */
  function both(step: string, frame: MachFrame) {
    const mesh = meshOf(step)
    const first = roughing(mesh, frame, 'M', rough)
    const map = StockMap.after(first, rough.tool.dia)
    const aboveFirst = map.above(-1000)
    const second = roughing(mesh, frame, 'M', small, map)
    const alone = roughing(mesh, frame, 'M', small)
    const ref = new StockMap(alone.stock)
    // What the small cutter alone surely removes: cells a little inside its reach (the edge of a cutter's reach is a matter of 0.05 mm)
    for (const c of alone.cuts) ref.cut(c.pts, c.z, small.tool.dia / 2 - 0.3)
    return { mesh, first, second, alone, map, ref, aboveFirst }
  }

  /** Cells where the combined result has more stock left than the small cutter alone would have left */
  const worse = (a: StockMap, b: StockMap) => {
    let n = 0
    for (let k = 0; k < a.top.length; k++) if (a.top[k] > b.top[k] + 0.02) n++
    return n
  }

  test('a block with a pocket: the 6 mm cutter removes what the 16 mm left, in far less cutting than alone', () => {
    const frame = upright(0, 20)
    const out = both(block([{ outline: rect(20, 10, 80, 50), floor: 5 }]), frame)
    expect(out.first.passes).toBeGreaterThan(5)
    // What the first left: corners and gaps between the passes that the big cutter cannot reach
    expect(out.second.passes).toBeGreaterThan(0)
    expect(out.second.cutLength).toBeLessThan(out.alone.cutLength * 0.85)
    // Everything the small cutter alone takes away is taken away by the two together (inside the same map)
    expect(worse(out.map, out.ref)).toBe(0)
    expect(out.second.rest!.skipped).toBeGreaterThan(out.second.rest!.kept)
  })

  test('the second pass never gets nearer the model than its radius, and the first neither', () => {
    const frame = upright(0, 20)
    const out = both(block([{ outline: rect(20, 10, 80, 50), floor: 5 }]), frame)
    const tris = toMachining(out.mesh, frame, 'A')
    for (const [res, dia] of [[out.first, 16], [out.second, 6]] as const) {
      const pts = res.cuts.flatMap(c => c.pts.flatMap((p, i) => {
        // Along each stretch, a point every 0.6 mm
        if (!i) return [[p[0], p[1], c.z] as [number, number, number]]
        const a = c.pts[i - 1], n = Math.max(1, Math.ceil(Math.hypot(p[0] - a[0], p[1] - a[1]) / 0.6))
        return Array.from({ length: n }, (_, k) => [a[0] + (p[0] - a[0]) * (k + 1) / n, a[1] + (p[1] - a[1]) * (k + 1) / n, c.z] as [number, number, number])
      }))
      expect(pts.length).toBeGreaterThan(200)
      expect(checkPath(tris, pts, dia / 2, 0.3).bad).toBeNull()
    }
    expect(out.second.checked.minGap).toBeGreaterThanOrEqual(0.5 - 0.01)
  })

  test('stepped block: the second cutter finds almost nothing left to do (a big cutter reaches everywhere round it)', () => {
    const out = both(stepped(), upright(0, 20))
    expect(worse(out.map, out.ref)).toBe(0)
    expect(out.second.cutLength).toBeLessThan(out.alone.cutLength * 0.5)
  })

  test('half ball: nothing is left in its corners either, and the program holds together', () => {
    const out = both(dome(20), upright(0, 20))
    expect(worse(out.map, out.ref)).toBe(0)
    expect(out.second.cutLength).toBeLessThan(out.alone.cutLength * 0.5)
  })

  test('cone: the same on a straight slope', () => {
    const s = stepWriter()
    s.cone(0, 15, 25, 0, true)
    s.disc(0, [[0, 0, 15]], false)
    const out = both(s.text(), upright(0, 25))
    expect(worse(out.map, out.ref)).toBe(0)
  })
})

describe('the routes behind it: settings are checked, an STL is read and deleted', () => {
  const body = { ...fin, tool: { ...fin.tool } }
  const rough = {
    dialect: 'FANUC', programNo: 3000, tool: { toolNo: 5, dia: 12, cornerRadius: 0, stickOut: 60 }, stepDown: 4, stepOver: 0.5,
    radialAllowance: 0.5, axialAllowance: 0.3, stockMargin: 10, safeZ: 10, cuttingSpeed: 100, feedPerTooth: 0.05, flutes: 3, rampAngle: 3, side: 'A',
  } as const
  /** The mesh as an ASCII STL file */
  const stl = (mesh: { tris: number[] }) => {
    const parts: string[] = ['solid t']
    for (let i = 0; i < mesh.tris.length; i += 9) parts.push(`facet normal 0 0 0\nouter loop\n${[0, 3, 6].map(k => `vertex ${mesh.tris[i + k]} ${mesh.tris[i + k + 1]} ${mesh.tris[i + k + 2]}`).join('\n')}\nendloop\nendfacet`)
    return parts.concat('endsolid t').join('\n')
  }

  test('the finishing settings: a corner radius over half the diameter, or none that makes sense, is refused', () => {
    expect(finishingSchema.safeParse(body).success).toBe(true)
    expect(finishingSchema.safeParse({ ...body, tool: { ...body.tool, cornerRadius: 3.5 } }).success).toBe(false)
    expect(finishingSchema.safeParse({ ...body, slopeAngle: 95 }).success).toBe(false)
    expect(finishingSchema.safeParse({ ...body, strategy: 'WHATEVER' }).success).toBe(false)
  })

  test('rest roughing needs the second cutter to be the smaller one, from the same end', () => {
    expect(restSchema.safeParse({ first: rough, second: { ...rough, tool: { ...rough.tool, dia: 4 } } }).success).toBe(true)
    expect(restSchema.safeParse({ first: rough, second: rough }).success).toBe(false)
    expect(restSchema.safeParse({ first: rough, second: { ...rough, side: 'B', tool: { ...rough.tool, dia: 4 } } }).success).toBe(false)
  })

  test('finishing an STL: made, and the file is gone afterwards', async () => {
    const file = path.join(os.tmpdir(), `finish-${Date.now()}.stl`)
    fs.writeFileSync(file, stl(meshOf(dome(20))))
    const out = await finishingFromStl(file, 'Dome', { ...body, tool: { ...body.tool, dia: 8, cornerRadius: 4 }, stepDown: 4, scallop: 0.15 })
    expect(out.code).toContain('3D FINISHING')
    expect(out.checked.points).toBeGreaterThan(100)
    expect(fs.existsSync(file)).toBe(false)
  })

  test('rest roughing an STL: the second program only, with what it skipped', async () => {
    const file = path.join(os.tmpdir(), `rest-${Date.now()}.stl`)
    fs.writeFileSync(file, stl(meshOf(block([{ outline: rect(20, 10, 80, 50), floor: 5 }]))))
    const out = await restFromStl(file, 'Block', restSchema.parse({ first: { ...rough, tool: { ...rough.tool, dia: 16 } }, second: { ...rough, programNo: 3001, tool: { ...rough.tool, toolNo: 6, dia: 6 } } }))
    expect(out.code).toContain('O3001')
    expect(out.rest.skipped).toBeGreaterThan(out.rest.kept)
    expect(out.first.passes).toBeGreaterThan(5)
    expect(fs.existsSync(file)).toBe(false)
  })

  test('a failed read still removes the file', async () => {
    const file = path.join(os.tmpdir(), `bad-${Date.now()}.stl`)
    fs.writeFileSync(file, 'not an stl')
    await expect(finishingFromStl(file, 'x', body)).rejects.toThrow()
    expect(fs.existsSync(file)).toBe(false)
  })
})

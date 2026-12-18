// Free-form (B-spline / NURBS) STEP surfaces: evaluation, reading, cutting into triangles, and 3D roughing on them.
// All proven on synthetic bodies whose exact shape is known. Nothing here is proven on a real CAD file or machine.
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { findFeatures } from '@/modules/cam/features'
import { meshFace, meshSolid, meshVolume } from '@/modules/cam/mesh'
import { readStepSolid, type V } from '@/modules/cam/step'
import { CHORD_TOL, type NurbsSurface, basisFunctions, evalSurface, standardKnots, tessellateNurbs } from '@/modules/cam/surface.nurbs'
import { type MachFrame, type RoughSettings, checkPath, roughing, toMachining } from '@/modules/cam/surface'
import { frameOfMesh } from '@/modules/cam/surface.service'
import { DOME_H, arc, bezierPatch, patchBlock } from './helpers/nurbsModels'

/** Distance from p to triangle abc (Ericson, Real-Time Collision Detection) */
function pointTriangle(p: V, a: V, b: V, c: V): number {
  const sub = (x: V, y: V): V => [x[0] - y[0], x[1] - y[1], x[2] - y[2]]
  const dot = (x: V, y: V) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2]
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a)
  const d1 = dot(ab, ap), d2 = dot(ac, ap)
  let q: V
  const at = (u: number, v: number): V => [a[0] + ab[0] * u + ac[0] * v, a[1] + ab[1] * u + ac[1] * v, a[2] + ab[2] * u + ac[2] * v]
  if (d1 <= 0 && d2 <= 0) q = a
  else {
    const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp)
    const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp)
    const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4
    if (d3 >= 0 && d4 <= d3) q = b
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) q = at(d1 / (d1 - d3), 0)
    else if (d6 >= 0 && d5 <= d6) q = c
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) q = at(0, d2 / (d2 - d6))
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); q = at(1 - w, w) }
    else { const den = 1 / (va + vb + vc); q = at(vb * den, vc * den) }
  }
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
}

const distanceToMesh = (tris: number[], p: V) => {
  let best = Infinity
  for (let i = 0; i < tris.length; i += 9) {
    best = Math.min(best, pointTriangle(p, [tris[i], tris[i + 1], tris[i + 2]], [tris[i + 3], tris[i + 4], tris[i + 5]], [tris[i + 6], tris[i + 7], tris[i + 8]]))
  }
  return best
}

const domeStep = () => patchBlock(20, 20, bezierPatch(20, 20, DOME_H))
const R = 30, THETA = 40 * Math.PI / 180
const ARC = arc(0, -15, R, Math.PI / 2, Math.PI / 2 - THETA)
const archPatch = () => ({
  degU: 2, degV: 1,
  poles: ARC.pts.map(([x, z]) => [[x, 0, z], [x, 16, z]] as [number, number, number][]),
  weights: ARC.w.map(w => [w, w]),
})
const archW = R * Math.sin(THETA)
/** Exact volume under the arc: D * integral of (sqrt(R^2 - x^2) - 15) from 0 to W */
const archVolume = 16 * ((archW * Math.sqrt(R * R - archW * archW) + R * R * Math.asin(archW / R)) / 2 - 15 * archW)

describe('B-spline evaluation (Cox-de Boor)', () => {
  test('the basis functions add up to one and are not negative', () => {
    const knots = [0, 0, 0, 0, 0.3, 0.7, 1, 1, 1, 1]
    for (const t of [0, 0.1, 0.3, 0.5, 0.69, 0.7, 0.99, 1]) {
      const span = Math.min(5, Math.max(3, knots.findIndex(k => k > t) - 1 || 5))
      const N = basisFunctions(t >= 1 ? 5 : span, t, 3, knots)
      expect(N.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12)
      expect(Math.min(...N)).toBeGreaterThanOrEqual(-1e-12)
    }
  })
  test('a bicubic Bezier patch has its corner poles on the surface and a known centre', () => {
    const s: NurbsSurface = { degU: 3, degV: 3, nu: 4, nv: 4, ku: standardKnots(4, 3, true), kv: standardKnots(4, 3, true), poles: bezierPatch(20, 20, DOME_H).poles.flat() }
    expect(evalSurface(s, 0, 0)).toEqual([0, 0, 10])
    expect(evalSurface(s, 1, 1)[2]).toBeCloseTo(10, 12)
    // centre of a cubic Bezier: (1/64) * sum of weights 1 3 3 1 products of the heights
    const w = [1, 3, 3, 1]
    let z = 0
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) z += w[i] * w[j] * DOME_H[i][j] / 64
    expect(evalSurface(s, 0.5, 0.5)[2]).toBeCloseTo(z, 12)
  })
  test('a rational quadratic patch is an exact circle', () => {
    const s: NurbsSurface = {
      degU: 2, degV: 1, nu: 3, nv: 2, ku: [0, 0, 0, 1, 1, 1], kv: [0, 0, 1, 1],
      poles: archPatch().poles.flat(), w: archPatch().weights.flat(),
    }
    for (let k = 0; k <= 20; k++) {
      const p = evalSurface(s, k / 20, 0.5)
      expect(Math.hypot(p[0], p[2] + 15)).toBeCloseTo(R, 9)
    }
  })
})

describe('reading free-form faces from STEP', () => {
  test('a plain B-spline top face is read, not counted as free-form', () => {
    const solid = readStepSolid(domeStep())
    expect(solid.freeform).toBe(0)
    expect(solid.nurbs).toBe(1)
    const top = solid.faces.find(f => f.kind === 'NURBS')!
    expect(top.nurbs!.nu).toBe(4)
    expect(top.nurbs!.ku.length).toBe(8)
    expect(top.bounds[0].length).toBe(4)
  })
  test('the rational complex instance is read with its weights', () => {
    const solid = readStepSolid(patchBlock(archW, 16, { ...archPatch(), ku: [[0, 1], [3, 3]], kv: [[0, 1], [2, 2]] }))
    const top = solid.faces.find(f => f.kind === 'NURBS')!
    expect(solid.freeform).toBe(0)
    expect(top.nurbs!.w).toBeDefined()
    expect(top.nurbs!.w![2]).toBeCloseTo(Math.cos(THETA / 2), 12)
  })
  test('the Bezier surface form (no knots written) is read too', () => {
    const solid = readStepSolid(patchBlock(20, 20, bezierPatch(20, 20, DOME_H), { form: 'bezier' }))
    expect(solid.nurbs).toBe(1)
    expect(solid.faces.find(f => f.kind === 'NURBS')!.nurbs!.ku).toEqual([0, 0, 0, 0, 1, 1, 1, 1])
  })
})

describe('cutting a free-form face into triangles', () => {
  // Several of these cut a whole patch into thousands of triangles: give them room
  setDefaultTimeout(60_000)
  test('the top face stays within the chordal tolerance of the true surface, both ways', () => {
    const solid = readStepSolid(domeStep())
    const top = solid.faces.find(f => f.kind === 'NURBS')!
    const tris = meshFace(top)
    expect(tris.length).toBeGreaterThan(9 * 50)
    // True surface to mesh: every sampled surface point is near a triangle
    let worst = 0
    for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) {
      const p = evalSurface(top.nurbs!, i / 12, j / 12)
      worst = Math.max(worst, distanceToMesh(tris, p))
    }
    expect(worst).toBeLessThan(CHORD_TOL * 1.5)
    // Mesh to true surface: every triangle corner lies on the surface (project it back: the surface height at its x, y)
    // x = 20 u and y = 20 v here, so the surface height under a corner is known by evaluating at (x / 20, y / 20)
    for (let i = 0; i < tris.length; i += 3) {
      const z = evalSurface(top.nurbs!, tris[i] / 20, tris[i + 1] / 20)[2]
      expect(Math.abs(z - tris[i + 2])).toBeLessThan(1e-6)
    }
  })

  test('a closed body: volume within 0.3 % of the exact one, planes and free-form faces meeting', () => {
    const solid = readStepSolid(domeStep())
    const { mesh, skipped, refusals } = meshSolid(solid)
    expect(skipped).toBe(0)
    expect(refusals).toEqual([])
    const exact = 20 * 20 * DOME_H.flat().reduce((a, b) => a + b, 0) / 16
    expect(Math.abs(meshVolume(mesh) - exact) / exact).toBeLessThan(0.003)
  })

  test('a rational (circular arc) top: volume against the exact area under the arc', () => {
    const solid = readStepSolid(patchBlock(archW, 16, { ...archPatch(), ku: [[0, 1], [3, 3]], kv: [[0, 1], [2, 2]] }))
    const { mesh, skipped } = meshSolid(solid)
    expect(skipped).toBe(0)
    expect(Math.abs(meshVolume(mesh) - archVolume) / archVolume).toBeLessThan(0.003)
    // And the points of the face are on the true cylinder, within the chordal tolerance
    const top = solid.faces.find(f => f.kind === 'NURBS')!
    const tris = meshFace(top)
    for (let i = 0; i < tris.length; i += 3) expect(Math.abs(Math.hypot(tris[i], tris[i + 2] + 15) - R)).toBeLessThan(1e-6)
  })

  test('a trimmed patch: only the part inside the outline is covered, and the hole is left open', () => {
    const s: NurbsSurface = { degU: 3, degV: 3, nu: 4, nv: 4, ku: standardKnots(4, 3, true), kv: standardKnots(4, 3, true), poles: bezierPatch(20, 20, DOME_H).poles.flat() }
    const on = (x: number, y: number): V => evalSurface(s, x / 20, y / 20)
    const outer = [[4, 4], [16, 4], [16, 14], [4, 14]].map(([x, y]) => on(x, y))
    const edge = (a: V, b: V) => Array.from({ length: 8 }, (_, k): V => on(a[0] + (b[0] - a[0]) * k / 8, a[1] + (b[1] - a[1]) * k / 8))
    const ring = [[4, 4], [16, 4], [16, 14], [4, 14]].flatMap((p, i, all) => edge([p[0], p[1], 0], [all[(i + 1) % 4][0], all[(i + 1) % 4][1], 0]))
    const hole = Array.from({ length: 48 }, (_, k): V => on(10 + 3 * Math.cos(k * Math.PI / 24), 9 + 3 * Math.sin(k * Math.PI / 24)))
    expect(outer.length).toBe(4)
    const out = tessellateNurbs(s, [ring, hole], true)
    if ('refused' in out) throw new Error(out.refused)
    let area = 0
    for (let i = 0; i < out.tris.length; i += 9) {
      const t = out.tris
      area += Math.abs((t[i + 3] - t[i]) * (t[i + 7] - t[i + 1]) - (t[i + 4] - t[i + 1]) * (t[i + 6] - t[i])) / 2
    }
    const exact = 12 * 10 - Math.PI * 9
    expect(Math.abs(area - exact) / exact).toBeLessThan(0.01)
    // Nothing inside the hole, everything normal-up
    for (let i = 0; i < out.tris.length; i += 9) {
      const cx = (out.tris[i] + out.tris[i + 3] + out.tris[i + 6]) / 3, cy = (out.tris[i + 1] + out.tris[i + 4] + out.tris[i + 7]) / 3
      expect(Math.hypot(cx - 10, cy - 9)).toBeGreaterThan(2.8)
      expect(cx > 4 - 1e-6 && cx < 16 + 1e-6 && cy > 4 - 1e-6 && cy < 14 + 1e-6).toBe(true)
      const nz = (out.tris[i + 3] - out.tris[i]) * (out.tris[i + 7] - out.tris[i + 1]) - (out.tris[i + 4] - out.tris[i + 1]) * (out.tris[i + 6] - out.tris[i])
      expect(nz).toBeGreaterThan(0)
    }
  })

  test('an outline that does not lie on the surface is refused with a plain reason', () => {
    const s: NurbsSurface = { degU: 3, degV: 3, nu: 4, nv: 4, ku: standardKnots(4, 3, true), kv: standardKnots(4, 3, true), poles: bezierPatch(20, 20, DOME_H).poles.flat() }
    const off: V[] = [[0, 0, 15], [20, 0, 15], [20, 20, 15], [0, 20, 15]]
    const out = tessellateNurbs(s, [off], true)
    expect('refused' in out && /does not lie on its surface/.test(out.refused)).toBe(true)
  })

  test('a patch that wraps round on itself is refused, not guessed', () => {
    // A tube in one patch: first and last rows of poles are the same
    const ring: V[] = [[10, 0, 0], [10, 10, 0], [0, 10, 0], [-10, 10, 0], [-10, 0, 0], [-10, -10, 0], [0, -10, 0], [10, -10, 0], [10, 0, 0]]
    const poles = ring.flatMap((p): V[] => [p, [p[0], p[1], 10]])
    const s: NurbsSurface = { degU: 2, degV: 1, nu: 9, nv: 2, ku: standardKnots(9, 2, true), kv: [0, 0, 1, 1], poles }
    const out = tessellateNurbs(s, [[[10, 0, 0], [10, 0, 10], [0, 10, 10]]], true)
    expect('refused' in out && /wraps round/.test(out.refused)).toBe(true)
  })

  test('a solid with a refused face is reported, with the reason, never as a closed mesh', () => {
    // Move the top face's outline off the surface: raise the bottom of one wall so its top edge no longer lies on the patch
    const text = domeStep().replace(/CARTESIAN_POINT\('',\(0\.,0\.,10\.\)\)/, "CARTESIAN_POINT('',(0.,0.,14.))")
    const { skipped, refusals } = meshSolid(readStepSolid(text))
    expect(skipped).toBeGreaterThan(0)
    expect(refusals.length).toBeGreaterThan(0)
  })
})

describe('3D roughing on a free-form model', () => {
  setDefaultTimeout(120_000)
  test('the features reader copes with the free-form face', () => {
    const part = findFeatures(readStepSolid(domeStep()))
    expect(part.zMax - part.zMin).toBeGreaterThanOrEqual(10)
  })

  test('roughing a free-form dome: the cutter never gets nearer the mesh than its radius, and rough stock stays above the true surface', () => {
    const solid = readStepSolid(domeStep())
    const { mesh } = meshSolid(solid)
    const part = findFeatures(solid)
    const frame: MachFrame = frameOfMesh(part, mesh)
    const settings: RoughSettings = {
      dialect: 'FANUC', programNo: 3000, tool: { toolNo: 5, dia: 6, cornerRadius: 0, stickOut: 60 }, stepDown: 2, stepOver: 0.5,
      radialAllowance: 0.5, axialAllowance: 0.3, stockMargin: 8, safeZ: 10, cuttingSpeed: 100, feedPerTooth: 0.05, flutes: 3, rampAngle: 3, side: 'A',
    }
    const out = roughing(mesh, frame, 'DOME', settings)
    expect(out.passes).toBeGreaterThan(5)
    expect(out.checked.minGap).toBeGreaterThanOrEqual(-1e-6)
    // The cutting points, in the model's coordinates (Z0 = top of the part = z 22 at the middle): every point stays clear of
    // the true surface by the radial allowance less the chordal tolerance, measured in plan at the cutter's level
    const zTop = frame.o[2] + frame.zMax
    const surf: NurbsSurface = { degU: 3, degV: 3, nu: 4, nv: 4, ku: standardKnots(4, 3, true), kv: standardKnots(4, 3, true), poles: bezierPatch(20, 20, DOME_H).poles.flat() }
    let checked = 0
    for (const level of out.paths) {
      const zAbs = zTop + level.z
      for (const [x, y] of level.pts.filter((_, i) => i % 5 === 0)) {
        // the roughing's X, Y are relative to the part's centre (frame origin): back to the model's
        const [mx, my] = [x + frame.o[0], y + frame.o[1]]
        const inside = mx > 0 && mx < 20 && my > 0 && my < 20
        if (!inside) continue
        const h = evalSurface(surf, mx / 20, my / 20)[2]
        // A cutter point over the part's footprint is at a level at or above the surface under its centre (it cannot be inside)
        expect(zAbs + 0.3 + 1e-6).toBeGreaterThanOrEqual(h - CHORD_TOL * 2)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(10)
    const pts: V[] = out.paths.flatMap(l => l.pts.map(([x, y]): V => [x, y, l.z]))
    expect(checkPath(toMachining(mesh, frame, 'A'), pts.filter((_, i) => i % 7 === 0), 3, 0.3).bad).toBeNull()
  })
})

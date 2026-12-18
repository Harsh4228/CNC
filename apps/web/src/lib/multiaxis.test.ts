import { describe, expect, test } from 'bun:test'
import { KINEMATICS_TEMPLATE, toolDirection, vdot, vlen, vsub, type CamKinematics } from './kinematics'
import { DEFAULT_FLOW, flowLines, makeFlowFinish, surfaceNormal, surfacePoint, type SurfaceDef } from './multiaxis'
import { simulateMachine } from './machineSim'

const kin: CamKinematics = {
  ...KINEMATICS_TEMPLATE, type: 'TABLE_TABLE', tiltAxis: 'A', tiltMin: -120, tiltMax: 120,
  workZero: { x: -250, y: -200, z: -150 }, turnPivot: { x: -250, y: -200 }, tiltPivot: { x: -250, y: -200, z: -200 },
  limits: { x: [-500, 0], y: [-400, 0], z: [-300, 0] },
}
const blade: SurfaceDef = { kind: 'BLADE', origin: [0, 0, 0], length: 40, width: 50, p1: 40, p2: 10, side: 1 }
const wave: SurfaceDef = { kind: 'WAVE', origin: [-20, -15, 0], length: 40, width: 30, p1: 3, p2: 20, side: 1 }
const cyl: SurfaceDef = { kind: 'CYLINDER', origin: [0, 0, 0], length: 30, width: 90, p1: 25, p2: 0, side: 1 }
const flow = { ...DEFAULT_FLOW, stepover: 4, pointStep: 3 }

describe('typed surfaces', () => {
  test('the normal is square to the surface and unit', () => {
    for (const s of [blade, wave, cyl]) for (const [u, v] of [[0.2, 0.3], [0.7, 0.8], [0.5, 0.5]]) {
      const n = surfaceNormal(s, u, v)
      expect(vlen(n)).toBeCloseTo(1, 6)
      const e = 1e-3
      const du = vsub(surfacePoint(s, u + e, v), surfacePoint(s, u - e, v)), dv = vsub(surfacePoint(s, u, v + e), surfacePoint(s, u, v - e))
      expect(Math.abs(vdot(n, du))).toBeLessThan(1e-3 * vlen(du))
      expect(Math.abs(vdot(n, dv))).toBeLessThan(1e-3 * vlen(dv))
    }
  })
  test('wave normal points up, cylinder normal points outward, side flips it', () => {
    expect(surfaceNormal(wave, 0.3, 0.4)[2]).toBeGreaterThan(0)
    const n = surfaceNormal(cyl, 0.5, 0.0)
    expect(n[0]).toBeCloseTo(1, 3)
    expect(surfaceNormal({ ...cyl, side: -1 }, 0.5, 0)[0]).toBeCloseTo(-1, 3)
  })
})

describe('flow-line path', () => {
  test('the tool tip lies a ball radius from the surface along the tool, with the lead angle kept', () => {
    const f = { ...flow, leadDeg: 10, ballRadius: 3 }
    const { points } = flowLines(wave, f)
    const cut = points.filter(p => !p.rapid)
    expect(cut.length).toBeGreaterThan(50)
    // centre = tip + axis * R must be R above the surface along its normal: distance to the surface point ~ R
    for (const p of cut.slice(0, 40)) {
      const centre = [p.tip[0] + p.dir[0] * 3, p.tip[1] + p.dir[1] * 3, p.tip[2] + p.dir[2] * 3] as const
      // nearest surface sample
      let best = Infinity
      for (let i = 0; i <= 60; i++) for (let j = 0; j <= 60; j++) best = Math.min(best, vlen(vsub([...centre], surfacePoint(wave, i / 60, j / 60))))
      expect(best).toBeGreaterThan(2.7)
      expect(best).toBeLessThan(3.1)
    }
  })
  test('rows zig-zag and rapids retract between them', () => {
    const { points, rows } = flowLines(wave, flow)
    expect(rows).toBeGreaterThan(3)
    expect(points.filter(p => p.rapid).length).toBe(rows * 2)
  })
  test('too many points are refused in words', () => {
    expect(flowLines(wave, { ...flow, stepover: 0.01, pointStep: 0.01 }).refused).toContain('limit')
  })
})

describe('blade proof in the simulator (not proven on a machine)', () => {
  const r = makeFlowFinish(kin, blade, { ...flow, leadDeg: 5 }, 'Blade proof')
  test('both rotary axes are needed and the angles reproduce the tool direction', () => {
    const sol = r.solution!
    const cut = sol.points.filter(p => !p.rapid)
    const tilts = cut.map(p => p.tilt), turns = cut.map(p => p.turn)
    expect(Math.max(...turns) - Math.min(...turns)).toBeGreaterThan(20)      // C follows the twist
    expect(Math.min(...tilts.map(Math.abs))).toBeGreaterThan(60)             // tool near horizontal
    for (const p of cut.slice(0, 80)) {
      const d = toolDirection(kin, p.tilt, p.turn)
      for (let i = 0; i < 3; i++) expect(d[i]).toBeCloseTo(p.dir[i], 6)
    }
    expect(sol.counts.limit).toBe(0)
  })
  test('the preview text says it is a preview, has no TCP word and runs through the machine simulation', () => {
    expect(r.preview.split('\n')[0]).toContain('PREVIEW ONLY')
    expect(r.preview).not.toMatch(/G43\.4|TRAORI|M128|G68\.2/)
    const sim = simulateMachine(r.preview, kin, { toolDia: 6, toolLength: 30, holderDia: 25, holderLength: 40, stock: null, fixtures: [] })
    expect(sim.stats.moves).toBeGreaterThan(50)
    expect(sim.events.filter(e => e.kind === 'program')).toEqual([])
  })
  test('a machine whose tilt cannot reach the side is told so in plain words', () => {
    const weak = makeFlowFinish({ ...kin, tiltMin: -30, tiltMax: 30 }, blade, flow)
    expect(weak.problems.join(' ')).toContain('outside the typed limits')
  })
  test('straight-down finishing on the wave touches the pole and says so', () => {
    const w = makeFlowFinish(kin, { ...wave, p1: 0.0001 }, { ...flow, leadDeg: 0 })
    expect(w.problems.join(' ')).toContain('pole')
  })
})

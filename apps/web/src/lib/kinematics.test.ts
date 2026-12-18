import { describe, expect, test } from 'bun:test'
import { KINEMATICS_TEMPLATE, app, axesFor, poseAt, solveAngles, solvePath, toolDirection, vunit, type CamKinematics, type V } from './kinematics'

const base = KINEMATICS_TEMPLATE
const mk = (p: Partial<CamKinematics>): CamKinematics => ({ ...base, tiltMin: -180, tiltMax: 180, ...p })
const kinds = [
  mk({ type: 'TABLE_TABLE', tiltAxis: 'A' }), mk({ type: 'TABLE_TABLE', tiltAxis: 'B' }),
  mk({ type: 'HEAD_TABLE', tiltAxis: 'A' }), mk({ type: 'HEAD_TABLE', tiltAxis: 'B' }),
  mk({ type: 'HEAD_HEAD', tiltAxis: 'A' }), mk({ type: 'HEAD_HEAD', tiltAxis: 'B' }),
  mk({ type: 'TABLE_TABLE', tiltAxis: 'A', tiltSign: -1, tiltOffset: 10, turnSign: -1, turnOffset: 25 }),
  mk({ type: 'HEAD_TABLE', tiltAxis: 'B', tiltSign: -1, turnSign: -1, turnOffset: -40 }),
]
const dirs: V[] = [[0.3, 0.2, 0.9], [-0.5, 0.4, 0.7], [0.1, -0.8, 0.3], [0.6, 0.6, -0.2], [-0.2, -0.3, 0.9], [0, 0.7, 0.7], [0.9, 0.0, 0.1]]

describe('inverse kinematics', () => {
  test('the angles give back the tool direction for every type, axis and sign', () => {
    for (const k of kinds) for (const d of dirs) {
      const u = vunit(d)
      const s = solveAngles(k, u)
      const back = toolDirection(k, s.tilt, s.turn)
      for (let i = 0; i < 3; i++) expect(back[i]).toBeCloseTo(u[i], 6)
    }
  })
  test('straight down tool is the zero position for table-table', () => {
    const s = solveAngles(base, [0, 0, 1])
    expect(s.tilt).toBeCloseTo(0, 6)
    expect(s.singular).toBe(true)
  })
  test('turn axis stays continuous across the +-180 wrap', () => {
    const k = mk({ type: 'TABLE_TABLE', tiltAxis: 'A', tiltMin: -180, tiltMax: 180 })
    const pts = [170, 175, 180, 185, 190].map(c => {
      const r = (c * Math.PI) / 180
      return { tip: [0, 0, 0] as V, dir: vunit([Math.sin(r) * 0.5, Math.cos(r) * 0.5, 0.8]) }
    })
    const sol = solvePath(k, pts)
    for (let i = 1; i < sol.points.length; i++) expect(Math.abs(sol.points[i].turn - sol.points[i - 1].turn)).toBeLessThan(10)
    expect(sol.counts.jump).toBe(0)
  })
  test('a direction outside the typed tilt limits is reported with the numbers', () => {
    const k = mk({ tiltMin: -10, tiltMax: 10 })
    const s = solveAngles(k, vunit([0.7, 0.2, 0.3]))
    expect(s.inLimits).toBe(false)
    expect(s.why).toContain('outside the typed limits')
  })
  test('picks the solution inside the limits when only one fits', () => {
    const k = mk({ type: 'TABLE_TABLE', tiltAxis: 'A', tiltMin: 0, tiltMax: 120 })
    const s = solveAngles(k, vunit([0.3, 0.4, 0.6]))
    expect(s.inLimits).toBe(true)
    expect(s.tilt).toBeGreaterThanOrEqual(0)
  })
})

describe('forward kinematics', () => {
  test('with angles 0 the machine point is work zero plus the part point', () => {
    for (const type of ['TABLE_TABLE', 'HEAD_TABLE', 'HEAD_HEAD'] as const) {
      const k = mk({ type, workZero: { x: -300, y: -200, z: -100 }, tiltPivot: { x: 0, y: -200, z: -150 }, turnPivot: { x: -300, y: -200 }, pivotToTip: 120 })
      const p = poseAt(k, [10, 20, 30], 0, 0)
      expect(p.tipM).toEqual([-290, -180, -70])
      expect(p.axes[2]).toBeCloseTo(type === 'TABLE_TABLE' ? -70 : 50, 9)
    }
  })
  test('a table-table turn about C leaves a point on the C axis where it is', () => {
    const k = mk({ workZero: { x: -300, y: -200, z: -100 }, turnPivot: { x: -300, y: -200 } })
    expect(poseAt(k, [0, 0, 5], 0, 77).tipM[0]).toBeCloseTo(-300, 9)
    expect(poseAt(k, [0, 0, 5], 0, 77).tipM[1]).toBeCloseTo(-200, 9)
  })
  test('table tilt about A moves a point round the tilt axis and keeps its distance to it', () => {
    const k = mk({ tiltPivot: { x: 0, y: -100, z: -50 }, workZero: { x: -100, y: -100, z: -50 } })
    const a = poseAt(k, [0, 30, 40], 0, 0).tipM, b = poseAt(k, [0, 30, 40], 35, 0).tipM
    const dist = (p: V) => Math.hypot(p[1] + 100, p[2] + 50)
    expect(dist(b)).toBeCloseTo(dist(a), 9)
    expect(b[0]).toBeCloseTo(a[0], 9)
  })
  test('head machines: the tip stays on the programmed point and the pivot is pivotToTip away along the tool', () => {
    const k = mk({ type: 'HEAD_TABLE', tiltAxis: 'B', pivotToTip: 150, workZero: { x: 0, y: 0, z: 0 } })
    const p = poseAt(k, [10, 0, 0], 40, 0)
    const d = app(p.headR, [0, 0, 1])
    expect(Math.hypot(p.axes[0] - p.tipM[0], p.axes[1] - p.tipM[1], p.axes[2] - p.tipM[2])).toBeCloseTo(150, 9)
    expect(p.axes[0]).toBeCloseTo(p.tipM[0] + 150 * d[0], 9)
  })
  test('the travel check names the axis and the overshoot', () => {
    const k = mk({ workZero: { x: -10, y: -10, z: -10 }, limits: { x: [-500, 0], y: [-400, 0], z: [-400, 0] } })
    const r = axesFor(k, [30, 0, 0], 0, 0)
    expect(r.inside).toBe(false)
    expect(r.over[0]).toEqual({ axis: 'X', by: 20 })
  })
})

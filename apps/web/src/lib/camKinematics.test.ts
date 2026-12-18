import { describe, expect, test } from 'bun:test'
import { buildKin, buildSim, kinToForm, EMPTY_BOX, EMPTY_SIM, type KinForm } from './camKinematics'

const machine = { travelX: '500', travelY: '400', travelZ: '300', coordSign: 'NEGATIVE' as const }
const filled = (over: Partial<KinForm> = {}): KinForm => ({ ...kinToForm(null, machine), tiltMin: '-110', tiltMax: '20', tpx: '0', tpy: '0', tpz: '0', cx: '-250', cy: '-200', wx: '-250', wy: '-200', wz: '-150', ...over })

describe('kinematics form', () => {
  test('an empty form is refused, never turned into zeros', () => {
    const r = buildKin(kinToForm(null, machine))
    expect('error' in r && r.error).toContain('Tilt lowest angle: type a number')
  })
  test('the limits start from the machine travel and its direction, to be checked by the person', () => {
    const f = kinToForm(null, machine)
    expect([f.lx0, f.lx1, f.lz0, f.lz1]).toEqual(['-500', '0', '-300', '0'])
    expect(kinToForm(null, { ...machine, coordSign: 'POSITIVE' }).lx1).toBe('500')
  })
  test('a filled form builds and round-trips', () => {
    const r = buildKin(filled())
    if (!('body' in r)) throw new Error(r.error)
    expect(r.body.tcp).toBeNull()
    expect(r.body.limits.x).toEqual([-500, 0])
    expect(buildKin(kinToForm({ ...r.body }, machine))).toMatchObject({ body: { tiltMax: 20, workZero: { z: -150 } } })
  })
  test('upside-down ranges are refused in words', () => {
    expect((buildKin(filled({ tiltMin: '30', tiltMax: '10' })) as { error: string }).error).toContain('lowest angle must be below')
    expect((buildKin(filled({ lx0: '5', lx1: '-5' })) as { error: string }).error).toContain('X travel')
  })
  test('a box switched on needs all its sizes', () => {
    expect((buildKin(filled({ tableOn: true })) as { error: string }).error).toContain('Table size X')
  })
  test('any typed control word makes the tcp block, an untouched one leaves it out', () => {
    expect((buildKin(filled({ tcpOn: 'X' })) as { body: { tcp: unknown } }).body.tcp).toMatchObject({ on: 'X', off: '' })
  })
})

describe('simulation setup', () => {
  test('sizes must be above 0 and boxes complete', () => {
    expect((buildSim(EMPTY_SIM) as { error: string }).error).toContain('Tool diameter')
    const ok = { ...EMPTY_SIM, toolDia: '10', toolLength: '40', holderDia: '40', holderLength: '50', stock: { ...EMPTY_BOX('stock'), x0: '-40', y0: '-40', z0: '-60', x1: '40', y1: '40', z1: '0' } }
    expect('setup' in buildSim(ok)).toBe(true)
    expect((buildSim({ ...ok, fixtures: [EMPTY_BOX('vice')] }) as { error: string }).error).toContain('Fixture 1')
    expect((buildSim({ ...ok, stock: { ...ok.stock!, x0: '50' } }) as { error: string }).error).toContain('lowest value must be below')
  })
})

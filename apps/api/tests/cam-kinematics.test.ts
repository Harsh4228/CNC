import { describe, expect, test } from 'bun:test'
import { buildReleased, kinematicsBodySchema, prepareKinematics, releaseBlockers, type Kinematics, type StoredKinematics } from '@/modules/cam/kinematics'
import { createMachineSchema, releaseSchema } from '@/modules/cam/camMachines.validation'

const kin: Kinematics = {
  type: 'TABLE_TABLE', tiltAxis: 'A', tiltSign: 1, tiltOffset: 0, tiltMin: -110, tiltMax: 20, turnSign: 1, turnOffset: 0, turnMin: -99999, turnMax: 99999,
  tiltPivot: { x: 0, y: 0, z: 0 }, turnPivot: { x: 0, y: 0 }, workZero: { x: -250, y: -200, z: -150 }, pivotToTip: 0,
  limits: { x: [-500, 0], y: [-400, 0], z: [-300, 0] }, table: null, head: null,
  tcp: { name: 'shop word', on: 'WORD-ON H1', off: 'WORD-OFF', manualRef: 'Operator manual, page 12' },
}
const confirmed = (over: Partial<StoredKinematics> = {}): StoredKinematics => ({ ...kin, confirmedAt: '2026-01-01T00:00:00.000Z', confirmedBy: 'u1', ...over })
const pts = [{ x: 0, y: 0, z: 10, a: 0, c: 0, rapid: true }, { x: 5, y: 0, z: 0, a: -30, c: 45 }, { x: 6, y: 0, z: 0, a: -31, c: 46 }]

describe('release gate', () => {
  test('no kinematics: blocked with a plain reason', () => {
    const r = releaseBlockers(null)
    expect(r).toHaveLength(1)
    expect(r[0]).toContain('no kinematics typed')
  })
  test('typed but not confirmed: blocked', () => {
    expect(releaseBlockers({ ...kin }).join(' ')).toContain('not confirmed')
  })
  test('no control word typed: blocked, and we never offer one', () => {
    const r = releaseBlockers(confirmed({ tcp: null })).join(' ')
    expect(r).toContain("tool-centre-point word is not typed")
    expect(r).toContain('never guess')
  })
  test('empty on / off line or missing manual reference: blocked', () => {
    expect(releaseBlockers(confirmed({ tcp: { ...kin.tcp!, on: '' } })).join(' ')).toContain('ON line is empty')
    expect(releaseBlockers(confirmed({ tcp: { ...kin.tcp!, off: ' ' } })).join(' ')).toContain('OFF line is empty')
    expect(releaseBlockers(confirmed({ tcp: { ...kin.tcp!, manualRef: '' } })).join(' ')).toContain('where in the machine manual')
  })
  test('everything typed and confirmed: allowed', () => {
    expect(releaseBlockers(confirmed())).toEqual([])
  })
})

describe('released program', () => {
  test('blocked kinematics give reasons and no program text', () => {
    const r = buildReleased({ ...kin }, { label: 'x', feed: 500, points: pts })
    expect('blocked' in r && r.blocked.length).toBeGreaterThan(0)
    expect('program' in r).toBe(false)
  })
  test('allowed: the typed words go in word for word, labelled experimental, with no word of ours', () => {
    const r = buildReleased(confirmed(), { label: 'Flow', feed: 500, points: pts })
    if (!('program' in r)) throw new Error('should be released')
    const lines = r.program.split('\n')
    expect(lines[0]).toContain('NOT PROVEN ON A MACHINE')
    expect(lines).toContain('WORD-ON H1')
    expect(lines.indexOf('WORD-ON H1')).toBeLessThan(lines.findIndex(l => l.startsWith('G0 ')))
    expect(lines).toContain('WORD-OFF')
    expect(r.program).not.toMatch(/G43\.4|TRAORI|M128|G68\.2/)
    expect(r.program).toContain('G1 X5. Y0. Z0. A-30. C45. F500')
  })
  test('a rotary angle outside the typed limits is refused with the point', () => {
    const r = buildReleased(confirmed(), { label: 'x', feed: 500, points: [pts[0], { ...pts[1], a: 40 }] })
    expect('blocked' in r && r.blocked[0]).toContain('Point 2')
  })
  test('program comments cannot be broken by brackets in the label', () => {
    const r = buildReleased(confirmed(), { label: 'a) G0 X999 (b', feed: 500, points: pts })
    if (!('program' in r)) throw new Error('should be released')
    expect(r.program.split('\n')[1]).toBe('(a  G0 X999  b)')
  })
})

describe('storing the kinematics', () => {
  test('the confirmation is set by the server with who and when', () => {
    const s = prepareKinematics({ ...kin, confirm: true }, null, 'user-9', new Date('2026-03-04T05:06:07Z'))!
    expect(s.confirmedBy).toBe('user-9')
    expect(s.confirmedAt).toBe('2026-03-04T05:06:07.000Z')
    expect('confirm' in s).toBe(false)
  })
  test('saving without the tick stores it unconfirmed; changing a number drops an old confirmation', () => {
    expect(prepareKinematics({ ...kin }, confirmed(), 'u2')!.confirmedAt).toBeUndefined()
    const again = prepareKinematics({ ...kin, confirm: true }, confirmed(), 'u2')!
    expect(again.confirmedBy).toBe('u1')                       // unchanged numbers keep the first confirmation
    const changed = prepareKinematics({ ...kin, tiltMax: 30, confirm: true }, confirmed(), 'u2', new Date('2026-05-05T00:00:00Z'))!
    expect(changed.confirmedBy).toBe('u2')
  })
  test('null clears the kinematics', () => { expect(prepareKinematics(null, confirmed(), 'u')).toBeNull() })
})

describe('validation', () => {
  test('control words must be plain printable text', () => {
    expect(kinematicsBodySchema.safeParse({ ...kin, tcp: { ...kin.tcp!, on: 'G1\u0000X1' } }).success).toBe(false)
    expect(kinematicsBodySchema.safeParse({ ...kin, tcp: { ...kin.tcp!, on: 'a\nb\nc\nd\ne' } }).success).toBe(false)
    expect(kinematicsBodySchema.safeParse(kin).success).toBe(true)
  })
  test('limits and angle ranges must run low to high', () => {
    expect(kinematicsBodySchema.safeParse({ ...kin, limits: { ...kin.limits, x: [0, -500] } }).success).toBe(false)
    expect(kinematicsBodySchema.safeParse({ ...kin, tiltMin: 50, tiltMax: 10 }).success).toBe(false)
  })
  test('the machine body takes kinematics, or null, or none', () => {
    const body = { name: 'M', control: 'FANUC', travelX: 500, travelY: 400, travelZ: 300, coordSign: 'NEGATIVE', maxRpm: 8000, maxFeed: 5000, rapidRate: 24000, toolChangeSec: 6, toolPockets: 12, rotary: 'AB', machineType: '' }
    expect(createMachineSchema.safeParse(body).success).toBe(true)
    expect(createMachineSchema.safeParse({ ...body, kinematics: null }).success).toBe(true)
    expect(createMachineSchema.safeParse({ ...body, kinematics: { ...kin, confirm: true } }).success).toBe(true)
  })
  test('release body needs two points and finite numbers', () => {
    expect(releaseSchema.safeParse({ label: 'a', feed: 500, points: [pts[0]] }).success).toBe(false)
    expect(releaseSchema.safeParse({ label: 'a', feed: 500, points: pts }).success).toBe(true)
  })
})

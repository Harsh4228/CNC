import { describe, expect, test } from 'bun:test'
import { KINEMATICS_TEMPLATE, type CamKinematics } from './kinematics'
import { obbOverlap, readSteps, simulateMachine, tableBox, type SimSetup } from './machineSim'

const kin: CamKinematics = {
  ...KINEMATICS_TEMPLATE, type: 'TABLE_TABLE', tiltAxis: 'A', tiltMin: -110, tiltMax: 20,
  workZero: { x: -250, y: -200, z: -150 }, turnPivot: { x: -250, y: -200 }, tiltPivot: { x: -250, y: -200, z: -200 },
  limits: { x: [-500, 0], y: [-400, 0], z: [-300, 0] },
  table: { sizeX: 300, sizeY: 300, thickness: 40, topZ: -60 },
  head: { sizeX: 160, sizeY: 160, height: 200 },
}
const setup: SimSetup = {
  toolDia: 10, toolLength: 40, holderDia: 40, holderLength: 50,
  stock: { name: 'stock', min: [-40, -40, -60], max: [40, 40, 0] }, fixtures: [{ name: 'vice', min: [-80, -80, -60], max: [-45, 80, -20] }],
}
const run = (code: string, k = kin, s = setup) => simulateMachine(code, k, s)
const kinds = (r: ReturnType<typeof run>) => r.events.map(e => e.kind)

describe('reading the program', () => {
  test('follows G0 / G1 with X Y Z A C and refuses G91 and G20 in words', () => {
    const r = readSteps('G90 G21\nG0 X0 Y0 Z50 A0 C0\nG1 X10 Z5 A-30 C45 F300\nG91\nG0 X5', kin)
    expect(r.steps.length).toBe(3)
    expect(r.steps[1]).toMatchObject({ tip: [10, 0, 5], tilt: -30, turn: 45, rapid: false })
    expect(r.events.some(e => e.text.includes('Incremental'))).toBe(true)
  })
  test('a B word on an A machine is a finding, not silently dropped', () => {
    expect(readSteps('G0 X0 Y0 Z10 B20', kin).events[0].text).toContain('tilt axis is A')
  })
  test('tilted-plane and TCP words are noted, never interpreted', () => {
    expect(readSteps('G43.4 H1\nG0 X0 Y0 Z1', kin).notes.join(' ')).toContain('not interpreted')
  })
})

describe('machine checks', () => {
  test('a safe program above the part is clear', () => {
    const r = run('G0 X0 Y0 Z150 A0 C0\nG1 X20 Y10 Z150 A-20 C30 F500')
    expect(r.clear).toBe(true)
    expect(r.frames.length).toBeGreaterThan(3)
    expect(r.stats.tilt).toEqual([-20, 0])
  })
  test('the tool tip cutting into the stock is normal, the holder touching the stock is not', () => {
    const cut = run('G0 X0 Y0 Z60\nG1 X0 Y0 Z-20 F200')           // tool length 40: tip at -20, holder base at z=20 above the stock top (0)
    expect(cut.clear).toBe(true)
    const deep = run('G0 X0 Y0 Z60\nG1 X0 Y0 Z-45 F200')         // holder base at -5: inside the stock
    expect(kinds(deep)).toContain('collision')
    expect(deep.events.find(e => e.kind === 'collision')!.text).toContain('holder')
  })
  test('a tool into the fixture is reported with its name, and the line', () => {
    const r = run('G0 X-70 Y0 Z60\nG1 X-70 Y0 Z-30 F200')
    const e = r.events.find(x => x.kind === 'collision')!
    expect(e.text).toContain('vice')
    expect(e.line).toBe(2)
  })
  test('travel past the typed end is named with the axis and the amount', () => {
    const r = run('G0 X0 Y0 Z10\nG0 X300 Y0 Z10')                 // machine X = -250 + 300 = +50, 50 past 0
    const e = r.events.find(x => x.kind === 'travel')!
    expect(e.text).toContain('X would go to 50.0')
    expect(e.text).toContain('50.0 mm past')
  })
  test('rotary limits are checked, also in the middle of a move', () => {
    const r = run('G0 X0 Y0 Z100 A0 C0\nG1 X0 Y0 Z100 A-150 C0 F300')
    expect(r.events.some(e => e.kind === 'rotary' && e.text.includes('-110'))).toBe(true)
  })
  test('the head box hits the table when the tilted tool is low and the head swings into the part', () => {
    const r = run('G0 X0 Y0 Z100 A-90 C0\nG1 X0 Y0 Z-55 A-90 C0 F100')
    expect(kinds(r)).toContain('collision')
  })
  test('a program with fewer than two full positions says so', () => {
    expect(run('G0 X1').notes.join(' ')).toContain('no complete move')
  })
  test('a long path is widened to the sample limit', () => {
    const lines = ['G0 X0 Y0 Z150']
    for (let i = 0; i < 200; i++) lines.push(`G1 X${(i % 2) * 400} Y0 Z150 A0 C${i * 10}`)
    const r = run(lines.join('\n'))
    expect(r.frames.length).toBeLessThan(12500)
    expect(r.notes.join(' ')).toContain('looks every')
  })
})

describe('boxes', () => {
  test('oriented box overlap, aligned and rotated', () => {
    const a = { c: [0, 0, 0] as [number, number, number], u: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as [number[], number[], number[]], h: [1, 1, 1] as [number, number, number] }
    const b = { ...a, c: [1.9, 0, 0] as [number, number, number] }
    expect(obbOverlap(a as never, b as never)).toBe(true)
    expect(obbOverlap(a as never, { ...b, c: [2.1, 0, 0] } as never)).toBe(false)
    const s = Math.SQRT1_2
    const rot = { c: [2.3, 0, 0] as [number, number, number], u: [[s, s, 0], [-s, s, 0], [0, 0, 1]], h: [1, 1, 1] as [number, number, number] }
    expect(obbOverlap(a as never, rot as never)).toBe(true)    // the rotated corner reaches 2.3 - 1.414 = 0.886
    expect(obbOverlap(a as never, { ...rot, c: [2.5, 0, 0] } as never)).toBe(false)
  })
  test('the table box is centred on the C axis in the part frame', () => {
    const t = tableBox(kin)!
    expect(t.min).toEqual([-150, -150, -100]); expect(t.max).toEqual([150, 150, -60])
  })
})

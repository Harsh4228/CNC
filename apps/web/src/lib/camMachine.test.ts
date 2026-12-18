import { describe, expect, test } from 'bun:test'
import { buildMachine, buildProbes, EMPTY_MACHINE, EMPTY_PROBES, isMillTab, parseZero } from './camMachine'

const ok = { ...EMPTY_MACHINE, name: 'VMC', travelX: '500', travelY: '400', travelZ: '300', maxRpm: '8000', maxFeed: '5000', rapidRate: '24000', toolPockets: '12' }

describe('machine form', () => {
  test('a full form makes the body', () => {
    expect(buildMachine(ok)).toEqual({ body: { name: 'VMC', control: 'FANUC', travelX: 500, travelY: 400, travelZ: 300, coordSign: 'NEGATIVE', maxRpm: 8000, maxFeed: 5000, rapidRate: 24000, toolChangeSec: 6, toolPockets: 12, rotary: 'NONE', machineType: null } })
  })
  test('what is missing is named', () => {
    expect(buildMachine(EMPTY_MACHINE)).toEqual({ error: 'Give the machine a name' })
    expect(buildMachine({ ...ok, travelY: '' })).toEqual({ error: 'Y travel must be a number above 0 (mm)' })
    expect(buildMachine({ ...ok, toolPockets: '12.5' })).toEqual({ error: 'Give the number of tool pockets (a whole number)' })
  })
})

describe('work zero position', () => {
  test('none, all three, or a message', () => {
    expect(parseZero('', '', '')).toEqual({ zero: null })
    expect(parseZero('-300', '-200', '-100')).toEqual({ zero: { x: -300, y: -200, z: -100 } })
    expect(parseZero('-300', '', '-100')).toEqual({ zero: null, error: 'Type all three of X, Y and Z of the work offset, or none' })
  })
})

describe('probing templates', () => {
  test('nothing on, or an empty template, is refused in plain words', () => {
    expect(buildProbes(EMPTY_PROBES)).toEqual({ error: 'Switch on at least one probing routine' })
    expect(buildProbes(EMPTY_PROBES.map(p => (p.kind === 'CORNER' ? { ...p, on: true } : p)))).toEqual({ error: "Find a corner: type your machine's macro call lines first" })
  })
  test('lines and numbers go to the server as typed', () => {
    const forms = EMPTY_PROBES.map(p => (p.kind === 'BORE' ? { ...p, on: true, lines: 'G65 P9814 D{D}\n\n', d: '20', x: '5' } : p))
    expect(buildProbes(forms)).toEqual({ templates: [{ kind: 'BORE', lines: ['G65 P9814 D{D}'], d: 20, x: 5 }] })
  })
  test('lathe tabs are not milling', () => {
    expect(isMillTab('auto-lathe-A')).toBe(false)
    expect(isMillTab('hand-A')).toBe(true)
  })
})

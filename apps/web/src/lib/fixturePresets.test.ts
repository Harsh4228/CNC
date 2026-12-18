import { describe, expect, test } from 'bun:test'
import { defaultFixtureSettings, type ToolDims } from './ncSimStock'
import { fixtureToSettings, holderToToolDims } from './fixturePresets'

const base = defaultFixtureSettings({ lo: [-25, -25, -50], hi: [25, 25, 0], round: true, R: 25 }, 50)
const tool: ToolDims = { cutDia: 10, cutLen: 22, shankDia: 10, shankLen: 30, holderDia: 40, holderLen: 40 }

describe('fixture presets for the simulator', () => {
  test('a Kitagawa B-212 sets the chuck diameter and keeps the length assumption it does not have', () => {
    const r = fixtureToSettings({ kind: 'CHUCK', outerDiaMm: 304, lengthMm: null }, base)
    expect(r.value.chuckDia).toBe(304)
    expect(r.value.chuckLen).toBe(base.chuckLen)
    expect(r.notes.some(t => t.includes('not in the preset'))).toBe(true)
  })
  test('saved fixtures arrive with numbers as strings', () => {
    expect(fixtureToSettings({ kind: 'CHUCK', outerDiaMm: '254.00', lengthMm: '120.00' }, base).value).toMatchObject({ chuckDia: 254, chuckLen: 120 })
  })
  test('soft jaws set the jaw length', () => {
    expect(fixtureToSettings({ kind: 'SOFT_JAWS', jawHeightMm: 45 }, base).value.jawLen).toBe(45)
  })
  test('a vice grip never exceeds the jaw or the part thickness', () => {
    const v = { kind: 'VICE', jawHeightMm: 55.9, lengthMm: 552.5, bodyHeightMm: 135 }
    const r = fixtureToSettings(v, { ...base, viceGrip: 20 }, 12)
    expect(r.value.viceGrip).toBe(12)
    expect(r.value.viceLen).toBe(552.5)
    expect(r.value.viceBase).toBe(79.1)
    expect(fixtureToSettings({ kind: 'VICE', jawHeightMm: 5 }, { ...base, viceGrip: 20 }).value.viceGrip).toBe(5)
  })
  test('a holder changes only the holder part of the tool body', () => {
    const r = holderToToolDims({ kind: 'HOLDER', outerDiaMm: 50, gaugeLengthMm: 70, flangeDiaMm: 63 }, tool)
    expect(r.value).toEqual({ ...tool, holderDia: 50, holderLen: 70 })
    expect(r.notes.some(t => t.includes('flange'))).toBe(true)
    expect(holderToToolDims({ kind: 'VICE' }, tool).value).toEqual(tool)
  })
  test('a fixture that does not suit the check is left alone', () => {
    expect(fixtureToSettings({ kind: 'TURRET_HOLDER', outerDiaMm: 40 }, base).value).toEqual(base)
  })
})

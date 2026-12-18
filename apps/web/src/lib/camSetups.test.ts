import { describe, expect, test } from 'bun:test'
import { buildPosition, EMPTY_POSITION, nextFree, positionWords } from './camSetups'

const ok = { ...EMPTY_POSITION, setupName: 'Tomb 1', label: 'Face 1' }
describe('setup positions', () => {
  test('a position is built, with empty numbers kept empty', () => {
    expect(buildPosition({ ...ok, zeroX: '-200', zeroY: '-150', zeroZ: '-300', rotaryAxis: 'B', rotaryAngle: '90' }))
      .toEqual({ body: { setupName: 'Tomb 1', kind: 'TOMBSTONE', machineId: null, positionNo: 1, label: 'Face 1', workOffset: 'G54', zeroX: -200, zeroY: -150, zeroZ: -300, rotaryAxis: 'B', rotaryAngle: 90 } })
    expect(buildPosition(ok)).toMatchObject({ body: { zeroX: null, rotaryAxis: null, rotaryAngle: null } })
  })
  test('plain messages', () => {
    expect('error' in buildPosition({ ...ok, setupName: '' })).toBe(true)
    expect(buildPosition({ ...ok, workOffset: 'G54.1' })).toEqual({ error: 'Choose a work offset from G54 to G59. G54.1 Pxx is not written.' })
    expect('error' in buildPosition({ ...ok, zeroX: '1' })).toBe(true)
    expect('error' in buildPosition({ ...ok, rotaryAxis: 'B' })).toBe(true)
    expect('error' in buildPosition({ ...ok, rotaryAngle: '90' })).toBe(true)
    expect('error' in buildPosition({ ...ok, rotaryAxis: 'B', rotaryAngle: '500' })).toBe(true)
  })
  test('next free number and offset, and the words for a row', () => {
    expect(nextFree([{ positionNo: 1, workOffset: 'G54' }, { positionNo: 2, workOffset: 'G55' }])).toEqual({ positionNo: '3', workOffset: 'G56' })
    expect(positionWords({ workOffset: 'G55', rotaryAxis: 'B', rotaryAngle: '90.000', zeroX: '-200.000', zeroY: '-150.000', zeroZ: '-300.000' })).toBe('G55, B 90°, zero X-200 Y-150 Z-300')
    expect(positionWords({ workOffset: 'G54', rotaryAxis: null, rotaryAngle: null, zeroX: null, zeroY: null, zeroZ: null })).toBe('G54, zero position not typed in')
  })
})

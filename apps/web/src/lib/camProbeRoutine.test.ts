import { describe, expect, test } from 'bun:test'
import { buildRoutine, EMPTY_ROUTINE, pictureBox } from './camProbeRoutine'

const bore = { ...EMPTY_ROUTINE, x: '0', y: '0', d: '40', depth: '-10', offsetX: '#5221', offsetY: '#5222' }
describe('probe routine form', () => {
  test('a full bore form makes the body', () => {
    const r = buildRoutine(bore)
    expect('body' in r && r.body.d).toBe(40)
    expect('body' in r && r.body.offsetX).toBe('#5221')
  })
  test('what is missing is named', () => {
    expect(buildRoutine({ ...bore, d: '' })).toEqual({ error: 'Type: Diameter' })
    expect(buildRoutine({ ...bore, offsetY: '' })).toEqual({ error: 'Type the Y offset variable' })
    expect(buildRoutine({ ...bore, ballRadius: '' })).toEqual({ error: 'Type the stylus ball radius' })
  })
  test('check mode needs no offset variable; tools always do', () => {
    expect('body' in buildRoutine({ ...bore, mode: 'CHECK', offsetX: '', offsetY: '' })).toBe(true)
    expect('error' in buildRoutine({ ...EMPTY_ROUTINE, kind: 'TOOL_LENGTH', x: '1', y: '1', z: '0', lengthMin: '50', lengthMax: '100', mode: 'CHECK' })).toBe(true)
  })
  test('picture box holds the shape and the path', () => {
    const b = pictureBox({ ball: 2, cx: 0, cy: 0, shape: { type: 'circle', w: 40, h: 40 }, segments: [{ x1: 0, y1: 0, x2: 22, y2: 0 }], touches: [{ x: 18, y: 0 }] })
    expect(b.x).toBeLessThan(-20); expect(b.w).toBeGreaterThan(44)
  })
})

import { describe, expect, test } from 'bun:test'
import { isLevelFace, seenFrom, zeroFromClick, zeroText } from './camZero'
import type { CamFrame } from './api'

const frame: CamFrame = { turned: false, o: [10, 0, 0], d: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], zMin: 0, zMax: 20 }

describe('work zero from a click', () => {
  test('a point on the top face seen from A and B', () => {
    expect(seenFrom(frame, [15, 4, 20], 'A')).toEqual({ x: 5, y: 4, h: 0 })
    // From B the part is turned over about X: Y changes sign, the bottom face is the outer one
    expect(seenFrom(frame, [15, 4, 0], 'B')).toEqual({ x: 5, y: -4, h: 0 })
    expect(seenFrom(frame, [15, 4, 12], 'A').h).toBe(-8)
  })
  test('a level face gives Z0, a round one only X and Y', () => {
    expect(zeroFromClick(frame, [15, 4, 12], 'A', true)).toEqual({ xy: { from: 'POINT', x: 5, y: 4 }, z: -8 })
    expect(zeroFromClick(frame, [15, 4, 12], 'A', false)).toEqual({ xy: { from: 'POINT', x: 5, y: 4 } })
    expect(isLevelFace('PLANE', [0, 0, -1], frame)).toBe(true)
    expect(isLevelFace('PLANE', [1, 0, 0], frame)).toBe(false)
    expect(isLevelFace('CYL', [0, 0, 1], frame)).toBe(false)
  })
  test('says where the zero is', () => {
    expect(zeroText(undefined)).toBe('X0 Y0 at the part axis; Z0 at the outer face')
    expect(zeroText({ xy: { from: 'HOLE', hole: 'H2' }, z: -5 })).toContain('centre of hole H2')
    expect(zeroText({ z: -5 })).toContain('5 mm below the outer face')
  })
})

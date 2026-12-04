import { describe, expect, test } from 'bun:test'
import { contentBox, isBackground } from './trimImage'

/** w×h white image with a black w2×h2 block at (x, y) */
const pixels = (w: number, h: number, block?: { x: number; y: number; w: number; h: number }) => {
  const d = new Uint8ClampedArray(w * h * 4).fill(255)
  if (block) for (let y = block.y; y < block.y + block.h; y++) for (let x = block.x; x < block.x + block.w; x++) {
    const i = (y * w + x) * 4
    d[i] = 0; d[i + 1] = 0; d[i + 2] = 0
  }
  return d
}

describe('logo trimming', () => {
  test('white and transparent are background, colour is not', () => {
    expect(isBackground(255, 255, 255, 255)).toBe(true)
    expect(isBackground(250, 248, 245, 255)).toBe(true)
    expect(isBackground(8, 56, 120, 0)).toBe(true)
    expect(isBackground(8, 56, 120, 255)).toBe(false)
  })
  test('finds the artwork inside a big white square', () => {
    expect(contentBox(pixels(20, 20, { x: 4, y: 8, w: 12, h: 4 }), 20, 20)).toEqual({ x: 4, y: 8, w: 12, h: 4 })
  })
  test('a blank image has no box', () => {
    expect(contentBox(pixels(5, 5), 5, 5)).toBeNull()
  })
})

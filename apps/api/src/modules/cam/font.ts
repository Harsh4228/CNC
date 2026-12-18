// A single-stroke (centre-line) letter set for engraving, drawn for this module (no font file, no licence). Every
// letter is a few polylines on a 4 wide, 6 high grid; the tool follows the line. Only straight pieces: round letters
// are eight-sided.
import type { P2 } from './pockets'

type Stroke = [number, number][]
const O: Stroke = [[1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5], [4, 1], [3, 0], [1, 0]]
const P: Stroke = [[0, 0], [0, 6], [3, 6], [4, 5], [4, 4], [3, 3], [0, 3]]

export const ENGRAVE_FONT: Record<string, Stroke[]> = {
  A: [[[0, 0], [2, 6], [4, 0]], [[0.8, 2], [3.2, 2]]],
  B: [[[0, 0], [0, 6], [3, 6], [4, 5], [4, 4], [3, 3], [0, 3]], [[3, 3], [4, 2], [4, 1], [3, 0], [0, 0]]],
  C: [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0], [3, 0], [4, 1]]],
  D: [[[0, 0], [0, 6], [2.5, 6], [4, 4.5], [4, 1.5], [2.5, 0], [0, 0]]],
  E: [[[4, 6], [0, 6], [0, 0], [4, 0]], [[0, 3], [3, 3]]],
  F: [[[4, 6], [0, 6], [0, 0]], [[0, 3], [3, 3]]],
  G: [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0], [3, 0], [4, 1], [4, 3], [2, 3]]],
  H: [[[0, 0], [0, 6]], [[4, 0], [4, 6]], [[0, 3], [4, 3]]],
  I: [[[1, 6], [3, 6]], [[2, 6], [2, 0]], [[1, 0], [3, 0]]],
  J: [[[4, 6], [4, 1], [3, 0], [1, 0], [0, 1]]],
  K: [[[0, 0], [0, 6]], [[4, 6], [0, 2.5]], [[1.3, 3.7], [4, 0]]],
  L: [[[0, 6], [0, 0], [4, 0]]],
  M: [[[0, 0], [0, 6], [2, 3], [4, 6], [4, 0]]],
  N: [[[0, 0], [0, 6], [4, 0], [4, 6]]],
  O: [O],
  P: [P],
  Q: [O, [[2.5, 1.5], [4, 0]]],
  R: [P, [[2, 3], [4, 0]]],
  S: [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 4], [1, 3], [3, 3], [4, 2], [4, 1], [3, 0], [1, 0], [0, 1]]],
  T: [[[0, 6], [4, 6]], [[2, 6], [2, 0]]],
  U: [[[0, 6], [0, 1], [1, 0], [3, 0], [4, 1], [4, 6]]],
  V: [[[0, 6], [2, 0], [4, 6]]],
  W: [[[0, 6], [1, 0], [2, 3], [3, 0], [4, 6]]],
  X: [[[0, 0], [4, 6]], [[0, 6], [4, 0]]],
  Y: [[[0, 6], [2, 3], [4, 6]], [[2, 3], [2, 0]]],
  Z: [[[0, 6], [4, 6], [0, 0], [4, 0]]],
  '0': [O, [[1, 1], [3, 5]]],
  '1': [[[1, 5], [2, 6], [2, 0]], [[1, 0], [3, 0]]],
  '2': [[[0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [0, 0], [4, 0]]],
  '3': [[[0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [3, 3], [1.5, 3]], [[3, 3], [4, 2], [4, 1], [3, 0], [1, 0], [0, 1]]],
  '4': [[[3, 0], [3, 6], [0, 2], [4, 2]]],
  '5': [[[4, 6], [0, 6], [0, 3], [3, 3], [4, 2], [4, 1], [3, 0], [1, 0], [0, 1]]],
  '6': [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [3, 3], [0, 3]]],
  '7': [[[0, 6], [4, 6], [1.5, 0]]],
  '8': [[[1, 3], [0, 4], [0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [3, 3], [1, 3], [0, 2], [0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [3, 3]]],
  '9': [[[0, 1], [1, 0], [3, 0], [4, 1], [4, 5], [3, 6], [1, 6], [0, 5], [0, 4], [1, 3], [4, 3]]],
  '-': [[[0.5, 3], [3.5, 3]]],
  '.': [[[2, 0], [2, 0.4]]],
  '/': [[[0, 0], [4, 6]]],
  ':': [[[2, 1], [2, 1.4]], [[2, 4], [2, 4.4]]],
}

/** Letters are 4 units wide and the gap is 1.5; a space is 3 units */
export const GLYPH = { width: 4, gap: 1.5, space: 3, height: 6 }

/**
 * The strokes of a text, in mm: `height` is the letter height, (x, y) the lower left corner of the first letter, and
 * `angle` (degrees, counter clockwise) turns the text about that corner.
 */
export function engraveText(text: string, height: number, x: number, y: number, angle: number): P2[][] {
  const k = height / GLYPH.height
  const a = angle * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a)
  const out: P2[][] = []
  let cursor = 0
  for (const ch of text.toUpperCase()) {
    if (ch === ' ') { cursor += GLYPH.space + GLYPH.gap; continue }
    for (const stroke of ENGRAVE_FONT[ch] ?? []) {
      out.push(stroke.map(([gx, gy]): P2 => {
        const px = (cursor + gx) * k, py = gy * k
        return [Math.round((x + px * ca - py * sa) * 1e4) / 1e4, Math.round((y + px * sa + py * ca) * 1e4) / 1e4]
      }))
    }
    cursor += GLYPH.width + GLYPH.gap
  }
  return out
}

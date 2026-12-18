import { describe, expect, test } from 'bun:test'
import { fadeEdges } from './scrollFade'

describe('fadeEdges', () => {
  test('nothing hidden: no fade', () => expect(fadeEdges(0, 500, 500)).toEqual({ left: false, right: false }))
  test('at the start: fade on the right', () => expect(fadeEdges(0, 300, 600)).toEqual({ left: false, right: true }))
  test('in the middle: both', () => expect(fadeEdges(100, 300, 600)).toEqual({ left: true, right: true }))
  test('at the end: fade on the left', () => expect(fadeEdges(300, 300, 600)).toEqual({ left: true, right: false }))
})

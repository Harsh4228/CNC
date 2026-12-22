import { describe, expect, test } from 'bun:test'
import { needsServerRetry, retryUrl } from './retryUrl'

describe('retryUrl', () => {
  test('first try is the address as it is', () => {
    expect(retryUrl('/uploads/globe/a.jpg', 0)).toBe('/uploads/globe/a.jpg')
  })
  test('a retry adds a changing query', () => {
    expect(retryUrl('/uploads/globe/a.jpg', 1)).toBe('/uploads/globe/a.jpg?r=1')
    expect(retryUrl('/uploads/globe/a.jpg', 2)).toBe('/uploads/globe/a.jpg?r=2')
  })
  test('keeps an existing query', () => {
    expect(retryUrl('/uploads/a.jpg?v=3', 1)).toBe('/uploads/a.jpg?v=3&r=1')
  })
  test('pictures from this page are never changed', () => {
    expect(retryUrl('blob:http://localhost:3000/abc', 2)).toBe('blob:http://localhost:3000/abc')
    expect(retryUrl('data:image/png;base64,AAA', 1)).toBe('data:image/png;base64,AAA')
  })
  test('only files from the server need a fresh sign-in on retry', () => {
    expect(needsServerRetry('/uploads/a.jpg')).toBe(true)
    expect(needsServerRetry('blob:http://x/1')).toBe(false)
  })
})

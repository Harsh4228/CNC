import { describe, expect, test } from 'bun:test'
import { tapTime } from '../src/modules/production/taskEngine'

describe('tap time of operator actions', () => {
  const min = 60_000
  test('a live tap keeps the tablet time within 2 minutes, else the server time', () => {
    const now = Date.now()
    expect(Math.abs(tapTime(new Date(now - 30_000)).getTime() - (now - 30_000))).toBeLessThan(5)
    expect(Math.abs(tapTime(new Date(now - 20 * min)).getTime() - Date.now())).toBeLessThan(1000)   // too old for a live tap
  })
  test('a tap replayed from the offline outbox keeps its time up to 12 hours back, never in the future', () => {
    const now = Date.now()
    expect(Math.abs(tapTime(new Date(now - 3 * 60 * min), true).getTime() - (now - 3 * 60 * min))).toBeLessThan(5)
    expect(Math.abs(tapTime(new Date(now - 13 * 60 * min), true).getTime() - Date.now())).toBeLessThan(1000)  // older than a shift
    expect(tapTime(new Date(now + 60_000), true).getTime()).toBeLessThanOrEqual(Date.now())                  // future → now at most
    expect(Math.abs(tapTime(undefined, true).getTime() - Date.now())).toBeLessThan(1000)
  })
})

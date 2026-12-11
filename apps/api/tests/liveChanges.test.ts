// Everything live: which requests are announced to the company's open screens, and under which area
import { describe, expect, it } from 'bun:test'
import { areaOf, isAnnounced } from '@/middleware/liveChanges'

describe('live change announcements', () => {
  it('names the area by the first two path parts', () => {
    expect(areaOf('/master/customers/3f1c/photo')).toBe('master/customers')
    expect(areaOf('/production/work-orders/9/release')).toBe('production/work-orders')
  })
  it('announces successful saves, edits and deletes', () => {
    expect(isAnnounced('POST', '/master/customers', 201)).toBe(true)
    expect(isAnnounced('PUT', '/master/items/1', 200)).toBe(true)
    expect(isAnnounced('DELETE', '/master/vendors/1', 200)).toBe(true)
    expect(isAnnounced('POST', '/admin/permanent-delete', 200)).toBe(true)
  })
  it('stays quiet for reads, failures, sign-in, machine signals, tablet taps and read-only POSTs', () => {
    expect(isAnnounced('GET', '/master/customers', 200)).toBe(false)
    expect(isAnnounced('POST', '/master/customers', 422)).toBe(false)
    expect(isAnnounced('POST', '/auth/refresh', 200)).toBe(false)
    expect(isAnnounced('POST', '/machine-connect/signals', 200)).toBe(false)
    // The operator's taps change what the office sees: announced (operator tablets ignore them, web lib/live.ts)
    expect(isAnnounced('POST', '/shopfloor/job-cards/1/start', 200)).toBe(true)
    expect(areaOf('/shopfloor/tasks/1/start')).toBe('shopfloor/tasks')
    expect(isAnnounced('POST', '/admin/permanent-delete/preview', 200)).toBe(false)
    expect(isAnnounced('POST', '/master/machines/calculate-rate', 200)).toBe(false)
  })
})

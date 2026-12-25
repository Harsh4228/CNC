// Run: bun test tests/chatQuotesHealth.test.ts — chat quotations step 8 (docs/chat-quotes.md): which lost / withdrawn
// requests have their files removed (180 days, real dates), the path check that keeps the cleanup inside the
// request's own folder, and the connection health summary shown on Admin → CellMate.
import path from 'path'
import { describe, test, expect } from 'bun:test'
import { cleanupCutoff, insideFolder, isDueForCleanup, requestFolderOf } from '../src/modules/chatQuotes/maintenance'
import { stuckBefore, summarizeHealth, type HealthInput } from '../src/modules/chatQuotes/health'

describe('files of lost / withdrawn requests: which are due', () => {
  const now = new Date('2026-12-25T10:00:00Z')

  test('the cut-off is 180 days back: 25 Dec 2026 → 28 Jun 2026, same time', () => {
    expect(cleanupCutoff(now).toISOString()).toBe('2026-06-28T10:00:00.000Z')
    // Across a leap day: 1 Jul 2028 − 180 days = 3 Jan 2028
    expect(cleanupCutoff(new Date('2028-07-01T00:00:00Z')).toISOString()).toBe('2028-01-03T00:00:00.000Z')
  })

  const req = (status: string, updatedAt: string, filesRemovedAt: string | null = null) => ({ status, updatedAt: new Date(updatedAt), filesRemovedAt: filesRemovedAt ? new Date(filesRemovedAt) : null })

  test('lost or withdrawn, untouched since before the cut-off: due', () => {
    expect(isDueForCleanup(req('LOST', '2026-06-27T10:00:00Z'), now)).toBe(true)
    expect(isDueForCleanup(req('CANCELLED', '2026-01-02T08:00:00Z'), now)).toBe(true)
  })
  test('changed after the cut-off, or exactly at it: not yet', () => {
    expect(isDueForCleanup(req('LOST', '2026-06-29T10:00:00Z'), now)).toBe(false)
    expect(isDueForCleanup(req('LOST', '2026-06-28T10:00:00Z'), now)).toBe(false)
    expect(isDueForCleanup(req('LOST', '2026-06-28T09:59:59Z'), now)).toBe(true)
  })
  test('won, quoted or still open: never, however old', () => {
    for (const s of ['WON', 'QUOTED', 'RECEIVED', 'IN_PROGRESS', 'NEED_INFO']) expect(isDueForCleanup(req(s, '2024-01-01T00:00:00Z'), now)).toBe(false)
  })
  test('files already removed: not again', () => {
    expect(isDueForCleanup(req('LOST', '2025-01-01T00:00:00Z', '2025-07-01T03:00:00Z'), now)).toBe(false)
  })
})

describe('the cleanup stays inside the request folder', () => {
  const root = path.resolve('uploads', 'acme')
  const id = '7d3c9c4e-0b7a-4c55-9e43-2a1d9f0e0c11'
  const folder = requestFolderOf(root, id)!

  test('the folder is <company uploads>/chat-quotes/<request id>, only for a real id', () => {
    expect(folder).toBe(path.join(root, 'chat-quotes', id))
    expect(requestFolderOf(root, '../../etc')).toBeNull()
    expect(requestFolderOf(root, `${id}/..`)).toBeNull()
    expect(requestFolderOf(root, '')).toBeNull()
  })
  test('a file of the request (also in a sub-folder) is inside', () => {
    expect(insideFolder(path.join(folder, '1a2b.pdf'), folder)).toBe(true)
    expect(insideFolder(path.join(folder, 'pages', 'p1.png'), folder)).toBe(true)
  })
  test('the folder itself, a parent, a sibling with the same start, another company: outside', () => {
    expect(insideFolder(folder, folder)).toBe(false)
    expect(insideFolder(path.join(folder, '..', 'other.pdf'), folder)).toBe(false)
    expect(insideFolder(`${folder}x${path.sep}a.pdf`, folder)).toBe(false)
    expect(insideFolder(path.resolve('uploads', 'globex', 'chat-quotes', id, 'a.pdf'), folder)).toBe(false)
    expect(insideFolder(path.join(folder, '..', '..', '..', 'acme', 'items', 'drawing.pdf'), folder)).toBe(false)
  })
})

describe('connection health', () => {
  const now = new Date('2026-12-25T10:00:00Z')
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000)
  const healthy: HealthInput = {
    now,
    link: { status: 'ACTIVE', peerCompanyName: 'Globe Chat', connectedAt: new Date('2026-12-01T09:00:00Z'), lastUsedAt: minutesAgo(3) },
    outbox: { pending: 0, failing: 0, lastError: null, nextTryAt: null, lastDeliveredAt: minutesAgo(5), oldestPendingAt: null, otherLink: 0 },
    waitingFiles: { total: 0, rows: [] },
    stuck: [],
  }

  test('nothing waiting, connected: OK, no problems', () => {
    const h = summarizeHealth(healthy)
    expect(h.level).toBe('OK')
    expect(h.connected).toBe(true)
    expect(h.problems).toEqual([])
    expect(h.oldestPendingMinutes).toBeNull()
  })

  test('updates waiting while CellMate is not connected: an error', () => {
    const h = summarizeHealth({ ...healthy, link: { ...healthy.link, status: 'NONE' }, outbox: { ...healthy.outbox, pending: 4, oldestPendingAt: minutesAgo(12) } })
    expect(h.level).toBe('ERROR')
    expect(h.oldestPendingMinutes).toBe(12)
    expect(h.problems[0]).toContain('4 update(s)')
    expect(h.problems[0]).toContain('not connected')
  })

  test('a delivery that fails for a few minutes is a warning with the last error; failing for over an hour is an error', () => {
    const failing = { ...healthy.outbox, pending: 2, failing: 2, lastError: 'CellMate answered 502', nextTryAt: minutesAgo(-1) }
    const recent = summarizeHealth({ ...healthy, outbox: { ...failing, oldestPendingAt: minutesAgo(8) } })
    expect(recent.level).toBe('WARN')
    expect(recent.problems).toEqual(['2 update(s) could not be delivered to CellMate: CellMate answered 502.'])
    expect(summarizeHealth({ ...healthy, outbox: { ...failing, oldestPendingAt: minutesAgo(61) } }).level).toBe('ERROR')
  })

  test('waiting but never tried yet (just written) is not a problem', () => {
    expect(summarizeHealth({ ...healthy, outbox: { ...healthy.outbox, pending: 1, oldestPendingAt: minutesAgo(0) } }).level).toBe('OK')
  })

  test('files missing for more than a day, a stuck reading and updates of an earlier connection: warnings', () => {
    const h = summarizeHealth({
      ...healthy,
      outbox: { ...healthy.outbox, otherLink: 3 },
      waitingFiles: { total: 2, rows: [
        { id: 'a', requestNo: 'CQ-26-00007', files: 2, since: minutesAgo(26 * 60) },
        { id: 'b', requestNo: 'CQ-26-00009', files: 1, since: minutesAgo(30) },
      ] },
      stuck: [{ id: 'c', requestNo: 'CQ-26-00011', step: 'READING', since: minutesAgo(40) }],
    })
    expect(h.level).toBe('WARN')
    expect(h.problems).toHaveLength(3)
    expect(h.problems[0]).toContain('3 update(s) belong to an earlier CellMate connection')
    expect(h.problems[1]).toContain('1 request(s) have waited more than 24 hours')
    expect(h.problems[2]).toContain('1 request(s)')
  })

  test('running counts as stuck after 15 minutes', () => {
    expect(stuckBefore(now).toISOString()).toBe('2026-12-25T09:45:00.000Z')
  })
})

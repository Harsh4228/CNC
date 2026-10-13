// Web robustness audit — pure helper unit tests (bun:test). Run from apps/web:  bun test tests/web-audit.test.ts
// Tests that FAIL here document real defects (see the audit report); they assert the behaviour the UI needs.
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { noteServerTime, serverNow } from '@/lib/serverClock'
import { clock, compactNos, errMsg, minutes, parsePieceRange, words } from '@/components/shopfloor/task/taskUi'
import { buildQueryString, daysUntil, formatDate, formatDuration, getFileUrl, getInitials, truncate } from '@/lib/utils'
import { useNotificationsStore } from '@/stores/notifications.store'
import type { Notification } from '@/types'

const GENERIC = 'Something went wrong — please try again'

// ─── lib/serverClock ─────────────────────────────────────────────────────────
// Module state persists across tests, so these run in order with a fake system clock.
describe('serverClock', () => {
  afterEach(() => setSystemTime())
  const offsetNow = () => serverNow() - Date.now()

  test('no sample yet: server time = device time', () => {
    expect(Math.abs(offsetNow())).toBeLessThan(5)
  })

  test('first answer sets the offset (server 10 s ahead)', () => {
    const t0 = 1_800_000_000_000
    setSystemTime(new Date(t0))
    noteServerTime(t0 + 10_000 + 200, t0 - 200, t0 + 200) // rtt 400
    expect(offsetNow()).toBe(10_000)
  })

  test('a slower answer within 5 min does not replace a quicker estimate', () => {
    const t0 = 1_800_000_060_000
    setSystemTime(new Date(t0))
    noteServerTime(t0 + 99_000, t0 - 5_000, t0) // rtt 5000, claims +99 s
    expect(offsetNow()).toBe(10_000)
  })

  test('a quicker answer replaces the estimate', () => {
    const t0 = 1_800_000_120_000
    setSystemTime(new Date(t0))
    noteServerTime(t0 + 7_000, t0 - 50, t0) // rtt 50
    expect(offsetNow()).toBe(7_000)
  })

  test('after 5 min any answer replaces the estimate (clock drift)', () => {
    const t0 = 1_800_000_120_000 + 5 * 60_000 + 1
    setSystemTime(new Date(t0))
    noteServerTime(t0 + 3_000, t0 - 2_000, t0) // slow, but the old estimate is stale
    expect(offsetNow()).toBe(3_000)
  })

  test('garbage samples are ignored (missing header → NaN, negative rtt after a clock jump)', () => {
    const t0 = 1_800_001_000_000
    setSystemTime(new Date(t0))
    noteServerTime(Number(undefined), t0 - 10, t0)
    noteServerTime(t0 + 50_000, t0 + 10, t0) // receivedAt before sentAt
    expect(offsetNow()).toBe(3_000)
  })
})

// ─── components/shopfloor/task/taskUi ────────────────────────────────────────
describe('taskUi.clock', () => {
  test('mm:ss under an hour, h:mm:ss above', () => {
    expect(clock(0)).toBe('00:00')
    expect(clock(59.9)).toBe('00:59')
    expect(clock(61)).toBe('01:01')
    expect(clock(3600)).toBe('1:00:00')
    expect(clock(36_000 + 61)).toBe('10:01:01')
  })
  test('negative → 00:00', () => {
    expect(clock(-5)).toBe('00:00')
  })
  // BUG: Math.max(0, NaN) is NaN — an unparseable startedAt shows "NaN:NaN" on the big timer
  test('NaN (unparseable start time) → 00:00, not "NaN:NaN"', () => {
    expect(clock(Number.NaN)).toBe('00:00')
  })
})

describe('taskUi.compactNos', () => {
  test('ranges, dedupe, sort', () => {
    expect(compactNos([5, 3, 4, 9, 9, 1])).toBe('1, 3–5, 9')
    expect(compactNos([])).toBe('')
    expect(compactNos([7])).toBe('7')
  })
  test('limit truncates by parts', () => {
    expect(compactNos([1, 3, 5, 7], 2)).toBe('1, 3 …')
    expect(compactNos(Array.from({ length: 500 }, (_, i) => i + 1), 1)).toBe('1–500')
  })
})

describe('taskUi.parsePieceRange', () => {
  test('ranges, lists, en-dash, reversed, spaces', () => {
    expect(parsePieceRange('1-3, 5')).toEqual([1, 2, 3, 5])
    expect(parsePieceRange('3 – 1;7 7')).toEqual([1, 2, 3, 7])
    expect(parsePieceRange('10-8')).toEqual([8, 9, 10])
  })
  test('invalid input → null', () => {
    expect(parsePieceRange('')).toBeNull()
    expect(parsePieceRange('abc')).toBeNull()
    expect(parsePieceRange('5-')).toBeNull()
    expect(parsePieceRange('1.5')).toBeNull()
  })
  test('over-large range rejected', () => {
    expect(parsePieceRange('1-20000')).toBeNull()
    expect(parsePieceRange('1-50', 10)).toBeNull()
  })
})

describe('taskUi.errMsg', () => {
  test('server message wins', () => {
    expect(errMsg({ response: { data: { message: 'Task T-1 is assigned to Ravi' } } })).toBe('Task T-1 is assigned to Ravi')
  })
  test('axios network error → connection message', () => {
    expect(errMsg({ message: 'Network Error', code: 'ERR_NETWORK' })).toMatch(/connection/i)
  })
  test('null / undefined → generic', () => {
    expect(errMsg(undefined)).toBe(GENERIC)
    expect(errMsg(null)).toBe(GENERIC)
  })
  // BUG: a 30 s timeout (slow DB / weak Wi-Fi) is the case where the POST may still have been applied —
  // the operator is told "Something went wrong — please try again", inviting a repeat
  test('axios timeout (ECONNABORTED) is reported as a connection/slow-server problem, not generic', () => {
    expect(errMsg({ code: 'ECONNABORTED', message: 'timeout of 30000ms exceeded' })).not.toBe(GENERIC)
  })
  // BUG: lib/api.ts request interceptor throws this when the token cannot be renewed (server unreachable)
  test('request-interceptor offline error is reported as a connection problem, not generic', () => {
    const e = Object.assign(new Error('Cannot reach the server — check the connection'), { offline: true })
    expect(errMsg(e)).not.toBe(GENERIC)
  })
})

describe('taskUi.minutes / words', () => {
  test('minutes', () => {
    expect(minutes(null)).toBe('—')
    expect(minutes(undefined)).toBe('—')
    expect(minutes(5)).toBe('5.0 min')
    expect(minutes(45)).toBe('45 min')
    expect(minutes(90)).toBe('1.5 h')
  })
  test('words', () => {
    expect(words('TOOL_WEAR')).toBe('Tool wear')
  })
})

// ─── lib/utils ───────────────────────────────────────────────────────────────
describe('utils', () => {
  test('formatDate handles null / invalid', () => {
    expect(formatDate(null)).toBe('-')
    expect(formatDate('not a date')).toBe('-')
    expect(formatDate('2026-10-11T00:00:00')).toBe('11 Oct 2026')
  })
  test('formatDuration whole minutes', () => {
    expect(formatDuration(0)).toBe('0m')
    expect(formatDuration(45)).toBe('45m')
    expect(formatDuration(125)).toBe('2h 5m')
  })
  // Note: formatDuration(90.5) gives "1h 30.5m", but formatDuration has no callers today — not asserted.
  // BUG (low): invalid date → NaN instead of null (callers check `days !== null`)
  test('daysUntil invalid date → null', () => {
    expect(daysUntil('garbage')).toBeNull()
  })
  test('buildQueryString skips empty values and encodes', () => {
    expect(buildQueryString({ a: 1, b: '', c: null, d: undefined, e: 'x y&z' })).toBe('?a=1&e=x%20y%26z')
    expect(buildQueryString({})).toBe('')
  })
  test('getFileUrl strips /api/v1 and normalises slashes', () => {
    const url = getFileUrl('\\uploads\\a.pdf')
    expect(url).toMatch(/^https?:\/\/[^/]+(:\d+)?\/uploads\/a\.pdf$|^\/uploads\/a\.pdf$/)
    expect(getFileUrl(null)).toBeNull()
  })
  test('truncate / getInitials', () => {
    expect(truncate('abcdef', 3)).toBe('abc…')
    expect(truncate(null)).toBe('')
    expect(getInitials('ravi kumar singh')).toBe('RK')
    expect(getInitials('')).toBe('?')
  })
})

// ─── stores/notifications.store ──────────────────────────────────────────────
describe('notifications store', () => {
  const n = (id: string): Notification => ({ id, title: 't', message: 'm', type: 'INFO', isRead: false, createdAt: '2026-10-11T00:00:00Z' })

  // BUG: markRead writes `is_read` but Notification (and Topbar) use `isRead` — the item stays styled unread
  test('markRead marks the notification read (isRead)', () => {
    useNotificationsStore.setState({ notifications: [n('a')], unreadCount: 1 })
    useNotificationsStore.getState().markRead('a')
    expect(useNotificationsStore.getState().notifications[0].isRead).toBe(true)
  })
  // BUG: tapping the same notification again decrements the badge again
  test('markRead twice on the same notification decrements the unread count once', () => {
    useNotificationsStore.setState({ notifications: [n('a'), n('b')], unreadCount: 2 })
    useNotificationsStore.getState().markRead('a')
    useNotificationsStore.getState().markRead('a')
    expect(useNotificationsStore.getState().unreadCount).toBe(1)
  })
  test('addNotification caps at 50 and counts', () => {
    useNotificationsStore.setState({ notifications: [], unreadCount: 0 })
    for (let i = 0; i < 60; i++) useNotificationsStore.getState().addNotification(n(String(i)))
    expect(useNotificationsStore.getState().notifications.length).toBe(50)
    expect(useNotificationsStore.getState().unreadCount).toBe(60)
  })
})

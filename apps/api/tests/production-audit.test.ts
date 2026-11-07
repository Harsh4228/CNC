// Run: bun test tests/production-audit.test.ts   (from apps/api)
// Audit of the production / shop-floor core — pure logic only (no DB, no network).
// Covers taskRules edge cases, API ↔ web state-list parity, the web piece-range / clock helpers and the web
// server-clock estimate used for timer taps (clientAt). tapTime() / seconds() / closeTaskActivity() in
// tasks.service.ts are not exported, so they are not tested here (see audit report).
import { test, expect, describe } from 'bun:test'
import {
  classifyPiece, initialFirstOff, nextWoStatus, addToCounts, emptyCounts,
  STARTABLE, COMPLETABLE, MOVABLE, OPEN_STATES, BUSY_STATES, FIRST_OFF_CLEARED, FIRST_OFF_REUSABLE, TERMINAL_TASK,
  type TaskPieceState, type PieceOpStatus, type PieceTrackStatus,
} from '../src/modules/production/taskRules'
// Web helpers (pure; their imports are type-only)
import {
  SELECTABLE as WEB_SELECTABLE, STARTABLE as WEB_STARTABLE, parsePieceRange, compactNos, clock,
} from '../../web/src/components/shopfloor/task/taskUi'
import { FIRST_OFF_CLEARED as WEB_FIRST_OFF_CLEARED } from '../../web/src/types/production'
import { noteServerTime, serverNow } from '../../web/src/lib/serverClock'

const ALL_STATES: TaskPieceState[] = ['READY', 'WAITING', 'REJECTED_EARLIER', 'IN_PROCESS', 'OK', 'REJECTED', 'REWORK', 'AT_VENDOR']
const OP_STATUSES: PieceOpStatus[] = ['QUEUED', 'IN_PROCESS', 'OK', 'REJECTED', 'REWORK', 'AT_VENDOR']
const PIECE_STATUSES: PieceTrackStatus[] = ['IN_PROCESS', 'OK', 'REJECTED', 'REWORK', 'SCRAPPED']

describe('taskRules — piece state machine', () => {
  test('classifyPiece is total and only returns known states', () => {
    for (const opStatus of OP_STATUSES) {
      for (const pieceStatus of PIECE_STATUSES) {
        for (const prevStatus of [null, ...OP_STATUSES]) {
          for (const hasPrev of [true, false]) {
            const s = classifyPiece({ opStatus, pieceStatus, prevStatus, hasPrev })
            expect(ALL_STATES).toContain(s)
          }
        }
      }
    }
  })

  test('a non-QUEUED op status wins over a dead piece (own result here is shown, not REJECTED_EARLIER)', () => {
    expect(classifyPiece({ opStatus: 'IN_PROCESS', pieceStatus: 'REJECTED', prevStatus: 'OK', hasPrev: true })).toBe('IN_PROCESS')
    expect(classifyPiece({ opStatus: 'OK', pieceStatus: 'SCRAPPED', prevStatus: 'OK', hasPrev: true })).toBe('OK')
  })

  test('first operation ignores prevStatus entirely', () => {
    expect(classifyPiece({ opStatus: 'QUEUED', pieceStatus: 'IN_PROCESS', prevStatus: 'REJECTED', hasPrev: false })).toBe('READY')
    expect(classifyPiece({ opStatus: 'QUEUED', pieceStatus: 'REWORK', prevStatus: null, hasPrev: false })).toBe('READY')
  })

  test('only OK at the previous operation makes a piece READY (AT_VENDOR / REWORK / REJECTED there = WAITING)', () => {
    for (const prev of ['QUEUED', 'IN_PROCESS', 'REWORK', 'AT_VENDOR'] as PieceOpStatus[]) {
      expect(classifyPiece({ opStatus: 'QUEUED', pieceStatus: 'IN_PROCESS', prevStatus: prev, hasPrev: true })).toBe('WAITING')
    }
  })

  test('every state is either open work, busy work, or finished — completeTask can always decide', () => {
    const finished: TaskPieceState[] = ['OK', 'REJECTED', 'REJECTED_EARLIER']
    for (const s of ALL_STATES) {
      const buckets = [OPEN_STATES.includes(s), BUSY_STATES.includes(s), finished.includes(s)].filter(Boolean).length
      expect(buckets).toBe(1)
    }
  })

  test('action state sets are consistent', () => {
    for (const s of STARTABLE) expect(COMPLETABLE).toContain(s)          // what can start can be completed
    for (const s of MOVABLE) expect(BUSY_STATES).not.toContain(s)         // never move work in progress
    expect(MOVABLE).not.toContain('REWORK')                               // rework stays with its task
    for (const s of FIRST_OFF_REUSABLE) expect(FIRST_OFF_CLEARED).toContain(s)
    expect(TERMINAL_TASK).toEqual(['DONE', 'CANCELLED'])
  })

  test('initialFirstOff: the QC gate is off — no operation type starts with a first-off to wait for', () => {
    expect(initialFirstOff({ isExternal: false, operationType: '' })).toBe('NOT_REQUIRED')
    expect(initialFirstOff({ isExternal: false, operationType: 'inspection' })).toBe('NOT_REQUIRED')
  })
})

describe('taskRules — work order status', () => {
  test('all pieces rejected completes a released work order', () => {
    expect(nextWoStatus('RELEASED', { totalPieces: 5, openPieces: 0, anyStarted: true })).toBe('COMPLETED')
  })

  test('COMPLETED never moves back even if open pieces appear again (e.g. a lot added in a race) — stuck state', () => {
    // Documents current behaviour: a COMPLETED work order with open pieces stays COMPLETED and every task action
    // is then refused ("is completed"). createLot() checks the status without the WO lock (pieceTracking.service.ts:51-54).
    expect(nextWoStatus('COMPLETED', { totalPieces: 15, openPieces: 5, anyStarted: true })).toBe('COMPLETED')
  })

  test('IN_PROGRESS stays IN_PROGRESS while pieces are open', () => {
    expect(nextWoStatus('IN_PROGRESS', { totalPieces: 5, openPieces: 1, anyStarted: true })).toBe('IN_PROGRESS')
    expect(nextWoStatus('IN_PROGRESS', { totalPieces: 5, openPieces: 1, anyStarted: false })).toBe('IN_PROGRESS')
  })

  test('counts: planned is the sum of every counted state', () => {
    const c = emptyCounts()
    for (const s of ALL_STATES) addToCounts(c, s, 2)
    const { planned, ...rest } = c
    expect(planned).toBe(Object.values(rest).reduce((a, b) => a + b, 0))
    expect(planned).toBe(14) // 7 counted states × 2 (REJECTED_EARLIER skipped)
  })
})

describe('API ↔ web parity', () => {
  test('web selectable pieces = API completable pieces', () => {
    expect([...WEB_SELECTABLE].sort()).toEqual([...COMPLETABLE].sort())
  })
  test('web startable = API startable', () => {
    expect([...WEB_STARTABLE].sort()).toEqual([...STARTABLE].sort())
  })
  test('web first-off cleared = API first-off cleared', () => {
    expect([...WEB_FIRST_OFF_CLEARED].sort()).toEqual([...FIRST_OFF_CLEARED].sort())
  })
})

describe('web piece range / clock helpers', () => {
  test('parsePieceRange', () => {
    expect(parsePieceRange('1-5, 3, 10')).toEqual([1, 2, 3, 4, 5, 10])
    expect(parsePieceRange('5 - 1')).toEqual([1, 2, 3, 4, 5])
    expect(parsePieceRange('1–3;7')).toEqual([1, 2, 3, 7])
    expect(parsePieceRange('abc')).toBeNull()
    expect(parsePieceRange('-5')).toBeNull()
    expect(parsePieceRange('')).toBeNull()
    expect(parsePieceRange('1-20000')).toBeNull()
  })
  test('compactNos', () => {
    expect(compactNos([5, 3, 4, 9, 9])).toBe('3–5, 9')
    expect(compactNos([1, 3, 5], 2)).toBe('1, 3 …')
  })
  test('clock never shows negative time', () => {
    expect(clock(-12)).toBe('00:00')
    expect(clock(3725)).toBe('1:02:05')
  })
})

describe('web server clock (clientAt of timer taps)', () => {
  // serverClock keeps module state; the tests run in order and build on each other.
  const TRUE_OFFSET = 1_000_000 // server is 1000 s ahead of this device
  const offsetNow = () => serverNow() - Date.now()

  test('a fast answer sets the offset (error = return trip only)', () => {
    // sent at 0, server stamped at device-time 40 (+offset), received at 50
    noteServerTime(40 + TRUE_OFFSET, 0, 50)
    expect(Math.abs(offsetNow() - TRUE_OFFSET)).toBeLessThanOrEqual(10)
  })

  test('negative round trips are ignored', () => {
    noteServerTime(999 + TRUE_OFFSET * 5, 100, 50)
    expect(Math.abs(offsetNow() - TRUE_OFFSET)).toBeLessThanOrEqual(10)
  })

  test('a slower answer within 5 min does not replace a better estimate', () => {
    noteServerTime(1_000 + TRUE_OFFSET, 0, 9_000) // 9 s round trip, stamped 8 s before it arrived
    expect(Math.abs(offsetNow() - TRUE_OFFSET)).toBeLessThanOrEqual(10)
  })

  // BUG (low): after KEEP_MS (5 min) ANY answer replaces the estimate, however slow. X-Server-Time is stamped at
  // writeHead, before the body is downloaded — a big answer (5000-piece task detail) on weak Wi-Fi arrives seconds
  // later, so the offset (and every clientAt / running clock) is off by the download time.
  test('after 5 minutes a very slow answer must not degrade a good estimate', () => {
    const later = 400_000 // device ms, > 5 min after the first estimate (at 50)
    // Answer stamped by the server at device-time `later`, body arrives 8 s later (rtt 9 s)
    noteServerTime(later + TRUE_OFFSET, later - 1_000, later + 8_000)
    expect(Math.abs(offsetNow() - TRUE_OFFSET)).toBeLessThanOrEqual(1_000)
  })
})

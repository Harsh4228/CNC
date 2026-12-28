// Run (from apps/api, with the CI settings of CONSTITUTION 13.1): bun test tests/pieceDecision.test.ts
// Quality's decision about a piece: which operations change for OK / rework / reject (no database).
import { describe, expect, test } from 'bun:test'
import {
  lastReached, decisionBlock, planReject, planSendBack, planAcceptRework, needsReason, ngDirection, suggestion, finishedGoodsBlock,
  type PieceOp,
} from '../src/modules/quality/pieceDecisionRules'

const op = (id: string, sequence: number, status: PieceOp['status'], isExternal = false): PieceOp => ({ jobCardId: id, sequence, status, isExternal })
// Turning (10) → milling (20) → heat treatment, outsourced (30) → grinding (40) → final inspection (50)
const done = [op('turn', 10, 'OK'), op('mill', 20, 'OK'), op('ht', 30, 'OK', true), op('grind', 40, 'OK'), op('insp', 50, 'IN_PROCESS')]

describe('where a piece has got to', () => {
  test('the furthest operation that is not QUEUED, whatever order the rows come in', () => {
    expect(lastReached([done[3], done[0], done[4], done[1], done[2]])?.jobCardId).toBe('insp')
    expect(lastReached([op('a', 10, 'OK'), op('b', 20, 'QUEUED')])?.jobCardId).toBe('a')
    expect(lastReached([op('a', 10, 'QUEUED')])).toBeNull()
  })
})

describe('who can be decided on', () => {
  test('only pieces still in the shop', () => {
    expect(decisionBlock('REJECT', 'OK')).toBeNull()
    expect(decisionBlock('REWORK', 'IN_PROCESS')).toBeNull()
    expect(decisionBlock('ACCEPT', 'REWORK')).toBeNull()
    expect(decisionBlock('REJECT', 'REWORK')).toBeNull() // rework that fails: reject it
    expect(decisionBlock('REJECT', 'REJECTED')).toContain('already rejected')
    expect(decisionBlock('REWORK', 'REJECTED')).toContain('rejected')
    expect(decisionBlock('ACCEPT', 'SCRAPPED')).toContain('scrapped')
    expect(decisionBlock('REJECT', 'RETURNED')).toContain('customer')
    expect(decisionBlock('REWORK', 'REWORK')).toContain('already in rework')
  })
})

describe('reject', () => {
  test('stops the piece at the operation it had reached; a booked-OK operation is taken back', () => {
    expect(planReject(done)).toEqual([{ jobCardId: 'insp', to: 'REJECTED', wasOk: false }])
    expect(planReject([op('a', 10, 'OK'), op('b', 20, 'OK'), op('c', 30, 'QUEUED')])).toEqual([{ jobCardId: 'b', to: 'REJECTED', wasOk: true }])
  })
  test('a piece that has not started anywhere cannot be rejected', () => {
    expect(() => planReject([op('a', 10, 'QUEUED')])).toThrow('not been through any operation')
  })
})

describe('send back for rework', () => {
  test('the chosen operation is redone and every later one that was started goes back to the queue', () => {
    const c = planSendBack(done, 'mill')
    expect(c).toEqual([
      { jobCardId: 'mill', to: 'REWORK', wasOk: true },
      { jobCardId: 'ht', to: 'QUEUED', wasOk: true },
      { jobCardId: 'grind', to: 'QUEUED', wasOk: true },
      { jobCardId: 'insp', to: 'QUEUED', wasOk: false },
    ])
  })
  test('back to the operation it is at now', () => {
    expect(planSendBack(done, 'insp')).toEqual([{ jobCardId: 'insp', to: 'REWORK', wasOk: false }])
  })
  test('operations the piece never reached stay as they are', () => {
    const early = [op('a', 10, 'OK'), op('b', 20, 'IN_PROCESS'), op('c', 30, 'QUEUED')]
    expect(planSendBack(early, 'a').map((x) => x.jobCardId)).toEqual(['a', 'b'])
  })
  test('refused: an outsourced operation, one not reached yet, one not on the route, a piece out at a vendor', () => {
    expect(() => planSendBack(done, 'ht')).toThrow('outsourced')
    expect(() => planSendBack([op('a', 10, 'OK'), op('b', 20, 'QUEUED')], 'b')).toThrow('not reached')
    expect(() => planSendBack(done, 'nope')).toThrow('not on this batch')
    expect(() => planSendBack([op('a', 10, 'OK'), op('v', 20, 'AT_VENDOR', true), op('b', 30, 'QUEUED')], 'a')).toThrow('vendor')
    expect(() => planSendBack([op('a', 10, 'QUEUED')], 'a')).toThrow()
  })
})

describe('accept a piece the operator sent to rework (use as is)', () => {
  test('the operation it waits at is taken as OK', () => {
    expect(planAcceptRework([op('a', 10, 'OK'), op('b', 20, 'REWORK'), op('c', 30, 'QUEUED')])).toEqual([{ jobCardId: 'b', to: 'OK', wasOk: false }])
    expect(() => planAcceptRework(done)).toThrow('not waiting for rework')
  })
})

describe('reasons, readings and the suggestion', () => {
  test('a rejection and a rework always need a reason; an acceptance only for a concession', () => {
    expect(needsReason('REJECT', 0, 'OK')).toBe(true)
    expect(needsReason('REWORK', 0, 'OK')).toBe(true)
    expect(needsReason('ACCEPT', 0, 'OK')).toBe(false)
    expect(needsReason('ACCEPT', 2, 'OK')).toBe(true) // a reading is out of limits
    expect(needsReason('ACCEPT', 0, 'REWORK')).toBe(true) // the operator sent it to rework
  })
  test('which way a reading is out', () => {
    expect(ngDirection(25.06, 24.98, 25.02)).toBe('OVER')
    expect(ngDirection(24.9, 24.98, 25.02)).toBe('UNDER')
    expect(ngDirection(25, 24.98, 25.02)).toBeNull()
    expect(ngDirection(30, 10, null)).toBeNull() // only a minimum
    expect(ngDirection(5, 10, null)).toBe('UNDER')
    expect(ngDirection(null, 1, 2)).toBeNull()
  })
  test('the readings suggest, the person decides', () => {
    expect(suggestion({ ok: 12, ng: 0 })).toBe('ACCEPT')
    expect(suggestion({ ok: 11, ng: 1 })).toBe('REJECT')
    expect(suggestion({ ok: 0, ng: 0 })).toBeNull()
  })
})

describe('pieces already moved to finished goods', () => {
  test('all can stay; taking one back is fine while the stock moved is not more than what is left', () => {
    expect(finishedGoodsBlock(0, 10, 3)).toBeNull()
    expect(finishedGoodsBlock(7, 10, 3)).toBeNull() // 10 OK, 7 moved, 3 taken back → 7 stay
    expect(finishedGoodsBlock(8, 10, 3)).toContain('already in finished goods')
    expect(finishedGoodsBlock(10, 10, 0)).toBeNull() // nothing taken back
  })
})

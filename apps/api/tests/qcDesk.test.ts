// Run (from apps/api, with the CI settings of CONSTITUTION 13.1): bun test tests/qcDesk.test.ts
// Quality → Production Check: what quality may do to a piece at one setup (no database).
import { describe, expect, test } from 'bun:test'
import type { PieceOp } from '../src/modules/quality/pieceDecisionRules'
import { changeBlock, planSetOk, planReworkOne, targetFor, planRejectAt, planMoveTo, derivePieceStatus } from '../src/modules/quality/qcDeskRules'

const op = (id: string, sequence: number, status: PieceOp['status'], isExternal = false): PieceOp => ({ jobCardId: id, sequence, status, isExternal })
// Turning (10) → milling (20) → heat treatment, outsourced (30) → grinding (40)
const route = (...s: PieceOp['status'][]) => [op('turn', 10, s[0]), op('mill', 20, s[1]), op('ht', 30, s[2], true), op('grind', 40, s[3])]

describe('what can be done to a piece in this state', () => {
  test('returned and scrapped pieces are left alone', () => {
    for (const a of ['OK', 'REWORK', 'REJECT', 'MOVE'] as const) {
      expect(changeBlock(a, 'RETURNED')).toContain('customer')
      expect(changeBlock(a, 'SCRAPPED')).toContain('scrapped')
    }
  })
  test('a rejected piece can be taken back (OK) or sent for rework, not rejected again or moved on', () => {
    expect(changeBlock('OK', 'REJECTED')).toBeNull()
    expect(changeBlock('REWORK', 'REJECTED')).toBeNull()
    expect(changeBlock('REJECT', 'REJECTED')).toContain('already rejected')
    expect(changeBlock('MOVE', 'REJECTED')).toContain('rejected')
  })
  test('a piece already in rework is not sent for rework again', () => {
    expect(changeBlock('REWORK', 'REWORK')).toContain('already in rework')
    expect(changeBlock('OK', 'REWORK')).toBeNull()
    expect(changeBlock('REJECT', 'REWORK')).toBeNull()
  })
})

describe('OK at a setup', () => {
  test('a rejection is taken back and says so', () => {
    expect(planSetOk(route('OK', 'REJECTED', 'QUEUED', 'QUEUED'), 'mill')).toEqual([{ jobCardId: 'mill', to: 'OK', wasOk: false, wasRejected: true }])
  })
  test('a setup in rework or in process is accepted as done', () => {
    expect(planSetOk(route('OK', 'REWORK', 'QUEUED', 'QUEUED'), 'mill')).toEqual([{ jobCardId: 'mill', to: 'OK', wasOk: false }])
    expect(planSetOk(route('OK', 'IN_PROCESS', 'QUEUED', 'QUEUED'), 'mill')).toHaveLength(1)
  })
  test('refused when the piece has not been there, is already OK there, or is out at a vendor', () => {
    expect(() => planSetOk(route('OK', 'QUEUED', 'QUEUED', 'QUEUED'), 'ht')).toThrow('outside')
    expect(() => planSetOk(route('OK', 'REJECTED', 'QUEUED', 'QUEUED'), 'grind')).toThrow('earlier setup')
    expect(() => planSetOk(route('OK', 'OK', 'QUEUED', 'QUEUED'), 'mill')).toThrow('already OK')
    expect(() => planSetOk(route('OK', 'OK', 'AT_VENDOR', 'QUEUED'), 'ht')).toThrow('vendor')
    expect(() => planSetOk(route('OK', 'OK', 'QUEUED', 'QUEUED'), 'nope')).toThrow('no such setup')
  })
})

describe('reject at a setup', () => {
  test('the piece stops there and the setups after it that it had been through are taken back', () => {
    const c = planRejectAt([op('turn', 10, 'OK'), op('mill', 20, 'OK'), op('grind', 40, 'IN_PROCESS')], 'turn')
    expect(c).toEqual([
      { jobCardId: 'turn', to: 'REJECTED', wasOk: true },
      { jobCardId: 'mill', to: 'QUEUED', wasOk: true },
      { jobCardId: 'grind', to: 'QUEUED', wasOk: false },
    ])
  })
  test('rejecting at the furthest setup changes only that one', () => {
    expect(planRejectAt(route('OK', 'IN_PROCESS', 'QUEUED', 'QUEUED'), 'mill')).toEqual([{ jobCardId: 'mill', to: 'REJECTED', wasOk: false }])
  })
  test('refused at a setup it has not reached, or has already been rejected at', () => {
    expect(() => planRejectAt(route('OK', 'QUEUED', 'QUEUED', 'QUEUED'), 'mill')).toThrow('not reached')
    expect(() => planRejectAt(route('OK', 'REJECTED', 'QUEUED', 'QUEUED'), 'mill')).toThrow('already rejected')
  })
})

describe('move to a setup', () => {
  test('back: redo from there, later setups go back to the queue', () => {
    const m = planMoveTo(route('OK', 'OK', 'OK', 'IN_PROCESS'), 'turn')
    expect(m.direction).toBe('BACK')
    expect(m.changes[0]).toEqual({ jobCardId: 'turn', to: 'REWORK', wasOk: true })
    expect(m.changes.map((c) => c.to)).toEqual(['REWORK', 'QUEUED', 'QUEUED', 'QUEUED'])
  })
  test('forward: the setups before it that are not OK are taken as OK by quality', () => {
    const m = planMoveTo([op('turn', 10, 'OK'), op('mill', 20, 'QUEUED'), op('grind', 40, 'QUEUED'), op('insp', 50, 'QUEUED')], 'insp')
    expect(m.direction).toBe('FORWARD')
    expect(m.changes).toEqual([{ jobCardId: 'mill', to: 'OK', wasOk: false }, { jobCardId: 'grind', to: 'OK', wasOk: false }])
  })
  test('a piece that has not started can be brought to a later setup', () => {
    const m = planMoveTo([op('turn', 10, 'QUEUED'), op('mill', 20, 'QUEUED'), op('grind', 40, 'QUEUED')], 'grind')
    expect(m.direction).toBe('FORWARD')
    expect(m.changes.map((c) => c.jobCardId)).toEqual(['turn', 'mill'])
  })
  test('an outside process is never skipped, and a piece already waiting there is not moved', () => {
    expect(() => planMoveTo(route('OK', 'OK', 'QUEUED', 'QUEUED'), 'grind')).toThrow('outside process')
    expect(() => planMoveTo(route('OK', 'OK', 'OK', 'QUEUED'), 'grind')).toThrow('already waiting')
  })
})

describe('the piece status after the changes', () => {
  const ops = route('OK', 'OK', 'OK', 'OK')
  test('any rejected setup rejects the piece; any rework setup puts it in rework', () => {
    expect(derivePieceStatus(ops, [{ jobCardId: 'mill', to: 'REJECTED', wasOk: true }], 'grind')).toBe('REJECTED')
    expect(derivePieceStatus(ops, [{ jobCardId: 'mill', to: 'REWORK', wasOk: true }, { jobCardId: 'ht', to: 'QUEUED', wasOk: true }], 'grind')).toBe('REWORK')
  })
  test('taking a rejection back leaves it finished at the last setup, in process before it', () => {
    const atLast = [op('turn', 10, 'OK'), op('grind', 40, 'REJECTED')]
    expect(derivePieceStatus(atLast, [{ jobCardId: 'grind', to: 'OK', wasOk: false, wasRejected: true }], 'grind')).toBe('OK')
    const early = [op('turn', 10, 'REJECTED'), op('grind', 40, 'QUEUED')]
    expect(derivePieceStatus(early, [{ jobCardId: 'turn', to: 'OK', wasOk: false, wasRejected: true }], 'grind')).toBe('IN_PROCESS')
  })
})

// ── Stock Check: the pieces of a stock lot ─────────────────────────────────────
import { serialOf, pieceCountOf, trackBlock, rejectBlock, restoreBlock, settledBlock, summaryOf, LOT_PIECE_LIMIT } from '../src/modules/quality/qcDeskLotRules'

describe('pieces of a stock lot', () => {
  test('numbered with the lot number', () => {
    expect(serialOf('IL-26-00012', 7)).toBe('IL-26-00012-007')
    expect(serialOf('IL-26-00012', 1234)).toBe('IL-26-00012-1234')
  })
  test('a lot is made of what is accepted now plus what was rejected from it since', () => {
    expect(pieceCountOf(48, 2)).toBe(50)
    expect(pieceCountOf(50, 0)).toBe(50)
    expect(pieceCountOf(50, -3)).toBe(50)
  })
  test('only lots counted in pieces, with at least one piece and not too many', () => {
    expect(trackBlock('PCS', 50)).toBeNull()
    expect(trackBlock('nos', 1)).toBeNull()
    expect(trackBlock('KG', 50)).toContain('KG')
    expect(trackBlock('PCS', 0)).toContain('no accepted')
    expect(trackBlock('PCS', LOT_PIECE_LIMIT + 1)).toContain('not shown piece by piece')
  })
  test('a piece is rejected once and put back only when it is rejected', () => {
    expect(rejectBlock('OK')).toBeNull()
    expect(rejectBlock('REJECTED')).toContain('already rejected')
    expect(restoreBlock('REJECTED')).toBeNull()
    expect(restoreBlock('OK')).toContain('not rejected')
  })
  test('pieces already sent back or kept as scrap cannot be put back', () => {
    expect(settledBlock(2, 2)).toBeNull()
    expect(settledBlock(2, 1)).toBeNull()
    expect(settledBlock(1, 2)).toContain('Only 1 rejected piece is')
    expect(settledBlock(0, 1)).toContain('Only 0 rejected pieces are')
    expect(settledBlock(-1, 1)).toContain('Only 0')
  })
  test('the summary of readings: any NG is NG, judged and none NG is OK, nothing judged is none', () => {
    expect(summaryOf(['OK', 'NG', null])).toBe('NG')
    expect(summaryOf(['OK', null])).toBe('OK')
    expect(summaryOf([null])).toBeNull()
    expect(summaryOf([])).toBeNull()
  })
})

describe('stock piece rework', () => {
  test('rework only from OK, back to OK only from rework, a rework piece can still be rejected', async () => {
    const r = await import('../src/modules/quality/qcDeskLotRules')
    expect(r.reworkBlock('OK')).toBeNull()
    expect(r.reworkBlock('REWORK')).toContain('already')
    expect(r.reworkBlock('REJECTED')).toContain('put it back')
    expect(r.reworkDoneBlock('REWORK')).toBeNull()
    expect(r.reworkDoneBlock('OK')).toContain('not marked')
    expect(r.rejectBlock('REWORK')).toBeNull()
  })
})

describe('rework this setup only', () => {
  test('only that setup goes to rework; later setups keep their result', () => {
    expect(planReworkOne(route('OK', 'OK', 'OK', 'OK'), 'turn')).toEqual([{ jobCardId: 'turn', to: 'REWORK', wasOk: true }])
  })
  test('a rejected setup is taken back into rework', () => {
    expect(planReworkOne(route('OK', 'REJECTED', 'QUEUED', 'QUEUED'), 'mill')).toEqual([{ jobCardId: 'mill', to: 'REWORK', wasOk: false, wasRejected: true }])
  })
  test('not a waiting, outside, vendor or already-rework setup', () => {
    expect(() => planReworkOne(route('OK', 'QUEUED', 'QUEUED', 'QUEUED'), 'mill')).toThrow('not reached')
    expect(() => planReworkOne(route('OK', 'OK', 'OK', 'QUEUED'), 'ht')).toThrow('outside')
    expect(() => planReworkOne(route('OK', 'REWORK', 'QUEUED', 'QUEUED'), 'mill')).toThrow('already in rework')
  })
  test('a piece already in rework cannot be sent again', () => {
    expect(changeBlock('REWORK_ONE', 'REWORK')).toContain('already in rework')
    expect(changeBlock('REWORK_ONE', 'REJECTED')).toBeNull()
  })
})

describe('OK at a setup the piece never ran', () => {
  test('that setup and the earlier ones not OK yet are taken as OK', () => {
    expect(planSetOk(route('OK', 'QUEUED', 'QUEUED', 'QUEUED'), 'mill')).toEqual([{ jobCardId: 'mill', to: 'OK', wasOk: false }])
    expect(planSetOk(route('IN_PROCESS', 'QUEUED', 'QUEUED', 'QUEUED'), 'mill').map((c) => c.jobCardId)).toEqual(['turn', 'mill'])
  })
  test('an outside setup before it is never skipped', () => {
    expect(() => planSetOk(route('OK', 'OK', 'QUEUED', 'QUEUED'), 'grind')).toThrow('outside')
  })
})

describe('reject and rework at a setup the piece has not reached', () => {
  test('they apply at the setup the piece is at now', () => {
    expect(targetFor('REJECT', route('OK', 'IN_PROCESS', 'QUEUED', 'QUEUED'), 'grind')).toEqual({ jobCardId: 'mill', moved: true })
    expect(targetFor('REWORK', route('OK', 'OK', 'QUEUED', 'QUEUED'), 'grind')).toEqual({ jobCardId: 'mill', moved: true })
    expect(targetFor('REWORK_ONE', route('OK', 'IN_PROCESS', 'QUEUED', 'QUEUED'), 'grind')).toEqual({ jobCardId: 'mill', moved: true })
  })
  test('a setup the piece has reached is used as picked; OK and move keep their own rule', () => {
    expect(targetFor('REJECT', route('OK', 'IN_PROCESS', 'QUEUED', 'QUEUED'), 'turn')).toEqual({ jobCardId: 'turn', moved: false })
    expect(targetFor('OK', route('OK', 'QUEUED', 'QUEUED', 'QUEUED'), 'mill')).toEqual({ jobCardId: 'mill', moved: false })
  })
  test('a piece that has not started can be rejected at the first setup, not reworked', () => {
    expect(targetFor('REJECT', route('QUEUED', 'QUEUED', 'QUEUED', 'QUEUED'), 'mill')).toEqual({ jobCardId: 'turn', moved: true })
    expect(planRejectAt(route('QUEUED', 'QUEUED', 'QUEUED', 'QUEUED'), 'turn')).toEqual([{ jobCardId: 'turn', to: 'REJECTED', wasOk: false }])
    expect(() => targetFor('REWORK', route('QUEUED', 'QUEUED', 'QUEUED', 'QUEUED'), 'mill')).toThrow('not started')
  })
})

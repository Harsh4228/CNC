// Run: bun test   (from apps/api) — trial batch ("first 5 pieces") rules of production tasks (no database)
import { test, expect } from 'bun:test'
import {
  trialQtyFor, pickTrialPieces, trialView, pieceLockReason, trialMessage, isCleared, DEFAULT_TRIAL_QTY, MAX_TRIAL_QTY, type TrialPiece,
} from '../src/modules/production/trialBatch'

const piece = (n: number, state: TrialPiece['state'] = 'READY'): TrialPiece => ({ pieceId: `p${n}`, pieceNo: n, state })
const lot = (n: number, states: Record<number, TrialPiece['state']> = {}) => Array.from({ length: n }, (_, i) => piece(i + 1, states[i + 1] ?? 'READY'))
const made = (...nos: number[]) => Object.fromEntries(nos.map(n => [n, 'IN_PROCESS' as const]))

test('trial size: the step wins over the shop default, which wins over 5', () => {
  expect(trialQtyFor({ stepQty: 3, shopQty: 8, noSetup: false, pieces: 100 })).toBe(3)
  expect(trialQtyFor({ stepQty: null, shopQty: 8, noSetup: false, pieces: 100 })).toBe(8)
  expect(trialQtyFor({ stepQty: null, shopQty: null, noSetup: false, pieces: 100 })).toBe(DEFAULT_TRIAL_QTY)
  expect(trialQtyFor({ stepQty: undefined, shopQty: undefined, noSetup: false, pieces: 100 })).toBe(5)
})

test('0 on the step means no trial, even when the shop default is set', () => {
  expect(trialQtyFor({ stepQty: 0, shopQty: 5, noSetup: false, pieces: 100 })).toBe(0)
})

test('steps without a machine setup have no trial', () => {
  expect(trialQtyFor({ stepQty: 5, shopQty: 5, noSetup: true, pieces: 100 })).toBe(0)
})

test('the trial is never bigger than the task, never negative, never absurd', () => {
  expect(trialQtyFor({ stepQty: 5, shopQty: null, noSetup: false, pieces: 3 })).toBe(3)
  expect(trialQtyFor({ stepQty: 5, shopQty: null, noSetup: false, pieces: 0 })).toBe(0)
  expect(trialQtyFor({ stepQty: -2, shopQty: null, noSetup: false, pieces: 10 })).toBe(0)
  expect(trialQtyFor({ stepQty: 500, shopQty: null, noSetup: false, pieces: 1000 })).toBe(MAX_TRIAL_QTY)
  expect(trialQtyFor({ stepQty: 2.9, shopQty: null, noSetup: false, pieces: 10 })).toBe(2)
})

test('the trial pieces are the lowest numbers that are still alive', () => {
  expect(pickTrialPieces(lot(100), 5).map(p => p.pieceNo)).toEqual([1, 2, 3, 4, 5])
  expect(pickTrialPieces(lot(100, { 2: 'REJECTED' }), 5).map(p => p.pieceNo)).toEqual([1, 3, 4, 5, 6])
  expect(pickTrialPieces(lot(100, { 1: 'REJECTED_EARLIER', 3: 'REJECTED' }), 5).map(p => p.pieceNo)).toEqual([2, 4, 5, 6, 7])
  expect(pickTrialPieces(lot(100), 0)).toEqual([])
})

test('the order of the list does not change which pieces are the trial', () => {
  expect(pickTrialPieces([...lot(20)].reverse(), 5).map(p => p.pieceNo)).toEqual([1, 2, 3, 4, 5])
})

test('a lot with fewer pieces than the trial uses all of them', () => {
  expect(pickTrialPieces(lot(3), 5).map(p => p.pieceNo)).toEqual([1, 2, 3])
})

test('no trial batch (trial size 0, as on tasks made before this feature): nothing is locked', () => {
  const v = trialView({ qty: 0, firstOff: 'PENDING', pieces: lot(100) })
  expect(v).toMatchObject({ status: 'NOT_REQUIRED', lockedCount: 0, qty: 0, canSend: false })
  expect(pieceLockReason({ trial: v, pieceId: 'p50' })).toBeNull()
  expect(trialView({ qty: 5, firstOff: 'NOT_REQUIRED', pieces: lot(100) }).status).toBe('NOT_REQUIRED')
})

test('stage: making the trial pieces → ready to send once every one is started', () => {
  const making = trialView({ qty: 5, firstOff: 'PENDING', pieces: lot(100, made(1, 2, 3)) })
  expect(making).toMatchObject({ status: 'IN_TRIAL', qty: 5, made: 3, lockedCount: 95, canSend: false })
  const ready = trialView({ qty: 5, firstOff: 'PENDING', pieces: lot(100, made(1, 2, 3, 4, 5)) })
  expect(ready).toMatchObject({ status: 'READY_TO_SEND', made: 5, lockedCount: 95, canSend: true })
  expect(ready.pieceIds).toEqual(['p1', 'p2', 'p3', 'p4', 'p5'])
})

test('stage: a rejected trial piece is replaced; the trial is ready only when the replacement is made', () => {
  const states = { ...made(1, 3, 4, 5), 2: 'REJECTED' } as Record<number, TrialPiece['state']>
  const v = trialView({ qty: 5, firstOff: 'PENDING', pieces: lot(100, states) })
  expect(v.status).toBe('IN_TRIAL')
  expect(v.pieceIds).toEqual(['p1', 'p3', 'p4', 'p5', 'p6'])
  expect(v.made).toBe(4)
  expect(trialView({ qty: 5, firstOff: 'PENDING', pieces: lot(100, { ...states, 6: 'IN_PROCESS' }) }).status).toBe('READY_TO_SEND')
})

test('stage: requested, rejected, approved', () => {
  const all = lot(100, made(1, 2, 3, 4, 5))
  expect(trialView({ qty: 5, firstOff: 'REQUESTED', pieces: all })).toMatchObject({ status: 'WAITING', canSend: false })
  const rejected = trialView({ qty: 5, firstOff: 'REJECTED', pieces: all })
  expect(rejected.status).toBe('REJECTED')
  expect(rejected.canSend).toBe(true)   // the setup was corrected and the trial pieces made again → send again
  const approved = trialView({ qty: 5, firstOff: 'APPROVED', pieces: all })
  expect(approved).toMatchObject({ status: 'APPROVED', lockedCount: 0, canSend: false })
  for (const f of ['OVERRIDDEN', 'REUSED'] as const) expect(trialView({ qty: 5, firstOff: f, pieces: all }).status).toBe('APPROVED')
})

test('stage: a rejected setting with trial pieces sent back to rework needs them made again before it can be sent', () => {
  // QC rejected; the operator reworked piece 2, which is no longer "made" until restarted
  const v = trialView({ qty: 5, firstOff: 'REJECTED', pieces: lot(100, { ...made(1, 3, 4, 5), 2: 'REWORK' }) })
  expect(v.status).toBe('REJECTED')
  expect(v.canSend).toBe(false)
  expect(trialView({ qty: 5, firstOff: 'REJECTED', pieces: lot(100, made(1, 2, 3, 4, 5)) }).canSend).toBe(true)
})

test('locked pieces: only the trial pieces can be worked on until the approval', () => {
  for (const firstOff of ['PENDING', 'REQUESTED', 'REJECTED'] as const) {
    const t = trialView({ qty: 5, firstOff, pieces: lot(100) })
    expect(pieceLockReason({ trial: t, pieceId: 'p3' })).toBeNull()
    expect(pieceLockReason({ trial: t, pieceId: 'p6' })).not.toBeNull()
    expect(pieceLockReason({ trial: t, pieceId: 'p100' })).not.toBeNull()
  }
})

test('locked pieces: the reason says what to do', () => {
  const t = (firstOff: 'PENDING' | 'REQUESTED' | 'REJECTED') => trialView({ qty: 5, firstOff, pieces: lot(100) })
  expect(pieceLockReason({ trial: t('PENDING'), pieceId: 'p9' })).toContain('first 5 pieces')
  expect(pieceLockReason({ trial: t('REQUESTED'), pieceId: 'p9' })).toContain('waits for the setting approval')
  expect(pieceLockReason({ trial: t('REJECTED'), pieceId: 'p9' })).toContain('rejected')
})

test('after the approval nothing is locked', () => {
  const t = trialView({ qty: 5, firstOff: 'APPROVED', pieces: lot(100) })
  expect(pieceLockReason({ trial: t, pieceId: 'p99' })).toBeNull()
})

test('a task of exactly the trial size has nothing to lock', () => {
  expect(trialView({ qty: 5, firstOff: 'PENDING', pieces: lot(5) }).lockedCount).toBe(0)
})

test('only READY / REWORK pieces count as locked (waiting ones are not at this operation yet)', () => {
  const t = trialView({ qty: 2, firstOff: 'PENDING', pieces: lot(10, { 5: 'WAITING', 6: 'WAITING', 7: 'REJECTED_EARLIER' }) })
  expect(t.lockedCount).toBe(5)   // pieces 3, 4, 8, 9, 10
})

test('later operations: only the pieces that reached this operation can be the trial; the rest of the lot waits anyway', () => {
  // second operation: pieces 1..3 are done at operation 1 (READY here), the rest are still WAITING
  const t = trialView({ qty: 5, firstOff: 'PENDING', pieces: lot(100, Object.fromEntries(Array.from({ length: 97 }, (_, i) => [i + 4, 'WAITING' as const]))) })
  expect(t.pieceIds).toEqual(['p1', 'p2', 'p3', 'p4', 'p5'])   // 1-3 ready, 4-5 waiting but alive
  expect(t.lockedCount).toBe(0)
  expect(t.canSend).toBe(false)
})

test('one-piece trial behaves like the old first-off', () => {
  const t = trialView({ qty: 1, firstOff: 'PENDING', pieces: lot(100) })
  expect(t.pieceIds).toEqual(['p1'])
  expect(pieceLockReason({ trial: t, pieceId: 'p2' })).not.toBeNull()
  expect(trialMessage(t)).toContain('first 1 piece ')
})

test('isCleared', () => {
  for (const f of ['APPROVED', 'OVERRIDDEN', 'REUSED', 'NOT_REQUIRED'] as const) expect(isCleared(f)).toBe(true)
  for (const f of ['PENDING', 'REQUESTED', 'REJECTED'] as const) expect(isCleared(f)).toBe(false)
})

test('banner texts', () => {
  const t = (firstOff: 'PENDING' | 'REQUESTED' | 'REJECTED' | 'APPROVED', states = {}) => trialView({ qty: 5, firstOff, pieces: lot(20, states) })
  expect(trialMessage(t('PENDING', made(1, 2)))).toContain('2 of 5 made')
  expect(trialMessage(t('PENDING', made(1, 2, 3, 4, 5)))).toContain('Send them for setting approval')
  expect(trialMessage(t('REQUESTED'))).toContain('Waiting for the inspector')
  expect(trialMessage(t('REJECTED'), { rejectedNote: 'bore oversize' })).toContain('bore oversize')
  expect(trialMessage(t('APPROVED'))).toContain('all pieces can be made')
})

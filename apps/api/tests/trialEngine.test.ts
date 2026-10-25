// Run: bun test   (from apps/api) — the piece lock of the trial batch as the task actions apply it (no database)
import { test, expect } from 'bun:test'
import { assertNotLocked, taskTrial } from '../src/modules/production/taskEngine'
import type { Task, TaskPiece } from '../src/modules/production/taskEngine'

const task = (over: Partial<Task> = {}) => ({ id: 't1', taskNo: 'T-26-00001', trialQty: 5, firstOffStatus: 'PENDING', ...over }) as Task
const piece = (n: number, state: TaskPiece['state'] = 'READY') => ({ pieceId: `p${n}`, pieceNo: n, state }) as TaskPiece
const lot = (n: number, states: Record<number, TaskPiece['state']> = {}) => Array.from({ length: n }, (_, i) => piece(i + 1, states[i + 1] ?? 'READY'))
const ids = (...nos: number[]) => nos.map(n => `p${n}`)

test('the first 5 pieces can be started and recorded, the others are refused with the reason', () => {
  const rows = lot(100)
  expect(() => assertNotLocked(task(), rows, ids(1, 2, 3, 4, 5))).not.toThrow()
  expect(() => assertNotLocked(task(), rows, ids(6))).toThrow(/Piece 6 cannot be worked on yet/)
  expect(() => assertNotLocked(task(), rows, ids(3, 7, 8, 40))).toThrow(/Pieces 7, 8, 40 cannot be worked on yet/)
})

test('the refusal says what to do at each stage', () => {
  const rows = lot(100)
  expect(() => assertNotLocked(task(), rows, ids(9))).toThrow(/make the first 5 pieces/)
  expect(() => assertNotLocked(task({ firstOffStatus: 'REQUESTED' }), rows, ids(9))).toThrow(/waits for the setting approval/)
  expect(() => assertNotLocked(task({ firstOffStatus: 'REJECTED' }), rows, ids(9))).toThrow(/rejected/)
})

test('approved: every piece is open', () => {
  for (const firstOffStatus of ['APPROVED', 'OVERRIDDEN', 'REUSED'] as const) {
    expect(() => assertNotLocked(task({ firstOffStatus }), lot(100), ids(6, 50, 100))).not.toThrow()
  }
})

test('a task made before trial batches existed (trial size 0) is never locked', () => {
  expect(() => assertNotLocked(task({ trialQty: 0 }), lot(100), ids(50, 100))).not.toThrow()
  expect(() => assertNotLocked(task({ firstOffStatus: 'NOT_REQUIRED' }), lot(100), ids(50))).not.toThrow()
})

test('a trial piece that was rejected (alone or with a rejected setting) is replaced by the next piece, which then opens', () => {
  const rows = lot(100, { 2: 'REJECTED' })
  expect(() => assertNotLocked(task(), rows, ids(6))).not.toThrow()     // piece 6 is now a trial piece
  expect(() => assertNotLocked(task(), rows, ids(7))).toThrow()
})

test('only the pieces named in the action matter', () => {
  expect(() => assertNotLocked(task(), lot(100), [])).not.toThrow()
})

test('the trial view of a task', () => {
  const t = taskTrial(task(), lot(100, { 1: 'IN_PROCESS', 2: 'IN_PROCESS', 3: 'IN_PROCESS', 4: 'IN_PROCESS', 5: 'IN_PROCESS' }))
  expect(t).toMatchObject({ status: 'READY_TO_SEND', qty: 5, made: 5, lockedCount: 95, canSend: true })
})

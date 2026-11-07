// Run: bun test   (from apps/api) — piece readiness, first-off and work order status rules of production tasks
import { test, expect } from 'bun:test'
import {
  classifyPiece, initialFirstOff, nextWoStatus, addToCounts, emptyCounts, FIRST_OFF_CLEARED, FIRST_OFF_REUSABLE, activityBlock,
  resultBlock, RESULT_FROM,
} from '../src/modules/production/taskRules'

test('piece readiness at a task', () => {
  // First operation: queued = ready
  expect(classifyPiece({ opStatus: 'QUEUED', pieceStatus: 'IN_PROCESS', prevStatus: null, hasPrev: false })).toBe('READY')
  // Later operation: ready once OK at the previous one, else waiting
  expect(classifyPiece({ opStatus: 'QUEUED', pieceStatus: 'IN_PROCESS', prevStatus: 'OK', hasPrev: true })).toBe('READY')
  expect(classifyPiece({ opStatus: 'QUEUED', pieceStatus: 'IN_PROCESS', prevStatus: 'IN_PROCESS', hasPrev: true })).toBe('WAITING')
  expect(classifyPiece({ opStatus: 'QUEUED', pieceStatus: 'REWORK', prevStatus: 'REWORK', hasPrev: true })).toBe('WAITING')
  expect(classifyPiece({ opStatus: 'QUEUED', pieceStatus: 'IN_PROCESS', prevStatus: 'AT_VENDOR', hasPrev: true })).toBe('WAITING')
  expect(classifyPiece({ opStatus: 'QUEUED', pieceStatus: 'IN_PROCESS', prevStatus: null, hasPrev: true })).toBe('WAITING')
  // Rejected elsewhere: ignored here
  expect(classifyPiece({ opStatus: 'QUEUED', pieceStatus: 'REJECTED', prevStatus: 'REJECTED', hasPrev: true })).toBe('REJECTED_EARLIER')
  expect(classifyPiece({ opStatus: 'QUEUED', pieceStatus: 'SCRAPPED', prevStatus: null, hasPrev: false })).toBe('REJECTED_EARLIER')
  // Its own state here otherwise
  for (const s of ['IN_PROCESS', 'OK', 'REJECTED', 'REWORK', 'AT_VENDOR'] as const) {
    expect(classifyPiece({ opStatus: s, pieceStatus: 'IN_PROCESS', prevStatus: 'OK', hasPrev: true })).toBe(s)
  }
})

test('first-off per step: the QC gate is off for the shop — no new task waits for it', () => {
  expect(initialFirstOff({ isExternal: false, operationType: 'MACHINING' })).toBe('NOT_REQUIRED')
  expect(initialFirstOff({ isExternal: false, operationType: null })).toBe('NOT_REQUIRED')
  expect(initialFirstOff({ isExternal: false, operationType: 'MACHINING', workType: 'MACHINE' })).toBe('NOT_REQUIRED')
  expect(initialFirstOff({ isExternal: true, operationType: 'MACHINING' })).toBe('NOT_REQUIRED')
  for (const t of ['INSPECTION', 'QUALITY_CHECK', 'DEBURRING', 'ASSEMBLY']) {
    expect(initialFirstOff({ isExternal: false, operationType: t })).toBe('NOT_REQUIRED')
  }
  expect(FIRST_OFF_CLEARED).not.toContain('REQUESTED')
  expect(FIRST_OFF_CLEARED).not.toContain('REJECTED')
  expect(FIRST_OFF_REUSABLE).not.toContain('NOT_REQUIRED')
})

test('work order status follows its pieces', () => {
  expect(nextWoStatus('RELEASED', { totalPieces: 10, openPieces: 10, anyStarted: false })).toBe('RELEASED')
  expect(nextWoStatus('RELEASED', { totalPieces: 10, openPieces: 10, anyStarted: true })).toBe('IN_PROGRESS')
  expect(nextWoStatus('IN_PROGRESS', { totalPieces: 10, openPieces: 0, anyStarted: true })).toBe('COMPLETED')
  expect(nextWoStatus('ON_HOLD', { totalPieces: 10, openPieces: 0, anyStarted: true })).toBe('ON_HOLD')
  expect(nextWoStatus('CLOSED', { totalPieces: 10, openPieces: 3, anyStarted: true })).toBe('CLOSED')
  expect(nextWoStatus('RELEASED', { totalPieces: 0, openPieces: 0, anyStarted: false })).toBe('RELEASED')
})

test('counts skip pieces rejected earlier', () => {
  const c = emptyCounts()
  addToCounts(c, 'READY', 3)
  addToCounts(c, 'WAITING', 2)
  addToCounts(c, 'OK', 4)
  addToCounts(c, 'REJECTED_EARLIER', 5)
  expect(c).toEqual({ planned: 9, ready: 3, waiting: 2, inProcess: 0, ok: 4, rejected: 0, rework: 0, atVendor: 0 })
})

test('a cycle needs a piece, a setup needs a machine', () => {
  const cycle = { perPiece: true, needsMachine: false, label: 'cycle' }
  const setup = { perPiece: false, needsMachine: true, label: 'setup' }
  const other = { perPiece: false, needsMachine: false, label: 'waiting' }
  expect(activityBlock(cycle, { pieceId: null, machineId: 'm' })).toContain('Select a piece')
  expect(activityBlock(cycle, { pieceId: undefined, machineId: 'm' })).toContain('Select a piece')
  expect(activityBlock(cycle, { pieceId: 'p', machineId: null })).toBeNull()
  expect(activityBlock(setup, { pieceId: null, machineId: null })).toContain('Pick a machine')
  expect(activityBlock(setup, { pieceId: null, machineId: 'm' })).toBeNull()
  // tool change / waiting / other need neither
  expect(activityBlock(other, { pieceId: null, machineId: null })).toBeNull()
})

test('a piece result follows the process order: setup → machine the piece → record it', () => {
  // OK / rework while the setup timer runs: refused
  expect(resultBlock('OK', { runningActivity: 'SETUP', notMachined: [] })).toContain('Setup is still running')
  expect(resultBlock('REWORK', { runningActivity: 'SETUP', notMachined: [] })).toContain('Setup is still running')
  // A piece never machined here cannot be OK — start it on the cycle first
  expect(resultBlock('OK', { runningActivity: null, notMachined: [3] })).toBe('Piece 3 has not been machined yet — tap Cycle (or Start) to machine it first, then record OK.')
  expect(resultBlock('OK', { runningActivity: 'CYCLE', notMachined: [2, 4] })).toContain('Pieces 2, 4 have not been machined')
  // Machined piece on the cycle / unloading: fine
  expect(resultBlock('OK', { runningActivity: 'CYCLE', notMachined: [] })).toBeNull()
  expect(resultBlock('OK', { runningActivity: 'UNLOADING', notMachined: [] })).toBeNull()
  // A reject is always allowed (bad blank found before machining, or a piece scrapped during setup)
  expect(resultBlock('REJECTED', { runningActivity: 'SETUP', notMachined: [3] })).toBeNull()
  // States each result may come from
  expect(RESULT_FROM.OK).toEqual(['IN_PROCESS'])
  expect(RESULT_FROM.REJECTED).toContain('READY')
})

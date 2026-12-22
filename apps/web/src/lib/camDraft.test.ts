import { describe, expect, test } from 'bun:test'
import { describeDraft, draftFitsModel, draftIsEmpty } from './camDraft'
import type { CamManualOperation } from './api'

const op = { kind: 'DRILL' } as unknown as CamManualOperation

describe('item draft', () => {
  test('a draft with nothing in it is empty', () => {
    expect(draftIsEmpty({ operations: [] })).toBe(true)
    expect(draftIsEmpty({ operations: [], zero: {} })).toBe(true)
    expect(draftIsEmpty({ operations: [op] })).toBe(false)
    expect(draftIsEmpty({ operations: [], zero: { A: { kind: 'FACE' } as never } })).toBe(false)
  })
  test('belongs to the model it was made on, or to any model when none was chosen', () => {
    expect(draftFitsModel({ revisionId: 'r1' }, 'r1')).toBe(true)
    expect(draftFitsModel({ revisionId: 'r1' }, 'r2')).toBe(false)
    expect(draftFitsModel({ revisionId: null }, 'r2')).toBe(true)
  })
  test('describes itself in a line', () => {
    expect(describeDraft({ state: { operations: [op, op, op] }, mode: 'OPEN', sentToRoutingAt: null, sentOperationCount: null })).toBe('3 operations')
    expect(describeDraft({ state: { operations: [op] }, mode: 'OPEN', sentToRoutingAt: '2026-12-21T10:00:00Z', sentOperationCount: 1 })).toBe('1 operation · sent to the routing (1 step)')
    expect(describeDraft({ state: { operations: [] }, mode: 'BLANK', sentToRoutingAt: null, sentOperationCount: null })).toBe('No model yet')
  })
})

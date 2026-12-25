// Run: bun test tests/chatQuotesMessages.test.ts — chat quotations step 3, "Ask in chat" (docs/chat-quotes.md): which
// requests the shop may ask on, where the requester's answer sends the request back to, and a resent answer.
// No database: only the rules are tested here.
import { describe, test, expect } from 'bun:test'
process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/never_connects'
process.env.JWT_SECRET ??= 'x'.repeat(48)
const { afterAnswer, afterQuestion, replyDecision } = await import('../src/modules/chatQuotes/messages')
const { outcomeRefusal } = await import('../src/modules/chatQuotes/chatQuotes.service')

describe('the shop asks a question', () => {
  test('a new request (RECEIVED) waits for the answer and remembers RECEIVED', () => {
    expect(afterQuestion('RECEIVED', null)).toEqual({ status: 'NEED_INFO', statusBeforeQuestion: 'RECEIVED' })
  })
  test('while it is being priced (IN_PROGRESS): back to IN_PROGRESS after the answer', () => {
    expect(afterQuestion('IN_PROGRESS', null)).toEqual({ status: 'NEED_INFO', statusBeforeQuestion: 'IN_PROGRESS' })
  })
  test('after the quotation went out (QUOTED), e.g. "can you take 800 pcs instead of 500?"', () => {
    expect(afterQuestion('QUOTED', null)).toEqual({ status: 'NEED_INFO', statusBeforeQuestion: 'QUOTED' })
  })
  test('a stale saved status from an older question is replaced by where the request is now', () => {
    // Asked while IN_PROGRESS, the quotation was sent before the answer came (QUOTED), now asked again
    expect(afterQuestion('QUOTED', 'IN_PROGRESS')).toEqual({ status: 'NEED_INFO', statusBeforeQuestion: 'QUOTED' })
  })
  test('a second question while the first waits keeps the status saved by the first', () => {
    expect(afterQuestion('NEED_INFO', 'QUOTED')).toEqual({ status: 'NEED_INFO', statusBeforeQuestion: 'QUOTED' })
    expect(afterQuestion('NEED_INFO', 'RECEIVED')).toEqual({ status: 'NEED_INFO', statusBeforeQuestion: 'RECEIVED' })
  })
  test('waiting with nothing (or nonsense) saved: the answer goes to IN_PROGRESS', () => {
    expect(afterQuestion('NEED_INFO', null)).toEqual({ status: 'NEED_INFO', statusBeforeQuestion: 'IN_PROGRESS' })
    expect(afterQuestion('NEED_INFO', 'WON')).toEqual({ status: 'NEED_INFO', statusBeforeQuestion: 'IN_PROGRESS' })
  })
  test('won, lost and withdrawn requests are closed: 409 with a plain message', () => {
    for (const [status, word] of [['WON', 'won'], ['LOST', 'lost'], ['CANCELLED', 'withdrawn']] as const) {
      let err: unknown
      try { afterQuestion(status, null) } catch (e) { err = e }
      expect((err as { statusCode?: number }).statusCode).toBe(409)
      expect((err as Error).message).toBe(`This request is ${word} — no more questions can be asked`)
    }
  })
})

describe('the requester answers', () => {
  test('a waiting request goes back to where it was and forgets it', () => {
    expect(afterAnswer('NEED_INFO', 'RECEIVED')).toEqual({ status: 'RECEIVED', statusBeforeQuestion: null })
    expect(afterAnswer('NEED_INFO', 'IN_PROGRESS')).toEqual({ status: 'IN_PROGRESS', statusBeforeQuestion: null })
    expect(afterAnswer('NEED_INFO', 'QUOTED')).toEqual({ status: 'QUOTED', statusBeforeQuestion: null })
  })
  test('nothing saved (a request older than step 3): IN_PROGRESS — the shop works on it again', () => {
    expect(afterAnswer('NEED_INFO', null)).toEqual({ status: 'IN_PROGRESS', statusBeforeQuestion: null })
    expect(afterAnswer('NEED_INFO', 'CANCELLED')).toEqual({ status: 'IN_PROGRESS', statusBeforeQuestion: null })
  })
  test('a message while nothing waits is a note: the status stays', () => {
    for (const s of ['RECEIVED', 'IN_PROGRESS', 'QUOTED']) expect(afterAnswer(s, null)).toBeNull()
    // The quotation was sent before the answer came: it stays QUOTED (the old saved status is not used)
    expect(afterAnswer('QUOTED', 'IN_PROGRESS')).toBeNull()
  })
  test('a full round: asked while IN_PROGRESS, asked again, answered once → IN_PROGRESS', () => {
    const q1 = afterQuestion('IN_PROGRESS', null)
    const q2 = afterQuestion(q1.status, q1.statusBeforeQuestion)
    expect(afterAnswer(q2.status, q2.statusBeforeQuestion)).toEqual({ status: 'IN_PROGRESS', statusBeforeQuestion: null })
  })
})

describe('a message from CellMate sent again', () => {
  test('the same message id: nothing is added (the stored one stands), even after the request closed', () => {
    expect(replyDecision(true, 'NEED_INFO')).toBe('SAME')
    expect(replyDecision(true, 'WON')).toBe('SAME')
  })
  test('a new message on an open request is stored', () => {
    for (const s of ['RECEIVED', 'IN_PROGRESS', 'NEED_INFO', 'QUOTED']) expect(replyDecision(false, s)).toBe('NEW')
  })
  test('a new message on a won, lost or withdrawn request is refused', () => {
    for (const s of ['WON', 'LOST', 'CANCELLED']) expect(replyDecision(false, s)).toBe('CLOSED')
  })
})

describe('won / lost from CellMate while a question waits', () => {
  test('a quoted request with a waiting question can still be marked won or lost', () => {
    expect(outcomeRefusal({ status: 'NEED_INFO', quoteRevision: 0 }, 'WON')).toBeNull()
    expect(outcomeRefusal({ status: 'NEED_INFO', quoteRevision: 2 }, 'LOST')).toBeNull()
  })
  test('a question before any quotation: won / lost refused, withdraw allowed', () => {
    expect(outcomeRefusal({ status: 'NEED_INFO', quoteRevision: -1 }, 'WON')).toBe('Won or lost can be marked once the quotation is sent')
    expect(outcomeRefusal({ status: 'NEED_INFO', quoteRevision: -1 }, 'CANCELLED')).toBeNull()
  })
  test('the old rules stay: quoted yes, received no, closed cannot be withdrawn', () => {
    expect(outcomeRefusal({ status: 'QUOTED', quoteRevision: 0 }, 'WON')).toBeNull()
    expect(outcomeRefusal({ status: 'RECEIVED', quoteRevision: -1 }, 'LOST')).not.toBeNull()
    expect(outcomeRefusal({ status: 'WON', quoteRevision: 0 }, 'CANCELLED')).toBe('This request is won — it cannot be withdrawn')
  })
})
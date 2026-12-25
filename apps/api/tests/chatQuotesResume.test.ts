// Run: bun test tests/chatQuotesResume.test.ts — chat quotations that stopped before they were sent go on by themselves
// once after the API starts, only when nobody has touched them (resume.ts, docs/chat-quotes.md). Pure rule only.
import { describe, test, expect } from 'bun:test'
import { resumeAction } from '../src/modules/chatQuotes/resume'

const base = {
  status: 'IN_PROGRESS', quoteRevision: -1, readingStatus: 'APPROVED', planStatus: 'APPROVED',
  drawingApprovedBy: null, drawingApprovedAt: new Date('2026-12-25T08:36:20Z'), routingApprovedBy: null, readingSource: 'REUSED',
}

describe('which stopped requests go on by themselves', () => {
  test('GO-CQ-26-00001: drawing read before the automatic approvals → the drawing is approved by itself', () => {
    expect(resumeAction({ ...base, status: 'RECEIVED', readingStatus: 'DONE', planStatus: 'NONE', drawingApprovedAt: null, readingSource: 'AI' })).toBe('APPROVE_DRAWING')
  })
  test('GO-CQ-26-00002: routing approved by itself but not sent (numbers missing) → estimated and sent', () => {
    expect(resumeAction(base)).toBe('SEND')
  })
  test('drawing approved, routing never drafted or failed → drafted again', () => {
    expect(resumeAction({ ...base, planStatus: 'NONE' })).toBe('PLAN')
    expect(resumeAction({ ...base, planStatus: 'FAILED' })).toBe('PLAN')
  })
  test('left alone: an engineer approved the routing, typed the reading, or it is moving / done / closed', () => {
    expect(resumeAction({ ...base, routingApprovedBy: 'user-1' })).toBeNull()
    expect(resumeAction({ ...base, readingStatus: 'DONE', drawingApprovedAt: null, readingSource: 'MANUAL' })).toBeNull()
    expect(resumeAction({ ...base, planStatus: 'RUNNING' })).toBeNull()
    expect(resumeAction({ ...base, planStatus: 'DONE' })).toBeNull()
    expect(resumeAction({ ...base, readingStatus: 'RUNNING', planStatus: 'NONE' })).toBeNull()
    expect(resumeAction({ ...base, quoteRevision: 0 })).toBeNull()
    expect(resumeAction({ ...base, status: 'NEED_INFO' })).toBeNull()
    expect(resumeAction({ ...base, status: 'CANCELLED' })).toBeNull()
  })
})

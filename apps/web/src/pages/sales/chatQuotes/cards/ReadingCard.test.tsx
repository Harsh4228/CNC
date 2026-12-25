// Smoke tests (server-side render, no browser): the chat quote's drawing card in each state of its reading —
// what it says and which buttons it offers (one per action; none when the request is closed or the user may not edit).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ChatQuoteDetail, ChatQuoteReading, ChatQuoteReadingInfo } from '@/lib/api'
import { ReadingCard } from './ReadingCard'

const reading: ChatQuoteReading = {
  source: 'AI', reusedFrom: null, partType: 'TURNED', partDescription: 'Drive shaft', drawingNo: 'SH-101', drawingRevision: 'B',
  material: 'EN8D', stockSuggestion: 'Ø50 x 120', generalTolerance: 'ISO 2768-m', notes: ['Remove all burrs'], warnings: ['Balloon 4 is hard to read'],
  dimensions: [{
    ref: 'D1', balloonNo: '1', dimensionName: 'Ø25 h6', featureDescription: null, dimensionType: 'DIAMETER', nominalValue: '25', toleranceText: 'h6',
    limitType: 'BILATERAL', upperLimit: '25.000', lowerLimit: '24.987', unit: 'mm', quantity: 1, isCritical: true, gdtSymbol: null, datumReference: null,
  }],
  readAt: '2026-12-25T10:00:00.000Z',
}
const request = (over: Partial<ChatQuoteDetail> = {}): ChatQuoteDetail => ({
  id: 'r1', requestNo: 'CQ-0001', createdAt: '2026-12-25T09:00:00.000Z', updatedAt: new Date().toISOString(),
  customerName: 'Acme', partName: 'Shaft', partNo: null, quantities: [100], neededBy: null, status: 'RECEIVED', quoteRevision: -1, quotedAt: null,
  material: 'EN8', notes: null, quickQuoteId: null, supply: 'WITH_MATERIAL',
  files: [{ id: 'f1', kind: 'DRAWING', fileName: 'shaft.pdf', sizeBytes: 1000, createdAt: '2026-12-25T09:00:00.000Z' }],
  waitingFiles: [], revisions: [], from: null, quote: null,
  readingStatus: 'NONE', reading: null, readingError: null, drawingApprovedAt: null, drawingApprovedBy: null,
  geometry: null, planStatus: 'NONE', plan: null, planError: null, routingApprovedAt: null, routingApprovedBy: null,
  statusBeforeQuestion: null, filesRemovedAt: null,
  ...over,
} as ChatQuoteDetail)
const info = (over: Partial<ChatQuoteReadingInfo> = {}): ChatQuoteReadingInfo => ({
  aiReady: true, drawing: { id: 'f1', fileName: 'shaft.pdf', readable: true }, model: null, stale: false, reusableFrom: null, ...over,
})
const html = (r: ChatQuoteDetail, i: ChatQuoteReadingInfo = info(), canEdit = true) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  qc.setQueryData(['chat-quote-reading', r.id, r.readingStatus, r.files.length], i)
  return renderToStaticMarkup(<QueryClientProvider client={qc}><ReadingCard request={r} canEdit={canEdit} onChanged={() => undefined} /></QueryClientProvider>)
}
const count = (s: string, part: string) => s.split(part).length - 1

// DataTable's layout effect warns on a server render; that says nothing about this card
const consoleError = console.error
beforeAll(() => {
  console.error = (...args: unknown[]) => { if (!String(args[0]).includes('useLayoutEffect does nothing on the server')) consoleError(...args) }
})
afterAll(() => { console.error = consoleError })

describe('reading card', () => {
  test('not read yet: Read drawing and Enter by hand, no Approve', () => {
    const out = html(request())
    expect(out).toContain('Not read yet')
    expect(count(out, '>Read drawing<')).toBe(1)
    expect(out).toContain('Enter by hand')
    expect(out).not.toContain('Approve drawing')
  })
  test('AI not set up: says so and offers typing the dimensions', () => {
    const out = html(request(), info({ aiReady: false }))
    expect(out).toContain('AI drawing reading is not set up')
    expect(out).toContain('Enter by hand')
    expect(out).not.toContain('>Read drawing<')
  })
  test('nothing sent: an honest empty state', () => {
    expect(html(request({ files: [] }), info({ drawing: null }))).toContain('No drawing or 3D model was sent')
  })
  test('same drawing read before: offers the copy at no AI cost', () => {
    expect(html(request(), info({ reusableFrom: 'CQ-0000' }))).toContain('no AI cost')
  })
  test('failed: the reason and Try again', () => {
    const out = html(request({ readingStatus: 'FAILED', readingError: 'The AI service is busy.' }))
    expect(out).toContain('The AI service is busy.')
    expect(out).toContain('Try again')
  })
  test('done: the dimensions, the source, the stock and weight, Edit and Approve once each', () => {
    const out = html(request({
      readingStatus: 'DONE', reading,
      geometry: { model: null, stock: { shape: 'ROUND', diaMm: 50, lengthMm: 120 }, densityGcc: 7.85, inputWeightKg: 1.85, partWeightKg: null, notes: ['Stock: from the sizes on the drawing'] },
    }))
    expect(out).toContain('Read by AI')
    expect(out).toContain('Ø25 h6')
    expect(out).toContain('24.987 – 25.000')
    expect(out).toContain('Ø50 × 120')
    expect(out).toContain('1.85')
    expect(out).toContain('Balloon 4 is hard to read')
    expect(out).toContain('Drawing: EN8D')
    expect(count(out, 'Approve drawing<')).toBe(1)
    expect(count(out, '>Edit<')).toBe(1)
    expect(out).toContain('Read again')
  })
  test('approved: Re-open while the routing is not approved, nothing while it is', () => {
    const approved = request({ readingStatus: 'APPROVED', reading, drawingApprovedAt: '2026-12-25T11:00:00.000Z' })
    const out = html(approved)
    expect(out).toContain('Re-open')
    expect(out).not.toContain('Approve drawing<')
    expect(out).not.toContain('>Edit<')
    expect(html({ ...approved, planStatus: 'APPROVED' })).not.toContain('Re-open')
  })
  test('a closed request or a viewer: no buttons', () => {
    for (const out of [html(request({ readingStatus: 'DONE', reading, status: 'WON' })), html(request({ readingStatus: 'DONE', reading }), info(), false)]) {
      expect(out).toContain('Ø25 h6')
      expect(out).not.toContain('Approve drawing<')
      expect(out).not.toContain('>Edit<')
      expect(out).not.toContain('Read again')
    }
  })
  test('reading by itself: the progress', () => {
    expect(html(request({ readingStatus: 'RUNNING' }))).toContain('The AI is reading the drawing')
  })
})

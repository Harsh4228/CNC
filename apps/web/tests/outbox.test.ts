import { beforeAll, beforeEach, describe, expect, mock, test } from 'bun:test'
import * as realApi from '@/lib/api'
import * as realCompany from '@/lib/company'

// The API client is replaced: each test says what the network does
let behaviour: (url: string, body: unknown, cfg: { headers: Record<string, string> }) => Promise<{ data: unknown }>
const sent: Array<{ url: string; key: string }> = []
// The mock keeps every real export (bun shares a module mock with the other test files) and replaces only post
mock.module('@/lib/api', () => ({
  ...realApi,
  default: { ...realApi.default, post: (url: string, body: unknown, cfg: { headers: Record<string, string> }) => { sent.push({ url, key: cfg.headers['Idempotency-Key'] }); return behaviour(url, body, cfg) } },
}))
mock.module('@/lib/company', () => ({ ...realCompany, getCompanyCode: () => 'acme' }))

// Loaded inside the tests (a top-level await import with mocked modules stalls the test runner)
let useAuthStore: typeof import('@/stores/auth.store')['useAuthStore']
let ob: typeof import('@/lib/outbox')
const sendOperatorAction = (...a: Parameters<typeof ob.sendOperatorAction>) => ob.sendOperatorAction(...a)
const flushOutbox = () => ob.flushOutbox()
const isQueued = (v: unknown) => ob.isQueued(v)

const networkDown = () => Promise.reject(Object.assign(new Error('Network Error'), { response: undefined }))
const refused = (message: string) => Promise.reject(Object.assign(new Error(message), { response: { status: 409, data: { message } } }))

describe('operator outbox', () => {
  beforeAll(async () => {
    useAuthStore = (await import('@/stores/auth.store')).useAuthStore
    ob = await import('@/lib/outbox')
  })
  beforeEach(async () => {
    useAuthStore.setState({ user: { id: 'u1', email: null, role: 'OPERATOR' } as never })
    // Start every test with an empty outbox
    behaviour = () => Promise.resolve({ data: {} })
    await flushOutbox()
    sent.length = 0
  })

  test('online: the answer comes straight back, with an idempotency key', async () => {
    behaviour = () => Promise.resolve({ data: { changed: 1 } })
    const r = await sendOperatorAction<{ changed: number }>('/shopfloor/tasks/t1/pieces/complete', { pieceIds: ['p1'] }, { label: '+1', taskId: 't1' })
    expect(r).toEqual({ changed: 1 })
    expect(sent[0].key).toMatch(/^[A-Za-z0-9_-]{8,80}$/)
  })

  test('network down: kept on the tablet and sent later with the SAME key (done once by the server)', async () => {
    behaviour = networkDown
    const r = await sendOperatorAction('/shopfloor/tasks/t1/activity', { activity: 'CYCLE' }, { label: 'Cycle', taskId: 't1' })
    expect(isQueued(r)).toBe(true)
    const firstKey = sent[0].key
    behaviour = () => Promise.resolve({ data: { ok: true } })
    await flushOutbox()
    expect(sent.at(-1)!.key).toBe(firstKey)
  })

  test('while actions wait, a new one queues behind them (the order is kept)', async () => {
    behaviour = networkDown
    await sendOperatorAction('/a', {}, { label: 'first', taskId: null })
    const second = await sendOperatorAction('/b', {}, { label: 'second', taskId: null })
    expect(second).toBe(ob.QUEUED)
    const order: string[] = []
    behaviour = (url) => { order.push(url); return Promise.resolve({ data: {} }) }
    await flushOutbox()
    expect(order.slice(0, 2)).toEqual(['/a', '/b'])
  })

  test('a business refusal is reported, not retried for ever', async () => {
    behaviour = () => refused('Task is finished')
    await expect(sendOperatorAction('/c', {}, { label: 'late', taskId: null })).rejects.toThrow('Task is finished')
  })
})

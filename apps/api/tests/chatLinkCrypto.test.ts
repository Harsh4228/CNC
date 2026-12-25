// The CellMate ↔ MES link cryptography (modules/chatQuotes/linkCrypto.ts). The fixed vectors below are checked by
// the CellMate server's tests too (apps/server/test/mes-link.test.ts): both sides must sign exactly alike.
import { describe, expect, test } from 'bun:test'
import {
  NonceBook, canonical, confirmCodeOf, deriveLinkKey, encodePairingCode, newKeyPair, sha256Hex, signCall, signedHeaders, verifyCall, MAX_SKEW_MS,
} from '../src/modules/chatQuotes/linkCrypto'

describe('link key', () => {
  test('both servers derive the same key and show the same 6-digit code', () => {
    const mes = newKeyPair(), chat = newKeyPair()
    const onMes = deriveLinkKey(mes.privateDer, chat.publicRaw, mes.publicRaw, chat.publicRaw)
    const onChat = deriveLinkKey(chat.privateDer, mes.publicRaw, mes.publicRaw, chat.publicRaw)
    expect(onMes.equals(onChat)).toBe(true)
    expect(onMes.length).toBe(32)
    expect(confirmCodeOf(onMes)).toMatch(/^\d{6}$/)
    expect(confirmCodeOf(onMes)).toBe(confirmCodeOf(onChat))
  })

  test('a stranger with another key pair gets another key (and almost surely another code)', () => {
    const mes = newKeyPair(), chat = newKeyPair(), stranger = newKeyPair()
    const real = deriveLinkKey(mes.privateDer, chat.publicRaw, mes.publicRaw, chat.publicRaw)
    const fake = deriveLinkKey(stranger.privateDer, mes.publicRaw, mes.publicRaw, stranger.publicRaw)
    expect(real.equals(fake)).toBe(false)
  })

  test('a malformed public key is refused', () => {
    const mes = newKeyPair()
    expect(() => deriveLinkKey(mes.privateDer, 'not-a-key', mes.publicRaw, 'not-a-key')).toThrow()
  })

  test('fixed vector: confirm code of the key 0x07 × 32', () => {
    expect(confirmCodeOf(Buffer.alloc(32, 7))).toBe('403873')
  })
})

describe('signed calls', () => {
  const key = Buffer.alloc(32, 7)
  const body = JSON.stringify({ hello: 'world' })

  test('fixed vector: the canonical string and its HMAC', () => {
    const bodySha = sha256Hex(body)
    expect(bodySha).toBe('93a23971a914e5eacbf0a8d25154cda309c3c1c72fbb9914d47c60f3cb681588')
    expect(canonical('post', '/api/v1/chat-link/requests?x=1', '1767000000000', 'nonce-123', bodySha))
      .toBe(`POST\n/api/v1/chat-link/requests?x=1\n1767000000000\nnonce-123\n${bodySha}`)
    expect(signCall(key, 'POST', '/api/v1/chat-link/requests?x=1', '1767000000000', 'nonce-123', bodySha))
      .toBe('f1a4332fd29605721ef31680cdb7e5e8d945939edf611815d9c5e50f254b791f')
  })

  const call = (h: Record<string, string>, over: Partial<Parameters<typeof verifyCall>[1]> = {}) => ({
    method: 'POST', pathAndQuery: '/api/v1/chat-link/requests', time: h['x-link-time'], nonce: h['x-link-nonce'],
    signature: h['x-link-signature'], headerBodySha256: h['x-link-body-sha256'], bodySha256: sha256Hex(body), ...over,
  })

  test('a signed call passes once; the same call again is a replay', () => {
    const h = signedHeaders('link-1', key, 'POST', '/api/v1/chat-link/requests', body)
    const book = new NonceBook()
    expect(verifyCall(key, call(h), (n) => book.seen(n))).toBeNull()
    expect(verifyCall(key, call(h), (n) => book.seen(n))).toBe('REPLAY')
  })

  test('changed body, path, method or key is refused', () => {
    const h = signedHeaders('link-1', key, 'POST', '/api/v1/chat-link/requests', body)
    const fresh = () => new NonceBook()
    expect(verifyCall(key, call(h, { bodySha256: sha256Hex('{"hello":"WORLD"}') }), (n) => fresh().seen(n))).toBe('BODY_MISMATCH')
    expect(verifyCall(key, call(h, { pathAndQuery: '/api/v1/chat-link/revoke' }), (n) => fresh().seen(n))).toBe('BAD_SIGNATURE')
    expect(verifyCall(key, call(h, { method: 'PUT' }), (n) => fresh().seen(n))).toBe('BAD_SIGNATURE')
    expect(verifyCall(Buffer.alloc(32, 8), call(h), (n) => fresh().seen(n))).toBe('BAD_SIGNATURE')
    expect(verifyCall(key, call(h, { signature: 'zz' }), (n) => fresh().seen(n))).toBe('BAD_SIGNATURE')
  })

  test('a call older or newer than 5 minutes is stale; missing headers are refused', () => {
    const h = signedHeaders('link-1', key, 'POST', '/api/v1/chat-link/requests', body)
    const book = new NonceBook()
    expect(verifyCall(key, call(h), (n) => book.seen(n), Date.now() + MAX_SKEW_MS + 1000)).toBe('STALE')
    expect(verifyCall(key, call(h), (n) => book.seen(n), Date.now() - MAX_SKEW_MS - 1000)).toBe('STALE')
    expect(verifyCall(key, call(h, { nonce: undefined }), (n) => book.seen(n))).toBe('MISSING')
  })

  test('a file upload signs the declared hash (the file is compared after it is stored)', () => {
    const file = Buffer.from('%PDF-1.7 drawing')
    const h = signedHeaders('link-1', key, 'POST', '/api/v1/chat-link/requests/x/files', file)
    expect(h['x-link-body-sha256']).toBe(sha256Hex(file))
    expect(verifyCall(key, call(h, { pathAndQuery: '/api/v1/chat-link/requests/x/files', bodySha256: null }), (n) => new NonceBook().seen(n))).toBeNull()
  })
})

test('the QR payload is a cellmate-mes: code with base64url JSON', () => {
  const code = encodePairingCode({ v: 1, u: 'https://mes.example.com/api/v1', t: 'acme', l: '00000000-0000-0000-0000-000000000001', s: 'secret', k: 'K'.repeat(43), n: 'Acme Ltd' })
  expect(code.startsWith('cellmate-mes:')).toBe(true)
  expect(JSON.parse(Buffer.from(code.slice('cellmate-mes:'.length), 'base64url').toString())).toMatchObject({ v: 1, t: 'acme', n: 'Acme Ltd' })
})

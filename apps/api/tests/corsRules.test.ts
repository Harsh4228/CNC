import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import express from 'express'
import type { Server } from 'http'
import { corsRules } from '../src/middleware/corsRules'

// The CellMate desktop app PUTs drawings to / GETs quotation PDFs from the chat-files links from its own origin.
// Bug fixed: the staff CORS rule ran after the open one and replaced "*" with the MES address, so the browser
// refused the real request (the preflight still passed).
let server: Server
let base = ''
beforeAll(async () => {
  const app = express()
  app.use(corsRules('https://mes.example.in'))
  app.put('/api/v1/chat-files/:token', (_req, res) => { res.status(201).json({ ok: true }) })
  app.get('/api/v1/chat-files/:token', (_req, res) => { res.type('application/pdf').send('%PDF') })
  app.get('/api/v1/items', (_req, res) => { res.json([]) })
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()) })
  const addr = server.address()
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`
})
afterAll(() => { server?.close() })

describe('CORS rules', () => {
  test('file links: the real PUT and GET carry "*" for any origin (desktop app), no cookies allowed', async () => {
    for (const origin of ['null', 'app://cellmate', 'https://chat.cellbe.in']) {
      const put = await fetch(`${base}/api/v1/chat-files/abc.def`, { method: 'PUT', headers: { origin, 'content-type': 'application/octet-stream' }, body: 'x' })
      expect(put.status).toBe(201)
      expect(put.headers.get('access-control-allow-origin')).toBe('*')
      expect(put.headers.get('access-control-allow-credentials')).toBeNull()
      const get = await fetch(`${base}/api/v1/chat-files/abc.def?x=1`, { headers: { origin } })
      expect(get.headers.get('access-control-allow-origin')).toBe('*')
    }
  })

  test('file links: the preflight allows PUT with a content type', async () => {
    const res = await fetch(`${base}/api/v1/chat-files/abc.def`, {
      method: 'OPTIONS', headers: { origin: 'null', 'access-control-request-method': 'PUT', 'access-control-request-headers': 'content-type' },
    })
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-allow-methods')).toContain('PUT')
    expect(res.headers.get('access-control-allow-headers')).toContain('content-type')
  })

  test('everything else keeps the staff rule: our web address only, with cookies', async () => {
    const res = await fetch(`${base}/api/v1/items`, { headers: { origin: 'https://mes.example.in' } })
    expect(res.headers.get('access-control-allow-origin')).toBe('https://mes.example.in')
    expect(res.headers.get('access-control-allow-credentials')).toBe('true')
    expect(res.headers.get('access-control-expose-headers')).toContain('X-Page-Count')
    // A look-alike path is not a file link
    const odd = await fetch(`${base}/api/v1/chat-filesX/abc`, { headers: { origin: 'null' } })
    expect(odd.headers.get('access-control-allow-origin')).toBe('https://mes.example.in')
  })
})

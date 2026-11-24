// Run: bun test tests/whatsapp.test.ts   (from apps/api) — WhatsApp numbers and message format (no network)
import { test, expect } from 'bun:test'
process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/never_connects'
process.env.JWT_SECRET ??= 'x'.repeat(48)
const { normalizePhone, templateBody, TEMPLATES } = await import('../src/services/whatsapp')

test('Indian mobile numbers in every common form become 91 + 10 digits', () => {
  for (const p of ['9825011111', '+91 98250 11111', '091-9825011111', '09825011111', '91 9825011111']) expect(normalizePhone(p)).toBe('919825011111')
  expect(normalizePhone('0281 2345678')).toBeNull() // landline
  expect(normalizePhone('12345')).toBeNull()
  expect(normalizePhone(null)).toBeNull()
})

test('template message body: named template, language, body parameters (blank becomes "-")', () => {
  expect(templateBody('919825011111', 'spindleiq_dispatch', ['Tirth Pumps', 'Globe', 'DN-26-00012', '500 pcs in 2 line(s)', ''], 'en')).toEqual({
    messaging_product: 'whatsapp', to: '919825011111', type: 'template',
    template: { name: 'spindleiq_dispatch', language: { code: 'en' }, components: [{ type: 'body', parameters: [
      { type: 'text', text: 'Tirth Pumps' }, { type: 'text', text: 'Globe' }, { type: 'text', text: 'DN-26-00012' },
      { type: 'text', text: '500 pcs in 2 line(s)' }, { type: 'text', text: '-' },
    ] }] },
  })
  expect(templateBody('919825011111', 'hello_world', [], 'en_US').template).toEqual({ name: 'hello_world', language: { code: 'en_US' } })
})

test('every alert has a template and its parameter list', () => {
  expect(Object.keys(TEMPLATES).sort()).toEqual(['breakdown', 'dailySummary', 'dispatch', 'paymentReminder'])
  expect(TEMPLATES.dailySummary.params).toHaveLength(7)
})

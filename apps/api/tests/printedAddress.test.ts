// Run: bun test   (from apps/api) — our address on printed documents: city / district and PIN added, never twice
import { test, expect } from 'bun:test'

process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/x'
process.env.JWT_SECRET ??= 'x'.repeat(40)
const { printedAddress } = await import('../src/modules/sales/controllers/quotation.controller')

test('city and PIN from the settings are added after the address', () => {
  expect(printedAddress('Sr. No. 19, Plot No. 53, Vavdi', 'Rajkot', '360004')).toBe('Sr. No. 19, Plot No. 53, Vavdi, Rajkot - 360004')
})

test('not added again when the address already has them', () => {
  expect(printedAddress('Gondal Road, Vavdi, Rajkot-360004', 'Rajkot', '360004')).toBe('Gondal Road, Vavdi, Rajkot-360004')
  expect(printedAddress('Gondal Road, Rajkot', 'Rajkot', '360004')).toBe('Gondal Road, Rajkot, 360004')
})

test('blank parts are left out', () => {
  expect(printedAddress('Vavdi', null, '')).toBe('Vavdi')
  expect(printedAddress('', 'Rajkot', '360004')).toBe('Rajkot - 360004')
  expect(printedAddress(null, null, null)).toBeNull()
})

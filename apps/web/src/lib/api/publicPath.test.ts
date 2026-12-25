// Which API calls go without the sign-in token (lib/api/client.ts PUBLIC_PATH). Bug fixed: Admin → CellMate's
// "Connection health" called /chat-quotes/link/health, which only ENDS like the public /health check, and got
// "Authentication required" because no token was sent.
import { describe, test, expect } from 'bun:test'
import { PUBLIC_PATH } from './client'

describe('calls without the sign-in token', () => {
  test('the public endpoints stay public', () => {
    for (const url of ['/auth/login', '/auth/login/mfa', '/auth/refresh', '/auth/logout', '/auth/forgot-password', '/auth/reset-password', '/portal/auth', '/health', 'health', '/health/']) {
      expect(PUBLIC_PATH.test(url)).toBe(true)
    }
  })
  test('company routes that only end like one get the token', () => {
    for (const url of ['/chat-quotes/link/health', '/machines/health', '/x/auth/login', '/reports/portal/auth', '/healthcheck']) {
      expect(PUBLIC_PATH.test(url)).toBe(false)
    }
  })
})

// Run: bun test tests/totp.test.ts   (from apps/api)
// Two-step sign-in codes (utils/totp.ts) against the RFC 6238 test values, plus replay, drift, secret storage
// and recovery codes.
import { describe, expect, test } from 'bun:test'
import { verifyTotp, totpNow, encryptSecret, decryptSecret, newTotpSecret, newRecoveryCodes, useRecoveryCode, enrolment, currentStep } from '../src/utils/totp'

// RFC 6238 appendix B, SHA-1 secret "12345678901234567890" (base32 below); the RFC lists 8 digits, apps use the last 6
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'

describe('TOTP', () => {
  test('matches the RFC 6238 test values', () => {
    expect(totpNow(RFC_SECRET, 59_000)).toBe('287082')
    expect(totpNow(RFC_SECRET, 1_111_111_109_000)).toBe('081804')
    expect(totpNow(RFC_SECRET, 1_234_567_890_000)).toBe('005924')
    expect(totpNow(RFC_SECRET, 2_000_000_000_000)).toBe('279037')
  })

  test('accepts one step of clock drift either side, not more', () => {
    const now = 1_700_000_000_000
    const s = newTotpSecret()
    expect(verifyTotp(s, totpNow(s, now - 30_000), null, now)).not.toBeNull()
    expect(verifyTotp(s, totpNow(s, now + 30_000), null, now)).not.toBeNull()
    expect(verifyTotp(s, totpNow(s, now - 90_000), null, now)).toBeNull()
    expect(verifyTotp(s, '12345', null, now)).toBeNull()
  })

  test('a code never works twice (replay)', () => {
    const now = 1_700_000_000_000
    const s = newTotpSecret()
    const code = totpNow(s, now)
    const step = verifyTotp(s, code, null, now)
    expect(step).toBe(currentStep(now))
    expect(verifyTotp(s, code, step, now)).toBeNull()
  })

  test('secret is stored encrypted and reads back', () => {
    const s = newTotpSecret()
    const stored = encryptSecret(s)
    expect(stored).not.toContain(s)
    expect(decryptSecret(stored)).toBe(s)
    // Tampering is detected (GCM tag)
    const parts = stored.split(':')
    parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('A') ? 'BB' : 'AA')
    expect(() => decryptSecret(parts.join(':'))).toThrow()
  })

  test('recovery codes: single use, case / dash insensitive', () => {
    const { codes, hashes } = newRecoveryCodes()
    expect(codes).toHaveLength(10)
    expect(new Set(codes).size).toBe(10)
    const left = useRecoveryCode(codes[3].toLowerCase().replace('-', ''), hashes)
    expect(left).toHaveLength(9)
    expect(useRecoveryCode(codes[3], left!)).toBeNull()
    expect(useRecoveryCode('NOPE-NOPE', hashes)).toBeNull()
  })

  test('enrolment link and QR for authenticator apps', async () => {
    const e = await enrolment('CNC MES · Acme', 'MGR123456', 'JBSWY3DPEHPK3PXP')
    expect(e.uri).toStartWith('otpauth://totp/')
    expect(e.uri).toContain('secret=JBSWY3DPEHPK3PXP')
    expect(e.qr).toStartWith('data:image/png;base64,')
    expect(e.secret).toBe('JBSW Y3DP EHPK 3PXP')
  })
})

// Run: bun test tests/passwordPolicy.test.ts   (from apps/api)
// The password rule for every new password (utils/passwordPolicy.ts — NIST SP 800-63B).
import { describe, expect, test } from 'bun:test'
import { passwordProblem } from '../src/utils/passwordPolicy'

describe('password policy', () => {
  test('length: at least 8 characters, at most 128 and 72 bytes', () => {
    expect(passwordProblem('short7!')).toContain('at least 8')
    expect(passwordProblem('a'.repeat(129))).toContain('at most 128')
    expect(passwordProblem('ü'.repeat(40))).toContain('72 bytes') // 80 bytes in 40 characters
    expect(passwordProblem('lathe runs at noon')).toBeNull()
  })

  test('no composition rules: a long all-lowercase passphrase is fine; spaces and emoji allowed', () => {
    expect(passwordProblem('blue lathe and red mill')).toBeNull()
    expect(passwordProblem('tool change 🔧 at 6 pm')).toBeNull()
  })

  test('common / leaked passwords are refused, whatever the case or separators', () => {
    for (const p of ['password123', 'Password@123', 'Admin@123', 'ADMIN123', 'qwerty123', 'iloveyou', 'india@123']) {
      expect(passwordProblem(p)).toContain('too common')
    }
  })

  test('repeats and keyboard runs are refused', () => {
    for (const p of ['aaaaaaaa', '12121212', 'abcabcabc', '23456789', 'qwertyui', 'zxcvbnm', 'hgfedcba'.split('').reverse().join('')]) {
      expect(passwordProblem(p)).not.toBeNull()
    }
  })

  test('built from the user own name, login, e-mail or company → refused', () => {
    expect(passwordProblem('Ramesh2026!', { name: 'Ramesh Patel' })).toContain('name, login')
    expect(passwordProblem('mgr123456xx', { username: 'MGR123456' })).toContain('name, login')
    expect(passwordProblem('asha.works!9', { email: 'asha.works@acme.test' })).toContain('name, login')
    expect(passwordProblem('AcmePrecision#1', { company: 'Acme Precision' })).toContain('name, login')
    // A distinctive word of the company name is personal; generic words (Works, Pvt, Ltd…) are not
    expect(passwordProblem('dev.delta-2026x', { company: 'Delta Works Pvt Ltd' })).toContain('name, login')
    expect(passwordProblem('heavy works ahead', { company: 'Delta Works Pvt Ltd' })).toBeNull()
    // Short name parts (< 4 letters) are not treated as personal: "Om" inside a password is fine
    expect(passwordProblem('roomy garage door', { name: 'Om Sai' })).toBeNull()
  })
})

describe('one-time passwords (read off a screen, typed by hand)', () => {
  test('three groups of four, no look-alike characters, all different', async () => {
    const { readableTempPassword } = await import('../src/utils/password')
    const seen = new Set<string>()
    for (let i = 0; i < 200; i++) {
      const p = readableTempPassword()
      expect(p).toMatch(/^[A-HJ-NP-Za-km-np-z2-9]{4}-[A-HJ-NP-Za-km-np-z2-9]{4}-[A-HJ-NP-Za-km-np-z2-9]{4}$/)
      expect(p).not.toMatch(/[01OIl]/)
      seen.add(p)
    }
    expect(seen.size).toBe(200)
  })
})

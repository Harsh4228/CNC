// Password rules for every new password (NIST SP 800-63B §5.1.1.2, OWASP ASVS 2.1):
//  - at least 8 characters, up to 128 (and 72 bytes: bcrypt ignores the rest), every character allowed —
//    spaces, emoji and pasting included;
//  - no composition rules ("must contain a symbol") — they make passwords weaker, not stronger;
//  - refused when it is a commonly used / leaked password or a keyboard / repeat pattern, or when it is built
//    from the user's own name, login, e-mail or company.
// The web app mirrors the same checks for the strength meter (apps/web/src/lib/passwordPolicy.ts).
import { AppError } from '@/middleware/errorHandler'

export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 128
export const PASSWORD_MAX_BYTES = 72

/** Passwords at the top of every leaked-password list, and the ones people in a shop pick first. */
const COMMON = new Set([
  'password', 'password1', 'password12', 'password123', 'password@123', 'passw0rd', 'p@ssw0rd', 'p@ssword',
  '12345678', '123456789', '1234567890', '0123456789', '987654321', '11111111', '00000000', '12341234',
  '12121212', '11223344', '87654321', '123123123', '1q2w3e4r', '1qaz2wsx', 'qwertyui', 'qwerty123', 'qwertyuiop',
  'asdfghjk', 'asdf1234', 'zxcvbnm1', 'abcd1234', 'abc12345', 'abcdefgh', 'iloveyou', 'sunshine', 'princess',
  'football', 'baseball', 'cricket1', 'welcome1', 'welcome123', 'welcome@123', 'letmein1', 'trustno1', 'superman',
  'monkey123', 'dragon12', 'master12', 'admin123', 'admin@123', 'admin1234', 'administrator', 'root1234',
  'changeme', 'changeme1', 'default1', 'test1234', 'testing1', 'guest123', 'user1234', 'login123', 'secret12',
  'india123', 'india@123', 'bharat123', 'krishna1', 'ganesh123', 'jaishreeram', 'omsairam', 'mahadev1',
  'company1', 'company123', 'factory1', 'machine1', 'cnc12345', 'cncmes123', 'operator1', 'manager1', 'manager123',
  'qwerty@123', 'pass@123', 'pass1234', 'pass@word1', 'india@1234',
])

const GENERIC_WORDS = new Set([
  'private', 'limited', 'company', 'industries', 'industry', 'works', 'enterprises', 'enterprise', 'engineering',
  'engineers', 'technologies', 'technology', 'tech', 'precision', 'india', 'group', 'manufacturing', 'products',
  'components', 'solutions', 'machines', 'machining', 'tools', 'global', 'international', 'corporation',
])
const normalize = (s: string) => s.toLowerCase().replace(/[\s._-]+/g, '')

const isPattern = (p: string) => {
  const s = p.toLowerCase()
  if (/^(.)\1+$/.test(s)) return true                       // aaaaaaaa
  if (/^(.{1,4})\1+$/.test(s)) return true                  // abcabcabc, 12121212
  const seqs = ['0123456789', '9876543210', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm']
  return seqs.some(seq => seq.includes(s))                   // 12345678, abcdefgh, qwertyui
}

export interface PasswordContext {
  username?: string | null
  email?: string | null
  name?: string | null
  company?: string | null
}

/** Why this new password is not allowed, or null when it is fine. Messages are shown to the user. */
export const passwordProblem = (password: string, ctx: PasswordContext = {}): string | null => {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters`
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters`
  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    return `Too long — at most ${PASSWORD_MAX_BYTES} bytes (fewer characters with accented or non-Latin letters)`
  }
  const n = normalize(password)
  if (COMMON.has(n) || COMMON.has(password.toLowerCase())) return 'This password is too common — it is on lists attackers try first'
  if (isPattern(password)) return 'Avoid repeated characters and keyboard runs like 12345678 or qwertyui'
  // Distinctive words of the company name count too ("Delta" of "Delta Works Pvt Ltd"), generic ones do not
  const companyWords = (ctx.company ?? '').split(/[^A-Za-z0-9]+/).filter((w) => w.length >= 4 && !GENERIC_WORDS.has(w.toLowerCase()))
  const personal = [ctx.username, ctx.email?.split('@')[0], ctx.name, ...(ctx.name?.split(/\s+/) ?? []), ctx.company, ...companyWords]
    .map((v) => normalize(v ?? '')).filter((v) => v.length >= 4)
  if (personal.some(v => n.includes(v))) return 'Do not build the password from your name, login, e-mail or company'
  return null
}

/** Throws a 400 with the reason (for handlers that know the user). */
export const assertPasswordAllowed = (password: string, ctx: PasswordContext = {}) => {
  const problem = passwordProblem(password, ctx)
  if (problem) throw new AppError(problem, 400)
}

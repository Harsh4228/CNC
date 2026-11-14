// Mirror of the server's password rule (apps/api/src/utils/passwordPolicy.ts) for instant feedback while typing.
// The server decides; this only explains. NIST SP 800-63B: length and "not common / not personal", no
// composition rules — so the meter rewards length, not symbols.

export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 128
const PASSWORD_MAX_BYTES = 72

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
  if (/^(.)\1+$/.test(s) || /^(.{1,4})\1+$/.test(s)) return true
  return ['0123456789', '9876543210', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'].some((q) => q.includes(s))
}

export interface PasswordContext { username?: string | null; email?: string | null; name?: string | null; company?: string | null }

export const passwordProblem = (password: string, ctx: PasswordContext = {}): string | null => {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters`
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters`
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) return 'Too long — use fewer characters'
  const n = normalize(password)
  if (COMMON.has(n) || COMMON.has(password.toLowerCase())) return 'Too common — attackers try this first'
  if (isPattern(password)) return 'Avoid repeats and keyboard runs like 12345678'
  // Distinctive words of the company name count too ("Delta" of "Delta Works Pvt Ltd"), generic ones do not
  const companyWords = (ctx.company ?? '').split(/[^A-Za-z0-9]+/).filter((w) => w.length >= 4 && !GENERIC_WORDS.has(w.toLowerCase()))
  const personal = [ctx.username, ctx.email?.split('@')[0], ctx.name, ...(ctx.name?.split(/\s+/) ?? []), ctx.company, ...companyWords]
    .map((v) => normalize(v ?? '')).filter((v) => v.length >= 4)
  if (personal.some((v) => n.includes(v))) return 'Do not use your name, login, e-mail or company'
  return null
}

export type Strength = 0 | 1 | 2 | 3 | 4

/** 0 not allowed · 1 weak · 2 fair · 3 good · 4 strong — mostly length, a little variety. */
export const passwordStrength = (password: string, ctx: PasswordContext = {}): Strength => {
  if (!password || passwordProblem(password, ctx)) return 0
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length
  const score = (password.length >= 16 ? 3 : password.length >= 12 ? 2 : 1) + (kinds >= 3 ? 1 : 0)
  return Math.min(4, score) as Strength
}

export const STRENGTH_LABEL: Record<Strength, string> = { 0: 'Not allowed', 1: 'Weak', 2: 'Fair', 3: 'Good', 4: 'Strong' }

// Two-step sign-in with an authenticator app (TOTP, RFC 6238: HMAC-SHA1, 30-second steps, 6 digits — what Google /
// Microsoft Authenticator, Authy and 1Password expect). OWASP ASVS 2.8 / NIST 800-63B §5.1.4.
//  - the secret is stored encrypted (AES-256-GCM, key derived from JWT_SECRET) — a database dump alone cannot
//    produce codes;
//  - a code is accepted one step either side (clock drift) and never twice (the last used step is remembered);
//  - recovery codes (10, single use) are stored as SHA-256 hashes, like passwords that are random.
import crypto from 'crypto'
import QRCode from 'qrcode'
import { env } from '@/config/env'

const STEP_SEC = 30
const DIGITS = 6
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

const base32Encode = (buf: Buffer) => {
  let bits = 0, value = 0, out = ''
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5 }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

const base32Decode = (s: string) => {
  const clean = s.replace(/=+$/, '').toUpperCase()
  let bits = 0, value = 0
  const out: number[] = []
  for (const ch of clean) {
    const i = B32.indexOf(ch)
    if (i < 0) continue
    value = (value << 5) | i
    bits += 5
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8 }
  }
  return Buffer.from(out)
}

/** A new 160-bit secret, base32 (what authenticator apps take). */
export const newTotpSecret = () => base32Encode(crypto.randomBytes(20))

const codeAt = (secret: string, step: number) => {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(counter).digest()
  const o = h[h.length - 1] & 15
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]
  return String(n % 10 ** DIGITS).padStart(DIGITS, '0')
}

export const currentStep = (now = Date.now()) => Math.floor(now / 1000 / STEP_SEC)

/** The step the code belongs to (one step either side allowed), or null. Steps ≤ lastStep are replays. */
export const verifyTotp = (secret: string, code: string, lastStep: number | null, now = Date.now()): number | null => {
  const c = code.replace(/\s/g, '')
  if (!/^\d{6}$/.test(c)) return null
  const cur = currentStep(now)
  for (const step of [cur - 1, cur, cur + 1]) {
    if (lastStep !== null && step <= lastStep) continue
    const expected = codeAt(secret, step)
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) return step
  }
  return null
}

/** For tests: the code an app would show now. */
export const totpNow = (secret: string, now = Date.now()) => codeAt(secret, currentStep(now))

// ── Secret at rest ─────────────────────────────────────────────────────────

const key = () => crypto.createHash('sha256').update(`cnc-mfa-secret:${env.JWT_SECRET}`).digest()

export const encryptSecret = (secret: string) => {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv)
  const data = Buffer.concat([c.update(secret, 'utf8'), c.final()])
  return `v1:${iv.toString('base64url')}:${c.getAuthTag().toString('base64url')}:${data.toString('base64url')}`
}

export const decryptSecret = (stored: string) => {
  const [v, iv, tag, data] = stored.split(':')
  if (v !== 'v1') throw new Error('Unknown secret format')
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'))
  d.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8')
}

// ── Enrolment and recovery codes ───────────────────────────────────────────

/** otpauth:// link + QR image (data URL) for the app, and the secret to type in by hand. */
export const enrolment = async (issuer: string, account: string, secret: string) => {
  const label = encodeURIComponent(`${issuer}:${account}`)
  const uri = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SEC}`
  const qr = await QRCode.toDataURL(uri, { margin: 1, width: 220 })
  return { uri, qr, secret: secret.replace(/(.{4})/g, '$1 ').trim() }
}

const hashCode = (code: string) => crypto.createHash('sha256').update(code.toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex')

/** 10 codes like "K7Q2-M9XD" and their hashes (only the hashes are stored). */
export const newRecoveryCodes = () => {
  const codes = Array.from({ length: 10 }, () => {
    const raw = base32Encode(crypto.randomBytes(5)).slice(0, 8)
    return `${raw.slice(0, 4)}-${raw.slice(4)}`
  })
  return { codes, hashes: codes.map(hashCode) }
}

/** The stored hashes without the one just used, or null when the code is not a recovery code. */
export const useRecoveryCode = (code: string, hashes: readonly string[]) => {
  const h = hashCode(code)
  return hashes.includes(h) ? hashes.filter(x => x !== h) : null
}

/** A typed code: 6 digits = app code, otherwise a recovery code. */
export const looksLikeTotp = (code: string) => /^\d{6}$/.test(code.replace(/\s/g, ''))

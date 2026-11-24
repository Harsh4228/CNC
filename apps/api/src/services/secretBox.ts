// Encrypted storage of third-party keys a company or the platform enters on screen (its own WhatsApp token, its
// e-invoice / GSP login). Owner-approved exception to CONSTITUTION 4.1 (2026-11-24): such keys are stored in the
// database only as AES-256-GCM ciphertext; the master key stays in the environment (SECRETS_KEY). They are never
// sent back to the browser — screens only see whether a key is set and its last 4 characters.
//
// Format: "v1:<iv b64>:<tag b64>:<ciphertext b64>". Without SECRETS_KEY (development) the key is derived from
// JWT_SECRET, so changing JWT_SECRET then makes stored keys unreadable — production must set SECRETS_KEY.
import crypto from 'crypto'
import { env } from '@/config/env'

const masterKey = (): Buffer => {
  const raw = env.SECRETS_KEY?.trim()
  if (raw) {
    const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64')
    if (key.length !== 32) throw new Error('SECRETS_KEY must be 32 bytes (64 hex characters or 44 base64 characters)')
    return key
  }
  if (env.NODE_ENV === 'production') throw new Error('SECRETS_KEY is not set: stored integration keys cannot be read or written')
  return crypto.createHash('sha256').update(`secret-box:${env.JWT_SECRET}`).digest()
}

export const sealSecret = (plain: string): string => {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKey(), iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return `v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${data.toString('base64')}`
}

/** The plain key, or null when there is none or it cannot be opened (wrong master key, tampered) */
export const openSecret = (sealed: string | null | undefined): string | null => {
  if (!sealed) return null
  const [v, iv, tag, data] = sealed.split(':')
  if (v !== 'v1' || !iv || !tag || !data) return null
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey(), Buffer.from(iv, 'base64'))
    decipher.setAuthTag(Buffer.from(tag, 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8')
  } catch {
    console.error('[secrets] a stored key could not be opened (SECRETS_KEY changed?)')
    return null
  }
}

/** What a screen may see of a stored key: set or not, and the last 4 characters */
export const secretHint = (sealed: string | null | undefined) => {
  const plain = openSecret(sealed)
  return plain ? { set: true, last4: plain.slice(-4) } : { set: false, last4: null }
}

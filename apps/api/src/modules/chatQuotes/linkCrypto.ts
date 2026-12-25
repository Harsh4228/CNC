// The cryptography of the CellMate ↔ MES link (docs/chat-quotes.md). The CellMate server has the same code
// (apps/server/src/mesLink.ts in the CellMate repository): change both together.
//
//   pairing:  each server makes an X25519 key pair; the MES public key travels in the QR, the CellMate public key in
//             the pairing call (with the QR's one-time secret). Both derive the same link key:
//               linkKey = HKDF-SHA256(X25519(own private, peer public), salt = "<mes pub>|<cellmate pub>", "cellmate-mes link v1")
//             and show the same 6-digit confirm code (HKDF of the link key), which the MES admin checks.
//   calls:    every call either way carries X-Link-Id, X-Link-Time (ms), X-Link-Nonce and
//               X-Link-Signature = HMAC-SHA256(linkKey, "<METHOD>\n<path?query>\n<time>\n<nonce>\n<sha256 hex of body>")
//             A call older or newer than 5 minutes, or a nonce seen before, is refused (replay).
import crypto from 'crypto'

export const LINK_INFO = 'cellmate-mes link v1'
export const MAX_SKEW_MS = 5 * 60_000

export interface LinkKeyPair { privateDer: string; publicRaw: string }

/** A new X25519 key pair: private key as pkcs8 DER (base64), public key raw (base64url) */
export const newKeyPair = (): LinkKeyPair => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('x25519')
  return {
    privateDer: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    publicRaw: publicKey.export({ format: 'jwk' }).x as string,
  }
}

const RAW_KEY = /^[A-Za-z0-9_-]{43}$/
export const isRawPublicKey = (v: unknown): v is string => typeof v === 'string' && RAW_KEY.test(v)

/** The link key both sides derive (32 bytes). `mesPub` / `peerPub` order is fixed, whichever side computes it. */
export const deriveLinkKey = (ownPrivateDer: string, peerPublicRaw: string, mesPub: string, cellmatePub: string): Buffer => {
  if (!isRawPublicKey(peerPublicRaw)) throw new Error('Bad public key')
  const privateKey = crypto.createPrivateKey({ key: Buffer.from(ownPrivateDer, 'base64'), format: 'der', type: 'pkcs8' })
  const publicKey = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: peerPublicRaw }, format: 'jwk' })
  const shared = crypto.diffieHellman({ privateKey, publicKey })
  return Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.from(`${mesPub}|${cellmatePub}`), LINK_INFO, 32))
}

/** The 6 digits both screens show; equal only when both servers derived the same key */
export const confirmCodeOf = (linkKey: Buffer): string => {
  const b = Buffer.from(crypto.hkdfSync('sha256', linkKey, Buffer.alloc(0), 'confirm code', 4))
  return String(b.readUInt32BE(0) % 1_000_000).padStart(6, '0')
}

export const sha256Hex = (data: Buffer | string) => crypto.createHash('sha256').update(data).digest('hex')
export const EMPTY_SHA256 = sha256Hex('')

export const canonical = (method: string, pathAndQuery: string, time: string, nonce: string, bodySha256: string) =>
  `${method.toUpperCase()}\n${pathAndQuery}\n${time}\n${nonce}\n${bodySha256}`

export const signCall = (linkKey: Buffer, method: string, pathAndQuery: string, time: string, nonce: string, bodySha256: string) =>
  crypto.createHmac('sha256', linkKey).update(canonical(method, pathAndQuery, time, nonce, bodySha256)).digest('hex')

/** Headers of a signed call (outgoing) */
export const signedHeaders = (linkId: string, linkKey: Buffer, method: string, pathAndQuery: string, body: Buffer | string = '') => {
  const time = String(Date.now())
  const nonce = crypto.randomBytes(16).toString('base64url')
  const bodySha = sha256Hex(body)
  return {
    'x-link-id': linkId,
    'x-link-time': time,
    'x-link-nonce': nonce,
    'x-link-body-sha256': bodySha,
    'x-link-signature': signCall(linkKey, method, pathAndQuery, time, nonce, bodySha),
  }
}

export type SignatureProblem = 'MISSING' | 'STALE' | 'REPLAY' | 'BAD_SIGNATURE' | 'BODY_MISMATCH'

/**
 * Checks a signed call. `bodySha256` = the hash of the body as received (null when the body is a file stream: then the
 * header's hash is signed and the receiver compares it with the stored file's hash afterwards).
 * `seen(nonce)` returns true when the nonce was used before (and records it).
 */
export const verifyCall = (
  linkKey: Buffer,
  call: { method: string; pathAndQuery: string; time?: string; nonce?: string; signature?: string; headerBodySha256?: string; bodySha256: string | null },
  seen: (nonce: string) => boolean,
  now = Date.now(),
): SignatureProblem | null => {
  const { time, nonce, signature, headerBodySha256 } = call
  if (!time || !nonce || !signature || !headerBodySha256) return 'MISSING'
  if (!/^\d{10,16}$/.test(time) || Math.abs(now - Number(time)) > MAX_SKEW_MS) return 'STALE'
  if (call.bodySha256 !== null && call.bodySha256 !== headerBodySha256) return 'BODY_MISMATCH'
  const expected = signCall(linkKey, call.method, call.pathAndQuery, time, nonce, headerBodySha256)
  const a = Buffer.from(expected, 'hex'), b = Buffer.from(/^[0-9a-f]{64}$/.test(signature) ? signature : '', 'hex')
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return 'BAD_SIGNATURE'
  if (seen(nonce)) return 'REPLAY'
  return null
}

/** Remembers nonces for the skew window (per link) — a repeated call is refused */
export class NonceBook {
  private seenAt = new Map<string, number>()
  seen(key: string, now = Date.now()): boolean {
    if (this.seenAt.size > 20_000) for (const [k, t] of this.seenAt) if (now - t > 2 * MAX_SKEW_MS) this.seenAt.delete(k)
    if (this.seenAt.has(key)) return true
    this.seenAt.set(key, now)
    return false
  }
}

/** The QR payload: cellmate-mes:<base64url JSON> */
export interface PairingCode { v: 1; u: string; t: string; l: string; s: string; k: string; n: string }
export const encodePairingCode = (p: PairingCode) => `cellmate-mes:${Buffer.from(JSON.stringify(p)).toString('base64url')}`

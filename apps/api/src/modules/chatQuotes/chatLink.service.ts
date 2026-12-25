// The CellMate link of this company (docs/chat-quotes.md): QR pairing, confirm code, disconnect, and the check of
// every signed call from the CellMate server. Cryptography: ./linkCrypto.ts.
import crypto from 'crypto'
import QRCode from 'qrcode'
import { and, desc, eq, ne, sql } from 'drizzle-orm'
import type { Request, Response, NextFunction } from 'express'
import { db } from '@/config/database'
import { chatLinks } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { sealSecret, openSecret } from '@/services/secretBox'
import { currentTenant } from '@/platform/context'
import { env } from '@/config/env'
import {
  NonceBook, confirmCodeOf, deriveLinkKey, encodePairingCode, isRawPublicKey, newKeyPair, sha256Hex, signedHeaders, verifyCall,
  EMPTY_SHA256,
} from './linkCrypto'

export const PAIRING_MINUTES = 5
type LinkRow = typeof chatLinks.$inferSelect

/** The link that is not revoked (there is at most one) */
export const currentLink = async (): Promise<LinkRow | null> => {
  const [row] = await db.select().from(chatLinks).where(ne(chatLinks.status, 'REVOKED')).orderBy(desc(chatLinks.createdAt)).limit(1)
  return row ?? null
}

/** What the Admin → CellMate screen may see (never a key) */
export const linkView = (l: LinkRow | null) => {
  if (!l) return { status: 'NONE' as const }
  const expired = l.status === 'PENDING' && !!l.pairingExpiresAt && l.pairingExpiresAt < new Date()
  return {
    id: l.id,
    status: expired ? ('EXPIRED' as const) : (l.status as 'PENDING' | 'SCANNED' | 'ACTIVE'),
    peerCompany: l.peerCompany, peerCompanyName: l.peerCompanyName, peerUrl: l.peerUrl,
    pairingExpiresAt: l.pairingExpiresAt, createdAt: l.createdAt, scannedAt: l.scannedAt, connectedAt: l.connectedAt, lastUsedAt: l.lastUsedAt,
  }
}

/** The address the CellMate server calls: this API, under the main address */
export const mesApiBase = () => `${env.APP_URL.replace(/\/$/, '')}/api/v1`

const wiped = { mesPrivateKey: null, linkKey: null, pairingSecretHash: null, confirmCode: null }

/** Ends every link that is not revoked yet (keys wiped). Returns the ones that were connected (to tell CellMate). */
const revokeAll = async (tx: typeof db, userId: string | null, reason: string, ip?: string | null) => {
  const open = await tx.select().from(chatLinks).where(ne(chatLinks.status, 'REVOKED')).for('update')
  for (const l of open) {
    await tx.update(chatLinks).set({ ...wiped, status: 'REVOKED', revokedAt: new Date(), revokedBy: userId }).where(eq(chatLinks.id, l.id))
    if (l.status === 'ACTIVE' || l.status === 'SCANNED') {
      await writeAudit(tx, { userId, action: 'CHAT_LINK_REVOKED', entityType: 'chat_link', entityId: l.id, oldValues: { status: l.status, peerCompany: l.peerCompany }, newValues: { reason }, ipAddress: ip })
    }
  }
  return open.filter((l) => l.status === 'ACTIVE' && l.linkKey && l.peerUrl)
}

/** Tells the CellMate server a link ended (best effort: CellMate also notices on its next call) */
const tellRevoked = (links: LinkRow[]) => {
  for (const l of links) {
    const key = openSecret(l.linkKey)
    if (!key || !l.peerUrl) continue
    void peerCall({ id: l.id, key: Buffer.from(key, 'base64'), peerUrl: l.peerUrl }, 'POST', '/v1/integrations/mes/revoked', {}).catch(() => {})
  }
}

/** Connect / Regenerate: a new QR (valid 5 minutes, once). Any older link — connected or not — ends now. */
export const startPairing = async (userId: string | null, ip?: string | null) => {
  const tenant = currentTenant()
  const keys = newKeyPair()
  const secret = crypto.randomBytes(24).toString('base64url')
  const { link, ended } = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('chat_link'))`)
    const ended = await revokeAll(tx as unknown as typeof db, userId, 'new QR code made', ip)
    const [link] = await tx.insert(chatLinks).values({
      status: 'PENDING', mesPublicKey: keys.publicRaw, mesPrivateKey: sealSecret(keys.privateDer),
      pairingSecretHash: sha256Hex(secret), pairingExpiresAt: new Date(Date.now() + PAIRING_MINUTES * 60_000), createdBy: userId,
    }).returning()
    await writeAudit(tx, { userId, action: 'CHAT_LINK_QR_CREATED', entityType: 'chat_link', entityId: link.id, newValues: { replaced: ended.length }, ipAddress: ip })
    return { link, ended }
  })
  tellRevoked(ended)
  const code = encodePairingCode({ v: 1, u: mesApiBase(), t: tenant.slug, l: link.id, s: secret, k: keys.publicRaw, n: tenant.name })
  const qrSvg = await QRCode.toString(code, { type: 'svg', errorCorrectionLevel: 'M', margin: 1 })
  return { link: linkView(link), code, qrSvg }
}

export interface PairInput { linkId: string; secret: string; publicKey: string; url: string; company: string; companyName: string }

/** The CellMate server scanned the QR: it proves the one-time secret and sends its public key. */
export const pairFromPeer = async (input: PairInput) => {
  if (!isRawPublicKey(input.publicKey)) throw new AppError('Bad public key', 400)
  return db.transaction(async (tx) => {
    const [l] = await tx.select().from(chatLinks).where(eq(chatLinks.id, input.linkId)).for('update')
    const given = Buffer.from(sha256Hex(input.secret))
    const ok = !!l && l.status === 'PENDING' && !!l.pairingSecretHash && !!l.pairingExpiresAt && l.pairingExpiresAt > new Date()
      && crypto.timingSafeEqual(given, Buffer.from(l.pairingSecretHash))
    if (!ok) throw new AppError('This QR code is no longer valid. Make a new one in the MES (Admin → CellMate).', 401, 'PAIRING_INVALID')
    const privateDer = openSecret(l!.mesPrivateKey)
    if (!privateDer) throw new AppError('The MES cannot open its pairing key (server key changed). Make a new QR code.', 500)
    const key = deriveLinkKey(privateDer, input.publicKey, l!.mesPublicKey, input.publicKey)
    await tx.update(chatLinks).set({
      status: 'SCANNED', peerPublicKey: input.publicKey, peerUrl: input.url.replace(/\/$/, ''), peerCompany: input.company, peerCompanyName: input.companyName,
      linkKey: sealSecret(key.toString('base64')), confirmCode: confirmCodeOf(key), scannedAt: new Date(),
      // The secret worked once; the private key is not needed any more once the link key exists
      pairingSecretHash: null, mesPrivateKey: null,
    }).where(eq(chatLinks.id, l!.id))
    await writeAudit(tx, { userId: null, action: 'CHAT_LINK_SCANNED', entityType: 'chat_link', entityId: l!.id, newValues: { peerCompany: input.company, peerCompanyName: input.companyName, peerUrl: input.url } })
    return { status: 'SCANNED' as const, mesCompanyName: currentTenant().name }
  })
}

/** The MES admin types the 6 digits shown in CellMate: equal codes prove both servers hold the same key. */
export const confirmLink = async (userId: string | null, code: string, ip?: string | null) =>
  db.transaction(async (tx) => {
    const [l] = await tx.select().from(chatLinks).where(eq(chatLinks.status, 'SCANNED')).orderBy(desc(chatLinks.createdAt)).limit(1).for('update')
    if (!l) throw new AppError('Nothing to confirm: scan the QR code in CellMate first', 409)
    const a = Buffer.from(code.trim()), b = Buffer.from(l.confirmCode ?? '')
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      await writeAudit(tx, { userId, action: 'CHAT_LINK_CODE_WRONG', entityType: 'chat_link', entityId: l.id, ipAddress: ip })
      throw new AppError('The code is different from the one CellMate shows. Check it, or press Cancel and make a new QR code.', 422, 'CONFIRM_CODE_WRONG')
    }
    const [done] = await tx.update(chatLinks).set({ status: 'ACTIVE', connectedAt: new Date(), connectedBy: userId, confirmCode: null })
      .where(eq(chatLinks.id, l.id)).returning()
    await writeAudit(tx, { userId, action: 'CHAT_LINK_CONNECTED', entityType: 'chat_link', entityId: l.id, newValues: { peerCompany: l.peerCompany, peerCompanyName: l.peerCompanyName }, ipAddress: ip })
    return linkView(done)
  })

/** Disconnect (MES admin) or Cancel a QR. */
export const disconnect = async (userId: string | null, ip?: string | null, reason = 'disconnected in the MES') => {
  const ended = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('chat_link'))`)
    return revokeAll(tx as unknown as typeof db, userId, reason, ip)
  })
  tellRevoked(ended)
}

// ── Signed calls ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface PeerLink { id: string; key: Buffer; peerUrl: string; peerCompany?: string | null; status?: string }
export type PeerRequest = Request & { chatLink?: PeerLink; rawBody?: Buffer }

const nonces = new NonceBook()
const lastTouched = new Map<string, number>()

/**
 * Express middleware: the call must be signed with the link key of this company's link (ACTIVE; SCANNED too when
 * `allowScanned`, for the status check while the admin confirms). Body hash from the raw JSON body (app.ts keeps it
 * for /chat-link); for a file upload (`streamed`) the header's hash is signed and the file is checked after.
 */
export const peerAuth = (opts: { allowScanned?: boolean; streamed?: boolean } = {}) => async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const linkId = String(req.headers['x-link-id'] ?? '')
    if (!/^[0-9a-f-]{36}$/i.test(linkId)) throw new AppError('Not a signed CellMate call', 401, 'LINK_SIGNATURE')
    const [l] = await db.select().from(chatLinks).where(eq(chatLinks.id, linkId)).limit(1)
    const usable = !!l && (l.status === 'ACTIVE' || (opts.allowScanned && l.status === 'SCANNED'))
    const keyB64 = usable ? openSecret(l!.linkKey) : null
    if (!usable || !keyB64) throw new AppError('This CellMate connection has ended. Connect again from Admin → CellMate in the MES.', 401, 'LINK_REVOKED')
    const key = Buffer.from(keyB64, 'base64')
    const raw = (req as PeerRequest).rawBody
    const problem = verifyCall(key, {
      method: req.method, pathAndQuery: req.originalUrl,
      time: req.headers['x-link-time'] as string | undefined, nonce: req.headers['x-link-nonce'] as string | undefined,
      signature: req.headers['x-link-signature'] as string | undefined, headerBodySha256: req.headers['x-link-body-sha256'] as string | undefined,
      bodySha256: opts.streamed ? null : raw?.length ? sha256Hex(raw) : EMPTY_SHA256,
    }, (n) => nonces.seen(`${currentTenant().slug}|${linkId}|${n}`))
    if (problem) throw new AppError(`CellMate call refused (${problem})`, 401, 'LINK_SIGNATURE')
    ;(req as PeerRequest).chatLink = { id: l!.id, key, peerUrl: l!.peerUrl ?? '', peerCompany: l!.peerCompany, status: l!.status }
    // "Last used" for the admin screen, written at most once a minute
    const touchKey = `${currentTenant().slug}|${linkId}`
    if ((lastTouched.get(touchKey) ?? 0) < Date.now() - 60_000) {
      lastTouched.set(touchKey, Date.now())
      void db.update(chatLinks).set({ lastUsedAt: new Date() }).where(eq(chatLinks.id, linkId)).catch(() => {})
    }
    next()
  } catch (err) { next(err) }
}

/** The ACTIVE link with its key, for calls from the MES to CellMate (null when not connected) */
export const activePeer = async (): Promise<PeerLink | null> => {
  const [l] = await db.select().from(chatLinks).where(and(eq(chatLinks.status, 'ACTIVE'))).orderBy(desc(chatLinks.connectedAt)).limit(1)
  const key = l ? openSecret(l.linkKey) : null
  return l && key && l.peerUrl ? { id: l.id, key: Buffer.from(key, 'base64'), peerUrl: l.peerUrl, peerCompany: l.peerCompany, status: l.status } : null
}

/** A signed JSON call to the CellMate server. Throws with CellMate's message when it answers an error. */
export const peerCall = async <T = unknown>(peer: PeerLink, method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> => {
  const url = new URL(peer.peerUrl + path)
  const payload = body === undefined ? '' : JSON.stringify(body)
  const res = await fetch(url, {
    method,
    headers: { ...signedHeaders(peer.id, peer.key, method, url.pathname + url.search, payload), ...(payload ? { 'content-type': 'application/json' } : {}) },
    body: payload || undefined,
    signal: AbortSignal.timeout(15_000),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`CellMate answered ${res.status}: ${text.slice(0, 300)}`)
  return (text ? JSON.parse(text) : null) as T
}

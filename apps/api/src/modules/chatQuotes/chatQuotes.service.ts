// Quote requests from CellMate (docs/chat-quotes.md, step 2): a request comes in from the chat, its files come
// straight from the user's device with a short signed ticket, the shop prices it as a quote part (Quick Quote —
// kept apart from the item master), and Send puts the quotation PDF back in the chat.
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import type { Readable } from 'stream'
import { and, asc, desc, eq, ilike, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { chatLinks, chatQuoteEvents, chatQuoteFiles, chatQuoteRequests, chatQuoteUploads, quickQuotes } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { generateNumber } from '@/utils/numberSequence'
import { currentTenant, runInTenant } from '@/platform/context'
import { activeTenants, usableTenant } from '@/platform/registry'
import { tenantUploadDir } from '@/platform/uploads'
import { assertStorageQuota, trackStorageDelta } from '@/platform/limits'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import { getQuickQuote, quickQuoteDefaults } from '@/modules/sales/quickQuotes'
import { activePeer, mesApiBase, peerCall, type PeerLink } from './chatLink.service'
import { getQuoteTerms } from '@/services/costingSettings'
import { getHsnDefaults } from '@/services/hsnDefaults'
import { buildQuotePdf, logoBytes, quoteBreaks, quotePdfName, type PdfQuote } from './quotePdf'
import { onFileArrived } from './reading'
import { messagesFor, type PeerMessage } from './messages'
import { recordQuoteFee } from './billing'
import { isJobWork, type Supply } from './types'

export const TICKET_MINUTES = 5
export const MAX_FILE_BYTES = 50 * 1024 * 1024
export const MAX_FILES = 6
export type FileKind = 'DRAWING' | 'MODEL' | 'OTHER'

/** What each kind of file may be (by extension; the stored name is our own, never the sender's) */
export const ALLOWED_EXT: Record<FileKind, string[]> = {
  DRAWING: ['pdf', 'dxf', 'dwg', 'png', 'jpg', 'jpeg', 'tif', 'tiff'],
  MODEL: ['step', 'stp', 'igs', 'iges', 'stl', 'x_t', 'x_b', 'sldprt', 'prt', 'ipt', '3mf', 'obj'],
  OTHER: ['pdf', 'png', 'jpg', 'jpeg', 'xlsx', 'xls', 'csv', 'docx', 'doc', 'txt', 'zip'],
}
export const extOf = (name: string) => (path.extname(name).slice(1) || '').toLowerCase()
export const allowedFile = (kind: FileKind, name: string) => ALLOWED_EXT[kind].includes(extOf(name))

const OPEN = ['RECEIVED', 'IN_PROGRESS', 'NEED_INFO', 'QUOTED'] as const
type RequestRow = typeof chatQuoteRequests.$inferSelect

// ── Tickets ──────────────────────────────────────────────────────────────────────────────────────────────────────
// A ticket is "<payload b64url>.<HMAC b64url>": payload {t: company, k: 'u' upload | 'd' download, i: row id,
// r: revision, e: end (ms)}, HMAC with a key derived from the ACTIVE link key — disconnecting or a new QR code
// ends every ticket. An upload ticket works once (the upload row goes PENDING → UPLOADING → DONE).

interface TicketBody { t: string; k: 'u' | 'd'; i: string; r?: number; e: number }
const ticketKey = (linkKey: Buffer) => crypto.createHmac('sha256', linkKey).update('chat-quote ticket v1').digest()

export const makeTicket = (linkKey: Buffer, body: TicketBody) => {
  const payload = Buffer.from(JSON.stringify(body)).toString('base64url')
  return `${payload}.${crypto.createHmac('sha256', ticketKey(linkKey)).update(payload).digest('base64url')}`
}

/** The company a ticket names, unchecked (to open its database, where the key is) */
export const ticketCompany = (token: string): string | null => {
  try {
    const body = JSON.parse(Buffer.from(token.split('.')[0] ?? '', 'base64url').toString('utf8')) as Partial<TicketBody>
    return typeof body.t === 'string' ? body.t : null
  } catch { return null }
}

/** The ticket's content when the signature, the company, the kind and the time are right; else null */
export const readTicket = (linkKey: Buffer, token: string, kind: 'u' | 'd', company: string, now = Date.now()): TicketBody | null => {
  const [payload, sig] = token.split('.')
  if (!payload || !sig) return null
  const want = crypto.createHmac('sha256', ticketKey(linkKey)).update(payload).digest()
  const got = Buffer.from(sig, 'base64url')
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null
  try {
    const body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as TicketBody
    if (body.k !== kind || body.t !== company || typeof body.i !== 'string' || !(body.e > now)) return null
    return body
  } catch { return null }
}

const filesUrl = (token: string) => `${mesApiBase()}/chat-files/${token}`

/** Fresh tickets for the files of a request that have not arrived yet */
const uploadTickets = async (peer: PeerLink, requestId: string) => {
  const expiresAt = new Date(Date.now() + TICKET_MINUTES * 60_000)
  const rows = await db.update(chatQuoteUploads).set({ expiresAt })
    .where(and(eq(chatQuoteUploads.requestId, requestId), eq(chatQuoteUploads.status, 'PENDING'))).returning()
  const slug = currentTenant().slug
  return rows.map((u) => ({
    id: u.id, kind: u.kind, fileName: u.fileName, sizeBytes: u.sizeBytes, expiresAt,
    url: filesUrl(makeTicket(peer.key, { t: slug, k: 'u', i: u.id, e: expiresAt.getTime() })),
  }))
}

// ── From CellMate (signed calls) ─────────────────────────────────────────────────────────────────────────────────

/** The links to the same CellMate company as this one: a new QR code keeps the requests sent before */
const sameCompanyLinks = async (peer: PeerLink) => {
  const [cur] = await db.select({ peerCompany: chatLinks.peerCompany, peerUrl: chatLinks.peerUrl }).from(chatLinks).where(eq(chatLinks.id, peer.id))
  if (!cur?.peerCompany) return [peer.id]
  const rows = await db.select({ id: chatLinks.id }).from(chatLinks)
    .where(and(eq(chatLinks.peerCompany, cur.peerCompany), cur.peerUrl ? eq(chatLinks.peerUrl, cur.peerUrl) : sql`true`))
  return rows.map((r) => r.id)
}

/** A request of this company's CellMate link(s), by CellMate's id (404 otherwise) */
export const findForPeer = async (peer: PeerLink, externalId: string): Promise<RequestRow> => {
  const links = await sameCompanyLinks(peer)
  const [r] = await db.select().from(chatQuoteRequests)
    .where(and(inArray(chatQuoteRequests.linkId, links), eq(chatQuoteRequests.externalId, externalId)))
    .orderBy(desc(chatQuoteRequests.createdAt)).limit(1)
  if (!r) throw new AppError('Quote request not found', 404)
  return r
}

/** The quotations sent for each request (QUOTE events): revision, totals, when */
const revisionsOf = async (requestIds: string[]) => {
  if (!requestIds.length) return new Map<string, RevisionView[]>()
  const rows = await db.select({ requestId: chatQuoteEvents.requestId, payload: chatQuoteEvents.payload, createdAt: chatQuoteEvents.createdAt })
    .from(chatQuoteEvents).where(and(inArray(chatQuoteEvents.requestId, requestIds), eq(chatQuoteEvents.kind, 'QUOTE')))
    .orderBy(asc(chatQuoteEvents.createdAt))
  const out = new Map<string, RevisionView[]>()
  for (const r of rows) {
    const p = r.payload as Partial<RevisionView>
    const list = out.get(r.requestId) ?? []
    list.push({ revision: Number(p.revision ?? 0), quoteNo: String(p.quoteNo ?? ''), total: Number(p.total ?? 0), grandTotal: Number(p.grandTotal ?? 0), gstPct: Number(p.gstPct ?? 0), validUntil: String(p.validUntil ?? ''), breaks: Array.isArray(p.breaks) ? p.breaks : [], sentAt: r.createdAt })
    out.set(r.requestId, list)
  }
  return out
}
export interface RevisionView {
  revision: number; quoteNo: string; total: number; grandTotal: number; gstPct: number; validUntil: string
  breaks: { qty: number; price: number; grandTotal: number }[]; sentAt: Date
}

/** What CellMate may show of a request: never a cost, a margin or a file path */
const peerView = (
  r: RequestRow, revisions: RevisionView[], files: { kind: string; fileName: string; sizeBytes: number }[] = [],
  waiting: { id: string; kind: string; fileName: string }[] = [], messages: PeerMessage[] = [],
) => ({
  id: r.externalId, requestNo: r.requestNo, status: r.status,
  requestedBy: r.requestedBy, requestedByName: r.requestedByName,
  customerName: r.customerName, partName: r.partName, partNo: r.partNo, material: r.material, supply: r.supply, quantities: r.quantities,
  neededBy: r.neededBy, notes: r.notes, createdAt: r.createdAt, updatedAt: r.updatedAt, quotedAt: r.quotedAt,
  revision: r.quoteRevision, latest: revisions[revisions.length - 1] ?? null, revisions, files, waitingFiles: waiting,
  // The shop's questions and the requester's answers (Ask in chat)
  messages,
})

export interface NewRequestInput {
  externalId: string; requestedBy: string; requestedByName?: string | null
  customerName: string; partName: string; partNo?: string | null; material?: string | null
  /** Older CellMate apps do not send it: WITH_MATERIAL */
  supply?: Supply
  quantities: number[]; neededBy?: string | null; notes?: string | null
  files: { kind: FileKind; fileName: string; sizeBytes: number }[]
}

/** A new request from chat. Sending the same request again (same CellMate id) gives the same request back. */
export const createFromPeer = async (peer: PeerLink, input: NewRequestInput) => {
  const [had] = await db.select().from(chatQuoteRequests)
    .where(and(eq(chatQuoteRequests.linkId, peer.id), eq(chatQuoteRequests.externalId, input.externalId))).limit(1)
  let row = had
  if (!row) {
    for (const f of input.files) assertStorageQuota(f.sizeBytes)
    try {
      row = await db.transaction(async (tx) => {
        const [r] = await tx.insert(chatQuoteRequests).values({
          requestNo: await generateNumber('CHAT_QUOTE', tx as unknown as typeof db), linkId: peer.id, externalId: input.externalId,
          requestedBy: input.requestedBy, requestedByName: input.requestedByName ?? null,
          customerName: input.customerName, partName: input.partName, partNo: input.partNo || null, material: input.material || null,
          supply: input.supply ?? 'WITH_MATERIAL',
          quantities: [...new Set(input.quantities)].sort((a, b) => a - b), neededBy: input.neededBy || null, notes: input.notes || null,
        }).returning()
        if (input.files.length) {
          await tx.insert(chatQuoteUploads).values(input.files.map((f) => ({
            requestId: r.id, kind: f.kind, fileName: f.fileName, sizeBytes: f.sizeBytes, expiresAt: new Date(Date.now() + TICKET_MINUTES * 60_000),
          })))
        }
        return r
      })
    } catch (err) {
      // The same request sent twice at once: the other one won, use it
      if ((err as { code?: string }).code !== '23505') throw err
      const [again] = await db.select().from(chatQuoteRequests)
        .where(and(eq(chatQuoteRequests.linkId, peer.id), eq(chatQuoteRequests.externalId, input.externalId))).limit(1)
      if (!again) throw err
      row = again
    }
  }
  return { request: peerView(row, []), uploads: await uploadTickets(peer, row.id) }
}

/** Requests of one CellMate user (or of everyone, for the CellMate admin), newest first */
export const listForPeer = async (peer: PeerLink, requestedBy: string | undefined, page = 1, pageSize = 30) => {
  const links = await sameCompanyLinks(peer)
  const where = and(inArray(chatQuoteRequests.linkId, links), requestedBy ? eq(chatQuoteRequests.requestedBy, requestedBy) : undefined)
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(chatQuoteRequests).where(where)
  const rows = await db.select().from(chatQuoteRequests).where(where)
    .orderBy(desc(chatQuoteRequests.updatedAt)).limit(pageSize).offset((page - 1) * pageSize)
  const [revs, msgs] = await Promise.all([revisionsOf(rows.map((r) => r.id)), messagesFor(rows.map((r) => r.id))])
  return { rows: rows.map((r) => peerView(r, revs.get(r.id) ?? [], [], [], msgs.get(r.id) ?? [])), total, page, pageSize }
}

const filesOf = async (requestId: string) => {
  const [files, waiting] = await Promise.all([
    db.select({ id: chatQuoteFiles.id, kind: chatQuoteFiles.kind, fileName: chatQuoteFiles.fileName, sizeBytes: chatQuoteFiles.sizeBytes, createdAt: chatQuoteFiles.createdAt })
      .from(chatQuoteFiles).where(eq(chatQuoteFiles.requestId, requestId)).orderBy(asc(chatQuoteFiles.createdAt)),
    db.select({ id: chatQuoteUploads.id, kind: chatQuoteUploads.kind, fileName: chatQuoteUploads.fileName, status: chatQuoteUploads.status })
      .from(chatQuoteUploads).where(and(eq(chatQuoteUploads.requestId, requestId), inArray(chatQuoteUploads.status, ['PENDING', 'UPLOADING']))),
  ])
  return { files, waiting }
}

export const getForPeer = async (peer: PeerLink, externalId: string) => {
  const r = await findForPeer(peer, externalId)
  const [{ files, waiting }, revs, msgs] = await Promise.all([filesOf(r.id), revisionsOf([r.id]), messagesFor([r.id])])
  return peerView(
    r, revs.get(r.id) ?? [], files.map(({ kind, fileName, sizeBytes }) => ({ kind, fileName, sizeBytes })),
    waiting.map(({ id, kind, fileName }) => ({ id, kind, fileName })), msgs.get(r.id) ?? [],
  )
}

/** New upload tickets (the old ones ran out, or an upload failed) */
export const ticketsForPeer = async (peer: PeerLink, externalId: string) => {
  const r = await findForPeer(peer, externalId)
  // An upload that broke off half way may be tried again
  await db.update(chatQuoteUploads).set({ status: 'PENDING' })
    .where(and(eq(chatQuoteUploads.requestId, r.id), eq(chatQuoteUploads.status, 'UPLOADING'), lte(chatQuoteUploads.expiresAt, new Date())))
  return { uploads: await uploadTickets(peer, r.id) }
}

/** A 5-minute link to the quotation PDF (the newest, or one revision) */
export const pdfTicketForPeer = async (peer: PeerLink, externalId: string, revision?: number) => {
  const r = await findForPeer(peer, externalId)
  if (r.quoteRevision < 0) throw new AppError('No quotation has been sent for this request yet', 409)
  const rev = revision ?? r.quoteRevision
  if (rev < 0 || rev > r.quoteRevision) throw new AppError('No such revision', 404)
  const expiresAt = new Date(Date.now() + TICKET_MINUTES * 60_000)
  const token = makeTicket(peer.key, { t: currentTenant().slug, k: 'd', i: r.id, r: rev, e: expiresAt.getTime() })
  return { url: filesUrl(token), fileName: quotePdfName(r.requestNo, rev), expiresAt }
}

/**
 * Why the requester may not set this outcome now (null = allowed). Won / lost need a quotation sent — also while the
 * shop's question waits on a quoted request (NEED_INFO after a send): the requester may decide without answering.
 */
export const outcomeRefusal = (cur: { status: string; quoteRevision: number }, status: 'WON' | 'LOST' | 'CANCELLED'): string | null => {
  if (status === 'CANCELLED') return (OPEN as readonly string[]).includes(cur.status) ? null : `This request is ${cur.status.toLowerCase()} — it cannot be withdrawn`
  const sent = ['QUOTED', 'WON', 'LOST'].includes(cur.status) || (cur.status === 'NEED_INFO' && cur.quoteRevision >= 0)
  return sent ? null : 'Won or lost can be marked once the quotation is sent'
}

/** The CellMate user marks the quotation won / lost, or withdraws the request */
export const outcomeFromPeer = async (peer: PeerLink, externalId: string, status: 'WON' | 'LOST' | 'CANCELLED', by: string) => {
  const r = await findForPeer(peer, externalId)
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(chatQuoteRequests).where(eq(chatQuoteRequests.id, r.id)).for('update')
    const refused = outcomeRefusal(cur, status)
    if (refused) throw new AppError(refused, 409)
    // A question still waiting is over: the request is decided
    const [done] = await tx.update(chatQuoteRequests).set({ status, statusBeforeQuestion: null, updatedAt: new Date() }).where(eq(chatQuoteRequests.id, r.id)).returning()
    if (cur.quickQuoteId && status !== 'CANCELLED') await tx.update(quickQuotes).set({ status, updatedAt: new Date() }).where(eq(quickQuotes.id, cur.quickQuoteId))
    await writeAudit(tx, { userId: null, action: 'CHAT_QUOTE_OUTCOME', entityType: 'chat_quote_request', entityId: r.id, oldValues: { status: cur.status }, newValues: { status, by } })
    return done
  }).then(async (done) => {
    // Read after the commit: the full view (with files and messages) so the app does not lose them on screen
    const [{ files, waiting }, revs, msgs] = await Promise.all([filesOf(done.id), revisionsOf([done.id]), messagesFor([done.id])])
    return peerView(
      done, revs.get(done.id) ?? [], files.map(({ kind, fileName, sizeBytes }) => ({ kind, fileName, sizeBytes })),
      waiting.map(({ id, kind, fileName }) => ({ id, kind, fileName })), msgs.get(done.id) ?? [],
    )
  })
}

// ── Files straight from the device (ticket, no signature) ────────────────────────────────────────────────────────

/** Opens the company a ticket names and checks the ticket there. Runs `fn` inside that company. */
export const withTicket = async <T>(token: string, kind: 'u' | 'd', fn: (t: TicketBody) => Promise<T>, write = false): Promise<T> => {
  const slug = ticketCompany(token)
  if (!slug || !/^[a-z0-9-]{1,63}$/.test(slug)) throw new AppError('This link is not valid', 403, 'TICKET_INVALID')
  const tenant = await usableTenant(slug)
  if (!tenant.modules.has('chat_quotes')) throw new AppError("Chat quotations are not included in this company's plan", 403, 'MODULE_DISABLED')
  if (write && tenant.readOnly) throw new AppError('This workspace is read-only (plan ended)', 402, 'PLAN_ENDED')
  return runInTenant(tenant, async () => {
    const peer = await activePeer()
    const body = peer ? readTicket(peer.key, token, kind, slug) : null
    if (!body) throw new AppError('This link has expired. Open the request in CellMate again.', 403, 'TICKET_INVALID')
    return fn(body)
  })
}

const requestDir = (requestId: string) => {
  const dir = path.join(tenantUploadDir(), 'chat-quotes', requestId)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** The upload of one announced file: once, no bigger than announced, the stored name our own */
export const receiveUpload = async (uploadId: string, body: Readable, contentLength: number | null) => {
  const [u] = await db.update(chatQuoteUploads).set({ status: 'UPLOADING' })
    .where(and(eq(chatQuoteUploads.id, uploadId), eq(chatQuoteUploads.status, 'PENDING'))).returning()
  if (!u) throw new AppError('This file has already been sent (or the link was used). Open the request in CellMate again.', 409, 'TICKET_USED')
  const back = () => db.update(chatQuoteUploads).set({ status: 'PENDING' }).where(eq(chatQuoteUploads.id, u.id))
  if (contentLength !== null && contentLength > u.sizeBytes) { await back(); throw new AppError('The file is bigger than announced', 413) }
  const target = path.join(requestDir(u.requestId), `${crypto.randomUUID()}.${extOf(u.fileName) || 'bin'}`)
  const hash = crypto.createHash('sha256')
  let size = 0
  try {
    await new Promise<void>((resolve, reject) => {
      const out = fs.createWriteStream(target, { flags: 'wx' })
      body.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > u.sizeBytes) { body.unpipe(out); out.destroy(); reject(new AppError('The file is bigger than announced', 413)); return }
        hash.update(chunk)
      })
      body.on('error', reject)
      body.on('aborted', () => reject(new AppError('The upload broke off', 400)))
      out.on('error', reject)
      out.on('finish', () => resolve())
      body.pipe(out)
    })
    if (size === 0) throw new AppError('The file is empty', 400)
  } catch (err) {
    await fs.promises.rm(target, { force: true })
    await back()
    throw err
  }
  const sha256 = hash.digest('hex')
  const file = await db.transaction(async (tx) => {
    const [f] = await tx.insert(chatQuoteFiles).values({ requestId: u.requestId, kind: u.kind, fileName: u.fileName, filePath: target, sizeBytes: size, sha256 }).returning()
    await tx.update(chatQuoteUploads).set({ status: 'DONE', fileId: f.id, doneAt: new Date() }).where(eq(chatQuoteUploads.id, u.id))
    await tx.update(chatQuoteRequests).set({ updatedAt: new Date() }).where(eq(chatQuoteRequests.id, u.requestId))
    return f
  })
  await trackStorageDelta(size)
  onFileArrived(u.requestId, u.kind as FileKind)
  return { kind: file.kind, fileName: file.fileName, sizeBytes: size, sha256 }
}

/** The quotation PDF of one revision */
export const quotePdfFile = async (requestId: string, revision: number) => {
  const [r] = await db.select().from(chatQuoteRequests).where(eq(chatQuoteRequests.id, requestId)).limit(1)
  if (!r || revision < 0 || revision > r.quoteRevision) throw new AppError('Quotation not found', 404)
  const file = path.join(requestDir(r.id), `quotation-r${revision}.pdf`)
  if (!fs.existsSync(file)) throw new AppError('Quotation file not found', 404)
  return { path: file, name: quotePdfName(r.requestNo, revision) }
}

// ── MES screens (Sales → Chat quotes) ────────────────────────────────────────────────────────────────────────────

export const listRequests = async (opts: { search?: string; status?: string; page?: number; pageSize?: number }) => {
  const page = opts.page ?? 1, pageSize = opts.pageSize ?? 25
  const s = opts.search?.trim()
  const where = and(
    s ? or(ilike(chatQuoteRequests.requestNo, `%${s}%`), ilike(chatQuoteRequests.customerName, `%${s}%`), ilike(chatQuoteRequests.partName, `%${s}%`), ilike(chatQuoteRequests.partNo, `%${s}%`), ilike(chatQuoteRequests.requestedByName, `%${s}%`)) : undefined,
    opts.status === 'OPEN' ? inArray(chatQuoteRequests.status, ['RECEIVED', 'IN_PROGRESS', 'NEED_INFO']) : opts.status ? eq(chatQuoteRequests.status, opts.status) : undefined,
  )
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(chatQuoteRequests).where(where)
  const rows = await db.select({
    id: chatQuoteRequests.id, requestNo: chatQuoteRequests.requestNo, createdAt: chatQuoteRequests.createdAt, updatedAt: chatQuoteRequests.updatedAt,
    requestedByName: chatQuoteRequests.requestedByName, requestedBy: chatQuoteRequests.requestedBy, customerName: chatQuoteRequests.customerName,
    partName: chatQuoteRequests.partName, partNo: chatQuoteRequests.partNo, quantities: chatQuoteRequests.quantities, neededBy: chatQuoteRequests.neededBy,
    status: chatQuoteRequests.status, quoteRevision: chatQuoteRequests.quoteRevision, quotedAt: chatQuoteRequests.quotedAt, quickQuoteNo: quickQuotes.quoteNo,
    files: sql<number>`(select count(*)::int from chat_quote_files f where f.request_id = ${chatQuoteRequests.id})`,
    waitingFiles: sql<number>`(select count(*)::int from chat_quote_uploads u where u.request_id = ${chatQuoteRequests.id} and u.status <> 'DONE')`,
  }).from(chatQuoteRequests).leftJoin(quickQuotes, eq(chatQuoteRequests.quickQuoteId, quickQuotes.id))
    .where(where).orderBy(desc(chatQuoteRequests.createdAt)).limit(pageSize).offset((page - 1) * pageSize)
  return { rows, total, page, pageSize }
}

const requestRow = async (id: string) => {
  const [r] = await db.select().from(chatQuoteRequests).where(eq(chatQuoteRequests.id, id)).limit(1)
  if (!r) throw new AppError('Quote request not found', 404)
  return r
}

export const getRequest = async (id: string) => {
  const r = await requestRow(id)
  const [{ files, waiting }, revs, quote] = await Promise.all([
    filesOf(r.id), revisionsOf([r.id]),
    r.quickQuoteId ? getQuickQuote(r.quickQuoteId).catch(() => null) : Promise.resolve(null),
  ])
  const [link] = await db.select({ peerCompanyName: chatLinks.peerCompanyName, status: chatLinks.status }).from(chatLinks).where(eq(chatLinks.id, r.linkId))
  return {
    ...r, files, waitingFiles: waiting, revisions: revs.get(r.id) ?? [],
    from: link ? { companyName: link.peerCompanyName, connected: link.status === 'ACTIVE' } : null,
    // The price only — costs stay on the Quick Quote screen (with its own rights)
    quote: quote ? { id: quote.id, quoteNo: quote.quoteNo, status: quote.status, qty: quote.priced.qty, price: quote.priced.price, total: quote.priced.total, grandTotal: quote.priced.grandTotal, steps: quote.steps.length, warnings: quote.priced.warnings } : null,
  }
}

export const requestFile = async (id: string, fileId: string) => {
  const [f] = await db.select().from(chatQuoteFiles).where(and(eq(chatQuoteFiles.id, fileId), eq(chatQuoteFiles.requestId, id))).limit(1)
  if (!f || !fs.existsSync(f.filePath)) throw new AppError('File not found', 404)
  return { path: f.filePath, name: f.fileName }
}

/** Status change told to CellMate (outbox) */
export const statusEvent = (requestId: string, status: string, userId: string | null) =>
  ({ requestId, kind: 'STATUS', payload: { status }, createdBy: userId })

/** Make the quote part for a request (a Quick Quote row, filled from the request). Pressed twice: the same one. */
export const makeQuote = async (id: string, userId: string | null) => {
  const defaults = await quickQuoteDefaults()
  const result = await db.transaction(async (tx) => {
    const [r] = await tx.select().from(chatQuoteRequests).where(eq(chatQuoteRequests.id, id)).for('update')
    if (!r) throw new AppError('Quote request not found', 404)
    if (r.quickQuoteId) return { quickQuoteId: r.quickQuoteId, started: false }
    if (!(OPEN as readonly string[]).includes(r.status)) throw new AppError(`This request is ${r.status.toLowerCase()}`, 409)
    const [q] = await tx.insert(quickQuotes).values({
      quoteNo: await generateNumber('QUICK_QUOTE', tx as unknown as typeof db), leadName: r.customerName, customerId: r.customerId,
      itemName: r.partName, partNo: r.partNo, material: r.material, qty: Math.max(1, r.quantities[0] ?? 1),
      marginPct: String(defaults.marginPct ?? 20), gstPct: String(defaults.gstPct ?? 18),
      // Its notes print on the customer's quotation: left for the engineer (the request's own notes stay on the request)
      notes: null, createdBy: userId,
    }).returning({ id: quickQuotes.id })
    const status = r.status === 'RECEIVED' ? 'IN_PROGRESS' : r.status
    await tx.update(chatQuoteRequests).set({ quickQuoteId: q.id, status, updatedAt: new Date() }).where(eq(chatQuoteRequests.id, id))
    if (status !== r.status) await tx.insert(chatQuoteEvents).values(statusEvent(id, status, userId))
    await writeAudit(tx, { userId, action: 'CHAT_QUOTE_STARTED', entityType: 'chat_quote_request', entityId: id, newValues: { quickQuoteId: q.id } })
    return { quickQuoteId: q.id, started: true }
  })
  if (result.started) kickOutbox()
  return result
}

/** The quotation as it would go out (from the quote part as it is now) */
const pdfData = async (r: RequestRow, revision: number, preview: boolean): Promise<PdfQuote> => {
  if (!r.quickQuoteId) throw new AppError('Make the quote first (Make quote), then price it', 409)
  const q = await getQuickQuote(r.quickQuoteId)
  if (!(q.priced.price > 0)) throw new AppError(`${q.quoteNo} has no price yet — open it and add its steps or costs`, 422)
  const quantities = r.quantities.length ? r.quantities : [q.priced.qty]
  const jobWork = isJobWork(r.supply)
  const [company, terms, hsn] = await Promise.all([companyDetails(), getQuoteTerms(), getHsnDefaults()])
  return {
    requestNo: r.requestNo, quoteNo: q.quoteNo, revision, date: new Date(), validityDays: q.validityDays ?? 15, preview,
    company: { ...company, logo: logoBytes(company.printLogoUrl) },
    customerName: q.customerName ?? q.leadName, requestedByName: r.requestedByName, enquiryDate: r.createdAt,
    part: {
      name: q.itemName, partNo: q.partNo, drawingNo: q.drawingNo || r.reading?.drawingNo || null,
      drawingRevision: r.reading?.drawingRevision ?? null, material: q.material,
    },
    supply: jobWork ? 'JOB_WORK' : 'WITH_MATERIAL',
    inputPiece: jobWork ? r.plan?.material.stock ?? null : null,
    // Job work is a service (SAC); a part with our material is goods (HSN) — Admin → Company settings
    hsn: jobWork ? hsn.jobWork ?? JOB_WORK_SAC : hsn.goods,
    neededBy: r.neededBy,
    operations: q.steps.map((s) => s.name),
    breaks: quoteBreaks(q.priced.price, quantities, q.priced.oneTimeTotal, q.priced.gstPct),
    oneTimeCharges: q.priced.oneTimeCharges, gstPct: q.priced.gstPct, notes: q.notes,
    terms: { payment: terms.paymentTerms, delivery: terms.deliveryTerms, freight: terms.freightTerms, other: terms.otherTerms.split('\n') },
  }
}

/** SAC of job work on goods owned by others (manufacturing services on physical inputs), when the company set none */
export const JOB_WORK_SAC = '998898'

export const previewQuote = async (id: string) => {
  const r = await requestRow(id)
  const data = await pdfData(r, r.quoteRevision + 1, true)
  return { pdf: await buildQuotePdf(data), name: quotePdfName(r.requestNo, data.revision) }
}

/** Send: the PDF is made, kept, and goes to the requester's chat (outbox). Sending again = the next revision. */
export const sendQuote = async (id: string, userId: string | null, ip?: string | null) => {
  if (!(await activePeer())) throw new AppError('CellMate is not connected (Admin → CellMate) — the quotation cannot reach the chat', 409)
  const out = await db.transaction(async (tx) => {
    const [r] = await tx.select().from(chatQuoteRequests).where(eq(chatQuoteRequests.id, id)).for('update')
    if (!r) throw new AppError('Quote request not found', 404)
    if (!(OPEN as readonly string[]).includes(r.status)) throw new AppError(`This request is ${r.status.toLowerCase()} — nothing more can be sent`, 409)
    const revision = r.quoteRevision + 1
    const data = await pdfData(r, revision, false)
    const pdf = await buildQuotePdf(data)
    const file = path.join(requestDir(r.id), `quotation-r${revision}.pdf`)
    await fs.promises.writeFile(file, pdf)
    try {
      const top = data.breaks[0]
      const validUntil = new Date(data.date.getTime() + data.validityDays * 86_400_000).toISOString().slice(0, 10)
      await tx.update(chatQuoteRequests).set({ status: 'QUOTED', quoteRevision: revision, pdfPath: file, quotedAt: new Date(), updatedAt: new Date() }).where(eq(chatQuoteRequests.id, id))
      await tx.update(quickQuotes).set({ status: 'SENT', updatedAt: new Date() }).where(eq(quickQuotes.id, r.quickQuoteId!))
      await tx.insert(chatQuoteEvents).values({
        requestId: id, kind: 'QUOTE', createdBy: userId,
        payload: {
          revision, quoteNo: data.quoteNo, total: top.total, grandTotal: top.grandTotal, gstPct: data.gstPct, validUntil,
          breaks: data.breaks.map((b) => ({ qty: b.qty, price: b.price, grandTotal: b.grandTotal })),
        },
      })
      await writeAudit(tx, { userId, action: 'CHAT_QUOTE_SENT', entityType: 'chat_quote_request', entityId: id, newValues: { revision, quoteNo: data.quoteNo, grandTotal: top.grandTotal }, ipAddress: ip })
      // Pay as you use: the quotation fee, once per request (billing.ts)
      await recordQuoteFee(tx, id, revision, userId)
    } catch (err) {
      await fs.promises.rm(file, { force: true })
      throw err
    }
    return { revision, size: pdf.length }
  })
  await trackStorageDelta(out.size)
  kickOutbox()
  return getRequest(id)
}

// ── Outbox: events to the CellMate server, retried until it has them ─────────────────────────────────────────────

const sending = new Set<string>()
const backoffSql = sql`now() + (least(30 * power(2, ${chatQuoteEvents.attempts}), 3600) || ' seconds')::interval`

/** Sends what is waiting (inside one company). Never throws. */
export const deliverEvents = async (): Promise<number> => {
  const slug = currentTenant().slug
  if (sending.has(slug)) return 0
  sending.add(slug)
  try {
    const peer = await activePeer()
    if (!peer) return 0
    const links = await sameCompanyLinks(peer)
    const due = await db.select({
      id: chatQuoteEvents.id, kind: chatQuoteEvents.kind, payload: chatQuoteEvents.payload, createdAt: chatQuoteEvents.createdAt,
      externalId: chatQuoteRequests.externalId, requestNo: chatQuoteRequests.requestNo, requestedBy: chatQuoteRequests.requestedBy, status: chatQuoteRequests.status,
    }).from(chatQuoteEvents).innerJoin(chatQuoteRequests, eq(chatQuoteEvents.requestId, chatQuoteRequests.id))
      .where(and(isNull(chatQuoteEvents.sentAt), lte(chatQuoteEvents.nextAttemptAt, new Date()), inArray(chatQuoteRequests.linkId, links)))
      .orderBy(asc(chatQuoteEvents.createdAt)).limit(50)
    if (!due.length) return 0
    const ids = due.map((e) => e.id)
    try {
      await peerCall(peer, 'POST', '/v1/integrations/mes/events', {
        events: due.map((e) => ({ id: e.id, kind: e.kind, requestId: e.externalId, requestNo: e.requestNo, requestedBy: e.requestedBy, status: e.status, payload: e.payload, at: e.createdAt })),
      })
      await db.update(chatQuoteEvents).set({ sentAt: new Date(), lastError: null }).where(inArray(chatQuoteEvents.id, ids))
      return ids.length
    } catch (err) {
      await db.update(chatQuoteEvents).set({ attempts: sql`${chatQuoteEvents.attempts} + 1`, nextAttemptAt: backoffSql, lastError: String((err as Error).message).slice(0, 500) })
        .where(inArray(chatQuoteEvents.id, ids))
      return 0
    }
  } catch (err) {
    console.error(`[chat-quotes] delivering events of ${slug} failed:`, err)
    return 0
  } finally {
    sending.delete(slug)
  }
}

/** Right after a change: try now (the sweep retries what fails) */
export const kickOutbox = () => { void deliverEvents() }

/** Every 30 s, every company with chat quotations. Returns a function that stops it. */
export const startChatQuoteOutbox = (): (() => void) => {
  let running = false
  const sweep = async () => {
    if (running) return
    running = true
    try {
      for (const tenant of await activeTenants()) {
        if (!tenant.modules.has('chat_quotes')) continue
        try { await runInTenant(tenant, deliverEvents) } catch (err) { console.error(`[chat-quotes] outbox of ${tenant.slug} failed:`, err) }
      }
    } catch (err) {
      console.error('[chat-quotes] listing companies failed:', err)
    } finally {
      running = false
    }
  }
  const timer = setInterval(() => { void sweep() }, 30_000)
  timer.unref?.()
  return () => clearInterval(timer)
}

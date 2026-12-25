// Step 3 "Ask in chat" (docs/chat-quotes.md): the engineer asks the requester a question from the request page. It is
// kept here (chat_quote_messages, SHOP) and goes to CellMate through the outbox (a MESSAGE event, same transaction);
// the request waits (NEED_INFO) and remembers where it was. The requester's answer comes back as a signed call
// (CHAT, idempotent by CellMate's message id) and puts the request back where it was.
import crypto from 'crypto'
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { chatQuoteEvents, chatQuoteMessages, chatQuoteRequests, employees, users } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { activePeer, type PeerLink } from './chatLink.service'
import { getForPeer, kickOutbox } from './chatQuotes.service'

/** A message on a request as CellMate shows it */
export interface PeerMessage {
  id: string
  /** SHOP: a question / note from the MES · CHAT: from the CellMate user */
  direction: 'SHOP' | 'CHAT'
  author: string | null
  body: string
  createdAt: Date
}

export const MAX_MESSAGE_CHARS = 4000
/** The newest messages kept in a view, per request (a thread is a few questions; this keeps every answer bounded) */
export const MAX_MESSAGES_SHOWN = 100

// ── The rules (pure, tested in tests/chatQuotesMessages.test.ts) ────────────────────────────────────────────────────

/** Where a request may be when the shop asks, and where an answer may send it back to */
export const RESUMABLE = ['RECEIVED', 'IN_PROGRESS', 'QUOTED'] as const
/** The requester may write while the request is open; won, lost and withdrawn requests are closed */
export const OPEN_FOR_MESSAGES = [...RESUMABLE, 'NEED_INFO'] as const

const isResumable = (s: string | null | undefined): s is (typeof RESUMABLE)[number] => !!s && (RESUMABLE as readonly string[]).includes(s)
const closedText = (status: string) => ({ WON: 'won', LOST: 'lost', CANCELLED: 'withdrawn' } as Record<string, string>)[status] ?? status.toLowerCase()

/**
 * The shop asks: the request waits for the answer (NEED_INFO) and remembers where it was. A second question while one
 * waits keeps the status saved by the first. Throws 409 on a closed request.
 */
export const afterQuestion = (status: string, saved: string | null): { status: 'NEED_INFO'; statusBeforeQuestion: string } => {
  if (status === 'NEED_INFO') return { status: 'NEED_INFO', statusBeforeQuestion: isResumable(saved) ? saved : 'IN_PROGRESS' }
  if (!isResumable(status)) throw new AppError(`This request is ${closedText(status)} — no more questions can be asked`, 409)
  return { status: 'NEED_INFO', statusBeforeQuestion: status }
}

/**
 * The requester writes: a waiting request (NEED_INFO) goes back to where it was before the question (IN_PROGRESS when
 * that is unknown) and forgets it; in any other status a message is a note and changes nothing (null).
 */
export const afterAnswer = (status: string, saved: string | null): { status: string; statusBeforeQuestion: null } | null =>
  status === 'NEED_INFO' ? { status: isResumable(saved) ? saved : 'IN_PROGRESS', statusBeforeQuestion: null } : null

/**
 * A message from CellMate: SAME — this message id is already here (a resend), nothing is added, even if the request
 * closed since; CLOSED — new, but the request is won / lost / withdrawn; NEW — store it.
 */
export const replyDecision = (alreadyHere: boolean, status: string): 'SAME' | 'CLOSED' | 'NEW' =>
  alreadyHere ? 'SAME' : (OPEN_FOR_MESSAGES as readonly string[]).includes(status) ? 'NEW' : 'CLOSED'

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The messages of these requests (the newest MAX_MESSAGES_SHOWN of each), oldest first */
export const messagesFor = async (requestIds: string[]): Promise<Map<string, PeerMessage[]>> => {
  const out = new Map<string, PeerMessage[]>()
  if (!requestIds.length) return out
  const newest = db.select({
    id: chatQuoteMessages.id, requestId: chatQuoteMessages.requestId, direction: chatQuoteMessages.direction,
    author: chatQuoteMessages.author, body: chatQuoteMessages.body, createdAt: chatQuoteMessages.createdAt,
    rn: sql<number>`row_number() over (partition by ${chatQuoteMessages.requestId} order by ${chatQuoteMessages.createdAt} desc, ${chatQuoteMessages.id} desc)`.as('rn'),
  }).from(chatQuoteMessages).where(inArray(chatQuoteMessages.requestId, requestIds)).as('m')
  const rows = await db.select().from(newest).where(lte(newest.rn, MAX_MESSAGES_SHOWN)).orderBy(asc(newest.createdAt), asc(newest.id))
  for (const r of rows) {
    const list = out.get(r.requestId) ?? []
    list.push({ id: r.id, direction: r.direction === 'SHOP' ? 'SHOP' : 'CHAT', author: r.author, body: r.body, createdAt: r.createdAt })
    out.set(r.requestId, list)
  }
  return out
}

/** The thread of one request, for the MES request page */
export const listMessages = async (requestId: string): Promise<PeerMessage[]> => {
  const [r] = await db.select({ id: chatQuoteRequests.id }).from(chatQuoteRequests).where(eq(chatQuoteRequests.id, requestId)).limit(1)
  if (!r) throw new AppError('Quote request not found', 404)
  return (await messagesFor([r.id])).get(r.id) ?? []
}

// ── The shop asks (MES) ──────────────────────────────────────────────────────────────────────────────────────────────

/** The name the requester sees under a question: the employee's name, else the login */
const authorName = async (userId: string) => {
  const [u] = await db.select({ name: employees.name, username: users.username, email: users.email })
    .from(users).leftJoin(employees, eq(users.employeeId, employees.id)).where(eq(users.id, userId)).limit(1)
  return u?.name || u?.username || u?.email || 'The shop'
}

/** Ask in chat: the question goes to the requester's Quotations screen; the request waits for the answer */
export const askInChat = async (requestId: string, userId: string, body: string, ip?: string | null) => {
  if (!(await activePeer())) throw new AppError('CellMate is not connected (Admin → CellMate) — the question cannot reach the chat', 409)
  const author = await authorName(userId)
  const out = await db.transaction(async (tx) => {
    const [r] = await tx.select().from(chatQuoteRequests).where(eq(chatQuoteRequests.id, requestId)).for('update')
    if (!r) throw new AppError('Quote request not found', 404)
    const next = afterQuestion(r.status, r.statusBeforeQuestion)
    // The event id is also the message's external id: CellMate shows the question once, however often it is resent
    const eventId = crypto.randomUUID()
    const [m] = await tx.insert(chatQuoteMessages).values({ requestId, direction: 'SHOP', externalId: eventId, author, body }).returning()
    await tx.insert(chatQuoteEvents).values({ id: eventId, requestId, kind: 'MESSAGE', payload: { messageId: m.id, body, author }, createdBy: userId })
    await tx.update(chatQuoteRequests).set({ ...next, updatedAt: new Date() }).where(eq(chatQuoteRequests.id, requestId))
    await writeAudit(tx, {
      userId, action: 'CHAT_QUOTE_QUESTION', entityType: 'chat_quote_request', entityId: requestId,
      oldValues: { status: r.status }, newValues: { status: next.status, messageId: m.id, chars: body.length }, ipAddress: ip,
    })
    const message: PeerMessage = { id: m.id, direction: 'SHOP', author: m.author, body: m.body, createdAt: m.createdAt }
    return { message, status: next.status, requestedBy: r.requestedBy, requestedByName: r.requestedByName }
  })
  kickOutbox()
  return out
}

// ── The requester answers (signed call from CellMate) ────────────────────────────────────────────────────────────────

export interface PeerReplyInput {
  /** CellMate's id of the message: sending it again adds nothing */
  externalId: string
  body: string
  /** Who wrote it in CellMate (account id, set by the CellMate server) and their name */
  by: string
  byName?: string | null
}

/** A message from the requester (an answer to the shop's question, or a note). Returns the request as CellMate sees it. */
export const replyFromPeer = async (peer: PeerLink, requestExternalId: string, input: PeerReplyInput) => {
  // The same lookup as every other CellMate call (this company's links only; 404 otherwise); the request number is unique
  const before = await getForPeer(peer, requestExternalId)
  const [row] = await db.select({ id: chatQuoteRequests.id }).from(chatQuoteRequests).where(eq(chatQuoteRequests.requestNo, before.requestNo)).limit(1)
  if (!row) throw new AppError('Quote request not found', 404)
  const added = await db.transaction(async (tx) => {
    const [r] = await tx.select().from(chatQuoteRequests).where(eq(chatQuoteRequests.id, row.id)).for('update')
    const [had] = await tx.select({ id: chatQuoteMessages.id }).from(chatQuoteMessages)
      .where(and(eq(chatQuoteMessages.requestId, r.id), eq(chatQuoteMessages.externalId, input.externalId))).limit(1)
    const decision = replyDecision(!!had, r.status)
    if (decision === 'SAME') return false
    if (decision === 'CLOSED') throw new AppError(`This request is ${closedText(r.status)} — nothing more can be added to it`, 409)
    const [m] = await tx.insert(chatQuoteMessages).values({
      requestId: r.id, direction: 'CHAT', externalId: input.externalId, author: input.byName || input.by, body: input.body,
    }).onConflictDoNothing().returning({ id: chatQuoteMessages.id })
    if (!m) return false
    const next = afterAnswer(r.status, r.statusBeforeQuestion)
    await tx.update(chatQuoteRequests).set({ ...(next ?? {}), updatedAt: new Date() }).where(eq(chatQuoteRequests.id, r.id))
    await writeAudit(tx, {
      userId: null, action: 'CHAT_QUOTE_ANSWER', entityType: 'chat_quote_request', entityId: r.id,
      oldValues: { status: r.status }, newValues: { status: next?.status ?? r.status, messageId: m.id, by: input.by, chars: input.body.length },
    })
    return true
  })
  return added ? getForPeer(peer, requestExternalId) : before
}

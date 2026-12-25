// Step 8 — is the CellMate connection healthy? (docs/chat-quotes.md; Admin → CellMate → Connection health)
// The link (connected since, CellMate's last call), the outbox to CellMate (waiting, failing with the last error and
// the next try, last delivered, how long the oldest one waits), requests whose files never arrived, and requests
// whose drawing reading / routing plan has been RUNNING for more than 15 minutes (the job died, e.g. a restart).
// Retry now: the waiting events are due at once and one delivery runs while the admin waits.
import { and, asc, eq, gt, inArray, isNull, lte, ne, notInArray, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { chatLinks, chatQuoteEvents, chatQuoteRequests, chatQuoteUploads } from '@/db/schema'
import { currentLink, linkView } from './chatLink.service'
import { deliverEvents } from './chatQuotes.service'

export const STUCK_MINUTES = 15
/** Files not arrived after this long: the requester probably has to press Send again in CellMate */
export const FILES_LATE_HOURS = 24
/** Something waiting in the outbox longer than this while it fails is a problem, not a blip */
export const OUTBOX_LATE_MINUTES = 60
const LIST = 10
const OPEN = ['RECEIVED', 'IN_PROGRESS', 'NEED_INFO', 'QUOTED']

export interface HealthInput {
  now: Date
  link: { status: string; peerCompanyName: string | null; connectedAt: Date | null; lastUsedAt: Date | null }
  outbox: {
    /** Not delivered yet (to the CellMate company connected now, or waiting for a connection) */
    pending: number
    /** Of those, tried and failed at least once */
    failing: number
    lastError: string | null
    nextTryAt: Date | null
    lastDeliveredAt: Date | null
    oldestPendingAt: Date | null
    /** Waiting for a CellMate company that is no longer the connected one: they will not be delivered */
    otherLink: number
  }
  waitingFiles: { total: number; rows: { id: string; requestNo: string; files: number; since: Date }[] }
  stuck: { id: string; requestNo: string; step: 'READING' | 'PLAN'; since: Date }[]
}

const minutesBetween = (from: Date | null, to: Date) => (from ? Math.max(0, Math.floor((to.getTime() - from.getTime()) / 60_000)) : null)

/** The cut-off for "running too long" */
export const stuckBefore = (now: Date) => new Date(now.getTime() - STUCK_MINUTES * 60_000)

/** Plain-language problems and one level (OK / WARN / ERROR) from the numbers — what the card shows on top */
export const summarizeHealth = (h: HealthInput) => {
  const problems: string[] = []
  let level: 'OK' | 'WARN' | 'ERROR' = 'OK'
  const raise = (to: 'WARN' | 'ERROR', text: string) => { problems.push(text); if (to === 'ERROR' || level === 'OK') level = to }
  const oldestPendingMinutes = minutesBetween(h.outbox.oldestPendingAt, h.now)
  const connected = h.link.status === 'ACTIVE'

  if (!connected && h.outbox.pending > 0) raise('ERROR', `${h.outbox.pending} update(s) for CellMate are waiting: CellMate is not connected.`)
  else if (h.outbox.failing > 0) {
    const late = (oldestPendingMinutes ?? 0) >= OUTBOX_LATE_MINUTES
    raise(late ? 'ERROR' : 'WARN', `${h.outbox.failing} update(s) could not be delivered to CellMate${h.outbox.lastError ? `: ${h.outbox.lastError}` : ''}.`)
  }
  if (h.outbox.otherLink > 0) raise('WARN', `${h.outbox.otherLink} update(s) belong to an earlier CellMate connection and will not be delivered.`)
  const late = h.waitingFiles.rows.filter((w) => h.now.getTime() - w.since.getTime() >= FILES_LATE_HOURS * 3_600_000).length
  if (late) raise('WARN', `${late} request(s) have waited more than ${FILES_LATE_HOURS} hours for their files — the requester may have to send them again.`)
  if (h.stuck.length) raise('WARN', `${h.stuck.length} request(s) have been reading the drawing or planning the routing for more than ${STUCK_MINUTES} minutes — open them and run it again.`)

  return { ...h, connected, oldestPendingMinutes, level, problems }
}

/** The links of the CellMate company connected now (a new QR code keeps the requests sent before) */
const sameCompanyLinkIds = async (link: typeof chatLinks.$inferSelect) => {
  if (!link.peerCompany) return [link.id]
  const rows = await db.select({ id: chatLinks.id }).from(chatLinks)
    .where(and(eq(chatLinks.peerCompany, link.peerCompany), link.peerUrl ? eq(chatLinks.peerUrl, link.peerUrl) : sql`true`))
  return rows.map((r) => r.id)
}

export const connectionHealth = async (now = new Date()) => {
  const link = await currentLink()
  const view = linkView(link)
  // Connected: only what goes to that CellMate company counts as waiting; the rest will never be sent
  const linkIds = link && link.status === 'ACTIVE' ? await sameCompanyLinkIds(link) : null
  const mine = linkIds ? inArray(chatQuoteRequests.linkId, linkIds) : undefined
  const unsent = isNull(chatQuoteEvents.sentAt)

  const [[outbox], [lastFail], [delivered], [other], waitingTotal, waitingRows, stuck] = await Promise.all([
    db.select({
      pending: sql<number>`count(*)::int`,
      failing: sql<number>`count(*) filter (where ${chatQuoteEvents.attempts} > 0)::int`,
      nextTryAt: sql<Date | null>`min(${chatQuoteEvents.nextAttemptAt})`.mapWith(chatQuoteEvents.nextAttemptAt),
      oldestPendingAt: sql<Date | null>`min(${chatQuoteEvents.createdAt})`.mapWith(chatQuoteEvents.createdAt),
    }).from(chatQuoteEvents).innerJoin(chatQuoteRequests, eq(chatQuoteEvents.requestId, chatQuoteRequests.id)).where(and(unsent, mine)),
    // The most recent failure: its retry is the furthest away (the back-off doubles)
    db.select({ lastError: chatQuoteEvents.lastError }).from(chatQuoteEvents)
      .innerJoin(chatQuoteRequests, eq(chatQuoteEvents.requestId, chatQuoteRequests.id))
      .where(and(unsent, mine, gt(chatQuoteEvents.attempts, 0))).orderBy(sql`${chatQuoteEvents.nextAttemptAt} desc`).limit(1),
    db.select({ at: sql<Date | null>`max(${chatQuoteEvents.sentAt})`.mapWith(chatQuoteEvents.sentAt) }).from(chatQuoteEvents),
    linkIds
      ? db.select({ n: sql<number>`count(*)::int` }).from(chatQuoteEvents).innerJoin(chatQuoteRequests, eq(chatQuoteEvents.requestId, chatQuoteRequests.id))
        .where(and(unsent, notInArray(chatQuoteRequests.linkId, linkIds)))
      : Promise.resolve([{ n: 0 }]),
    db.select({ n: sql<number>`count(distinct ${chatQuoteUploads.requestId})::int` }).from(chatQuoteUploads)
      .innerJoin(chatQuoteRequests, eq(chatQuoteUploads.requestId, chatQuoteRequests.id))
      .where(and(ne(chatQuoteUploads.status, 'DONE'), inArray(chatQuoteRequests.status, OPEN))),
    db.select({
      id: chatQuoteRequests.id, requestNo: chatQuoteRequests.requestNo,
      files: sql<number>`count(*)::int`, since: sql<Date>`min(${chatQuoteUploads.createdAt})`.mapWith(chatQuoteUploads.createdAt),
    }).from(chatQuoteUploads).innerJoin(chatQuoteRequests, eq(chatQuoteUploads.requestId, chatQuoteRequests.id))
      .where(and(ne(chatQuoteUploads.status, 'DONE'), inArray(chatQuoteRequests.status, OPEN)))
      .groupBy(chatQuoteRequests.id, chatQuoteRequests.requestNo).orderBy(sql`min(${chatQuoteUploads.createdAt})`).limit(LIST),
    // No start time is kept: the request's last change is when the step was started
    db.select({
      id: chatQuoteRequests.id, requestNo: chatQuoteRequests.requestNo, readingStatus: chatQuoteRequests.readingStatus,
      planStatus: chatQuoteRequests.planStatus, since: chatQuoteRequests.updatedAt,
    }).from(chatQuoteRequests)
      .where(and(or(eq(chatQuoteRequests.readingStatus, 'RUNNING'), eq(chatQuoteRequests.planStatus, 'RUNNING')), lte(chatQuoteRequests.updatedAt, stuckBefore(now))))
      .orderBy(asc(chatQuoteRequests.updatedAt)).limit(LIST),
  ])

  return summarizeHealth({
    now,
    link: {
      status: view.status, peerCompanyName: 'peerCompanyName' in view ? view.peerCompanyName ?? null : null,
      connectedAt: 'connectedAt' in view ? view.connectedAt ?? null : null, lastUsedAt: 'lastUsedAt' in view ? view.lastUsedAt ?? null : null,
    },
    outbox: {
      pending: outbox?.pending ?? 0, failing: outbox?.failing ?? 0, lastError: lastFail?.lastError ?? null,
      nextTryAt: outbox?.nextTryAt ?? null, lastDeliveredAt: delivered?.at ?? null, oldestPendingAt: outbox?.oldestPendingAt ?? null,
      otherLink: other?.n ?? 0,
    },
    waitingFiles: { total: waitingTotal[0]?.n ?? 0, rows: waitingRows },
    stuck: stuck.map((s) => ({ id: s.id, requestNo: s.requestNo, step: s.readingStatus === 'RUNNING' ? 'READING' as const : 'PLAN' as const, since: s.since })),
  })
}

/**
 * Retry now: every waiting event becomes due at once and one delivery runs (the same one the 30-second sweep runs).
 * Returns how many were delivered and the health after it.
 */
export const retryOutbox = async () => {
  await db.update(chatQuoteEvents).set({ nextAttemptAt: new Date() }).where(isNull(chatQuoteEvents.sentAt))
  const delivered = await deliverEvents()
  return { delivered, health: await connectionHealth() }
}

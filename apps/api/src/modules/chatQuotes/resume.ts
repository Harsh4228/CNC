// Chat quotations that stopped before the automatic chain could finish them — sent before an update brought the
// automatic approvals or the estimates for missing numbers (estimates.ts), or cut off by a restart — go on by
// themselves once, a minute after the API starts (docs/chat-quotes.md). Only requests nobody has touched: never sent,
// still received / in progress, quiet for 5 minutes, not older than 14 days, and no engineer approval on them.
//   drawing read, not approved           → approved by itself when it can be planned (reading.ts approveByItself)
//   drawing approved, no routing / failed → the routing is drafted, approved and sent by itself (startPlanning)
//   routing approved by itself, not sent → missing numbers estimated (no AI), approved and sent (resumeRouting)
import { and, gte, inArray, lt } from 'drizzle-orm'
import { db } from '@/config/database'
import { chatQuoteRequests } from '@/db/schema'
import { activeTenants } from '@/platform/registry'
import { runInTenant } from '@/platform/context'
import { approveByItself } from './reading'
import { resumeRouting, startPlanning } from './planning'

export const RESUME_AFTER_START_MS = 60_000
export const RESUME_QUIET_MS = 5 * 60_000
export const RESUME_MAX_AGE_MS = 14 * 86_400_000
const BATCH = 50

export type ResumeAction = 'APPROVE_DRAWING' | 'PLAN' | 'SEND' | null

/** What a stopped request needs to go on by itself; null = nothing (it is moving, done, or an engineer has it) */
export function resumeAction(r: {
  status: string; quoteRevision: number; readingStatus: string; planStatus: string
  drawingApprovedBy: string | null; drawingApprovedAt: Date | null; routingApprovedBy: string | null
  readingSource: string | null
}): ResumeAction {
  if (!['RECEIVED', 'IN_PROGRESS'].includes(r.status) || r.quoteRevision >= 0) return null
  // A reading the engineer typed is the engineer's to approve
  if (r.readingStatus === 'DONE' && !r.drawingApprovedAt) return r.readingSource === 'MANUAL' ? null : 'APPROVE_DRAWING'
  // Approved by the engineer: the routing after it is still automatic (as when it is approved on the request page)
  if (r.readingStatus === 'APPROVED' && (r.planStatus === 'NONE' || r.planStatus === 'FAILED')) return 'PLAN'
  if (r.readingStatus === 'APPROVED' && r.planStatus === 'APPROVED' && !r.routingApprovedBy) return 'SEND'
  return null
}

const resumeCompany = async (now = Date.now()) => {
  const rows = await db.select({
    id: chatQuoteRequests.id, requestNo: chatQuoteRequests.requestNo, status: chatQuoteRequests.status, quoteRevision: chatQuoteRequests.quoteRevision,
    readingStatus: chatQuoteRequests.readingStatus, planStatus: chatQuoteRequests.planStatus, reading: chatQuoteRequests.reading,
    drawingApprovedBy: chatQuoteRequests.drawingApprovedBy, drawingApprovedAt: chatQuoteRequests.drawingApprovedAt, routingApprovedBy: chatQuoteRequests.routingApprovedBy,
  }).from(chatQuoteRequests)
    .where(and(
      inArray(chatQuoteRequests.status, ['RECEIVED', 'IN_PROGRESS']), lt(chatQuoteRequests.quoteRevision, 0),
      gte(chatQuoteRequests.createdAt, new Date(now - RESUME_MAX_AGE_MS)), lt(chatQuoteRequests.updatedAt, new Date(now - RESUME_QUIET_MS)),
    ))
    .limit(BATCH)
  let resumed = 0
  for (const r of rows) {
    const action = resumeAction({ ...r, readingSource: r.reading?.source ?? null })
    if (!action) continue
    resumed++
    console.log(`[chat-quotes] ${r.requestNo}: stopped before it was sent — going on by itself (${action.toLowerCase().replace('_', ' ')})`)
    try {
      if (action === 'APPROVE_DRAWING') await approveByItself(r.id)
      else if (action === 'PLAN') await startPlanning(r.id, null)
      else await resumeRouting(r.id)
    } catch (err) {
      console.error(`[chat-quotes] ${r.requestNo}: could not go on by itself:`, err)
    }
  }
  return resumed
}

/** Once, a minute after start, for every active company with chat quotations */
export const startChatQuoteResume = (): (() => void) => {
  const timer = setTimeout(() => {
    void (async () => {
      try {
        for (const tenant of await activeTenants()) {
          if (!tenant.modules.has('chat_quotes')) continue
          try {
            await runInTenant(tenant, () => resumeCompany())
          } catch (err) {
            console.error(`[chat-quotes] picking up stopped requests of ${tenant.slug} failed:`, err)
          }
        }
      } catch (err) {
        console.error('[chat-quotes] picking up stopped requests: listing companies failed:', err)
      }
    })()
  }, RESUME_AFTER_START_MS)
  timer.unref?.()
  return () => clearTimeout(timer)
}

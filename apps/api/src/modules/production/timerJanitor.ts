// Forgotten timers: an activity left running (operator went home, tablet died) would book time forever. Every
// 5 minutes logs open longer than the company's cap (Company rules → Attendance; default TIMER_MAX_HOURS or 12) are
// closed at startedAt + the cap — at most the
// cap is booked — with endReason AUTO_MAX, and the screens showing them refresh.
//
// Start it once at boot: const stop = startTimerJanitor(); call stop() on shutdown.
import { and, inArray, isNull, lt, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { jobTimeLogs, jobCards } from '@/db/schema'
import { emitToRoom } from '@/sockets'
import { activeTenants } from '@/platform/registry'
import { runInTenant } from '@/platform/context'
import { rulesOf } from '@/services/companySettings'

const SWEEP_MS = 5 * 60_000
/** The company's cap in hours (Company rules → Attendance; else the platform default, TIMER_MAX_HOURS, 12) */
const maxHours = async () => (await rulesOf('attendance')).timerMaxHours

/** Closes the timers open longer than the cap; returns how many it closed. */
export const closeForgottenTimers = async () => {
  const cap = await maxHours()
  const capSec = Math.round(cap * 3600)
  const cutoff = new Date(Date.now() - capSec * 1000)
  // One statement: a tap closing the same log at the same moment either wins or finds it closed (ended_at IS NULL)
  const closed = await db.update(jobTimeLogs)
    .set({
      endedAt: sql`${jobTimeLogs.startedAt} + (${capSec}::int * interval '1 second')`,
      durationSec: String(capSec),
      endReason: 'AUTO_MAX',
    })
    .where(and(isNull(jobTimeLogs.endedAt), lt(jobTimeLogs.startedAt, cutoff)))
    .returning({ taskId: jobTimeLogs.taskId, jobCardId: jobTimeLogs.jobCardId, machineId: jobTimeLogs.machineId })
  if (!closed.length) return 0

  const cards = await db.select({ id: jobCards.id, woId: jobCards.woId }).from(jobCards)
    .where(inArray(jobCards.id, [...new Set(closed.map(c => c.jobCardId))]))
  const woOf = new Map(cards.map(c => [c.id, c.woId]))
  const seen = new Set<string>()
  for (const c of closed) {
    const key = c.taskId ?? `jc:${c.jobCardId}`
    if (seen.has(key)) continue
    seen.add(key)
    const woId = woOf.get(c.jobCardId) ?? null
    if (c.taskId) {
      // Same event and rooms as a timer stop on the task (tasks.service announce)
      const data = { taskId: c.taskId, woId, machineId: c.machineId, activity: null, pieceId: null, clientId: null }
      for (const room of ['production', 'shopfloor', 'dashboard']) emitToRoom(room, 'task-activity', data)
    } else {
      // Older job-card timers (pieceTracking.service announce)
      const data = { jobCardId: c.jobCardId, woId, machineId: c.machineId, activity: null, pieceId: null }
      for (const room of ['shopfloor', 'dashboard']) emitToRoom(room, 'job-activity', data)
    }
  }
  console.log(`[timers] closed ${closed.length} timer(s) running longer than ${cap} h (AUTO_MAX)`)
  return closed.length
}

/** Sweeps now and every 5 minutes; never throws. Returns a function that stops it. */
export const startTimerJanitor = (): (() => void) => {
  let running = false
  const sweep = async () => {
    if (running) return   // a slow sweep is not overtaken by the next one
    running = true
    try {
      // Every company in turn, each in its own database
      for (const tenant of await activeTenants()) {
        try {
          await runInTenant(tenant, closeForgottenTimers)
        } catch (err) {
          console.error(`[timers] closing forgotten timers of ${tenant.slug} failed:`, err)
        }
      }
    } catch (err) {
      console.error('[timers] listing companies failed:', err)
    } finally {
      running = false
    }
  }
  const first = setTimeout(() => { void sweep() }, 0)
  const timer = setInterval(() => { void sweep() }, SWEEP_MS)
  // Never keeps the process alive on its own (shutdown, tests)
  first.unref?.()
  timer.unref?.()
  return () => {
    clearTimeout(first)
    clearInterval(timer)
  }
}

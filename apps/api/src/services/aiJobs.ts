/**
 * In-process background jobs for AI calls.
 *
 * Reading a drawing or writing an NC program takes one to a few minutes — longer than proxies,
 * the browser client and some runtimes keep a single HTTP request open. So AI endpoints start a
 * job and return its id at once; the client polls GET /engineering/ai-jobs/:jobId.
 *
 * Jobs live in memory for JOB_TTL_MS after finishing. An API restart drops running jobs; the
 * client then sees 404 and can simply start the step again.
 */
import { randomUUID } from 'crypto'
import { AppError } from '@/middleware/errorHandler'
import { currentTenant } from '@/platform/context'
import { aiContext, assertAiBudget } from './aiMetering'

type JobStatus = 'running' | 'done' | 'failed'

interface Job {
  id: string
  kind: string
  /** Company that started it: only its users can read it */
  tenant: string
  userId: string
  status: JobStatus
  startedAt: number
  finishedAt?: number
  result?: unknown
  error?: { message: string; statusCode: number }
}

const JOB_TTL_MS = 30 * 60_000
const MAX_RUNNING_PER_USER = 5
const HOUR_MS = 60 * 60_000
const DAY_MS = 24 * HOUR_MS
/** Each AI call costs money: caps per person per hour and per company per day (env can change them). */
const limitFromEnv = (name: string, fallback: number) => {
  const n = Number(process.env[name])
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback
}
export const aiLimits = () => ({
  perUserHour: limitFromEnv('AI_MAX_PER_USER_HOUR', 30),
  perCompanyDay: limitFromEnv('AI_MAX_PER_COMPANY_DAY', 200),
})
const jobs = new Map<string, Job>()
/** Start times of AI tasks, per company, for the quotas (kept for one day) */
const starts = new Map<string, { userId: string; at: number }[]>()

function checkQuota(tenant: string, userId: string, now: number) {
  const list = (starts.get(tenant) ?? []).filter(s => now - s.at < DAY_MS)
  starts.set(tenant, list)
  const { perUserHour, perCompanyDay } = aiLimits()
  if (list.length >= perCompanyDay) {
    throw new AppError(`Your company has used today's AI limit (${perCompanyDay} tasks). It resets within 24 hours.`, 429, 'AI_QUOTA')
  }
  if (list.filter(s => s.userId === userId && now - s.at < HOUR_MS).length >= perUserHour) {
    throw new AppError(`You have reached the AI limit of ${perUserHour} tasks an hour. Try again later.`, 429, 'AI_QUOTA')
  }
  list.push({ userId, at: now })
}

/** Tests only */
export function resetAiJobsForTests() { jobs.clear(); starts.clear() }

function sweep() {
  const now = Date.now()
  for (const [id, job] of jobs) {
    if (job.finishedAt && now - job.finishedAt > JOB_TTL_MS) jobs.delete(id)
  }
}

const AI_UNAVAILABLE = 'The AI service is not available right now. Please try again later — if it keeps failing, contact SpindleIQ support.'
/** Server set-up words a company user must never see: setting names, file paths, providers / models, keys */
const INTERNAL = /\.env\b|apps\/api|[A-Z][A-Z0-9]*_[A-Z0-9_]+|api key|\bkey\b|anthropic|azure|openai|gemini|claude|deployment|model|credits?\b|tokens?\b|dpi\b/i

/** A message about the person's own 3D model ("3D model", ".x_t") is theirs to read, not a set-up word */
const internal = (message: string) => INTERNAL.test(message.replace(/3D models?|\.x_t/gi, ''))

/**
 * What the person who started the task is told. Problems with their file or request keep a readable message;
 * set-up / provider / billing problems become one plain sentence (details stay in the server log).
 */
export function userFacingAiError(err: unknown): { message: string; statusCode: number } {
  if (!(err instanceof AppError)) return { message: 'The AI task failed unexpectedly. Please retry.', statusCode: 500 }
  const { statusCode, message } = err
  if (statusCode === 413) return { message: 'The drawing is too large for AI reading. Upload a smaller file or fewer pages.', statusCode }
  if (statusCode === 429) return { message: internal(message) ? 'The AI service is busy. Wait a minute and try again.' : message, statusCode }
  if (statusCode >= 500 || statusCode === 402 || statusCode === 401 || statusCode === 403) {
    return { message: internal(message) ? AI_UNAVAILABLE : message, statusCode: statusCode >= 500 ? statusCode : 503 }
  }
  return { message: internal(message) ? 'The AI could not read this. Try a clearer PDF or image, or enter the details by hand.' : message, statusCode }
}

/** `opts.ref`: bills the job's AI calls to one thing as well (ai_usage.ref), e.g. 'chat_quote:<request id>' */
export function startAiJob(kind: string, userId: string, run: () => Promise<unknown>, opts: { ref?: string | null } = {}) {
  sweep()
  const tenant = currentTenant().slug
  const running = [...jobs.values()].filter(j => j.tenant === tenant && j.userId === userId && j.status === 'running').length
  if (running >= MAX_RUNNING_PER_USER) {
    throw new AppError('Too many AI tasks running. Wait for one to finish.', 429)
  }
  checkQuota(tenant, userId, Date.now())

  const job: Job = { id: randomUUID(), kind, tenant, userId, status: 'running', startedAt: Date.now() }
  jobs.set(job.id, job)

  // Who asked and for what travels with the task (the usage record says it), and a used-up monthly budget stops it first
  const ctx = { userId, kind, ref: opts.ref ?? null }
  aiContext.run(ctx, async () => { await assertAiBudget(); return run() })
    .then(result => {
      job.status = 'done'
      job.result = result
    })
    .catch((err: unknown) => {
      console.error(`[ai-job] ${kind} failed:`, err)
      job.status = 'failed'
      job.error = userFacingAiError(err)
    })
    .finally(() => { job.finishedAt = Date.now() })

  return { jobId: job.id, kind, status: job.status }
}

export function getAiJob(jobId: string, userId: string) {
  const job = jobs.get(jobId)
  if (!job || job.userId !== userId || job.tenant !== currentTenant().slug) {
    throw new AppError('AI task not found — it may have expired or the server restarted. Start it again.', 404)
  }
  return {
    jobId: job.id,
    kind: job.kind,
    status: job.status,
    elapsedSec: Math.round(((job.finishedAt ?? Date.now()) - job.startedAt) / 1000),
    result: job.status === 'done' ? job.result : undefined,
    error: job.error?.message,
    errorCode: job.error?.statusCode,
  }
}

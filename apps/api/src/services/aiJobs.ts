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
const jobs = new Map<string, Job>()

function sweep() {
  const now = Date.now()
  for (const [id, job] of jobs) {
    if (job.finishedAt && now - job.finishedAt > JOB_TTL_MS) jobs.delete(id)
  }
}

export function startAiJob(kind: string, userId: string, run: () => Promise<unknown>) {
  sweep()
  const tenant = currentTenant().slug
  const running = [...jobs.values()].filter(j => j.tenant === tenant && j.userId === userId && j.status === 'running').length
  if (running >= MAX_RUNNING_PER_USER) {
    throw new AppError('Too many AI tasks running. Wait for one to finish.', 429)
  }

  const job: Job = { id: randomUUID(), kind, tenant, userId, status: 'running', startedAt: Date.now() }
  jobs.set(job.id, job)

  run()
    .then(result => {
      job.status = 'done'
      job.result = result
    })
    .catch((err: unknown) => {
      console.error(`[ai-job] ${kind} failed:`, err)
      job.status = 'failed'
      job.error = err instanceof AppError
        ? { message: err.message, statusCode: err.statusCode }
        : { message: 'The AI task failed unexpectedly. Please retry.', statusCode: 500 }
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

// Operator shift report → Fill time: when the operator panel was not used (software / network down, tablet off, operator
// forgot), a supervisor writes the hour afterwards — on which batch and setup, what was done from when to when (setting,
// loading, machining, measuring, tool change, other work) and stops with their reason. The lines are saved exactly like
// the panel's timers (job_time_logs, end reason MANUAL) and downtimes, so every report counts them the same way.
// Lines may not overlap each other or time already booked for that operator.
import { Request, Response, NextFunction } from 'express'
import { z } from 'zod'
import { and, eq, lt, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { jobTimeLogs, downtimeLogs, lotTasks } from '@/db/schema'
import { activityTypeEnum } from '@/db/schema/traceability.schema'
import { downtimeReasonEnum } from '@/db/schema/shopfloor.schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'

export const manualTasksQuery = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
export const manualTimeBody = z.object({
  operatorId: z.string().uuid(),
  shiftId: z.string().uuid(),
  taskId: z.string().uuid().optional().nullable(),
  machineId: z.string().uuid().optional().nullable(),
  note: z.string().trim().max(500).optional().nullable(),
  lines: z.array(z.object({
    /** A timer activity (work) or STOP (machine stood: reason required) */
    kind: z.enum(['WORK', 'STOP']),
    activity: z.enum(activityTypeEnum.enumValues).optional(),
    reason: z.enum(downtimeReasonEnum.enumValues).optional(),
    start: z.coerce.date(),
    end: z.coerce.date(),
  })).min(1).max(40),
})

/** GET /reports/manual-time/tasks?date= — batches' setups that could have run that day (for the picker) */
export const manualTimeTasks = async (date: string) => db.execute(sql`
  select t.id, t.task_no as "taskNo", w.wo_no as "batchNo", jc.sequence as setup, coalesce(o.name, jc.jc_no) as operation,
         i.code as "itemCode", t.machine_id as "machineId", m.code as "machineCode", t.status
  from lot_tasks t
  join job_cards jc on jc.id = t.job_card_id
  join work_orders w on w.id = jc.wo_id
  join items i on i.id = w.item_id
  left join operations o on o.id = jc.operation_id
  left join machines m on m.id = t.machine_id
  where not t.is_external and t.status <> 'CANCELLED' and w.status <> 'CANCELLED'
    and w.created_at < ${date}::date + 1
    and (t.status not in ('COMPLETED', 'CLOSED') or t.updated_at >= ${date}::date - 3)
  order by w.wo_no, jc.sequence
  limit 300`)

export const saveManualTime = async (b: z.infer<typeof manualTimeBody>, userId: string) => db.transaction(async (tx) => {
  const lines = [...b.lines].sort((x, y) => x.start.getTime() - y.start.getTime())
  for (const [i, l] of lines.entries()) {
    if (l.end <= l.start) throw new AppError('Each line needs its end after its start', 422)
    if (l.kind === 'WORK' && !l.activity) throw new AppError('Say what was done on each work line', 422)
    if (l.kind === 'STOP' && !l.reason) throw new AppError('Give the reason of each stop', 422)
    if (i > 0 && l.start < lines[i - 1].end) throw new AppError('Two lines overlap — each minute can be booked once', 422)
  }
  const work = lines.filter(l => l.kind === 'WORK')
  let task: { id: string; jobCardId: string; lotId: string | null; machineId: string | null } | undefined
  if (work.length) {
    if (!b.taskId) throw new AppError('Pick the batch and setup the work was on', 422)
    ;[task] = await tx.select({ id: lotTasks.id, jobCardId: lotTasks.jobCardId, lotId: lotTasks.lotId, machineId: lotTasks.machineId }).from(lotTasks).where(eq(lotTasks.id, b.taskId)).limit(1)
    if (!task) throw new AppError('Task not found', 404)
  }
  const machineId = b.machineId ?? task?.machineId ?? null
  if (lines.some(l => l.kind === 'STOP') && !machineId) throw new AppError('Pick the machine that stood', 422)
  // Never on top of time already booked for this operator (timers or stops)
  for (const l of lines) {
    const [t] = await tx.select({ n: sql<number>`count(*)::int` }).from(jobTimeLogs)
      .where(and(eq(jobTimeLogs.operatorId, b.operatorId), lt(jobTimeLogs.startedAt, l.end), sql`coalesce(${jobTimeLogs.endedAt}, now()) > ${l.start}`))
    const [d] = await tx.select({ n: sql<number>`count(*)::int` }).from(downtimeLogs)
      .where(and(eq(downtimeLogs.operatorId, b.operatorId), lt(downtimeLogs.startTime, l.end), sql`coalesce(${downtimeLogs.endTime}, now()) > ${l.start}`))
    if (Number(t?.n) || Number(d?.n)) throw new AppError('Part of this time is already booked for the operator — fill only the empty time', 409)
  }
  const note = `Filled in afterwards${b.note ? `: ${b.note}` : ''}`
  for (const l of lines) {
    const sec = (l.end.getTime() - l.start.getTime()) / 1000
    if (l.kind === 'WORK') {
      await tx.insert(jobTimeLogs).values({
        jobCardId: task!.jobCardId, taskId: task!.id, lotId: task!.lotId, operatorId: b.operatorId, machineId, shiftId: b.shiftId,
        activity: l.activity!, startedAt: l.start, endedAt: l.end, durationSec: sec.toFixed(1), endReason: 'MANUAL', notes: note,
      })
    } else {
      await tx.insert(downtimeLogs).values({
        machineId: machineId!, operatorId: b.operatorId, shiftId: b.shiftId, startTime: l.start, endTime: l.end,
        durationMin: (sec / 60).toFixed(2), reasonCategory: l.reason!, description: note,
      })
    }
  }
  return { lines: lines.length, minutes: Math.round(lines.reduce((s, l) => s + (l.end.getTime() - l.start.getTime()) / 60000, 0)), by: userId }
})

export const manualTimeController = {
  tasks: (req: Request, res: Response, next: NextFunction) => {
    manualTimeTasks((req.query as { date: string }).date).then(r => success(res, r)).catch(next)
  },
  save: (req: Request, res: Response, next: NextFunction) => {
    saveManualTime(req.body, req.user!.userId).then(r => success(res, r, `${r.minutes} min filled in`, 201)).catch(next)
  },
}

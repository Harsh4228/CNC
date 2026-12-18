// Admin → AI usage (company side): what this company's AI use cost this month — tasks, tokens and the ₹ billed —
// by feature, by person and by day, with the monthly budget if the super admin set one. The company never sees the
// provider, the model or our cost: only what it is billed.
import { Request, Response, NextFunction } from 'express'
import { z } from 'zod'
import { and, desc, gte, lt, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { aiUsage } from '@/db/schema'
import { success } from '@/utils/response'
import { maybeTenant } from '@/platform/context'
import { aiModuleOn } from '@/platform/aiModule'
import { companyTimeZone } from '@/services/companyClock'
import { currentMonth, monthRange } from '@/services/aiMetering'

export const aiUsageQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() })

const KIND_TEXT: Record<string, string> = {
  analyze: 'Drawing reading (new item)', extract: 'Drawing reading', casting: 'Casting drawing reading',
  nc: 'NC program', plan: 'Process plan', 'setup-plan': 'Setup plan',
}
/** A feature key as words ("drawing-read" → "Drawing reading") */
const kindText = (k: string | null) => (k ? KIND_TEXT[k] ?? k.replace(/[-_]/g, ' ').replace(/^./, c => c.toUpperCase()) : 'Other')

const n = (v: unknown) => Number(v ?? 0)

export const aiUsageReport = async (month = currentMonth()) => {
  const { from, to } = monthRange(month)
  const tz = companyTimeZone()
  // Plain-SQL dates go as text (the driver cannot send a Date there); the column holds UTC
  const fromTs = from.toISOString(), toTs = to.toISOString()
  const inMonth = and(gte(aiUsage.createdAt, from), lt(aiUsage.createdAt, to))
  const [[tot], kinds, people, days, recent, months] = await Promise.all([
    db.select({
      calls: sql<number>`count(*)`, input: sql<string>`coalesce(sum(${aiUsage.inputTokens} + ${aiUsage.cacheReadTokens} + ${aiUsage.cacheWriteTokens}), 0)`,
      output: sql<string>`coalesce(sum(${aiUsage.outputTokens}), 0)`, unpriced: sql<string>`count(*) filter (where ${aiUsage.priced} = false)`, inr: sql<string>`coalesce(sum(${aiUsage.billedInr}), 0)`,
    }).from(aiUsage).where(inMonth),
    db.select({ kind: aiUsage.kind, calls: sql<number>`count(*)`, inr: sql<string>`coalesce(sum(${aiUsage.billedInr}), 0)` })
      .from(aiUsage).where(inMonth).groupBy(aiUsage.kind).orderBy(desc(sql`sum(${aiUsage.billedInr})`)),
    db.execute(sql`select u.id as "userId", coalesce(e.name, u.username, 'Unknown') as name, count(*)::int as calls, coalesce(sum(a.billed_inr), 0)::float as inr
      from ai_usage a left join users u on u.id = a.user_id left join employees e on e.id = u.employee_id
      where a.created_at >= ${fromTs}::timestamp and a.created_at < ${toTs}::timestamp group by u.id, e.name, u.username order by 4 desc`),
    db.execute(sql`select to_char((a.created_at at time zone 'UTC') at time zone ${tz}, 'YYYY-MM-DD') as day, count(*)::int as calls, coalesce(sum(a.billed_inr), 0)::float as inr
      from ai_usage a where a.created_at >= ${fromTs}::timestamp and a.created_at < ${toTs}::timestamp group by 1 order by 1`),
    db.execute(sql`select a.created_at as "createdAt", coalesce(e.name, u.username, '') as who, a.kind, a.task,
        (a.input_tokens + a.cache_read_tokens + a.cache_write_tokens)::int as "inputTokens", a.output_tokens::int as "outputTokens", a.billed_inr::float as inr
      from ai_usage a left join users u on u.id = a.user_id left join employees e on e.id = u.employee_id
      where a.created_at >= ${fromTs}::timestamp and a.created_at < ${toTs}::timestamp order by a.created_at desc limit 60`),
    db.execute(sql`select distinct to_char((created_at at time zone 'UTC') at time zone ${tz}, 'YYYY-MM') as month from ai_usage order by 1 desc limit 12`),
  ])
  const cap = maybeTenant()?.aiMonthlyCapInr ?? null
  const used = n(tot?.inr)
  return {
    month, current: month === currentMonth(), enabled: aiModuleOn(),
    totals: { calls: n(tot?.calls), inputTokens: n(tot?.input), outputTokens: n(tot?.output), unpriced: n(tot?.unpriced), billedInr: Math.round(used * 100) / 100 },
    budget: { limitInr: cap, usedInr: Math.round(used * 100) / 100, leftInr: cap == null ? null : Math.max(0, Math.round((cap - used) * 100) / 100) },
    byKind: kinds.map(k => ({ kind: kindText(k.kind), calls: n(k.calls), billedInr: Math.round(n(k.inr) * 100) / 100 })),
    byUser: (people as unknown as { userId: string | null; name: string; calls: number; inr: number }[]).map(p => ({ name: p.userId ? p.name : 'System', calls: p.calls, billedInr: Math.round(p.inr * 100) / 100 })),
    byDay: (days as unknown as { day: string; calls: number; inr: number }[]).map(d => ({ day: d.day, calls: d.calls, billedInr: Math.round(d.inr * 100) / 100 })),
    recent: (recent as unknown as { createdAt: string; who: string; kind: string | null; task: string; inputTokens: number; outputTokens: number; inr: number }[])
      .map(r => ({ at: r.createdAt, who: r.who, feature: kindText(r.kind), step: r.task, inputTokens: r.inputTokens, outputTokens: r.outputTokens, billedInr: Math.round(r.inr * 10000) / 10000 })),
    months: (months as unknown as { month: string }[]).map(m => m.month),
  }
}

export const aiUsageController = {
  report: (req: Request, res: Response, next: NextFunction) => {
    aiUsageReport((req.query as { month?: string }).month).then(r => success(res, r)).catch(next)
  },
}

// Super admin → AI billing. AI is paid per use: we pay the provider, the company pays us. Here the super admin
//   · sees the price list (the provider's original cost per model) and raises or lowers what clients pay (adjust %),
//   · sets the USD → ₹ rate and, per company, an adjustment % and an optional monthly ₹ budget,
//   · sees each company's month: tasks, tokens, what the provider charged us, what the company was billed, and the
//     margin — the platform's AI income,
//   · for companies with chat quotations (module chat_quotes): the quotations charged, the quotation fees and the
//     chat-quote AI (a breakdown of the AI billed, never added twice), and the total to bill = AI billed + fees;
//     and sets the quotation fee (platform setting 'chat_quote_fee_inr', modules/chatQuotes/billing.ts).
// The company's own view (Admin → AI usage) shows tokens and ₹ billed only. Mounted at /platform/ai (super admins).
import { Router, type Request } from 'express'
import { z } from 'zod'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { emptyObject } from '@/utils/validation'
import { AppError } from '@/middleware/errorHandler'
import { db } from '@/config/database'
import { platformDb } from './db'
import { aiPrices, platformAudit, platformSettings, tenants } from './schema'
import { runInTenant } from './context'
import { toContext, forgetTenant } from './registry'
import { DEFAULT_USD_INR, ensureAiPrices, forgetAiPrices, getUsdInr, monthRange, currentMonth, round } from '@/services/aiMetering'
import { serverTimeZone } from '@/services/companyClock'
import { DEFAULT_QUOTE_FEE_INR, MAX_QUOTE_FEE_INR, SETUP_FEE_INR, chatTotalsBetween, companyMonthBill, loadQuoteFee, saveQuoteFee } from '@/modules/chatQuotes/billing'

const router = Router()

interface CompanyUsage {
  id: string; slug: string; name: string; adjustPct: number; monthlyCapInr: number | null; hasAi: boolean
  calls: number; inputTokens: number; outputTokens: number; costInr: number; billedInr: number; marginInr: number; unpriced: number; error?: boolean
  /** Chat quotations (only for companies with the chat_quotes module): chat-quote AI is inside billedInr already */
  chat: { quotesCharged: number; feesInr: number; aiCalls: number; aiInr: number } | null
  /** The chat quote figures could not be read (the AI figures are still right; the total lacks the fees) */
  chatError?: boolean
  /** What to bill the company for the month: AI billed + quotation fees */
  totalToBillInr: number
}
const audit = (req: Request, action: string, details: Record<string, unknown>, tenantId?: string) =>
  platformDb.insert(platformAudit).values({ action, adminId: req.platformAdmin!.id, tenantId: tenantId ?? null, ip: req.ip ?? null, details })

const n = (v: unknown) => Number(v ?? 0)
const price = z.coerce.number().min(0).max(100_000)
const idParams = z.object({ id: z.string().uuid() })
const modelParams = z.object({ model: z.string().trim().min(2).max(80).regex(/^[A-Za-z0-9._:/-]+$/, 'Letters, digits and . _ : / - only') })

// ── Price list and the ₹ rate ───────────────────────────────────────────────

router.get('/prices', async (_req, res, next) => {
  try {
    await ensureAiPrices()
    const rows = await platformDb.select().from(aiPrices).orderBy(asc(aiPrices.provider), asc(aiPrices.model))
    success(res, { usdInr: await getUsdInr(), defaultUsdInr: DEFAULT_USD_INR, prices: rows.map(r => ({
      model: r.model, provider: r.provider, inputPerMtok: n(r.inputPerMtok), outputPerMtok: n(r.outputPerMtok),
      cacheReadPerMtok: n(r.cacheReadPerMtok), cacheWritePerMtok: n(r.cacheWritePerMtok), adjustPct: n(r.adjustPct), note: r.note, updatedAt: r.updatedAt,
    })) })
  } catch (err) { next(err) }
})

const priceBody = z.object({
  provider: z.enum(['claude', 'openai', 'azure', 'gemini']).optional(),
  inputPerMtok: price, outputPerMtok: price, cacheReadPerMtok: price, cacheWritePerMtok: price,
  /** Clients pay cost × (1 + this %). −50 … +500 */
  adjustPct: z.coerce.number().min(-90).max(500),
  note: z.string().trim().max(200).nullable().optional(),
})

/** Add a model, or change a model's provider cost and the adjustment clients pay on it */
router.put('/prices/:model', validate({ params: modelParams, body: priceBody }), async (req, res, next) => {
  try {
    const { model } = req.params
    const b = req.body as z.infer<typeof priceBody>
    const [before] = await platformDb.select().from(aiPrices).where(eq(aiPrices.model, model)).limit(1)
    const values = {
      model, provider: b.provider ?? before?.provider ?? 'claude', inputPerMtok: String(b.inputPerMtok), outputPerMtok: String(b.outputPerMtok),
      cacheReadPerMtok: String(b.cacheReadPerMtok), cacheWritePerMtok: String(b.cacheWritePerMtok), adjustPct: String(b.adjustPct), note: b.note ?? null,
    }
    await platformDb.insert(aiPrices).values(values).onConflictDoUpdate({ target: aiPrices.model, set: { ...values, updatedAt: new Date() } })
    forgetAiPrices()
    await audit(req, before ? 'AI_PRICE_CHANGED' : 'AI_PRICE_ADDED', { model, from: before ?? null, to: values })
    success(res, null, 'Saved')
  } catch (err) { next(err) }
})

router.delete('/prices/:model', validate({ params: modelParams }), async (req, res, next) => {
  try {
    await platformDb.delete(aiPrices).where(eq(aiPrices.model, req.params.model))
    forgetAiPrices()
    await audit(req, 'AI_PRICE_REMOVED', { model: req.params.model })
    success(res, null, 'Removed — calls of this model are recorded but not billed until it is priced again')
  } catch (err) { next(err) }
})

router.put('/usd-inr', validate({ body: z.object({ rate: z.coerce.number().min(1).max(1000) }) }), async (req, res, next) => {
  try {
    const rate = round(req.body.rate, 4)
    await platformDb.insert(platformSettings).values({ key: 'ai.usdInr', value: { rate } })
      .onConflictDoUpdate({ target: platformSettings.key, set: { value: { rate }, updatedAt: new Date() } })
    forgetAiPrices()
    await audit(req, 'AI_RATE_CHANGED', { usdInr: rate })
    success(res, { usdInr: rate }, 'Saved — applies to AI calls from now on')
  } catch (err) { next(err) }
})

// ── Chat quotation fee (charged once per request, when its first quotation PDF is sent) ────────────────────────

router.get('/chat-quote-fee', validate({ query: emptyObject }), async (_req, res, next) => {
  try {
    const fee = await loadQuoteFee()
    success(res, { ...fee, defaultFeeInr: DEFAULT_QUOTE_FEE_INR, maxFeeInr: MAX_QUOTE_FEE_INR, setupFeeInr: SETUP_FEE_INR })
  } catch (err) { next(err) }
})

router.put('/chat-quote-fee', validate({ body: z.object({ feeInr: z.coerce.number().min(0).max(MAX_QUOTE_FEE_INR) }) }), async (req, res, next) => {
  try {
    const change = await saveQuoteFee(req.body.feeInr)
    await audit(req, 'CHAT_QUOTE_FEE_CHANGED', { feeInr: change })
    success(res, { feeInr: change.to }, change.to > 0
      ? 'Saved — charged on quotations sent from now on; quotations already charged keep their fee'
      : 'Saved — quotations sent from now on are free')
  } catch (err) { next(err) }
})

// ── Per company ─────────────────────────────────────────────────────────────

router.put('/companies/:id', validate({
  params: idParams,
  body: z.object({ adjustPct: z.coerce.number().min(-90).max(500), monthlyCapInr: z.coerce.number().min(0).max(100_000_000).nullable() }),
}), async (req, res, next) => {
  try {
    const [t] = await platformDb.select().from(tenants).where(eq(tenants.id, req.params.id)).limit(1)
    if (!t) throw new AppError('Company not found', 404)
    const b = req.body as { adjustPct: number; monthlyCapInr: number | null }
    await platformDb.update(tenants).set({ aiAdjustPct: String(b.adjustPct), aiMonthlyCapInr: b.monthlyCapInr == null ? null : String(b.monthlyCapInr), updatedAt: new Date() }).where(eq(tenants.id, t.id))
    forgetTenant(t.slug)
    await audit(req, 'AI_COMPANY_BILLING_CHANGED', { adjustPct: { from: n(t.aiAdjustPct), to: b.adjustPct }, monthlyCapInr: { from: t.aiMonthlyCapInr == null ? null : n(t.aiMonthlyCapInr), to: b.monthlyCapInr } }, t.id)
    success(res, null, 'Saved')
  } catch (err) { next(err) }
})

/** One month, every company: tasks, tokens, our cost, what was billed, and the margin (the platform's AI income) */
router.get('/usage', validate({ query: z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() }) }), async (req, res, next) => {
  try {
    const month = (req.query as { month?: string }).month ?? currentMonth(serverTimeZone())
    const { from, to } = monthRange(month, serverTimeZone())
    const rows = await platformDb.select().from(tenants).where(and(inArray(tenants.status, ['ACTIVE', 'SUSPENDED'])))
    const companies: CompanyUsage[] = []
    for (const t of rows) {
      if (!t.dbName) continue
      const base = {
        id: t.id, slug: t.slug, name: t.name, adjustPct: n(t.aiAdjustPct), monthlyCapInr: t.aiMonthlyCapInr == null ? null : n(t.aiMonthlyCapInr),
        hasAi: (t.modules ?? []).includes('ai'),
      }
      const hasChat = (t.modules ?? []).includes('chat_quotes')
      try {
        const { u, chat, chatError } = await runInTenant(toContext({ ...t, dbName: t.dbName }), async () => {
          const [r] = await db.execute(sql`select count(*)::int as calls,
              coalesce(sum(input_tokens + cache_read_tokens + cache_write_tokens), 0)::bigint as input, coalesce(sum(output_tokens), 0)::bigint as output,
              coalesce(sum(cost_usd * usd_inr), 0)::float as cost_inr, coalesce(sum(billed_inr), 0)::float as billed_inr,
              count(*) filter (where not priced)::int as unpriced
            from ai_usage where created_at >= ${from.toISOString()}::timestamp and created_at < ${to.toISOString()}::timestamp`) as unknown as Record<string, unknown>[]
          // Chat quotations: only companies with the module (the others have no fees and no chat-quote AI)
          if (!hasChat) return { u: r, chat: null, chatError: false }
          try {
            return { u: r, chat: await chatTotalsBetween(from, to), chatError: false }
          } catch (err) {
            console.error(`[platform] chat quote billing of ${t.slug} unavailable:`, err)
            return { u: r, chat: null, chatError: true }
          }
        })
        const cost = n(u.cost_inr), billed = n(u.billed_inr)
        const bill = companyMonthBill({ aiBilledInr: billed, chatAiInr: chat?.aiInr ?? 0, feesInr: chat?.feesInr ?? 0 })
        companies.push({
          ...base, calls: n(u.calls), inputTokens: n(u.input), outputTokens: n(u.output), costInr: round(cost, 2), billedInr: round(billed, 2), marginInr: round(billed - cost, 2), unpriced: n(u.unpriced),
          chat, totalToBillInr: bill.totalToBillInr, ...(chatError ? { chatError } : {}),
        })
      } catch (err) {
        console.error(`[platform] AI usage of ${t.slug} unavailable:`, err)
        companies.push({ ...base, calls: 0, inputTokens: 0, outputTokens: 0, costInr: 0, billedInr: 0, marginInr: 0, unpriced: 0, error: true, chat: null, totalToBillInr: 0 })
      }
    }
    const sum = (k: 'calls' | 'costInr' | 'billedInr' | 'marginInr' | 'inputTokens' | 'outputTokens' | 'totalToBillInr') => round(companies.reduce((s, c) => s + c[k], 0), 2)
    const chatSum = (k: 'quotesCharged' | 'feesInr' | 'aiCalls' | 'aiInr') => round(companies.reduce((s, c) => s + (c.chat?.[k] ?? 0), 0), 2)
    success(res, {
      month, usdInr: await getUsdInr(),
      totals: {
        calls: sum('calls'), inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), costInr: sum('costInr'), billedInr: sum('billedInr'), marginInr: sum('marginInr'),
        quotesCharged: chatSum('quotesCharged'), feesInr: chatSum('feesInr'), chatAiCalls: chatSum('aiCalls'), chatAiInr: chatSum('aiInr'), totalToBillInr: sum('totalToBillInr'),
      },
      companies: companies.sort((a, b) => b.totalToBillInr - a.totalToBillInr || b.billedInr - a.billedInr),
    })
  } catch (err) { next(err) }
})

export default router

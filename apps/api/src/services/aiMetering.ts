// AI is paid per use (we pay the provider's API; the company pays us). Every AI call is metered here:
//   · tokens in / out (and cache reads / writes) from the provider's answer,
//   · what the provider charged us   = tokens × the model's price in the super admin's price list (platform_prices),
//   · what the company is billed     = provider cost × (1 + the model's adjustment %) × (1 + the company's adjustment %),
//     in USD, then in ₹ at the super admin's USD→₹ rate.
// The list starts at the provider's published prices (nothing added); the super admin raises or lowers a model or a
// company — the difference between billed and cost is the platform's AI income. The record is written when the
// call is made, so changing a price never changes what was already billed. A monthly ₹ cap per company stops runaway use.
// The company sees tokens and the billed ₹ — never our cost or margin.
import { AsyncLocalStorage } from 'async_hooks'
import { and, eq, gte, lt, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { aiUsage } from '@/db/schema'
import { platformDb } from '@/platform/db'
import { aiPrices, platformSettings } from '@/platform/schema'
import { maybeTenant } from '@/platform/context'
import { AppError } from '@/middleware/errorHandler'
import { companyTimeZone } from './companyClock'
import { zonedToUtc } from '@/modules/reports/shiftTime'

export interface AiTokens { inputTokens: number; outputTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number }
export interface AiPrice {
  model: string; provider: string
  inputPerMtok: number; outputPerMtok: number; cacheReadPerMtok: number; cacheWritePerMtok: number
  adjustPct: number; note?: string | null
}

/**
 * The provider's published prices, USD per million tokens (Anthropic API, as listed on 2026-11-03). Cache reads and
 * writes: the published figure where there is one (Opus 5.5 / Fable 5.2 reads $0.20, Sonnet 5.5 reads $0.10), else the
 * standard ratios — read 0.1× and write 1.25× the input price. The super admin can correct any of it.
 */
const std = (model: string, input: number, output: number, note?: string): AiPrice =>
  ({ model, provider: 'claude', inputPerMtok: input, outputPerMtok: output, cacheReadPerMtok: round(input * 0.1, 4), cacheWritePerMtok: round(input * 1.25, 4), adjustPct: 0, note })
/**
 * Other providers (OpenAI, Azure, Gemini), so their calls are priced and not shown as 0. Prices are the usual list prices
 * as remembered, NOT checked against today's price pages: the super admin must confirm them. They carry a 25% margin for
 * the platform owner (Super admin → AI billing can change it); Claude models stay at 0% as before.
 */
const other = (model: string, provider: string, input: number, output: number, cacheRead: number): AiPrice =>
  ({ model, provider, inputPerMtok: input, outputPerMtok: output, cacheReadPerMtok: cacheRead, cacheWritePerMtok: input, adjustPct: 25, note: 'List price, not yet checked: confirm it. 25% margin.' })
export const DEFAULT_AI_PRICES: AiPrice[] = [
  other('gpt-4.1', 'openai', 2, 8, 0.5),
  other('gpt-4.1-mini', 'openai', 0.4, 1.6, 0.1),
  other('gpt-4o', 'openai', 2.5, 10, 1.25),
  other('gpt-4o-mini', 'openai', 0.15, 0.6, 0.075),
  other('gemini-2.5-pro', 'gemini', 1.25, 10, 0.31),
  other('gemini-2.5-flash', 'gemini', 0.3, 2.5, 0.075),
  { ...std('claude-fable-5-2', 8, 40), cacheReadPerMtok: 0.2 },
  std('claude-fable-5-1', 10, 50),
  std('claude-fable-5', 10, 50),
  { ...std('claude-opus-5-5', 4, 20), cacheReadPerMtok: 0.2 },
  std('claude-opus-5', 5, 25),
  std('claude-opus-4-8', 5, 25),
  std('claude-opus-4-7', 5, 25),
  std('claude-opus-4-6', 5, 25),
  { ...std('claude-sonnet-5-5', 2, 10), cacheReadPerMtok: 0.1 },
  std('claude-sonnet-5', 2, 10),
  std('claude-sonnet-4-6', 3, 15),
  std('claude-haiku-5-5', 0.1, 0.5, 'Published price is for prompts up to 100K tokens; longer prompts cost more ($0.50 / $2.50).'),
  std('claude-haiku-4-5', 1, 5),
]
/** Used until the super admin sets today's rate (Super admin → AI billing) */
export const DEFAULT_USD_INR = 90

export function round(v: number, d: number) { const f = 10 ** d; return Math.round(v * f) / f }

/** What the provider charges for these tokens, USD */
export const providerCostUsd = (p: Pick<AiPrice, 'inputPerMtok' | 'outputPerMtok' | 'cacheReadPerMtok' | 'cacheWritePerMtok'>, u: AiTokens) =>
  (u.inputTokens * p.inputPerMtok + u.outputTokens * p.outputPerMtok + (u.cacheReadTokens ?? 0) * p.cacheReadPerMtok + (u.cacheWriteTokens ?? 0) * p.cacheWritePerMtok) / 1_000_000

/** What the company pays, USD: cost × the model's adjustment × the company's adjustment */
export const billedUsd = (costUsd: number, modelAdjustPct: number, companyAdjustPct: number) =>
  costUsd * (1 + modelAdjustPct / 100) * (1 + companyAdjustPct / 100)

// ── Price list (platform database), kept for a minute ───────────────────────

const num = (v: unknown) => Number(v ?? 0)
const fromRow = (r: typeof aiPrices.$inferSelect): AiPrice => ({
  model: r.model, provider: r.provider, inputPerMtok: num(r.inputPerMtok), outputPerMtok: num(r.outputPerMtok),
  cacheReadPerMtok: num(r.cacheReadPerMtok), cacheWritePerMtok: num(r.cacheWritePerMtok), adjustPct: num(r.adjustPct), note: r.note,
})

let listCache: { at: number; prices: AiPrice[]; usdInr: number } | null = null
const CACHE_MS = 60_000
export const forgetAiPrices = () => { listCache = null }

/** Adds the models missing from the list at the published price; edits the super admin made are never overwritten. */
export const ensureAiPrices = async () => {
  await platformDb.insert(aiPrices).values(DEFAULT_AI_PRICES.map(p => ({
    model: p.model, provider: p.provider, inputPerMtok: String(p.inputPerMtok), outputPerMtok: String(p.outputPerMtok),
    cacheReadPerMtok: String(p.cacheReadPerMtok), cacheWritePerMtok: String(p.cacheWritePerMtok), adjustPct: '0', note: p.note ?? null,
  }))).onConflictDoNothing()
}

export const getUsdInr = async () => {
  const [row] = await platformDb.select().from(platformSettings).where(eq(platformSettings.key, 'ai.usdInr')).limit(1)
  const rate = Number((row?.value as { rate?: number } | null)?.rate)
  return Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_USD_INR
}

export const loadAiPricing = async () => {
  if (listCache && Date.now() - listCache.at < CACHE_MS) return listCache
  await ensureAiPrices()
  const [rows, usdInr] = await Promise.all([platformDb.select().from(aiPrices), getUsdInr()])
  listCache = { at: Date.now(), prices: rows.map(fromRow), usdInr }
  return listCache
}

/** The price of a model: the exact id, else the longest listed id it starts with (a dated variant); null = not listed */
export const priceOfModel = (prices: AiPrice[], model: string): AiPrice | null => {
  const m = model.trim().toLowerCase()
  const exact = prices.find(p => p.model.toLowerCase() === m)
  if (exact) return exact
  return prices.filter(p => m.startsWith(p.model.toLowerCase())).sort((a, b) => b.model.length - a.model.length)[0] ?? null
}

// ── Who is asking (set by startAiJob) ───────────────────────────────────────

/** `ref`: the one thing the call is billed to, e.g. 'chat_quote:<request id>' (chatQuotes/billing.ts) */
export interface AiContext { userId: string | null; kind: string; ref?: string | null }
export const aiContext = new AsyncLocalStorage<AiContext>()

// ── Recording ───────────────────────────────────────────────────────────────

/**
 * Records one AI call of the current company. Never throws: a failed record must not fail the user's task (it is
 * logged). Outside a company (scripts) nothing is recorded.
 */
export async function recordAiUsage(input: { task: string; provider: string; model: string; usage: AiTokens }) {
  try {
    const tenant = maybeTenant()
    if (!tenant) return
    const u = input.usage
    if (!(u.inputTokens || u.outputTokens || u.cacheReadTokens || u.cacheWriteTokens)) return
    const { prices, usdInr } = await loadAiPricing()
    const price = priceOfModel(prices, input.model)
    const cost = price ? providerCostUsd(price, u) : 0
    const billed = price ? billedUsd(cost, price.adjustPct, tenant.aiAdjustPct ?? 0) : 0
    const ctx = aiContext.getStore()
    await db.insert(aiUsage).values({
      userId: ctx?.userId ?? null, kind: ctx?.kind ?? null, task: input.task.slice(0, 120), provider: input.provider, model: input.model.slice(0, 80),
      inputTokens: Math.round(u.inputTokens), outputTokens: Math.round(u.outputTokens),
      cacheReadTokens: Math.round(u.cacheReadTokens ?? 0), cacheWriteTokens: Math.round(u.cacheWriteTokens ?? 0),
      costUsd: cost.toFixed(6), billedUsd: billed.toFixed(6), usdInr: usdInr.toFixed(4), billedInr: (billed * usdInr).toFixed(4), priced: !!price,
      ref: ctx?.ref?.slice(0, 80) ?? null,
    })
    if (!price) console.warn(`[ai-usage] model "${input.model}" is not in the AI price list — tokens recorded, nothing billed`)
  } catch (err) {
    console.error('[ai-usage] could not record a call:', err)
  }
}

// ── Month and budget ────────────────────────────────────────────────────────

/** 'YYYY-MM' of now on the company's clock */
export const currentMonth = (tz = companyTimeZone()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7)

/** The month as [from, to) instants — 'YYYY-MM' taken as a month of the given time zone */
export const monthRange = (month: string, tz = companyTimeZone()) => {
  const [y, m] = month.split('-').map(Number)
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  return { from: new Date(zonedToUtc(`${month}-01`, '00:00', tz)), to: new Date(zonedToUtc(`${next}-01`, '00:00', tz)) }
}

export const monthBilledInr = async (month = currentMonth()) => {
  const { from, to } = monthRange(month)
  const [r] = await db.select({ v: sql<string>`coalesce(sum(${aiUsage.billedInr}), 0)` }).from(aiUsage).where(and(gte(aiUsage.createdAt, from), lt(aiUsage.createdAt, to)))
  return Number(r?.v ?? 0)
}

/** Before an AI task starts: refuse when the company's monthly AI budget is used up */
export async function assertAiBudget() {
  const cap = maybeTenant()?.aiMonthlyCapInr
  if (cap == null || !(cap >= 0)) return
  const spent = await monthBilledInr()
  if (spent >= cap) {
    throw new AppError(`Your company's monthly AI budget (₹${cap.toLocaleString('en-IN')}) is used up. Ask the administrator to raise it, or try again next month.`, 402, 'AI_BUDGET')
  }
}

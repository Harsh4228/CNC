// Step 7 — pay as you use: each chat quote carries its own bill (docs/chat-quotes.md).
//   · its AI: every ai_usage row with ref 'chat_quote:<request id>' (metered like all AI: provider cost × the super
//     admin's model adjust % × the company adjust %, services/aiMetering.ts). These rows are ALSO in the company's
//     AI total — a chat quote's AI is a breakdown of that total, never added to it a second time.
//   · the quotation fee: once per request, when its first quotation PDF (Rev 0) is sent; revisions are free. The
//     amount is the platform setting 'chat_quote_fee_inr' at that moment (Super admin → AI billing), kept in
//     chat_quote_charges so a later price change never changes an old bill. Fee 0 → nothing is recorded.
//   · a one-time setup (₹4,999) is billed by hand outside the system; it is only shown as a note.
// Bills go out by hand every month (no payment gateway): the company sees its month here, the super admin sees
// every company's month in Super admin → AI billing (platform/aiBilling.ts).
import { and, eq, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { chatQuoteCharges, chatQuoteRequests } from '@/db/schema'
import { platformDb } from '@/platform/db'
import { platformSettings } from '@/platform/schema'
import { AppError } from '@/middleware/errorHandler'
import { currentMonth, monthRange } from '@/services/aiMetering'

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** AI calls of one request are billed to this ref (ai_usage.ref) */
export const QUOTE_REF_PREFIX = 'chat_quote:'
export const quoteRef = (requestId: string) => `${QUOTE_REF_PREFIX}${requestId}`

// ── The fee (platform setting) ──────────────────────────────────────────────────────────────────────────────────

export const QUOTE_FEE_SETTING = 'chat_quote_fee_inr'
export const DEFAULT_QUOTE_FEE_INR = 99
export const MAX_QUOTE_FEE_INR = 100_000
/** One-time setup per company, billed by hand (not recorded by the system) */
export const SETUP_FEE_INR = 4_999
export const FEE_KIND = 'QUOTE_FEE'

/** ₹ to whole paise, half up (1.005 → 1.01: the float error of ×100 is taken off first) */
export const roundInr = (v: number) => (Number.isFinite(v) ? Math.round(Number((v * 100).toFixed(6))) / 100 : 0)

const num = (v: unknown) => {
  const x = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN
  return Number.isFinite(x) ? x : 0
}

/**
 * The fee from the stored setting: { inr: 149 } (what the super admin saves) or a bare number. Missing, not a number,
 * negative or above the maximum → the default ₹99. Rounded to paise.
 */
export const parseQuoteFee = (value: unknown): number => {
  const raw = typeof value === 'object' && value !== null ? (value as { inr?: unknown }).inr : value
  const x = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : typeof raw === 'number' ? raw : NaN
  return Number.isFinite(x) && x >= 0 && x <= MAX_QUOTE_FEE_INR ? roundInr(x) : DEFAULT_QUOTE_FEE_INR
}

/** The fee as stored now (throws when the platform database cannot be read) — for the super admin's screen */
export const loadQuoteFee = async () => {
  const [row] = await platformDb.select().from(platformSettings).where(eq(platformSettings.key, QUOTE_FEE_SETTING)).limit(1)
  return { feeInr: parseQuoteFee(row?.value), isDefault: !row, updatedAt: row?.updatedAt ?? null }
}

let feeCache: { at: number; inr: number } | null = null
const FEE_CACHE_MS = 60_000
/** After the super admin changes the fee */
export const forgetQuoteFee = () => { feeCache = null }

/** The fee to charge now. Never throws: a settings read problem gives the default (logged), it never fails a send. */
export const getQuoteFeeInr = async (): Promise<number> => {
  if (feeCache && Date.now() - feeCache.at < FEE_CACHE_MS) return feeCache.inr
  try {
    const { feeInr } = await loadQuoteFee()
    feeCache = { at: Date.now(), inr: feeInr }
    return feeInr
  } catch (err) {
    console.error(`[chat-quotes] quotation fee setting not readable, charging the default ₹${DEFAULT_QUOTE_FEE_INR}:`, err)
    return DEFAULT_QUOTE_FEE_INR
  }
}

/** Saves the fee (super admin). Returns the value before and after. */
export const saveQuoteFee = async (feeInr: number) => {
  const before = await loadQuoteFee().catch(() => null)
  const inr = roundInr(feeInr)
  await platformDb.insert(platformSettings).values({ key: QUOTE_FEE_SETTING, value: { inr } })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value: { inr }, updatedAt: new Date() } })
  forgetQuoteFee()
  return { from: before?.feeInr ?? null, to: inr }
}

/** Only the first quotation (Rev 0) is charged, and only when the fee is above 0 */
export const feeIsDue = (revision: number, feeInr: number) => revision === 0 && feeInr > 0

/**
 * The quotation fee, once per request: called inside sendQuote's transaction (rolled back with it). Revisions are
 * free, so only Rev 0 is charged — a request first sent before billing existed, or while the fee was 0, stays free.
 * The unique (request, kind) index keeps it to one row even if Rev 0 were somehow sent twice.
 */
export const recordQuoteFee = async (tx: Tx, requestId: string, revision: number, userId: string | null): Promise<void> => {
  if (revision !== 0) return
  const fee = await getQuoteFeeInr()
  if (!feeIsDue(revision, fee)) return
  await tx.insert(chatQuoteCharges)
    .values({ requestId, kind: FEE_KIND, revision, amountInr: fee.toFixed(2), createdBy: userId })
    .onConflictDoNothing()
}

// ── The bill of one quote (pure) ────────────────────────────────────────────────────────────────────────────────

export interface AiTaskLine { task: string; kind: string | null; calls: number; inr: number }
export interface QuoteBill {
  aiCalls: number
  aiInr: number
  feeInr: number
  totalInr: number
  lines: AiTaskLine[]
}

/** A quote's bill: its AI calls (by task) + the fee charged. Rounded to paise; the parts always add up to the total. */
export const quoteBill = (lines: { task: string; kind?: string | null; calls: number | string; inr: number | string }[], feeInr: number | string | null): QuoteBill => {
  const clean = lines.map((l) => ({ task: l.task, kind: l.kind ?? null, calls: Math.round(num(l.calls)), raw: num(l.inr) }))
  const aiInr = roundInr(clean.reduce((s, l) => s + l.raw, 0))
  const fee = roundInr(num(feeInr))
  return {
    aiCalls: clean.reduce((s, l) => s + l.calls, 0),
    aiInr,
    feeInr: fee,
    totalInr: roundInr(aiInr + fee),
    lines: clean.map((l) => ({ task: l.task, kind: l.kind, calls: l.calls, inr: roundInr(l.raw) })).sort((a, b) => b.inr - a.inr || a.task.localeCompare(b.task)),
  }
}

/**
 * The fee a request will still be charged when its quotation goes out: the fee now, if nothing was charged, no
 * quotation was sent yet and the request is still open. Otherwise 0 (sent before billing / while free: revisions free).
 */
export const pendingFee = (r: { charged: boolean; quoteRevision: number; status: string }, feeNowInr: number) =>
  !r.charged && r.quoteRevision < 0 && ['RECEIVED', 'IN_PROGRESS', 'NEED_INFO'].includes(r.status) && feeNowInr > 0 ? roundInr(feeNowInr) : 0

// ── A month (pure) ──────────────────────────────────────────────────────────────────────────────────────────────

export interface MonthCounts {
  requests: number | string
  quotationsSent: number | string
  quotesCharged: number | string
  feesInr: number | string
  aiCalls: number | string
  aiInr: number | string
}
export interface MonthSummary {
  requests: number; quotationsSent: number; quotesCharged: number
  feesInr: number; aiCalls: number; aiInr: number
  /** fees + chat-quote AI — what chat quotations added this month */
  totalInr: number
}

/** The company's chat quote month: counts as integers, ₹ to paise, total = fees + chat-quote AI */
export const monthSummary = (c: MonthCounts): MonthSummary => {
  const feesInr = roundInr(num(c.feesInr))
  const aiInr = roundInr(num(c.aiInr))
  return {
    requests: Math.round(num(c.requests)), quotationsSent: Math.round(num(c.quotationsSent)), quotesCharged: Math.round(num(c.quotesCharged)),
    feesInr, aiCalls: Math.round(num(c.aiCalls)), aiInr, totalInr: roundInr(feesInr + aiInr),
  }
}

/**
 * The super admin's "total to bill" of a company for a month: all its AI (which already holds the chat-quote AI)
 * + the quotation fees. The chat-quote AI is shown as a breakdown and is never added again.
 */
export const companyMonthBill = (c: { aiBilledInr: number | string; chatAiInr?: number | string; feesInr?: number | string }) => {
  const aiBilledInr = roundInr(num(c.aiBilledInr))
  const chatAiInr = roundInr(num(c.chatAiInr))
  const feesInr = roundInr(num(c.feesInr))
  return { aiBilledInr, chatAiInr, otherAiInr: roundInr(Math.max(0, aiBilledInr - chatAiInr)), feesInr, totalToBillInr: roundInr(aiBilledInr + feesInr) }
}

// ── Reads (inside the company) ──────────────────────────────────────────────────────────────────────────────────

const ts = (d: Date) => d.toISOString()

/**
 * Chat-quote fees and AI between two instants, in the current company: the super admin's columns. Plain-SQL dates go
 * as text (the columns hold UTC).
 */
export const chatTotalsBetween = async (from: Date, to: Date) => {
  const [r] = await db.execute(sql`select f.quotes, f.fees, a.calls, a.inr from
      (select count(*)::int as quotes, coalesce(sum(amount_inr), 0)::text as fees from chat_quote_charges
        where kind = ${FEE_KIND} and created_at >= ${ts(from)}::timestamp and created_at < ${ts(to)}::timestamp) f,
      (select count(*)::int as calls, coalesce(sum(billed_inr), 0)::text as inr from ai_usage
        where ref like ${`${QUOTE_REF_PREFIX}%`} and created_at >= ${ts(from)}::timestamp and created_at < ${ts(to)}::timestamp) a`) as unknown as
    { quotes: number; fees: string; calls: number; inr: string }[]
  return { quotesCharged: num(r?.quotes), feesInr: roundInr(num(r?.fees)), aiCalls: num(r?.calls), aiInr: roundInr(num(r?.inr)) }
}

/** What one request costs the company: its AI by task, the fee charged (or still to come) and the total */
export const requestCost = async (id: string) => {
  const [r] = await db.select({ id: chatQuoteRequests.id, requestNo: chatQuoteRequests.requestNo, status: chatQuoteRequests.status, quoteRevision: chatQuoteRequests.quoteRevision })
    .from(chatQuoteRequests).where(eq(chatQuoteRequests.id, id)).limit(1)
  if (!r) throw new AppError('Quote request not found', 404)
  const [lines, [charge], feeNow] = await Promise.all([
    db.execute(sql`select task, kind, count(*)::int as calls, coalesce(sum(billed_inr), 0)::text as inr
      from ai_usage where ref = ${quoteRef(id)} group by task, kind`) as unknown as Promise<{ task: string; kind: string | null; calls: number; inr: string }[]>,
    db.select().from(chatQuoteCharges).where(and(eq(chatQuoteCharges.requestId, id), eq(chatQuoteCharges.kind, FEE_KIND))).limit(1),
    getQuoteFeeInr(),
  ])
  const bill = quoteBill(lines, charge?.amountInr ?? 0)
  return {
    requestId: r.id, requestNo: r.requestNo,
    ...bill,
    feeCharged: !!charge,
    feeChargedAt: charge?.createdAt ?? null,
    feeRevision: charge?.revision ?? null,
    /** Charged when the quotation is sent (0 = nothing more will be charged) */
    feePendingInr: pendingFee({ charged: !!charge, quoteRevision: r.quoteRevision, status: r.status }, feeNow),
    feeNowInr: feeNow,
  }
}

/** The company's month on its own clock: requests in, quotations sent, fees, chat-quote AI, and per request */
export const billingMonth = async (month = currentMonth()) => {
  const { from, to } = monthRange(month)
  const f = ts(from), t = ts(to)
  const [[counts], rows, feeNow] = await Promise.all([
    db.execute(sql`select
        (select count(*)::int from chat_quote_requests where created_at >= ${f}::timestamp and created_at < ${t}::timestamp) as requests,
        (select count(*)::int from chat_quote_events where kind = 'QUOTE' and created_at >= ${f}::timestamp and created_at < ${t}::timestamp) as "quotationsSent",
        (select count(*)::int from chat_quote_charges where kind = ${FEE_KIND} and created_at >= ${f}::timestamp and created_at < ${t}::timestamp) as "quotesCharged",
        (select coalesce(sum(amount_inr), 0)::text from chat_quote_charges where kind = ${FEE_KIND} and created_at >= ${f}::timestamp and created_at < ${t}::timestamp) as "feesInr",
        (select count(*)::int from ai_usage where ref like ${`${QUOTE_REF_PREFIX}%`} and created_at >= ${f}::timestamp and created_at < ${t}::timestamp) as "aiCalls",
        (select coalesce(sum(billed_inr), 0)::text from ai_usage where ref like ${`${QUOTE_REF_PREFIX}%`} and created_at >= ${f}::timestamp and created_at < ${t}::timestamp) as "aiInr"`) as unknown as Promise<MonthCounts[]>,
    db.execute(sql`select r.id, r.request_no as "requestNo", r.part_name as "partName", r.customer_name as "customerName", r.status,
        coalesce(a.calls, 0)::int as "aiCalls", coalesce(a.inr, 0)::text as "aiInr", coalesce(c.fee, 0)::text as "feeInr", c.charged_at as "feeChargedAt"
      from chat_quote_requests r
      left join (select ref, count(*) as calls, sum(billed_inr) as inr from ai_usage
        where ref like ${`${QUOTE_REF_PREFIX}%`} and created_at >= ${f}::timestamp and created_at < ${t}::timestamp group by ref) a on a.ref = ${QUOTE_REF_PREFIX}::text || r.id::text
      left join (select request_id, sum(amount_inr) as fee, max(created_at) as charged_at from chat_quote_charges
        where kind = ${FEE_KIND} and created_at >= ${f}::timestamp and created_at < ${t}::timestamp group by request_id) c on c.request_id = r.id
      where a.ref is not null or c.request_id is not null
      order by r.request_no desc limit 500`) as unknown as Promise<{ id: string; requestNo: string; partName: string; customerName: string; status: string; aiCalls: number; aiInr: string; feeInr: string; feeChargedAt: string | null }[]>,
    getQuoteFeeInr(),
  ])
  return {
    month, current: month === currentMonth(), feeNowInr: feeNow,
    ...monthSummary(counts ?? { requests: 0, quotationsSent: 0, quotesCharged: 0, feesInr: 0, aiCalls: 0, aiInr: 0 }),
    rows: rows.map((x) => {
      const b = quoteBill([{ task: 'ai', calls: x.aiCalls, inr: x.aiInr }], x.feeInr)
      return { id: x.id, requestNo: x.requestNo, partName: x.partName, customerName: x.customerName, status: x.status, aiCalls: b.aiCalls, aiInr: b.aiInr, feeInr: b.feeInr, totalInr: b.totalInr, feeChargedAt: x.feeChargedAt }
    }),
  }
}

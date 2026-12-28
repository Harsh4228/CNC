// Company rules that differ from customer to customer — set on screen, never in code (Admin → Settings → Company
// rules; defaults for every company in Super admin → Platform settings). Each group resolves as
//   the company's own value → the platform default (super admin) → the built-in default below.
// Stored as JSON: company values in system_configs (RULES.<group>), platform defaults in platform_settings
// (company-defaults.<group>). Cached 30 s per company and group; saving clears the cache.
import { z } from 'zod'
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { systemConfigs } from '@/db/schema'
import { platformDb } from '@/platform/db'
import { platformSettings } from '@/platform/schema'
import { maybeTenant } from '@/platform/context'
import { DEFAULT_SALARY_RULES } from '@/modules/hr/salaryMaths'
import { RETIRED_SEQUENCES } from '@/utils/sequenceDefaults'

// ── Groups ───────────────────────────────────────────────────────────────────

/** Documents whose numbers a company formats itself (every running document number; the old LOT / PRODUCTION_LOT /
 *  WORK_ORDER series are left out — GRN lots are L-<vendor>-<challan>-001 and batches <part>-<n>-<size> now) */
export const NUMBERED_DOCUMENTS = {
  INVOICE: 'Tax invoice', CREDIT_NOTE: 'Credit note', DEBIT_NOTE: 'Debit note', DISPATCH_NOTE: 'Dispatch note',
  QUOTATION: 'Quotation', SALES_ORDER: 'Sales order', RFQ: 'Sales RFQ', COMPLAINT: 'Customer complaint',
  PURCHASE_ORDER: 'Purchase order', PURCHASE_RFQ: 'Purchase RFQ', GRN: 'Goods receipt', ITEM_RECEIPT: 'Item receipt',
  ITEM_LOT: 'Item lot (item inward)', JOB_WORK_CHALLAN: 'Job-work challan', MATERIAL_RETURN: 'Return to customer (challan)', QUICK_QUOTE: 'Quote item (rough quotation)', CHAT_QUOTE: 'Quote request from chat (CellMate)', CUSTOMER_RETURN: 'Customer return',
  JOB_CARD: 'Job card', LOT_TASK: 'Task', MATERIAL_REQUEST: 'Material request', MATERIAL_ISSUE: 'Material issue',
  INSPECTION: 'Inspection', SA: 'Setting approval', NCR: 'NCR', CAPA: 'CAPA', MAINTENANCE: 'Maintenance ticket',
  SAFETY_INCIDENT: 'Safety incident', SCRAP_SALE: 'Scrap sale', STOCK_COUNT: 'Stock count', VENDOR_BILL: 'Vendor bill (our entry number)',
} as const
export type NumberedDocument = keyof typeof NUMBERED_DOCUMENTS
/** GST rule 46: invoice / note numbers at most 16 characters, letters, digits, "-" and "/" only */
export const GST_DOCUMENTS: NumberedDocument[] = ['INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE']
/** Numbers read back from a QR code / address split on "/": they may not use it */
export const NO_SLASH_DOCUMENTS: NumberedDocument[] = ['JOB_CARD', 'LOT_TASK']
/** Separators a number may use: "-", "/", "_", "." or none */
export const SEPARATORS = ['-', '/', '_', '.', ''] as const

const numberFormat = z.object({
  prefix: z.string().trim().max(10).regex(/^[A-Za-z0-9]*$/, 'Prefix: letters and digits only'),
  /** NONE · YY 26 · YYYY 2026 · FY 26-27 (Indian financial year, April–March) */
  year: z.enum(['NONE', 'YY', 'YYYY', 'FY']),
  /** "-", "/", "_", "." or none (GST documents: "-", "/" or none) */
  separator: z.enum(SEPARATORS),
  padLength: z.number().int().min(3).max(8),
  /** Start again at 1 every (financial) year */
  resetEachYear: z.boolean(),
})
export type NumberFormat = z.infer<typeof numberFormat>

/** The company's own short code, put in front of every document number: GO → GO-PO-26-00001 (blank = none) */
export const docPrefixSchema = z.object({
  companyPrefix: z.string().trim().max(10).regex(/^[A-Za-z0-9]*$/, 'Company prefix: letters and digits only'),
})
export type DocPrefixRules = z.infer<typeof docPrefixSchema>

/** A screen opened before an update still sends the formats of retired documents: dropped, so the rest is saved */
const withoutRetired = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).filter(([doc]) => !(RETIRED_SEQUENCES as readonly string[]).includes(doc))) : v)

export const numberingSchema = z.preprocess(withoutRetired,
  z.record(z.enum(Object.keys(NUMBERED_DOCUMENTS) as [NumberedDocument, ...NumberedDocument[]]), numberFormat.partial()))

export const salaryRulesSchema = z.object({
  pfRatePct: z.number().min(0).max(30),
  pfWageCeiling: z.number().min(0).max(1e6),
  esiRatePct: z.number().min(0).max(10),
  esiWageLimit: z.number().min(0).max(1e6),
  /** ESI is rounded up to the rupee (ESIC) or to the nearest rupee */
  esiRoundUp: z.boolean(),
  otMultiplier: z.number().min(1).max(4),
  hoursPerDay: z.number().min(4).max(12),
  /** Days in a month for a daily-wage worker's monthly wage (ESI eligibility) */
  dailyWageDaysPerMonth: z.number().int().min(20).max(31),
  monthlyPaysLeave: z.boolean(),
  monthlyPaysWeekOff: z.boolean(),
  monthlyPaysHoliday: z.boolean(),
  dailyPaysLeave: z.boolean(),
  dailyPaysWeekOff: z.boolean(),
  dailyPaysHoliday: z.boolean(),
})
export type SalaryRules = z.infer<typeof salaryRulesSchema>

export const attendanceRulesSchema = z.object({
  /** A day with fewer hours between first and last punch is a half day */
  halfDayBelowHours: z.number().min(1).max(12),
  /** Shop-floor timers left running longer than this are closed automatically */
  timerMaxHours: z.number().min(2).max(24),
})
export type AttendanceRules = z.infer<typeof attendanceRulesSchema>

export const invoicingSchema = z.object({
  /** GST % a new invoice uses when nobody chooses one */
  defaultGstRate: z.number().min(0).max(28),
  /** E-invoice: OFF (not required — under ₹5 crore turnover) or FILE (download the JSON, upload on the portal) */
  einvoiceMode: z.enum(['OFF', 'FILE']),
})
export type InvoicingRules = z.infer<typeof invoicingSchema>

/** Purchase: how much more than a PO line still waits for may be received without approval (bar / kg material often
 *  comes a little over). 0 = nothing above the pending quantity without approval. */
export const purchaseRulesSchema = z.object({
  overReceiptTolerancePct: z.number().min(0).max(50),
})
export type PurchaseRules = z.infer<typeof purchaseRulesSchema>

export const GROUPS = {
  numbering: { schema: numberingSchema, defaults: {} as z.infer<typeof numberingSchema> },
  docPrefix: { schema: docPrefixSchema, defaults: { companyPrefix: '' } satisfies DocPrefixRules },
  salary: { schema: salaryRulesSchema, defaults: DEFAULT_SALARY_RULES },
  attendance: {
    schema: attendanceRulesSchema,
    // The server's TIMER_MAX_HOURS stays the fallback for companies and platforms that set nothing
    defaults: { halfDayBelowHours: 4.5, timerMaxHours: Number(process.env.TIMER_MAX_HOURS) > 0 ? Number(process.env.TIMER_MAX_HOURS) : 12 } satisfies AttendanceRules,
  },
  invoicing: { schema: invoicingSchema, defaults: { defaultGstRate: 18, einvoiceMode: 'FILE' } satisfies InvoicingRules },
  purchase: { schema: purchaseRulesSchema, defaults: { overReceiptTolerancePct: 0 } satisfies PurchaseRules },
} as const
export type GroupKey = keyof typeof GROUPS
/** Groups that are each company's own (its prefix): no platform default, not on the super admin's defaults screen */
export const COMPANY_ONLY_GROUPS: ReadonlySet<GroupKey> = new Set(['docPrefix'])
export type GroupValue<G extends GroupKey> = z.infer<(typeof GROUPS)[G]['schema']>
export const GROUP_KEYS = Object.keys(GROUPS) as GroupKey[]

// ── Reading ──────────────────────────────────────────────────────────────────

/** db or a transaction: inside a transaction the rules are read on its own connection (no second pool connection) */
type Exec = Pick<typeof db, 'select'>
const TTL_MS = 30_000
const companyCache = new Map<string, { value: unknown; at: number }>()
const platformCache = new Map<string, { value: unknown; at: number }>()

const companyKey = (g: GroupKey) => `RULES.${g}`
const platformKey = (g: GroupKey) => `company-defaults.${g}`

/** The platform default the super admin set for a group (raw, maybe partial) */
export const platformDefaultOf = async <G extends GroupKey>(g: G): Promise<Partial<GroupValue<G>>> => {
  const hit = platformCache.get(g)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Partial<GroupValue<G>>
  let value: Partial<GroupValue<G>> = {}
  try {
    const [row] = await platformDb.select({ value: platformSettings.value }).from(platformSettings).where(eq(platformSettings.key, platformKey(g))).limit(1)
    value = (row?.value ?? {}) as Partial<GroupValue<G>>
  } catch (err) {
    // Platform database unreachable: built-in defaults, never a blocked invoice
    console.error(`[settings] platform default ${g} not read:`, (err as Error).message)
    return value
  }
  platformCache.set(g, { value, at: Date.now() })
  return value
}

/** What the company itself saved for a group (raw, maybe partial) */
export const companyOverrideOf = async <G extends GroupKey>(g: G, exec: Exec = db): Promise<Partial<GroupValue<G>>> => {
  const slug = maybeTenant()?.slug
  const key = `${slug}|${g}`
  const hit = slug ? companyCache.get(key) : undefined
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Partial<GroupValue<G>>
  if (!slug) return {}
  const [row] = await exec.select({ v: systemConfigs.configValue }).from(systemConfigs).where(eq(systemConfigs.configKey, companyKey(g))).limit(1)
  let value: Partial<GroupValue<G>> = {}
  try { value = row?.v ? JSON.parse(row.v) : {} } catch { console.error(`[settings] ${companyKey(g)} of ${slug} is not valid JSON; using defaults`) }
  companyCache.set(key, { value, at: Date.now() })
  return value
}

/** Numbering is a map of per-document formats: merge per document, not as a whole */
const mergeNumbering = (...layers: Record<string, Partial<NumberFormat> | undefined>[]) => {
  const out: Record<string, Partial<NumberFormat>> = {}
  for (const layer of layers) for (const [doc, f] of Object.entries(layer ?? {})) out[doc] = { ...(out[doc] ?? {}), ...(f ?? {}) }
  return out
}

/** The rules in force for the current company */
export const rulesOf = async <G extends GroupKey>(g: G, exec: Exec = db): Promise<GroupValue<G>> => {
  const [platform, company] = await Promise.all([COMPANY_ONLY_GROUPS.has(g) ? {} : platformDefaultOf(g), companyOverrideOf(g, exec)])
  if (g === 'numbering') return mergeNumbering(platform as never, company as never) as GroupValue<G>
  return { ...GROUPS[g].defaults, ...platform, ...company } as GroupValue<G>
}

// ── Saving ───────────────────────────────────────────────────────────────────

export const saveCompanyRules = async <G extends GroupKey>(g: G, value: GroupValue<G>, userId?: string | null) => {
  const json = JSON.stringify(value)
  await db.insert(systemConfigs).values({ configKey: companyKey(g), configValue: json, category: 'rules', updatedBy: userId ?? null })
    .onConflictDoUpdate({ target: systemConfigs.configKey, set: { configValue: json, updatedBy: userId ?? null, updatedAt: new Date() } })
  companyCache.delete(`${maybeTenant()?.slug}|${g}`)
}

/** Back to the platform / built-in defaults */
export const clearCompanyRules = async (g: GroupKey) => {
  await db.delete(systemConfigs).where(eq(systemConfigs.configKey, companyKey(g)))
  companyCache.delete(`${maybeTenant()?.slug}|${g}`)
}

export const savePlatformDefaults = async <G extends GroupKey>(g: G, value: Partial<GroupValue<G>>) => {
  await platformDb.insert(platformSettings).values({ key: platformKey(g), value })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedAt: new Date() } })
  platformCache.delete(g)
}

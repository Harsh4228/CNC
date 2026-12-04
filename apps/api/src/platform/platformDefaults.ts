// Super admin → Platform settings: the defaults every company starts from (document numbering, salary, attendance,
// invoicing — a company changes them for itself in Admin → Settings → Company rules), and SpindleIQ's shared
// WhatsApp sender. The sender's token is write-only and stored encrypted (services/secretBox.ts).
import { Router, type Request } from 'express'
import { z } from 'zod'
import { validate } from '@/middleware/validate'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import {
  GROUPS, GROUP_KEYS, COMPANY_ONLY_GROUPS, NUMBERED_DOCUMENTS, GST_DOCUMENTS, platformDefaultOf, type NumberFormat, type NumberedDocument, savePlatformDefaults, numberingSchema, salaryRulesSchema, purchaseRulesSchema,
  attendanceRulesSchema, invoicingSchema, type GroupKey,
} from '@/services/companySettings'
import { numberingProblems, fullFormat } from '@/modules/admin/companyRules'
import { formatNumber, longestNumber } from '@/utils/documentNumber'
import { sealSecret, secretHint } from '@/services/secretBox'
import { loadPlatformSender, PLATFORM_SENDER_KEY, TEMPLATES, WHATSAPP_EVENTS, type PlatformSender } from '@/services/whatsapp'
import { platformDb } from './db'
import { platformAudit, platformSettings } from './schema'

const router = Router()
const ip = (req: Request) => req.ip ?? null
const audit = (req: Request, action: string, details: Record<string, unknown>) =>
  platformDb.insert(platformAudit).values({ action, adminId: req.platformAdmin!.id, ip: ip(req), details })

router.get('/company-defaults', async (_req, res, next) => {
  try {
    const out: Record<string, unknown> = {}
    for (const g of GROUP_KEYS) {
      if (COMPANY_ONLY_GROUPS.has(g)) continue
      const platform = await platformDefaultOf(g)
      out[g] = g === 'numbering' ? platform : { builtIn: GROUPS[g].defaults, value: { ...GROUPS[g].defaults, ...platform } }
    }
    // Numbering as rows like the company screen: built-in format + the platform's change, with an example
    const platform = (await platformDefaultOf('numbering')) as Record<string, Partial<NumberFormat> | undefined>
    const numberingRows = (Object.keys(NUMBERED_DOCUMENTS) as NumberedDocument[]).map(doc => {
      const format = fullFormat(doc, platform[doc])
      return { doc, label: NUMBERED_DOCUMENTS[doc], format, changed: !!platform[doc], gst: GST_DOCUMENTS.includes(doc), example: formatNumber(format, 42, new Date().toISOString().slice(0, 10)), longest: longestNumber(format) }
    })
    success(res, { ...out, numberingRows })
  } catch (err) { next(err) }
})

const saveGroup = <G extends GroupKey>(g: G, schema: z.ZodTypeAny) =>
  router.put(`/company-defaults/${g}`, validate({ body: schema }), async (req, res, next) => {
    try {
      if (g === 'numbering') {
        const problems = numberingProblems(req.body, {})
        if (problems.length) throw new AppError(problems.join(' · '), 400)
      }
      const before = await platformDefaultOf(g)
      await savePlatformDefaults(g, req.body)
      await audit(req, 'PLATFORM_DEFAULTS_CHANGED', { group: g, before, after: req.body })
      success(res, { group: g }, 'Default saved for every company that has not changed it')
    } catch (err) { next(err) }
  })
saveGroup('numbering', numberingSchema)
saveGroup('salary', salaryRulesSchema)
saveGroup('attendance', attendanceRulesSchema)
saveGroup('invoicing', invoicingSchema)
saveGroup('purchase', purchaseRulesSchema)

// ── Shared WhatsApp sender ───────────────────────────────────────────────────

const senderForScreen = (s: PlatformSender) => {
  const { tokenSealed, ...rest } = s
  return {
    ...rest, token: secretHint(tokenSealed),
    envFallback: !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
    builtInTemplates: Object.fromEntries(WHATSAPP_EVENTS.map(e => [e, TEMPLATES[e].name])),
  }
}

router.get('/whatsapp-sender', async (_req, res, next) => {
  try { success(res, senderForScreen(await loadPlatformSender())) } catch (err) { next(err) }
})

const templateName = z.preprocess(v => (v === '' ? undefined : v), z.string().trim().regex(/^[a-z0-9_]{1,512}$/, 'Template names are lower-case letters, digits and _').optional())
const senderSchema = z.object({
  phoneNumberId: z.preprocess(v => (v === '' ? null : v), z.string().trim().regex(/^\d{6,20}$/, 'The phone number ID is digits').nullable()),
  /** Write-only; leave out to keep the stored token */
  token: z.string().trim().min(20, 'Paste the whole access token').max(1000).optional(),
  clearToken: z.boolean().optional(),
  apiVersion: z.preprocess(v => (v === '' ? null : v), z.string().trim().regex(/^v\d{1,2}\.\d$/, 'API version like v21.0').nullable()),
  language: z.preprocess(v => (v === '' ? null : v), z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/, 'Language code like en, en_US, hi').nullable()),
  templates: z.object({ breakdown: templateName, dispatch: templateName, paymentReminder: templateName, dailySummary: templateName }).partial().default({}),
})

router.put('/whatsapp-sender', validate({ body: senderSchema }), async (req, res, next) => {
  try {
    const { token, clearToken, ...data } = req.body as z.infer<typeof senderSchema>
    const before = await loadPlatformSender()
    const value: PlatformSender = {
      ...data, templates: Object.fromEntries(Object.entries(data.templates).filter(([, v]) => !!v)),
      tokenSealed: clearToken ? null : token ? sealSecret(token) : before.tokenSealed,
    }
    await platformDb.insert(platformSettings).values({ key: PLATFORM_SENDER_KEY, value })
      .onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedAt: new Date() } })
    // Never the token itself in the audit
    await audit(req, 'PLATFORM_WHATSAPP_SENDER_CHANGED', { phoneNumberId: data.phoneNumberId, tokenReplaced: !!token, tokenCleared: !!clearToken, templates: value.templates, language: data.language })
    success(res, senderForScreen(value), 'WhatsApp sender saved')
  } catch (err) { next(err) }
})

/** Removes a whole group's platform default (companies fall back to the built-in one) */
router.delete('/company-defaults/:group', validate({ params: z.object({ group: z.enum(GROUP_KEYS as [GroupKey, ...GroupKey[]]) }) }), async (req, res, next) => {
  try {
    const g = req.params.group as GroupKey
    await savePlatformDefaults(g, {})
    await audit(req, 'PLATFORM_DEFAULTS_RESET', { group: g })
    success(res, { group: g }, 'Back to the built-in default')
  } catch (err) { next(err) }
})

export default router

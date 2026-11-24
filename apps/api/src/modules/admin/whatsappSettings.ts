// Admin → Settings → WhatsApp: which alerts the company sends and to whom, who sends them (SpindleIQ's shared number
// or the company's own WhatsApp Business number), template names / language, a test message and the message log.
// Only for companies with the "whatsapp" module (requireModule on the routes). Sending: services/whatsapp.ts.
// The company's own token is write-only: stored encrypted, the screen only sees "set · last 4".
import { Request, Response, NextFunction } from 'express'
import { desc } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/config/database'
import { whatsappMessages } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { auditSafely } from '@/modules/auth/audit'
import { sealSecret, secretHint } from '@/services/secretBox'
import {
  loadWhatsAppSettings, normalizePhone, sendWhatsApp, resolveSender, loadPlatformSender, TEMPLATES, WHATSAPP_EVENTS,
  WHATSAPP_SETTINGS_KEY, type WhatsAppSettings,
} from '@/services/whatsapp'
import { upsertConfig } from './admin.helpers'

const phoneList = z.array(z.string().trim().max(20)).max(10)
  .transform((list, ctx) => {
    const out: string[] = []
    for (const p of list.filter(Boolean)) {
      const n = normalizePhone(p)
      if (!n) { ctx.addIssue({ code: 'custom', message: `${p} is not a 10-digit Indian mobile number` }); return z.NEVER }
      if (!out.includes(n)) out.push(n)
    }
    return out
  })
const templateName = z.preprocess(v => (v === '' ? undefined : v), z.string().trim().regex(/^[a-z0-9_]{1,512}$/, 'Template names are lower-case letters, digits and _').optional())

export const saveWhatsAppSchema = z.object({
  enabled: z.boolean(),
  events: z.object({ breakdown: z.boolean(), dispatch: z.boolean(), paymentReminder: z.boolean(), dailySummary: z.boolean() }),
  ownerPhones: phoneList,
  maintenancePhones: phoneList,
  reminderAfterDays: z.coerce.number().int().min(0).max(90),
  summaryHour: z.coerce.number().int().min(0).max(23),
  sender: z.enum(['PLATFORM', 'OWN']).default('PLATFORM'),
  ownPhoneNumberId: z.preprocess(v => (v === '' ? null : v), z.string().trim().regex(/^\d{6,20}$/, 'The phone number ID is digits (Meta → WhatsApp → API setup)').nullable()).optional(),
  /** Write-only: a new token replaces the stored one; leave out to keep it */
  ownToken: z.string().trim().min(20, 'Paste the whole access token').max(1000).optional(),
  clearOwnToken: z.boolean().optional(),
  templates: z.object({ breakdown: templateName, dispatch: templateName, paymentReminder: templateName, dailySummary: templateName }).partial().default({}),
  language: z.preprocess(v => (v === '' ? null : v), z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/, 'Language code like en, en_US, hi, gu').nullable()).optional(),
})
export const testWhatsAppSchema = z.object({ phone: z.string().trim().min(1).max(20) })

/** What the screen may see: the settings without the sealed token, plus whether it is set */
const forScreen = (s: WhatsAppSettings) => {
  const { ownTokenSealed, ...rest } = s
  return { ...rest, ownToken: secretHint(ownTokenSealed) }
}

export const whatsappSettingsController = {
  get: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const settings = await loadWhatsAppSettings()
      const platform = await loadPlatformSender()
      success(res, {
        settings: forScreen(settings),
        // Whether the chosen sender can send at all (never the keys themselves)
        ready: !!(await resolveSender(settings)),
        platformSenderReady: !!(platform.phoneNumberId && platform.tokenSealed) || !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
        defaultTemplates: Object.fromEntries(WHATSAPP_EVENTS.map(e => [e, platform.templates[e] || TEMPLATES[e].name])),
        templateParams: Object.fromEntries(WHATSAPP_EVENTS.map(e => [e, TEMPLATES[e].params])),
      })
    } catch (err) { next(err) }
  },

  save: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { ownToken, clearOwnToken, ...data } = req.body as z.infer<typeof saveWhatsAppSchema>
      const before = await loadWhatsAppSettings()
      const ownTokenSealed = clearOwnToken ? null : ownToken ? sealSecret(ownToken) : before.ownTokenSealed
      const next_: WhatsAppSettings = {
        ...before, ...data, ownPhoneNumberId: data.ownPhoneNumberId ?? null, language: data.language ?? null,
        templates: Object.fromEntries(Object.entries(data.templates).filter(([, v]) => !!v)), ownTokenSealed,
      }
      if (next_.sender === 'OWN' && (!next_.ownPhoneNumberId || !next_.ownTokenSealed)) {
        throw new AppError('To send from your own number, enter its phone number ID and access token', 400)
      }
      await upsertConfig(WHATSAPP_SETTINGS_KEY, JSON.stringify(next_), 'notifications', req.user?.userId)
      // The audit shows what changed, never the token itself
      const { ownTokenSealed: _o, ...beforeSafe } = before
      const { ownTokenSealed: _n, ...afterSafe } = next_
      await auditSafely({
        userId: req.user?.userId, action: 'WHATSAPP_SETTINGS_CHANGED', entityType: 'settings', entityId: null,
        oldValues: { ...beforeSafe, ownTokenSet: !!before.ownTokenSealed }, newValues: { ...afterSafe, ownTokenSet: !!ownTokenSealed, tokenReplaced: !!ownToken },
        ipAddress: req.ip ?? null,
      })
      success(res, { settings: forScreen(next_), ready: !!(await resolveSender(next_)) }, 'WhatsApp settings saved')
    } catch (err) { next(err) }
  },

  /** POST /whatsapp/test — Meta's built-in hello_world template to one number, from the chosen sender */
  test: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const phone = normalizePhone((req.body as { phone: string }).phone)
      if (!phone) throw new AppError('Enter a 10-digit Indian mobile number', 400)
      const settings = await loadWhatsAppSettings()
      if (!(await resolveSender(settings))) {
        throw new AppError(settings.sender === 'OWN'
          ? 'Your own WhatsApp number is not fully set up: enter its phone number ID and token, then save'
          : 'WhatsApp is not set up on the server yet — ask SpindleIQ support', 409)
      }
      const [r] = await sendWhatsApp({ event: 'test', phones: [phone], params: [], dedupeKey: `test:${Date.now()}` })
      if (!r) throw new AppError('Nothing was sent', 409)
      if (r.status !== 'SENT') throw new AppError(r.error ?? 'WhatsApp did not accept the message', 502)
      success(res, { phone, status: r.status }, 'Test message sent')
    } catch (err) { next(err) }
  },

  messages: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db.select({
        id: whatsappMessages.id, event: whatsappMessages.event, toPhone: whatsappMessages.toPhone, status: whatsappMessages.status,
        error: whatsappMessages.error, createdAt: whatsappMessages.createdAt, sentAt: whatsappMessages.sentAt,
      }).from(whatsappMessages).orderBy(desc(whatsappMessages.createdAt)).limit(200)
      success(res, rows)
    } catch (err) { next(err) }
  },
}

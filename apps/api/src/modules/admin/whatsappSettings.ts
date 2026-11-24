// Admin → Settings → WhatsApp: which alerts the company sends and to whom, a test message, and the recent message log.
// Only for companies with the "whatsapp" module (requireModule on the routes). Sending: services/whatsapp.ts.
import { Request, Response, NextFunction } from 'express'
import { desc } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/config/database'
import { whatsappMessages } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { auditSafely } from '@/modules/auth/audit'
import {
  loadWhatsAppSettings, normalizePhone, sendWhatsApp, whatsappConfigured, TEMPLATES, WHATSAPP_SETTINGS_KEY,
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

export const saveWhatsAppSchema = z.object({
  enabled: z.boolean(),
  events: z.object({ breakdown: z.boolean(), dispatch: z.boolean(), paymentReminder: z.boolean(), dailySummary: z.boolean() }),
  ownerPhones: phoneList,
  maintenancePhones: phoneList,
  reminderAfterDays: z.coerce.number().int().min(0).max(90),
  summaryHour: z.coerce.number().int().min(0).max(23),
})
export const testWhatsAppSchema = z.object({ phone: z.string().trim().min(1).max(20) })

export const whatsappSettingsController = {
  get: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, {
        settings: await loadWhatsAppSettings(),
        // Whether the server has a WhatsApp sender at all (never the keys themselves)
        serverReady: whatsappConfigured(),
        templates: Object.fromEntries(Object.entries(TEMPLATES).map(([k, t]) => [k, t.name])),
      })
    } catch (err) { next(err) }
  },

  save: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as z.infer<typeof saveWhatsAppSchema>
      const before = await loadWhatsAppSettings()
      await upsertConfig(WHATSAPP_SETTINGS_KEY, JSON.stringify(data), 'notifications', req.user?.userId)
      await auditSafely({ userId: req.user?.userId, action: 'WHATSAPP_SETTINGS_CHANGED', entityType: 'settings', entityId: null, oldValues: { ...before }, newValues: { ...data }, ipAddress: req.ip ?? null })
      success(res, { settings: data }, 'WhatsApp settings saved')
    } catch (err) { next(err) }
  },

  /** POST /whatsapp/test — Meta's built-in hello_world template to one number */
  test: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const phone = normalizePhone((req.body as { phone: string }).phone)
      if (!phone) throw new AppError('Enter a 10-digit Indian mobile number', 400)
      if (!whatsappConfigured()) throw new AppError('WhatsApp is not set up on the server yet — ask SpindleIQ support', 409)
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

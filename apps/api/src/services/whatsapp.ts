// WhatsApp alerts (module "whatsapp") through Meta's WhatsApp Cloud API, one sender for the installation
// (WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID). Business-started messages must use templates approved in Meta Business
// Manager — their names and texts are in docs/whatsapp.md.
//
// - Each company chooses which alerts go out and to which numbers (Admin → Settings → WhatsApp; system_configs
//   WHATSAPP_SETTINGS). Nothing is sent when the module is off or the alert is not ticked.
// - Every message is logged (whatsapp_messages); `dedupeKey` makes an alert go once per number.
// - Sending never throws into the action that caused it (a breakdown is saved whether or not WhatsApp answers) and
//   gives up after 10 s.
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { env } from '@/config/env'
import { systemConfigs, whatsappMessages } from '@/db/schema'
import { maybeTenant } from '@/platform/context'

export const WHATSAPP_EVENTS = ['breakdown', 'dispatch', 'paymentReminder', 'dailySummary'] as const
export type WhatsAppEvent = typeof WHATSAPP_EVENTS[number]

/** Approved template per alert, and what its {{1}}, {{2}}… stand for (docs/whatsapp.md) */
export const TEMPLATES: Record<WhatsAppEvent, { name: string; params: string[] }> = {
  breakdown: { name: 'spindleiq_breakdown', params: ['company', 'machine', 'reported at', 'job / ticket'] },
  dispatch: { name: 'spindleiq_dispatch', params: ['customer', 'company', 'dispatch note', 'items', 'vehicle'] },
  paymentReminder: { name: 'spindleiq_payment_reminder', params: ['customer', 'company', 'invoice', 'amount due', 'due date'] },
  dailySummary: { name: 'spindleiq_daily_summary', params: ['company', 'date', 'good pieces', 'rejected pieces', 'dispatches', 'open breakdowns', 'overdue amount'] },
}

export interface WhatsAppSettings {
  enabled: boolean
  events: Record<WhatsAppEvent, boolean>
  ownerPhones: string[]
  maintenancePhones: string[]
  /** Days after the due date before the first payment reminder (then once a week) */
  reminderAfterDays: number
  /** Hour of the day (plant clock) the daily summary goes out */
  summaryHour: number
}

export const DEFAULT_SETTINGS: WhatsAppSettings = {
  enabled: false,
  events: { breakdown: true, dispatch: true, paymentReminder: false, dailySummary: true },
  ownerPhones: [],
  maintenancePhones: [],
  reminderAfterDays: 3,
  summaryHour: 19,
}

const SETTINGS_KEY = 'WHATSAPP_SETTINGS'

/** Indian mobile in any common way of writing it → 91XXXXXXXXXX; null when it is not a mobile number */
export const normalizePhone = (raw: string | null | undefined): string | null => {
  // Trunk prefix 0 (and 0091 / 091) first, then the country code
  const digits = (raw ?? '').replace(/\D/g, '').replace(/^0+/, '')
  const ten = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits
  return /^[6-9]\d{9}$/.test(ten) ? `91${ten}` : null
}

export const whatsappConfigured = () => !!env.WHATSAPP_TOKEN && !!env.WHATSAPP_PHONE_NUMBER_ID
export const whatsappModuleOn = () => !!maybeTenant()?.modules.has('whatsapp')

export const loadWhatsAppSettings = async (): Promise<WhatsAppSettings> => {
  const [row] = await db.select({ v: systemConfigs.configValue }).from(systemConfigs).where(eq(systemConfigs.configKey, SETTINGS_KEY)).limit(1)
  if (!row?.v) return DEFAULT_SETTINGS
  try {
    const s = JSON.parse(row.v) as Partial<WhatsAppSettings>
    return { ...DEFAULT_SETTINGS, ...s, events: { ...DEFAULT_SETTINGS.events, ...(s.events ?? {}) } }
  } catch { return DEFAULT_SETTINGS }
}
export { SETTINGS_KEY as WHATSAPP_SETTINGS_KEY }

/** Template message body for the Cloud API */
export const templateBody = (to: string, template: string, params: string[], language = env.WHATSAPP_TEMPLATE_LANGUAGE) => ({
  messaging_product: 'whatsapp',
  to,
  type: 'template',
  template: {
    name: template,
    language: { code: language },
    ...(params.length ? { components: [{ type: 'body', parameters: params.map(text => ({ type: 'text', text: text.slice(0, 1000) || '-' })) }] } : {}),
  },
})

/** One POST to the Cloud API; the message id or a plain error */
const post = async (body: unknown): Promise<{ ok: true; id: string | null } | { ok: false; error: string }> => {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 10_000)
  try {
    const r = await fetch(`https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    })
    const json = await r.json().catch(() => ({})) as { messages?: { id?: string }[]; error?: { message?: string; code?: number } }
    if (!r.ok) return { ok: false, error: `WhatsApp refused (${json.error?.code ?? r.status}): ${json.error?.message ?? r.statusText}`.slice(0, 500) }
    return { ok: true, id: json.messages?.[0]?.id ?? null }
  } catch (err) {
    return { ok: false, error: (err as Error).name === 'AbortError' ? 'WhatsApp did not answer within 10 s' : `Could not reach WhatsApp: ${(err as Error).message}`.slice(0, 500) }
  } finally { clearTimeout(timer) }
}

export interface SendRequest {
  event: WhatsAppEvent | 'test'
  phones: (string | null | undefined)[]
  params: string[]
  /** Same key → sent only once per number (the number is added to the key) */
  dedupeKey: string
  /** Test messages use Meta's built-in hello_world template */
  template?: string
}

/** Sends one alert to each number, once. Checks the module and the company's settings first. Never throws. */
export const sendWhatsApp = async (req: SendRequest) => {
  const out: { phone: string; status: string; error?: string }[] = []
  try {
    if (!whatsappModuleOn()) return out
    const settings = await loadWhatsAppSettings()
    if (req.event !== 'test' && (!settings.enabled || !settings.events[req.event])) return out
    const template = req.template ?? (req.event === 'test' ? 'hello_world' : TEMPLATES[req.event].name)
    const phones = [...new Set(req.phones.map(normalizePhone).filter((p): p is string => !!p))]
    for (const phone of phones) {
      const dedupeKey = `${req.dedupeKey}|${phone}`.slice(0, 200)
      const [row] = await db.insert(whatsappMessages).values({
        event: req.event, toPhone: phone, template, params: req.params, dedupeKey,
        status: whatsappConfigured() ? 'QUEUED' : 'SKIPPED', error: whatsappConfigured() ? null : 'WhatsApp is not set up on the server',
      }).onConflictDoNothing({ target: whatsappMessages.dedupeKey }).returning({ id: whatsappMessages.id })
      if (!row) continue                       // already sent this alert to this number
      if (!whatsappConfigured()) { out.push({ phone, status: 'SKIPPED' }); continue }
      const sent = await post(templateBody(phone, template, template === 'hello_world' ? [] : req.params, template === 'hello_world' ? 'en_US' : undefined))
      await db.update(whatsappMessages).set(sent.ok
        ? { status: 'SENT', providerMessageId: sent.id, sentAt: new Date() }
        : { status: 'FAILED', error: sent.error }).where(eq(whatsappMessages.id, row.id))
      out.push(sent.ok ? { phone, status: 'SENT' } : { phone, status: 'FAILED', error: sent.error })
    }
  } catch (err) {
    console.error('[whatsapp] sending failed:', err)
  }
  return out
}

/** Fire and forget from a request: the answer to the user does not wait for WhatsApp */
export const queueWhatsApp = (req: SendRequest) => { void sendWhatsApp(req) }
